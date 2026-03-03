#!/usr/bin/env python3
"""
VIP/TAM/MAS Client Sync Script

This script syncs Kantata (Mavenlink) VIP/TAM/MAS projects to the VIP_Tracking.Clients_Table.
It pulls custom fields from Kantata projects and maps project names to Freshdesk company names.

Data Mapping:
- Project Name -> Extract client name -> Match to Freshdesk Company -> Client_Name
- Business Group custom field -> Group (VIP, MAS, TAM)
- Rollover Hours custom field -> Hours_Rollover_Allowed
- VIP MTH Budget hours custom field -> Monthly_Hours
- Project start_date -> client_start_date
- Project due_date -> client_end_date
- Day of month from start_date -> Hours_Renewal_DOM
- Project ID -> Tags

Usage:
    python sync_clients_table.py                    # Preview changes (dry run)
    python sync_clients_table.py --apply           # Apply changes to database
    python sync_clients_table.py --force-refresh   # Refresh from API (ignore cache)
"""

import requests
import mysql.connector
import pickle
import os
import re
from datetime import datetime
from difflib import SequenceMatcher
from tqdm import tqdm
import argparse

# Configuration
API_KEY = "YOUR_KANTATA_API_KEY"
CACHE_FILE = "vip_projects_cache.pkl"
LOG_FILE = "logs/client_sync.log"

DB_CONFIG = {
    "host": "YOUR_DB_HOST",
    "user": "YOUR_DB_USER",
    "password": "YOUR_DB_PASSWORD",
    "database": "VIP_Tracking"
}

# Project-specific overrides (Kantata project ID -> exact Freshdesk company name)
# Use this for cases where the same client has multiple Freshdesk companies
# and the automatic matching picks the wrong one
PROJECT_ID_OVERRIDES = {
    "44168573": "Savage",                    # Savage VIP (not Staff Augmentation)
    "44976789": "Savage (Staff Augmentation)",  # Savage Staff Augmentation
    "23448725": "PetVet",                    # PetVet VIP (not DO NOT USE)
}

# Known name mappings (project name -> Freshdesk company name)
# Add manual overrides here for names that don't match well automatically
# NOTE: Freshdesk company name is the source of truth for Client_Name
MANUAL_NAME_MAPPINGS = {
    "Hearthside Food Solutions": "Makers Pride",
    "Hearthside": "Makers Pride",
    "Restoration Hardware": "RH",
    "RH": "RH",
    "VSE Corporation": "VSE",
    "Hi-Rez Studios, Inc": "Hi-Rez Studios",
    "Fort Mckay": "Fort Mckay Strategic Services",
    "DeVry University": "DeVry",
    "Docebo": "Docebo",
    "Bay Area Air Quality Management District": "Bay Area",
    "3 Days Blind": "3 Day Blinds",
    "Caleres, Inc": "Caleres",
    "Children & Families First": "Children & Families First",
    "Chosen Foods": "Chosen Foods",
    "Colonial Group Inc": "Colonial",
    "Cooper Equipment Rentals": "Cooper Equipment Rentals",
    "Dayton Phoenix Group": "Dayton Phoenix Group",
    "Fourteen Foods": "Fourteen Foods",
    "FREE": "FREE",
    "FSL": "FSL",
    "Hillcrest Health Services": "Hillcrest",
    "Huck's Market": "Huck's",
    "Oak Harbor": "Oak Harbor",
    "PetVet": "PetVet",
    "Santa Monica Seafood": "Santa Monica Seafood",
    "Watermark": "Watermark",
    "Beacon Hill": "Beacon Hill",
    "Dorman": "Dorman",
    "Connections Health Solutions": "Connections Health Solutions",
    "AI Fire": "AI Fire",
    "Aurum Group": "Aurum Group",
    "4Wall Entertainment": "4Wall Entertainment",
    # Additional mappings for unmatched projects
    "North Texas Municipal Water District (NTMWD)": "NTMWD",
    "Lonestar Truck Group (TNTX)": "TNTX Truck",
}

# Keywords to identify VIP/TAM/MAS projects
VIP_KEYWORDS = ["VIP", "TAM", "MAS", "Technical Account Management", "Managed Admin"]

# Clients to NEVER insert or update - skip entirely
# These clients have special handling and should not be modified by the sync
SKIP_CLIENTS = ["ExampleClient Corp", "ExampleClient"]


def log_message(message, print_to_console=True):
    """Log a message to file and optionally print to console"""
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    log_entry = f"{timestamp} - {message}"

    os.makedirs("logs", exist_ok=True)
    with open(LOG_FILE, "a", encoding="utf-8") as f:
        f.write(log_entry + "\n")

    if print_to_console:
        print(message)


def load_cache():
    """Load cached workspace data"""
    if os.path.exists(CACHE_FILE):
        try:
            with open(CACHE_FILE, "rb") as f:
                return pickle.load(f)
        except Exception as e:
            log_message(f"Error loading cache: {e}")
    return {"workspaces": {}, "last_sync": None}


def save_cache(data):
    """Save workspace data to cache"""
    try:
        with open(CACHE_FILE, "wb") as f:
            pickle.dump(data, f)
    except Exception as e:
        log_message(f"Error saving cache: {e}")


def fetch_all_workspaces():
    """Fetch all workspaces from Kantata API (including archived)"""
    headers = {
        "Authorization": f"Bearer {API_KEY}",
        "Accept": "application/json"
    }

    workspaces = {}
    page = 1
    per_page = 200

    log_message("Fetching workspaces from Kantata API (including archived)...")

    while True:
        url = "https://api.mavenlink.com/api/v1/workspaces"
        # include_archived=true ensures we see archived projects to zero out their hours
        params = {"page": page, "per_page": per_page, "include_archived": "true"}

        response = requests.get(url, headers=headers, params=params, timeout=30)

        if response.status_code != 200:
            log_message(f"Error fetching workspaces: {response.status_code}")
            break

        data = response.json()
        batch = data.get("workspaces", {})

        if not batch:
            break

        workspaces.update(batch)
        log_message(f"  Page {page}: {len(batch)} workspaces (total: {len(workspaces)})")

        if len(batch) < per_page:
            break

        page += 1

    log_message(f"Fetched {len(workspaces)} total workspaces")
    return workspaces


def fetch_workspace_with_custom_fields(workspace_id):
    """Fetch a single workspace with custom field values and users (for team lead)"""
    headers = {
        "Authorization": f"Bearer {API_KEY}",
        "Accept": "application/json"
    }

    url = f"https://api.mavenlink.com/api/v1/workspaces/{workspace_id}"
    params = {"include": "custom_field_values,primary_maven"}

    response = requests.get(url, headers=headers, params=params, timeout=30)

    if response.status_code != 200:
        return None, None, None

    data = response.json()
    workspace = data.get("workspaces", {}).get(str(workspace_id), {})
    custom_fields = data.get("custom_field_values", {})
    users = data.get("users", {})

    return workspace, custom_fields, users


def get_team_lead_name(workspace, users):
    """Get the team lead name from workspace primary_maven_id"""
    primary_maven_id = workspace.get("primary_maven_id")

    if not primary_maven_id:
        return None

    # Look up the user in the users object
    user_data = users.get(str(primary_maven_id), {})

    if user_data:
        # full_name is the best field to use
        return user_data.get("full_name") or user_data.get("name")

    return None


def is_vip_project(title):
    """Check if a workspace is a VIP/TAM/MAS project

    Uses word boundary matching to avoid partial matches like:
    - "TAM" should NOT match "Tampa" or "Tampabay"
    - "VIP" should NOT match "VIPer"
    - "MAS" should NOT match "MASter"
    """
    for keyword in VIP_KEYWORDS:
        # Use word boundary regex: \b matches word boundaries
        # This ensures "TAM" matches "TAM Support" but not "Tampa Bay"
        pattern = r'\b' + re.escape(keyword) + r'\b'
        if re.search(pattern, title, re.IGNORECASE):
            return True
    return False


def extract_client_name(title):
    """Extract the client name from a project title"""
    # Most titles follow pattern: "Client Name | Project Type"
    if "|" in title:
        client_part = title.split("|")[0].strip()
    elif "-" in title and "VIP" not in title.split("-")[0]:
        client_part = title.split("-")[0].strip()
    else:
        client_part = title.strip()

    # Remove common suffixes
    suffixes_to_remove = [
        "Technical Account Management",
        "Managed Admin Service",
        "VIP Support",
        "TAM Support",
        "MAS Support",
        "Support Plus",
        "Support - Plus",
        "Support",
        "Plus",
        "Lite",
        "Dayforce",
        "Inc",
        "Inc.",
        "LLC",
        "Ltd",
        "Pty Ltd",
    ]

    for suffix in suffixes_to_remove:
        if client_part.lower().endswith(suffix.lower()):
            client_part = client_part[:-len(suffix)].strip()
        # Also check with trailing punctuation
        if client_part.lower().endswith(suffix.lower() + "."):
            client_part = client_part[:-len(suffix)-1].strip()

    # Remove trailing punctuation
    client_part = client_part.rstrip(" -|,.")

    return client_part


def similarity_score(a, b):
    """Calculate similarity between two strings"""
    return SequenceMatcher(None, a.lower(), b.lower()).ratio()


def find_all_freshdesk_matches(client_name, freshdesk_companies):
    """Find ALL matching Freshdesk company names for a client.

    Returns a list of all Freshdesk companies that match the client name.
    This handles cases like "Savage" having both "Savage" and "Savage (Staff Augmentation)"
    as separate Freshdesk companies.
    """
    matches = []

    # Check manual mappings first - these are exact overrides
    if client_name in MANUAL_NAME_MAPPINGS:
        mapped_name = MANUAL_NAME_MAPPINGS[client_name]
        # Find all companies that start with the mapped name
        for company in freshdesk_companies:
            if company.lower() == mapped_name.lower():
                matches.append(company)
            elif company.lower().startswith(mapped_name.lower() + " ("):
                matches.append(company)
        if matches:
            return matches
        # If no exact matches found, return the mapped name as-is
        return [mapped_name]

    # Check for exact match first (case-insensitive)
    for company in freshdesk_companies:
        if company.lower() == client_name.lower():
            matches.append(company)

    # Also find companies that start with the client name followed by " ("
    # This captures variants like "Savage (Staff Augmentation)"
    for company in freshdesk_companies:
        if (company.lower().startswith(client_name.lower() + " (") and
            company not in matches):
            matches.append(company)

    if matches:
        return matches

    # Check if client name starts with a company name
    for company in freshdesk_companies:
        if client_name.lower().startswith(company.lower()):
            if company not in matches:
                matches.append(company)

    if matches:
        return matches

    # Find best fuzzy match as fallback
    best_match = None
    best_score = 0

    for company in freshdesk_companies:
        score = similarity_score(client_name, company)
        if score > best_score:
            best_score = score
            best_match = company

    # Only return if score is above threshold
    if best_score >= 0.6:
        return [best_match]

    return []


def find_best_freshdesk_match_for_project(project_title, client_name, freshdesk_companies):
    """Find the best matching Freshdesk company for a specific project.

    This function handles the case where a client has multiple Freshdesk companies
    (e.g., "Savage" and "Savage (Staff Augmentation)"). It looks at the full project
    title to determine which specific Freshdesk company is the best match.

    Args:
        project_title: Full project title from Kantata (e.g., "Savage | Staff Augmentation VIP")
        client_name: Extracted client name (e.g., "Savage")
        freshdesk_companies: List of all Freshdesk company names

    Returns:
        The best matching Freshdesk company name, or None if no match found.
    """
    # Get all potential matches for this client
    all_matches = find_all_freshdesk_matches(client_name, freshdesk_companies)

    if not all_matches:
        return None

    if len(all_matches) == 1:
        return all_matches[0]

    # Multiple matches found - need to determine which one based on project title
    # Look for distinguishing text in parentheses in the Freshdesk company names
    # and match against the project title

    project_title_lower = project_title.lower()

    best_match = None
    best_score = 0

    for company in all_matches:
        # Extract any text in parentheses from the company name
        # e.g., "Savage (Staff Augmentation)" -> "Staff Augmentation"
        paren_match = re.search(r'\(([^)]+)\)', company)

        if paren_match:
            qualifier = paren_match.group(1).lower()
            # Check if this qualifier appears in the project title
            if qualifier in project_title_lower:
                # Strong match - qualifier found in project title
                return company
            # Calculate similarity between qualifier and project title
            score = similarity_score(qualifier, project_title)
            if score > best_score:
                best_score = score
                best_match = company
        else:
            # Company without parentheses - this is the "base" company
            # Give it a lower priority than qualified matches
            if best_match is None:
                best_match = company

    # If we found a match with qualifier in the title, return it
    # Otherwise return the base company (without parentheses)
    if best_match:
        return best_match

    # Fallback to first match
    return all_matches[0]


def parse_custom_fields(custom_fields):
    """Parse custom field values into a structured dict"""
    result = {
        "business_group": None,
        "rollover_hours": 0,
        "mth_budget_hours": 0,
        "vip_package": None,
        "hours_renewal_dom": None,  # Day of month for hours renewal (from Kantata custom field)
    }

    for cf_id, cf_data in custom_fields.items():
        cf_name = cf_data.get("custom_field_name", "").lower()
        display_value = cf_data.get("display_value", "")

        if "business group" in cf_name:
            result["business_group"] = display_value
        elif "rollover" in cf_name and "hours" in cf_name and "renewal" not in cf_name:
            # Match "Rollover Hours" but not "Hours Renewal DOM"
            try:
                result["rollover_hours"] = int(display_value) if display_value else 0
            except (ValueError, TypeError):
                result["rollover_hours"] = 0
        elif "mth budget" in cf_name or "monthly budget" in cf_name:
            try:
                result["mth_budget_hours"] = int(display_value) if display_value else 0
            except (ValueError, TypeError):
                result["mth_budget_hours"] = 0
        elif "vip package" in cf_name:
            result["vip_package"] = display_value
        elif "renewal dom" in cf_name or "hours renewal" in cf_name:
            # Hours Renewal DOM - day of month for hours renewal
            try:
                result["hours_renewal_dom"] = int(display_value) if display_value else None
            except (ValueError, TypeError):
                result["hours_renewal_dom"] = None

    return result


def get_freshdesk_companies(connection):
    """Get list of Freshdesk company names from database"""
    cursor = connection.cursor()
    cursor.execute("""
        SELECT DISTINCT Company
        FROM All_tickets
        WHERE Company IS NOT NULL AND Company != ''
        ORDER BY Company
    """)
    companies = [row[0] for row in cursor.fetchall()]
    cursor.close()
    return companies


def get_existing_clients(connection):
    """Get existing clients from Clients_Table"""
    cursor = connection.cursor(dictionary=True)
    cursor.execute("SELECT * FROM Clients_Table")
    clients = {row["Tags"]: row for row in cursor.fetchall() if row["Tags"]}
    cursor.close()
    return clients


def get_next_client_id(connection):
    """Get the next available client ID"""
    cursor = connection.cursor()
    cursor.execute("SELECT MAX(CAST(Client_id AS UNSIGNED)) FROM Clients_Table")
    result = cursor.fetchone()[0]
    cursor.close()
    return str((result or 0) + 1)


def sync_clients(apply_changes=False, force_refresh=False):
    """Main sync function"""
    log_message("=" * 60)
    log_message(f"Starting VIP/TAM/MAS Client Sync at {datetime.now()}")
    log_message(f"Mode: {'APPLY CHANGES' if apply_changes else 'DRY RUN (preview only)'}")
    log_message("=" * 60)

    # Load cache or fetch fresh
    cache = load_cache()

    if force_refresh or not cache.get("workspaces"):
        workspaces = fetch_all_workspaces()
        cache["workspaces"] = workspaces
        cache["last_sync"] = datetime.now().isoformat()
        save_cache(cache)
    else:
        workspaces = cache["workspaces"]
        log_message(f"Using cached workspace data from {cache.get('last_sync', 'unknown')}")

    # Filter VIP/TAM/MAS projects
    vip_projects = {}
    for ws_id, ws_data in workspaces.items():
        title = ws_data.get("title", "") if isinstance(ws_data, dict) else ws_data
        if is_vip_project(title):
            vip_projects[ws_id] = title

    log_message(f"\nFound {len(vip_projects)} VIP/TAM/MAS projects")

    # Connect to database
    connection = mysql.connector.connect(**DB_CONFIG)

    # Get Freshdesk companies for matching
    freshdesk_companies = get_freshdesk_companies(connection)
    log_message(f"Loaded {len(freshdesk_companies)} Freshdesk companies for matching")

    # Get existing clients
    existing_clients = get_existing_clients(connection)
    log_message(f"Found {len(existing_clients)} existing clients in Clients_Table")

    # Track changes
    to_insert = []
    to_update = []
    unmatched = []
    skipped_wrong_bg = []  # Projects with wrong business group
    skipped_hardcoded = []  # Clients explicitly skipped (e.g., ExampleClient)
    skipped_archived = []  # Archived projects

    # Valid business groups for VIP tracking
    VALID_BUSINESS_GROUPS = ["VIP", "TAM", "MAS"]

    # Process each VIP project
    log_message("\nProcessing VIP/TAM/MAS projects...")

    for ws_id, ws_title in tqdm(vip_projects.items(), desc="Processing projects"):
        # Fetch full workspace data with custom fields and users (for team lead)
        workspace, custom_fields, users = fetch_workspace_with_custom_fields(ws_id)

        if not workspace:
            log_message(f"  Skipping {ws_id}: Could not fetch details")
            continue

        # Handle archived projects - zero out hours in database
        if workspace.get("archived", False):
            skipped_archived.append({
                "project_id": ws_id,
                "title": ws_title,
                "needs_zeroing": ws_id in existing_clients  # Only if client exists in DB
            })
            continue

        # Parse custom fields FIRST to check business group
        cf_data = parse_custom_fields(custom_fields)
        business_group = cf_data.get("business_group", "")

        # VALIDATION: Business Group must be VIP, TAM, or MAS
        if business_group not in VALID_BUSINESS_GROUPS:
            skipped_wrong_bg.append({
                "project_id": ws_id,
                "title": ws_title,
                "business_group": business_group or "(not set)"
            })
            continue

        # Extract client name and find Freshdesk match
        extracted_name = extract_client_name(ws_title)

        # Check if this client should be skipped entirely (hardcoded exceptions)
        should_skip = False
        for skip_name in SKIP_CLIENTS:
            if skip_name.lower() in extracted_name.lower() or extracted_name.lower() in skip_name.lower():
                should_skip = True
                skipped_hardcoded.append({
                    "project_id": ws_id,
                    "title": ws_title,
                    "extracted_name": extracted_name,
                    "reason": f"Matches skip list: {skip_name}"
                })
                break

        if should_skip:
            continue

        # Check for project-specific override first (highest priority)
        if ws_id in PROJECT_ID_OVERRIDES:
            freshdesk_match = PROJECT_ID_OVERRIDES[ws_id]
        else:
            # Use the full project title to find the best Freshdesk match
            # This handles cases like "Savage" vs "Savage (Staff Augmentation)"
            freshdesk_match = find_best_freshdesk_match_for_project(ws_title, extracted_name, freshdesk_companies)

        if not freshdesk_match:
            unmatched.append({
                "project_id": ws_id,
                "title": ws_title,
                "extracted_name": extracted_name,
                "business_group": business_group
            })
            continue

        # Parse dates
        start_date = workspace.get("start_date")
        end_date = workspace.get("due_date")

        # Get Hours Renewal DOM from custom field (preferred) or fall back to contract start date day
        renewal_dom = cf_data.get("hours_renewal_dom")
        if renewal_dom is None and start_date:
            # Fall back to contract start date day only if custom field not set
            try:
                start_dt = datetime.strptime(start_date, "%Y-%m-%d")
                renewal_dom = start_dt.day
            except ValueError:
                pass

        # Get team lead name from primary_maven_id
        team_lead = get_team_lead_name(workspace, users)

        # Build client record
        # business_group is already validated from custom field above
        client_data = {
            "Client_Name": freshdesk_match,
            "Group": business_group,
            "Monthly_Hours": cf_data.get("mth_budget_hours", 0),
            "Hours_Rollover_Allowed": cf_data.get("rollover_hours", 0),
            "Hours_Renewal_DOM": renewal_dom,
            "Tags": ws_id,
            "client_start_date": start_date,
            "client_end_date": end_date,
            "Team_Lead": team_lead,
        }

        # Check if this is an update or insert
        # Key is the project ID (Tags) - each project gets its own row
        if ws_id in existing_clients:
            existing = existing_clients[ws_id]
            # Check if anything changed
            changes = []
            for key, new_val in client_data.items():
                old_val = existing.get(key)
                # Handle date comparison
                if key in ("client_start_date", "client_end_date") and old_val:
                    old_val = str(old_val)
                if str(new_val) != str(old_val) and new_val is not None:
                    changes.append(f"{key}: {old_val} -> {new_val}")

            if changes:
                to_update.append({
                    "client_id": existing["Client_id"],
                    "data": client_data,
                    "changes": changes
                })
        else:
            # New project - check if this exact Client_Name + Group combo already exists
            # A client can have multiple rows (e.g., VIP and MAS are separate rows)
            combo_exists = False
            for tag, client in existing_clients.items():
                if (client["Client_Name"].lower() == freshdesk_match.lower() and
                    client["Group"] == business_group):
                    combo_exists = True
                    break

            if not combo_exists:
                to_insert.append(client_data)

    # Report results
    log_message("\n" + "=" * 60)
    log_message("SYNC RESULTS")
    log_message("=" * 60)

    log_message(f"\nNew clients to INSERT: {len(to_insert)}")
    for client in to_insert:
        log_message(f"  + {client['Client_Name']} ({client['Group']}) - Project ID: {client['Tags']}")

    log_message(f"\nExisting clients to UPDATE: {len(to_update)}")
    for update in to_update:
        log_message(f"  ~ Client ID {update['client_id']}: {', '.join(update['changes'])}")

    log_message(f"\nUnmatched projects (no Freshdesk company match): {len(unmatched)}")
    for item in unmatched:
        log_message(f"  ? {item['title']} [BG: {item['business_group']}]")
        log_message(f"    Extracted name: '{item['extracted_name']}'")

    log_message(f"\nSkipped projects (Business Group not VIP/TAM/MAS): {len(skipped_wrong_bg)}")
    for item in skipped_wrong_bg:
        log_message(f"  X {item['title']}")
        log_message(f"    Business Group: '{item['business_group']}'")

    log_message(f"\nSkipped clients (hardcoded exceptions): {len(skipped_hardcoded)}")
    for item in skipped_hardcoded:
        log_message(f"  X {item['title']}")
        log_message(f"    Reason: {item['reason']}")

    log_message(f"\nSkipped projects (archived): {len(skipped_archived)}")
    archived_to_zero = [item for item in skipped_archived if item.get("needs_zeroing")]
    for item in skipped_archived:
        if item.get("needs_zeroing"):
            log_message(f"  [ARCHIVED] {item['title']} (will zero out hours in DB)")
        else:
            log_message(f"  [ARCHIVED] {item['title']} (not in DB - skipping)")

    # Apply changes if requested
    if apply_changes and (to_insert or to_update or archived_to_zero):
        log_message("\n" + "=" * 60)
        log_message("APPLYING CHANGES TO DATABASE")
        log_message("=" * 60)

        cursor = connection.cursor()

        # Zero out hours for archived projects
        for item in archived_to_zero:
            project_id = item["project_id"]
            existing_client = existing_clients.get(project_id)
            if existing_client:
                cursor.execute("""
                    UPDATE Clients_Table
                    SET Monthly_Hours = 0,
                        Hours_Rollover_Allowed = 0
                    WHERE Tags = %s
                """, (project_id,))
                log_message(f"  Zeroed out: {item['title']} (archived project)")

        # Insert new clients
        for client in to_insert:
            next_id = get_next_client_id(connection)
            # Convert empty strings to None for date fields
            start_date = client["client_start_date"] if client["client_start_date"] else None
            end_date = client["client_end_date"] if client["client_end_date"] else None

            cursor.execute("""
                INSERT INTO Clients_Table
                (Client_id, Client_Name, `Group`, Monthly_Hours, Hours_Rollover_Allowed,
                 Hours_Renewal_DOM, Tags, client_start_date, client_end_date, Client_Created_Date, Team_Lead)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, CURDATE(), %s)
            """, (
                next_id,
                client["Client_Name"],
                client["Group"],
                client["Monthly_Hours"],
                client["Hours_Rollover_Allowed"],
                client["Hours_Renewal_DOM"],
                client["Tags"],
                start_date,
                end_date,
                client.get("Team_Lead"),
            ))
            log_message(f"  Inserted: {client['Client_Name']} (ID: {next_id}, Team Lead: {client.get('Team_Lead', 'N/A')})")

        # Update existing clients
        for update in to_update:
            data = update["data"]
            # Convert empty strings to None for date fields
            start_date = data["client_start_date"] if data["client_start_date"] else None
            end_date = data["client_end_date"] if data["client_end_date"] else None
            cursor.execute("""
                UPDATE Clients_Table
                SET Client_Name = %s,
                    `Group` = %s,
                    Monthly_Hours = %s,
                    Hours_Rollover_Allowed = %s,
                    Hours_Renewal_DOM = %s,
                    client_start_date = %s,
                    client_end_date = %s,
                    Team_Lead = %s
                WHERE Client_id = %s
            """, (
                data["Client_Name"],
                data["Group"],
                data["Monthly_Hours"],
                data["Hours_Rollover_Allowed"],
                data["Hours_Renewal_DOM"],
                start_date,
                end_date,
                data.get("Team_Lead"),
                update["client_id"],
            ))
            log_message(f"  Updated: Client ID {update['client_id']} (Team Lead: {data.get('Team_Lead', 'N/A')})")

        connection.commit()
        cursor.close()

        log_message(f"\nChanges applied: {len(to_insert)} inserted, {len(to_update)} updated")
    elif not apply_changes and (to_insert or to_update):
        log_message("\n*** DRY RUN - No changes applied. Run with --apply to apply changes. ***")

    connection.close()

    log_message("\n" + "=" * 60)
    log_message(f"Sync completed at {datetime.now()}")
    log_message("=" * 60)

    return {
        "inserted": len(to_insert),
        "updated": len(to_update),
        "unmatched": len(unmatched)
    }


def main():
    parser = argparse.ArgumentParser(description="Sync VIP/TAM/MAS projects to Clients_Table")
    parser.add_argument("--apply", action="store_true",
                       help="Apply changes to database (default is dry run)")
    parser.add_argument("--force-refresh", action="store_true",
                       help="Force refresh from Kantata API (ignore cache)")

    args = parser.parse_args()

    sync_clients(apply_changes=args.apply, force_refresh=args.force_refresh)


if __name__ == "__main__":
    main()

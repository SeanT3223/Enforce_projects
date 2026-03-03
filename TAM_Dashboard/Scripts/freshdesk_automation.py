import requests
import pandas as pd
import os
import time
import json
from datetime import datetime, timedelta

# Define constants
FRESHDESK_DOMAIN = "YOUR_FRESHDESK_DOMAIN.freshdesk.com"  # Your Freshdesk domain
API_KEY = "YOUR_FRESHDESK_API_KEY"  # Replace with your actual API key

# File paths for the output CSV files - only these two are needed
OPEN_TICKETS_PATH = r"c:\Users\YOUR_USERNAME\Desktop\TAM_Dashboard\Data\Updated Daily\Open_tickets.csv"
CLOSED_TICKETS_PATH = r"c:\Users\YOUR_USERNAME\Desktop\TAM_Dashboard\Data\Updated Daily\Closed_tickets.csv"

# Headers for API requests
HEADERS = {
    "Content-Type": "application/json",
}

def fetch_groups(domain, api_key):
    """
    Fetch all groups from Freshdesk to map group IDs to names
    """
    print("Fetching groups from Freshdesk...")
    groups = {}
    
    url = f"https://{domain}/api/v2/groups"
    try:
        response = requests.get(
            url, 
            auth=(api_key, "X"), 
            headers=HEADERS,
            timeout=30
        )
        
        if response.status_code != 200:
            print(f"Failed to fetch groups: {response.status_code}")
            print(response.text)
            return {}
        
        data = response.json()
        
        for group in data:
            group_id = group['id']
            groups[group_id] = group['name']
            
        print(f"Successfully fetched {len(groups)} groups")
        return groups
    
    except Exception as e:
        print(f"Error fetching groups: {e}")
        return {}

def fetch_agents(domain, api_key):
    """
    Fetch all agents from Freshdesk to map agent IDs to names
    """
    print("Fetching agents from Freshdesk...")
    agents = {}
    page = 1
    
    while True:
        url = f"https://{domain}/api/v2/agents"
        params = {"page": page, "per_page": 100}
        
        try:
            response = requests.get(
                url, 
                auth=(api_key, "X"), 
                headers=HEADERS,
                params=params,
                timeout=30
            )
            
            if response.status_code != 200:
                print(f"Failed to fetch agents: {response.status_code}")
                print(response.text)
                break
            
            data = response.json()
            
            if not data:
                break
                
            for agent in data:
                agent_id = agent['id']
                if 'contact' in agent and 'name' in agent['contact']:
                    agents[agent_id] = agent['contact']['name']
                else:
                    agents[agent_id] = f"Agent {agent_id}"
            
            if len(data) < 100:
                break
                
            page += 1
        
        except Exception as e:
            print(f"Error fetching agents page {page}: {e}")
            break
    
    print(f"Successfully fetched {len(agents)} agents")
    return agents

def get_all_pages(url, params=None):
    """
    Function to handle pagination for Freshdesk API with retries and better logging
    Based on official Freshdesk API documentation.
    """
    all_data = []
    page = 1
    retry_count = 0
    
    # Check if we're using the search API (different handling)
    is_search_api = '/search/' in url
    per_page = 30 if is_search_api else 100  # Search API default is 30, regular is 100
    
    while True:
        # Create a copy of params to avoid modifying the original
        current_params = params.copy() if params else {}
        current_params["page"] = page
        
        # Only add per_page for non-search API
        if not is_search_api:
            current_params["per_page"] = per_page
        
        try:
            print(f"Fetching page {page}...")
            response = requests.get(
                url, 
                auth=(API_KEY, "X"),
                headers=HEADERS,
                params=current_params,
                timeout=30
            )
            
            # Handle rate limiting
            if response.status_code == 429:
                retry_after = int(response.headers.get('Retry-After', 30))
                print(f"Rate limit reached. Retrying in {retry_after} seconds...")
                time.sleep(retry_after)
                retry_count += 1
                if retry_count > 5:
                    print("Max retries reached for rate limiting. Moving on.")
                    break
                continue
            
            if response.status_code != 200:
                print(f"Error fetching data: {response.status_code}")
                print(response.text)
                retry_count += 1
                if retry_count > 3:
                    print("Max retries reached. Moving on.")
                    break
                time.sleep(5)  # Wait before retrying
                continue
            
            data = response.json()
            
            if not data:  # No more data to fetch
                print("No more data found.")
                break
            
            all_data.extend(data)
            print(f"Fetched page {page} with {len(data)} tickets. Total so far: {len(all_data)}")
            
            # If fewer results than expected, we've reached the last page
            expected_results = per_page
            if len(data) < expected_results:
                print("Reached last page (fewer results than expected).")
                break
            
            # Check Link header for next page - more reliable than counting
            link_header = response.headers.get('Link', '')
            if 'rel="next"' not in link_header:
                print("Reached last page (no next page in Link header).")
                break
            
            page += 1
            retry_count = 0  # Reset retry counter on successful request
            
        except requests.exceptions.RequestException as e:
            print(f"Request exception: {e}")
            retry_count += 1
            if retry_count > 3:
                print("Max retries reached. Moving on.")
                break
            time.sleep(5)  # Wait before retrying
    
    return all_data

def get_ticket_fields():
    """
    Get custom fields from Freshdesk
    """
    url = f"https://{FRESHDESK_DOMAIN}/api/v2/ticket_fields"
    return get_all_pages(url)

def get_open_tickets():
    """
    Get ALL tickets that are NOT in closed status (status 5),
    regardless of when they were created or last updated.
    Including requester information to get contact email.
    """
    url = f"https://{FRESHDESK_DOMAIN}/api/v2/tickets"
    
    # Use a very old date to get all tickets - effectively no date filtering
    # This will ensure we get ALL open tickets regardless of creation/update date
    very_old_date = "2000-01-01T00:00:00Z"  # January 1, 2000
    
    params = {
        "updated_since": very_old_date,  # This will get all tickets
        "include": "requester,stats,company",  # Include requester to get email
        "order_by": "updated_at",
        "order_type": "desc"
    }
    
    print(f"Fetching ALL tickets updated since {very_old_date}...")
    all_tickets = get_all_pages(url, params)
    print(f"Total tickets fetched from Freshdesk: {len(all_tickets)}")
    
    # Filter for ANY ticket that's not closed (status 5)
    open_tickets = [ticket for ticket in all_tickets if ticket.get('status') != 5]
    
    print(f"Found {len(open_tickets)} open tickets (non-closed status)")
    return open_tickets

def get_closed_tickets_since_2024():
    """
    Get all tickets that were closed since January 1, 2024
    Including requester information to get contact email.
    """
    url = f"https://{FRESHDESK_DOMAIN}/api/v2/tickets"
    
    # January 1, 2024 in ISO format
    jan_1_2024 = "2024-01-01T00:00:00Z"
    
    params = {
        "updated_since": jan_1_2024,
        "include": "requester,stats,company",  # Include requester to get email
        "order_by": "updated_at",
        "order_type": "desc"
    }
    
    print(f"Fetching tickets updated since January 1, 2024...")
    all_tickets = get_all_pages(url, params)
    print(f"Total tickets fetched from Freshdesk since 2024: {len(all_tickets)}")
    
    # Filter for closed tickets (status 5)
    closed_tickets = [ticket for ticket in all_tickets if ticket.get('status') == 5]
    
    print(f"Found {len(closed_tickets)} closed tickets since January 1, 2024")
    return closed_tickets

def get_ticket_details(ticket_id):
    """
    Get detailed information for a specific ticket
    """
    url = f"https://{FRESHDESK_DOMAIN}/api/v2/tickets/{ticket_id}"
    
    try:
        response = requests.get(
            url, 
            auth=(API_KEY, "X"), 
            headers=HEADERS,
            params={"include": "requester,stats,company"},
            timeout=30
        )
        
        if response.status_code == 200:
            return response.json()
        else:
            print(f"Error fetching ticket {ticket_id}: {response.status_code}")
            if response.status_code == 400:
                print(response.text)
            return None
    except Exception as e:
        print(f"Exception fetching ticket {ticket_id}: {e}")
        return None

def format_date(date_value, format_type="default"):
    """
    Format date based on the specified format type
    - default: MM/DD/YYYY HH:MM (e.g., 7/10/2024 12:19)
    - etc_date: DD Mon, YYYY (e.g., 10 Jan, 2025)
    """
    if not date_value:
        return ""
    
    try:
        # Convert Unix timestamp to datetime object
        if isinstance(date_value, (int, float)):
            dt = datetime.fromtimestamp(date_value)
        else:
            # If it's already a string, parse it
            dt = datetime.fromisoformat(date_value.replace("Z", "+00:00"))
        
        # Format based on the type
        if format_type == "etc_date":
            # Format for ETC Date: 10 Jan, 2025
            return dt.strftime("%d %b, %Y")
        else:
            # Default format: 7/10/2024 12:19
            month = dt.month
            day = dt.day
            year = dt.year
            hour = dt.hour
            minute = dt.minute
            return f"{month}/{day}/{year} {hour}:{minute:02d}"
            
    except Exception as e:
        print(f"Error formatting date {date_value}: {e}")
        # Keep as is if there's an error
        return date_value

def fill_empty_etc_dates(df, etc_column_name="ETC Date"):
    """
    No longer fills empty ETC Date cells - just ensures the column exists
    """
    if etc_column_name in df.columns:
        # Count empty values for reporting
        mask = df[etc_column_name].isna() | (df[etc_column_name] == "") | (df[etc_column_name] == "None")
        empty_count = mask.sum()
        print(f"Found {empty_count} empty {etc_column_name} values - leaving them blank as requested")
    
    return df

def should_remove_ticket(subject, substrings_to_remove):
    """
    Check if the ticket subject contains any of the specified substrings to be removed
    Returns True if the ticket should be removed
    """
    if not subject:
        return False
        
    # Convert subject to string if it's not already
    if not isinstance(subject, str):
        subject = str(subject)
        
    # Check if subject contains any of the substrings to remove
    return any(substring in subject for substring in substrings_to_remove)

def process_tickets(tickets, custom_fields, groups_map, agents_map, is_open=True):
    """
    Process ticket data into a format matching the required CSV structure
    
    Parameters:
    - tickets: List of ticket data from Freshdesk API
    - custom_fields: List of custom field definitions
    - groups_map: Dictionary mapping group IDs to names
    - agents_map: Dictionary mapping agent IDs to names
    - is_open: Boolean indicating if these are open tickets (affects field ordering)
    """
    processed_data = []
    
    # Define status mapping for ticket status codes to text
    status_map = {
        1: "New",
        2: "Open",
        3: "Pending",
        4: "Resolved",
        5: "Closed",
        6: "Waiting on Customer",
        7: "Waiting on Third Party", 
        8: "On Hold",
        9: "Pending Meeting",
        11: "Contract Hold",
        12: "Canceled",
        13: "Unresponsive",
        14: "Completed",
        15: "Future"
    }
    
    priority_map = {
        1: "Low",
        2: "Medium",
        3: "High",
        4: "Urgent"
    }
    
    print(f"Processing {len(tickets)} tickets...")
    
    # Look for field mappings in the first few tickets' custom fields
    field_keys = set()
    etc_field_name = None
    hours_estimate_field_name = None
    hours_remaining_field_name = None
    
    for i, ticket in enumerate(tickets[:5]):
        if i == 0:  # First ticket - print full details
            print("\nExample ticket structure:")
            if 'id' in ticket:
                print(f"Ticket ID: {ticket['id']}")
            if 'group_id' in ticket:
                print(f"Group ID: {ticket['group_id']} -> Name: {groups_map.get(ticket['group_id'], 'Unknown')}")
            if 'responder_id' in ticket:
                print(f"Responder ID: {ticket['responder_id']} -> Name: {agents_map.get(ticket['responder_id'], 'Unknown')}")
            if 'custom_fields' in ticket:
                print("Custom fields:")
                for key, value in ticket['custom_fields'].items():
                    print(f"  {key}: {value}")
                    field_keys.add(key)
                    
                    # Try to identify our target fields using more pattern matching
                    if 'etc' in key.lower() and not etc_field_name:
                        etc_field_name = key
                        print(f"  Identified ETC Date field as: {key}")
                    
                    if ('hour' in key.lower() and 'estimate' in key.lower() and 'remain' not in key.lower()) and not hours_estimate_field_name:
                        hours_estimate_field_name = key
                        print(f"  Identified Hours Estimate field as: {key}")
                    
                    # Improved detection for hours remaining field - UPDATED to include cf_actual_hours
                    if any(pattern in key.lower() for pattern in ['remain', 'left', 'est_hr_rem', 'actual_hours']) and not hours_remaining_field_name:
                        hours_remaining_field_name = key
                        print(f"  Identified Hours Remaining field as: {key}")
                        
            if 'requester' in ticket:
                print("Requester info:")
                for key, value in ticket['requester'].items():
                    print(f"  {key}: {value}")
    
    # If we couldn't identify fields automatically, use common field names
    if not etc_field_name:
        # Try several common field name patterns
        etc_field_name = next((k for k in field_keys if any(pattern in k.lower() for pattern in ['etc', 'date', 'etc_date'])), 'cf_etc')
        print(f"Using ETC Date field name: {etc_field_name}")
    
    if not hours_estimate_field_name:
        # Try several common field name patterns
        hours_estimate_field_name = next((k for k in field_keys if any(pattern in k.lower() for pattern in ['hour', 'estimate', 'hours_est'])), 'cf_hours_estimate')
        print(f"Using Hours Estimate field name: {hours_estimate_field_name}")
    
    if not hours_remaining_field_name:
        # Try several common field name patterns, checking each field key
        for potential_name in ['cf_actual_hours', 'cf_estimated_hours_remaining', 'cf_est_hr_rem', 'cf_hours_remaining', 'cf_remaining']:
            if potential_name in field_keys:
                hours_remaining_field_name = potential_name
                print(f"Found Hours Remaining field: {potential_name}")
                break
        
        # If still not found, try a more flexible approach
        if not hours_remaining_field_name:
            # Look for any field with 'remain' or 'actual' in the name
            remaining_fields = [k for k in field_keys if any(pattern in k.lower() for pattern in ['remain', 'actual'])]
            if remaining_fields:
                hours_remaining_field_name = remaining_fields[0]
                print(f"Using remaining field: {hours_remaining_field_name}")
            else:
                # Default to cf_actual_hours if present in field_keys
                if 'cf_actual_hours' in field_keys:
                    hours_remaining_field_name = 'cf_actual_hours'
                    print(f"Using Hours Remaining field: cf_actual_hours")
                else:
                    # Default fallback
                    hours_remaining_field_name = 'cf_actual_hours'
                    print(f"Using default Hours Remaining field name: {hours_remaining_field_name}")
                    print("WARNING: This field might not exist in your Freshdesk instance.")
                    print("Check your Freshdesk custom fields and update the script if needed.")
    
    # Find possible matches for our target fields
    print("\nPossible custom field mappings:")
    etc_matches = [k for k in field_keys if 'etc' in k.lower()]
    hours_matches = [k for k in field_keys if 'hour' in k.lower() or 'estimate' in k.lower()]
    remaining_matches = [k for k in field_keys if 'remain' in k.lower() or 'actual' in k.lower()]
    
    print(f"ETC Date possible fields: {etc_matches}")
    print(f"Hours Estimate possible fields: {hours_matches}")
    print(f"Estimated Hours Remaining possible fields: {remaining_matches}")
    
    for i, ticket in enumerate(tickets):
        if i % 50 == 0 and i > 0:
            print(f"Processed {i}/{len(tickets)} tickets...")
            
        # Make a deep copy of the ticket to avoid modifying the original
        ticket_copy = ticket.copy()
        
        # Get custom fields
        custom_fields_data = ticket_copy.get('custom_fields', {}) or {}
        
        # Map status and priority to their names
        status_code = ticket_copy.get("status", 0)
        status = status_map.get(status_code, f"Status {status_code}")
        
        priority_code = ticket_copy.get("priority", 0)
        priority = priority_map.get(priority_code, f"Priority {priority_code}")
        
        # Get Group name from group_id using the mapping
        group_id = ticket_copy.get("group_id")
        group_name = groups_map.get(group_id, "") if group_id else ""
        
        # Get Agent name from responder_id using the mapping
        responder_id = ticket_copy.get("responder_id")
        agent_name = agents_map.get(responder_id, "") if responder_id else ""
        
        # Extract requester info safely
        requester = ticket_copy.get("requester", {}) or {}
        if not isinstance(requester, dict):
            requester = {}
            
        # Extract company info safely
        company = ticket_copy.get("company", {}) or {}
        if not isinstance(company, dict):
            company = {}
        
        # Get custom field values directly from the identified field names
        etc_date = custom_fields_data.get(etc_field_name, "")
        hours_estimate = custom_fields_data.get(hours_estimate_field_name, "")
        hours_remaining = custom_fields_data.get(hours_remaining_field_name, "")
        
        # Format ETC Date specially - convert to DD Mon, YYYY format if it's a date
        if etc_date:
            try:
                # Try to parse it as a date if it's not already in the right format
                if not (isinstance(etc_date, str) and "," in etc_date and len(etc_date.split()) == 3):
                    # Try different parsing approaches
                    try:
                        # Try parsing as ISO format
                        dt = datetime.fromisoformat(etc_date.replace("Z", "+00:00"))
                        etc_date = dt.strftime("%d %b, %Y")
                    except:
                        try:
                            # Try parsing as timestamp
                            dt = datetime.fromtimestamp(float(etc_date))
                            etc_date = dt.strftime("%d %b, %Y") 
                        except:
                            # If all parsing fails, keep as is
                            pass
            except:
                # If any error occurs, keep the original value
                pass
        
        # Get the contact email from the requester object
        contact_email = requester.get("email", "")
        
        # Common fields for both open and closed tickets
        row = {
            "Ticket ID": ticket_copy.get("id"),
            "Subject": ticket_copy.get("subject", ""),
            "Status": status,
            "Priority": priority,
            "Type": ticket_copy.get("type", ""),
            "Agent": agent_name,  # Use name from mapping
            "Group": group_name,  # Use name from mapping
            "Created time": format_date(ticket_copy.get("created_at", "")),
            "Resolved time": format_date(ticket_copy.get("stats", {}).get("resolved_at", "")),
            "Closed time": format_date(ticket_copy.get("stats", {}).get("closed_at", "")),
        }
        
        # For open tickets, add Last update time between Closed time and Tags
        if is_open:
            row["Last update time"] = format_date(ticket_copy.get("updated_at", ""))
        
        # Continue with the rest of the fields
        row.update({
            "Tags": ",".join(ticket_copy.get("tags", [])) if ticket_copy.get("tags") else "",
            "ETC Date": etc_date,  # Use our specially formatted etc_date
            "Hours Estimate": hours_estimate,
            "Estimated Hours Remaining": hours_remaining,
            "Full name": requester.get("name", ""),
            "Contact ID": contact_email,  # Use email instead of the contact ID
            "Company Name": company.get("name", ""),
            "Company ID": ticket_copy.get("company_id", ""),
            "Ticket Count": 1
        })
        
        # Add Last update time at the end for closed tickets (will be removed later)
        if not is_open:
            row["Last update time"] = format_date(ticket_copy.get("updated_at", ""))
        
        processed_data.append(row)
    
    print(f"Finished processing {len(processed_data)} tickets")
    return processed_data

def save_open_tickets(data, filepath):
    """
    Save processed open tickets data to CSV file
    """
    # Create directory if it doesn't exist
    os.makedirs(os.path.dirname(filepath), exist_ok=True)
    
    # If data is empty, create a minimal dataframe with required columns
    if not data:
        print("Warning: No open tickets data to save")
        columns = ["Ticket ID", "Subject", "Status", "Priority", "Type", "Agent", "Group", 
                  "Created time", "Resolved time", "Closed time", "Last update time",
                  "Tags", "ETC Date", "Hours Estimate", "Estimated Hours Remaining",
                  "Full name", "Contact ID", "Company Name", "Company ID", "Ticket Count"]
        df = pd.DataFrame(columns=columns)
    else:
        # Convert to DataFrame
        df = pd.DataFrame(data)
        
        # Debug: Print DataFrame info to check if Hours Remaining is present
        print("\nDataFrame info before saving:")
        print(df.info())
        print("\nFirst few rows of Hours Estimate and Estimated Hours Remaining:")
        if "Hours Estimate" in df.columns and "Estimated Hours Remaining" in df.columns:
            print(df[["Ticket ID", "Hours Estimate", "Estimated Hours Remaining"]].head(10))
        
        # Clean data
        # Strip whitespace from string columns
        df = df.apply(lambda x: x.str.strip() if x.dtype == "object" and pd.notna(x).all() else x)
        
        # Better way to filter automatic replies: remove tickets with empty Group AND Agent fields
        print(f"Total tickets before filtering: {len(df)}")
        df = df[(df['Group'].notna() & df['Group'] != '') | (df['Agent'].notna() & df['Agent'] != '')]
        print(f"Tickets after filtering out automatic replies: {len(df)}")
        
        # Fill empty ETC Date values
        df = fill_empty_etc_dates(df, "ETC Date")
        
        # Convert numeric columns
        for col in ["Hours Estimate", "Estimated Hours Remaining"]:
            if col in df.columns:
                # First, check for non-numeric content
                print(f"\nNon-numeric content in {col}:")
                non_numeric = df[~pd.to_numeric(df[col], errors='coerce').notna() & df[col].notna() & (df[col] != "")]
                if not non_numeric.empty:
                    print(non_numeric[["Ticket ID", col]].head())
                
                # Convert to numeric, handling empty strings properly
                # First, identify which values are empty strings
                mask_empty = (df[col] == "")
                # Convert all values to numeric, which will turn strings to NaN
                df[col] = pd.to_numeric(df[col], errors='coerce')
                # Now set empty strings to NaN explicitly (which is the proper way to handle missing values in numeric columns)
                # This avoids the FutureWarning
        
        # Ensure Ticket Count is set to 1
        df["Ticket Count"] = 1
    
    # Check if file is currently open by another process
    try:
        # Save to CSV with error handling
        df.to_csv(filepath, index=False)
        print(f"Saved {len(df)} open tickets to {filepath}")
    except PermissionError:
        # If file is in use, save to a temporary file
        temp_path = filepath + ".temp"
        df.to_csv(temp_path, index=False)
        print(f"File {filepath} is in use. Saved to {temp_path} instead.")

def save_closed_tickets(data, filepath):
    """
    Save processed closed tickets data to CSV file
    """
    # Define substrings to remove from ticket subjects
    substrings_to_remove = ["Automatic reply:", "automatic reply:", "Re:", "RE:", "FW:"]
    
    # Create directory if it doesn't exist
    os.makedirs(os.path.dirname(filepath), exist_ok=True)
    
    # If data is empty, create a minimal dataframe with required columns
    if not data:
        print("Warning: No closed tickets data to save")
        columns = ["Ticket ID", "Subject", "Status", "Priority", "Type", "Agent", "Group", 
                  "Created time", "Resolved time", "Closed time", 
                  "Tags", "ETC Date", "Hours Estimate", "Estimated Hours Remaining",
                  "Full name", "Contact ID", "Company Name", "Company ID", "Ticket Count"]
        new_df = pd.DataFrame(columns=columns)
    else:
        # Convert to DataFrame
        new_df = pd.DataFrame(data)
        
        # Debug: Print column names to check for unexpected columns
        print("\nClosed tickets DataFrame columns before cleaning:")
        for col in new_df.columns:
            print(f"  {col!r}")  # Use repr to show any whitespace or special characters
        
        # Remove Last update time column if it exists - make sure to catch all variations
        for col in new_df.columns:
            if "last update time" in col.lower() or "last_update_time" in col.lower():
                print(f"Removing column: {col}")
                new_df = new_df.drop(columns=[col])
        
        # Clean data
        # Strip whitespace from string columns, skipping columns that might have NaN values
        new_df = new_df.apply(lambda x: x.str.strip() if x.dtype == "object" and pd.notna(x).all() else x)
        
        # STRICT automatic reply filtering: remove tickets with BOTH empty Group AND empty Agent
        print(f"Total closed tickets before filtering: {len(new_df)}")
        
        # Check for tickets with both empty Agent and empty Group (these are likely automatic replies)
        print("Looking for automatic replies (both Agent and Group empty)...")
        empty_group_mask = new_df['Group'].isna() | (new_df['Group'] == '')
        empty_agent_mask = new_df['Agent'].isna() | (new_df['Agent'] == '')
        auto_reply_mask = empty_group_mask & empty_agent_mask
        
        if auto_reply_mask.any():
            auto_replies = new_df[auto_reply_mask]
            print(f"Found {len(auto_replies)} automatic reply tickets to remove (empty Agent & Group):")
            print(auto_replies[["Ticket ID", "Subject"]].head())
            
            # Remove the automatic replies
            new_df = new_df[~auto_reply_mask]
            
        # Filter out tickets with specific substrings in the subject
        print("Filtering out tickets with specific substrings in subject...")
        subject_filter_mask = new_df['Subject'].apply(lambda x: should_remove_ticket(x, substrings_to_remove))
        
        if subject_filter_mask.any():
            filtered_by_subject = new_df[subject_filter_mask]
            print(f"Found {len(filtered_by_subject)} tickets to remove based on subject line:")
            print(filtered_by_subject[["Ticket ID", "Subject"]].head())
            
            # Remove these tickets
            new_df = new_df[~subject_filter_mask]
            
        print(f"Closed tickets after all filtering: {len(new_df)}")
        
        # Fill empty ETC Date values
        new_df = fill_empty_etc_dates(new_df, "ETC Date")
        
        # Convert numeric columns
        for col in ["Hours Estimate", "Estimated Hours Remaining"]:
            if col in new_df.columns:
                # First, check for non-numeric content
                print(f"\nNon-numeric content in {col} (closed tickets):")
                non_numeric = new_df[~pd.to_numeric(new_df[col], errors='coerce').notna() & new_df[col].notna() & (new_df[col] != "")]
                if not non_numeric.empty:
                    print(non_numeric[["Ticket ID", col]].head())
                
                # Convert to numeric, handling empty strings properly
                # First, identify which values are empty strings
                mask_empty = (new_df[col] == "")
                # Convert all values to numeric, which will turn strings to NaN
                new_df[col] = pd.to_numeric(new_df[col], errors='coerce')
                # Now empty strings are already NaN, which is the proper way in pandas
        
        # Ensure Ticket Count is set to 1
        new_df["Ticket Count"] = 1
    
    # For closed tickets, we're doing a complete replacement
    # No need to merge with existing data since we're pulling all closed tickets since 2024
    # Just log if we're overwriting an existing file
    if os.path.exists(filepath):
        print(f"Existing closed tickets file found at {filepath}")
        print("Will completely replace with new data (not merging with existing)")
        
    # If new_df is empty (no closed tickets found), create an empty DataFrame with the correct columns
    if new_df.empty:
        print("No closed tickets found, creating empty DataFrame with correct columns")
        columns = ["Ticket ID", "Subject", "Status", "Priority", "Type", "Agent", "Group", 
                  "Created time", "Resolved time", "Closed time", 
                  "Tags", "ETC Date", "Hours Estimate", "Estimated Hours Remaining",
                  "Full name", "Contact ID", "Company Name", "Company ID", "Ticket Count"]
        new_df = pd.DataFrame(columns=columns)
    
    # Double-check that Last update time is absolutely gone
    for col in new_df.columns:
        if "last update time" in col.lower() or "last_update_time" in col.lower():
            print(f"WARNING: Last update time column still exists: {col}. Removing it again.")
            new_df = new_df.drop(columns=[col])
    
    # Debug: final column list before saving
    print("\nFinal columns in closed tickets CSV:")
    for col in new_df.columns:
        print(f"  {col}")
    
    try:
        # Save to CSV with error handling
        new_df.to_csv(filepath, index=False)
        print(f"Saved {len(new_df)} closed tickets to {filepath}")
    except PermissionError:
        # If file is in use, save to a temporary file
        temp_path = filepath + ".temp"
        new_df.to_csv(temp_path, index=False)
        print(f"File {filepath} is in use. Saved to {temp_path} instead.")

def main():
    """
    Main function to fetch and process Freshdesk tickets
    """
    print("Fetching reference data...")
    groups_map = fetch_groups(FRESHDESK_DOMAIN, API_KEY)
    agents_map = fetch_agents(FRESHDESK_DOMAIN, API_KEY)
    
    # Get custom fields
    print("Fetching custom fields...")
    custom_fields = get_ticket_fields()
    custom_field_list = [field for field in custom_fields if field.get("type") in ["custom_text", "custom_date", "custom_dropdown", "custom_decimal"]]
    
    # Print custom field information to help debugging
    print("\nCustom field information:")
    for field in custom_field_list:
        print(f"ID: {field.get('id')}, Name: {field.get('name')}, Label: {field.get('label')}")
    
    print("Fetching open tickets...")
    open_tickets = get_open_tickets()
    print(f"Found {len(open_tickets)} open tickets")
    
    print("Fetching closed tickets since 2024...")
    closed_tickets = get_closed_tickets_since_2024()
    print(f"Found {len(closed_tickets)} closed tickets")
    
    if open_tickets:
        print("Processing open tickets...")
        processed_open_tickets = process_tickets(open_tickets, custom_field_list, groups_map, agents_map, is_open=True)
    else:
        processed_open_tickets = []
    
    if closed_tickets:
        print("Processing closed tickets...")
        processed_closed_tickets = process_tickets(closed_tickets, custom_field_list, groups_map, agents_map, is_open=False)
    else:
        processed_closed_tickets = []
    
    print("Saving to CSV files...")
    save_open_tickets(processed_open_tickets, OPEN_TICKETS_PATH)
    save_closed_tickets(processed_closed_tickets, CLOSED_TICKETS_PATH)
    
    print("Finished!")

if __name__ == "__main__":
    main()
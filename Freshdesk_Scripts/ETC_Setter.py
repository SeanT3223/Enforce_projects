#!/usr/bin/env python3
"""
Freshdesk ETC Date Calculator

This script automatically calculates "Estimated Time to Complete" (ETC) dates 
for Freshdesk tickets based on ticket type and business days from creation date.

Features:
- Connects to database to load ticket type -> business days mappings
- Fetches open tickets from Freshdesk API
- Calculates ETC based on creation date + business days
- UPDATES tickets by default (use --no-update for calculation only)
- ONLY PROCESSES TICKETS IN VIP OR MAS GROUPS (skips all other groups)
- CACHE MODE: Only updates new tickets, preserves manual manager changes
- SKIPS closed/resolved tickets
- Provides detailed logging and statistics
- Can discover custom field names automatically

Usage:
    # Initial full update (sets ETC for all VIP/MAS group tickets)
    python ETC_setter.py                    # Calculate AND UPDATE ETC for all VIP/MAS tickets
    
    # After initial run, use cache mode for ongoing updates
    python ETC_setter.py --cache-mode       # Only update NEW VIP/MAS tickets (preserves manual changes)
    
    # Other useful commands
    python ETC_setter.py --list-fields      # Find correct custom field names
    python ETC_setter.py --list-groups      # Show all groups and find allowed group IDs
    python ETC_setter.py --no-update        # Calculate ETC for VIP/MAS tickets (no updates)
    python ETC_setter.py --test 12345       # Test calculation AND update for specific ticket
    python ETC_setter.py --test 12345 --cache-mode # Test with cache mode
    python ETC_setter.py --clear-cache      # Clear cache (for fresh starts)
    python ETC_setter.py --test-db          # Test database connection
    python ETC_setter.py --debug-fields 12345 # Show all fields on a ticket

WORKFLOW:
1. Run initial full update: python ETC_setter.py
2. For ongoing updates: python ETC_setter.py --cache-mode
3. To start fresh: python ETC_setter.py --clear-cache

ALLOWED GROUP FILTERING:
- Script only processes tickets assigned to 'VIP' or 'MAS' groups
- All other tickets are automatically skipped
- This ensures the script only affects priority customer tickets

CACHE MODE BENEFITS:
- Managers can manually adjust ETC dates after initial run
- Subsequent runs with --cache-mode will only update NEW VIP/MAS tickets
- Manual changes are preserved and not overwritten
"""

import requests
import mysql.connector
import argparse
import time
import os
import json
import numpy as np
from datetime import datetime, timedelta

# Configuration
LOG_FILE = 'logs/ETC_setter.log'
CACHE_FILE = 'logs/processed_tickets_cache.json'
DATABASE_NAME = 'Enforce_Analytics'  # Updated to use Enforce_Analytics database
TICKET_LIFE_TABLE = 'Ticket_Lifespan_Summary'  # Updated to use calculated averages from analytics

# ETC FIELD CONFIGURATION - CORRECT FIELD NAME FOUND!
# Based on debug analysis, the correct field name is cf_etc
ETC_FIELD_NAME = 'cf_etc'  # CORRECT FIELD NAME FOR ETC DATE

# ALLOWED GROUPS CONFIGURATION
ALLOWED_GROUPS = ['VIP', 'MAS']  # Only process tickets from these groups

# Database connection settings from excel_upload_functions.py
DB_HOST = 'YOUR_DB_HOST'
DB_USER = 'YOUR_DB_USER'
DB_PASSWORD = 'YOUR_DB_PASSWORD'

def log_message(message, print_to_console=True):
    """Log a message to file and optionally print to console"""
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    log_entry = f"{timestamp} - {message}"
    
    os.makedirs('logs', exist_ok=True)
    with open(LOG_FILE, 'a', encoding='utf-8') as log_file:
        log_file.write(log_entry + "\n")
    
    if print_to_console:
        print(message)

def load_ticket_cache():
    """
    Load the cache of previously processed tickets
    Returns a dictionary with ticket_id as key and processing info as value
    """
    try:
        if os.path.exists(CACHE_FILE):
            with open(CACHE_FILE, 'r', encoding='utf-8') as f:
                cache = json.load(f)
                log_message(f"Loaded cache with {len(cache)} previously processed tickets", print_to_console=False)
                return cache
        else:
            log_message("No cache file found - will create new cache", print_to_console=False)
            return {}
    except Exception as e:
        log_message(f"Error loading cache file: {e}")
        return {}

def save_ticket_cache(cache):
    """
    Save the ticket cache to file
    """
    try:
        os.makedirs('logs', exist_ok=True)
        with open(CACHE_FILE, 'w', encoding='utf-8') as f:
            json.dump(cache, f, indent=2)
        log_message(f"Saved cache with {len(cache)} processed tickets", print_to_console=False)
    except Exception as e:
        log_message(f"Error saving cache file: {e}")

def add_ticket_to_cache(cache, ticket_id, etc_date, ticket_type):
    """
    Add a ticket to the cache with processing information
    """
    cache[str(ticket_id)] = {
        'processed_date': datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
        'etc_date_set': etc_date,
        'ticket_type': ticket_type
    }

def is_ticket_in_cache(cache, ticket_id):
    """
    Check if a ticket has been processed before
    """
    return str(ticket_id) in cache

def clear_ticket_cache():
    """
    Clear the entire ticket cache (for fresh starts)
    """
    try:
        if os.path.exists(CACHE_FILE):
            os.remove(CACHE_FILE)
            log_message("Cache file cleared successfully")
            return True
        else:
            log_message("No cache file to clear")
            return True
    except Exception as e:
        log_message(f"Error clearing cache file: {e}")
        return False

def get_all_groups(domain, api_key):
    """
    Get all groups from Freshdesk and return a dictionary mapping group_id to group_name
    """
    try:
        url = f"https://{domain}/api/v2/groups"
        response = requests.get(
            url,
            auth=(api_key, 'X'),
            headers={'Accept': 'application/json'},
            timeout=30
        )
        
        if response.status_code == 200:
            groups = response.json()
            group_dict = {}
            
            log_message("Group ID to Name Mapping:")
            for group in groups:
                group_id = group.get('id')
                group_name = group.get('name', 'Unknown')
                if group_id:
                    group_dict[group_id] = group_name
                    log_message(f"  ID {group_id} -> '{group_name}'")
            
            log_message(f"Loaded {len(group_dict)} groups from Freshdesk")
            return group_dict
        else:
            log_message(f"Error fetching groups: {response.status_code} - {response.text}")
            return {}
            
    except requests.exceptions.RequestException as e:
        log_message(f"Request error fetching groups: {e}")
        return {}

def is_allowed_ticket(ticket, groups_dict):
    """
    Check if a ticket belongs to one of the allowed groups (VIP or MAS)
    """
    group_id = ticket.get('group_id')
    if group_id is None:
        return False, "No group assigned"
    
    group_name = groups_dict.get(group_id, f"Unknown Group (ID: {group_id})")
    is_allowed = group_name in ALLOWED_GROUPS
    
    return is_allowed, group_name

def get_database_connection():
    """
    Get database connection using the same credentials as excel_upload_functions.py
    """
    global DATABASE_NAME  # Move global declaration to top
    
    try:
        log_message(f"Attempting to connect to database '{DATABASE_NAME}' on {DB_HOST}")
        connection = mysql.connector.connect(
            host=DB_HOST,
            database=DATABASE_NAME,
            user=DB_USER,
            password=DB_PASSWORD,
            charset='utf8mb4',
            use_unicode=True,
            autocommit=True,
            connection_timeout=10,
            buffered=True,
            ssl_disabled=False
        )
        log_message(f"Successfully connected to database: {DATABASE_NAME}")
        return connection
    except mysql.connector.Error as e:
        log_message(f"Failed to connect to database '{DATABASE_NAME}': {e}")
        
        # Try the Enforce_Analytics database as fallback
        try:
            log_message("Trying fallback database 'Enforce_Analytics'...")
            connection = mysql.connector.connect(
                host=DB_HOST,
                database='Enforce_Analytics',
                user=DB_USER,
                password=DB_PASSWORD,
                charset='utf8mb4',
                use_unicode=True,
                autocommit=True,
                connection_timeout=10,
                buffered=True,
                ssl_disabled=False
            )
            log_message("Successfully connected to fallback database: Enforce_Analytics")
            # Update the global DATABASE_NAME for this session
            DATABASE_NAME = 'Enforce_Analytics'
            return connection
        except mysql.connector.Error as e2:
            log_message(f"Fallback connection also failed: {e2}")
            return None

def test_database_connection():
    """
    Test database connection and provide diagnostic information
    """
    global DATABASE_NAME  # Move global declaration to top
    
    log_message("=== Database Connection Diagnostics ===")
    log_message(f"Target host: {DB_HOST}")
    log_message(f"Target user: {DB_USER}")
    log_message(f"Target database: {DATABASE_NAME}")
    
    connection = get_database_connection()
    if connection:
        try:
            cursor = connection.cursor()
            
            # Show current database
            cursor.execute("SELECT DATABASE()")
            current_db = cursor.fetchone()[0]
            log_message(f"Connected to database: {current_db}")
            
            # Show all databases
            cursor.execute("SHOW DATABASES")
            databases = cursor.fetchall()
            log_message("Available databases:")
            for db in databases:
                log_message(f"  - {db[0]}")
            
            # Check both possible databases for the Ticket_Life table
            databases_to_check = ['Freshdesk_Kantata_Integrations', 'Enforce_Analytics']
            
            for db_name in databases_to_check:
                try:
                    cursor.execute(f"USE {db_name}")
                    cursor.execute("SHOW TABLES")
                    tables = cursor.fetchall()
                    table_names = [table[0] for table in tables]
                    
                    log_message(f"Tables in {db_name}:")
                    for table in table_names:
                        log_message(f"  - {table}")
                    
                    if TICKET_LIFE_TABLE in table_names:
                        log_message(f"SUCCESS: Found '{TICKET_LIFE_TABLE}' table in {db_name}!")
                        
                        # Check table contents
                        cursor.execute(f"SELECT COUNT(*) FROM {TICKET_LIFE_TABLE}")
                        count = cursor.fetchone()[0]
                        log_message(f"Table contains {count} rows")

                        # Show sample data - use correct column names for Ticket_Lifespan_Summary
                        if TICKET_LIFE_TABLE == 'Ticket_Lifespan_Summary':
                            cursor.execute(f"SELECT Type, ROUND(Average_Business_Days) as Avg_Days FROM {TICKET_LIFE_TABLE} LIMIT 5")
                        else:
                            cursor.execute(f"SELECT Type, Ticket_life_days FROM {TICKET_LIFE_TABLE} LIMIT 5")
                        sample_rows = cursor.fetchall()
                        log_message("Sample data:")
                        for row in sample_rows:
                            log_message(f"  - {row[0]}: {row[1]} days")
                        
                        # Update global DATABASE_NAME if we found it in a different database
                        if db_name != DATABASE_NAME:
                            DATABASE_NAME = db_name
                            log_message(f"Updated target database to: {DATABASE_NAME}")
                        
                        cursor.close()
                        connection.close()
                        return True
                        
                except mysql.connector.Error as e:
                    log_message(f"Error checking database {db_name}: {e}")
                    continue
            
            log_message(f"Table '{TICKET_LIFE_TABLE}' not found in any database")
            cursor.close()
            connection.close()
            
        except Exception as e:
            log_message(f"Error during database inspection: {e}")
        
    return False

def load_ticket_life_mappings():
    """
    Load ticket type to business days mappings from Ticket_Lifespan_Summary table
    Uses ACTUAL AVERAGE business days calculated from 17,213 closed tickets (2017-2025)
    This provides data-driven ETCs based on real team performance, not estimates
    """
    mappings = {}

    try:
        connection = get_database_connection()
        if not connection:
            log_message("ERROR: Could not connect to database!")
            return {}

        cursor = connection.cursor()

        # Use the Enforce_Analytics database
        cursor.execute(f"USE {DATABASE_NAME}")

        # Query the Ticket_Lifespan_Summary table for calculated averages
        # Using rounded average business days from actual closed ticket data
        query = """
        SELECT Type, ROUND(Average_Business_Days) as Avg_Days
        FROM Ticket_Lifespan_Summary
        WHERE Type IS NOT NULL
        """
        cursor.execute(query)

        rows = cursor.fetchall()

        for row in rows:
            ticket_type = row[0].strip() if row[0] else ''
            days = int(row[1]) if row[1] else 0
            if ticket_type and days > 0:
                mappings[ticket_type] = days

        cursor.close()
        connection.close()

        log_message(f"Loaded {len(mappings)} ticket type mappings from database '{DATABASE_NAME}.{TICKET_LIFE_TABLE}':")
        log_message("Using calculated averages from 17,213 closed tickets (2017-2025):")
        for ticket_type, days in sorted(mappings.items(), key=lambda x: x[1], reverse=True):
            log_message(f"  {ticket_type}: {days} business days (based on actual historical data)")

        return mappings
        
    except mysql.connector.Error as db_error:
        log_message(f"Database error loading ticket life mappings: {db_error}")
        return {}
    except Exception as e:
        log_message(f"Error loading ticket life mappings: {e}")
        return {}

def load_company_holidays():
    """
    Load company holidays from the Company_Holidays table
    Returns a list of datetime.date objects
    """
    try:
        connection = mysql.connector.connect(
            host=DB_HOST,
            database=DATABASE_NAME,
            user=DB_USER,
            password=DB_PASSWORD
        )
        cursor = connection.cursor(dictionary=True)

        query = """
        SELECT DISTINCT holiday_date
        FROM Company_Holidays
        WHERE holiday_date IS NOT NULL
        ORDER BY holiday_date
        """
        cursor.execute(query)
        holidays = cursor.fetchall()

        # Convert to list of datetime dates
        holiday_dates = []
        for row in holidays:
            if row['holiday_date']:
                from datetime import date
                if isinstance(row['holiday_date'], datetime):
                    holiday_dates.append(row['holiday_date'].date())
                elif isinstance(row['holiday_date'], date):
                    # Already a date object
                    holiday_dates.append(row['holiday_date'])
                elif isinstance(row['holiday_date'], str):
                    try:
                        holiday_dates.append(datetime.strptime(row['holiday_date'], '%Y-%m-%d').date())
                    except ValueError:
                        pass

        cursor.close()
        connection.close()

        log_message(f"Successfully loaded {len(holiday_dates)} company holidays from database", print_to_console=False)
        return holiday_dates

    except mysql.connector.Error as e:
        log_message(f"Database error loading company holidays: {e}. Will only exclude weekends.", print_to_console=True)
        return []
    except Exception as e:
        log_message(f"Exception loading holidays: {e}. Will only exclude weekends.", print_to_console=True)
        return []

def add_business_days(start_date, business_days, holidays=None):
    """
    Add business days to a date (excluding weekends and company holidays)

    Args:
        start_date: datetime object for start date
        business_days: number of business days to add
        holidays: list of datetime.date objects representing holidays (optional)

    Returns:
        datetime object for the calculated ETC date
    """
    if holidays is None:
        holidays = []

    # Convert start_date to date for comparison
    if isinstance(start_date, datetime):
        start_date_obj = start_date.date()
    else:
        start_date_obj = start_date

    # Use numpy's busday_offset for efficient business day calculation
    try:
        # Calculate the target date excluding weekends and holidays
        target_date = np.busday_offset(start_date_obj, business_days, holidays=holidays)

        # Convert numpy datetime64 back to Python date
        target_date = np.datetime64(target_date, 'D').astype(datetime).date()

        # Return as datetime (combine with time from original start_date if available)
        if isinstance(start_date, datetime):
            return datetime.combine(target_date, start_date.time())
        else:
            return datetime.combine(target_date, datetime.min.time())

    except Exception as e:
        log_message(f"Error using numpy business day calculation: {e}. Falling back to manual calculation.", print_to_console=False)

        # Fallback to manual calculation
        current_date = start_date_obj
        days_added = 0

        while days_added < business_days:
            current_date += timedelta(days=1)
            # Monday = 0, Sunday = 6
            if current_date.weekday() < 5 and current_date not in holidays:
                days_added += 1

        # Return as datetime
        if isinstance(start_date, datetime):
            return datetime.combine(current_date, start_date.time())
        else:
            return datetime.combine(current_date, datetime.min.time())

def get_open_tickets(domain, api_key, updated_since=None):
    """
    Fetch all tickets from Freshdesk and filter for open ones
    """
    tickets = []
    page = 1
    per_page = 100
    
    while True:
        url = f"https://{domain}/api/v2/tickets"
        params = {
            'page': page,
            'per_page': per_page
        }
        
        if updated_since:
            params['updated_since'] = updated_since
        
        try:
            response = requests.get(
                url,
                params=params,
                auth=(api_key, 'X'),
                headers={'Accept': 'application/json'},
                timeout=30
            )
            
            if response.status_code == 200:
                page_tickets = response.json()
                if not page_tickets:
                    break
                
                # Filter for open tickets (status 2 = Open, 3 = Pending, 6 = Waiting on Customer, 7 = Waiting on Third Party)
                open_statuses = [2, 3, 6, 7]
                open_tickets = [ticket for ticket in page_tickets if ticket.get('status') in open_statuses]
                
                tickets.extend(open_tickets)
                log_message(f"Fetched page {page}: {len(page_tickets)} tickets, {len(open_tickets)} open", print_to_console=False)
                
                if len(page_tickets) < per_page:
                    break
                
                page += 1
            else:
                log_message(f"Error fetching tickets: {response.status_code} - {response.text}")
                break
                
        except requests.exceptions.RequestException as e:
            log_message(f"Request error fetching tickets: {e}")
            break
    
    log_message(f"Total open tickets found: {len(tickets)}")
    return tickets

def calculate_and_set_etc(ticket, type_mappings, domain, api_key, update_ticket=False, cache=None, cache_mode=False, groups_dict=None, holidays=None, force_mode=False):
    """
    Calculate and optionally set ETC date for a ticket
    If update_ticket=False, just calculates and reports the ETC without updating
    If update_ticket=True, actually updates the ticket in Freshdesk
    If cache_mode=True, only updates tickets not in cache
    If force_mode=True, overrides all existing ETC values (normally existing values are preserved)
    Only processes tickets from VIP or MAS groups
    Holidays parameter allows for accurate business day calculation excluding company holidays
    """
    if holidays is None:
        holidays = []
    ticket_id = ticket['id']
    ticket_type = ticket.get('type', 'Unknown')
    ticket_status = ticket.get('status', 0)
    current_etc = ticket.get('custom_fields', {}).get(ETC_FIELD_NAME)
    created_at = ticket.get('created_at', '')
    
    # Map status numbers to names for better logging
    status_names = {
        2: 'Open',
        3: 'Pending',
        4: 'Resolved', 
        5: 'Closed',
        6: 'Waiting on Customer',
        7: 'Waiting on Third Party'
    }
    status_name = status_names.get(ticket_status, f'Status {ticket_status}')
    
    # DEBUG: Check groups_dict parameter
    log_message(f"DEBUG calculate_and_set_etc: groups_dict type = {type(groups_dict)}, None = {groups_dict is None}", print_to_console=False)
    if groups_dict is not None:
        log_message(f"DEBUG calculate_and_set_etc: groups_dict has {len(groups_dict)} groups", print_to_console=False)
    
    # MANDATORY ALLOWED GROUP CHECK - Always check if groups are available
    if groups_dict is None:
        log_message(f"ERROR: Cannot process ticket {ticket_id} - groups_dict parameter is None")
        return False, f"ERROR|Groups parameter is None - cannot verify allowed group status"
    
    # Check if ticket is in allowed groups (MANDATORY)
    is_allowed, group_name = is_allowed_ticket(ticket, groups_dict)
    log_message(f"Processing ticket {ticket_id}: Type='{ticket_type}', Status='{status_name}', Group='{group_name}', Allowed={is_allowed}, Current ETC='{current_etc}'")
    
    if not is_allowed:
        log_message(f"REJECTING ticket {ticket_id} - not in allowed groups {ALLOWED_GROUPS} (belongs to: {group_name})")
        return False, f"NOT_ALLOWED|Not in allowed groups {ALLOWED_GROUPS} (belongs to: {group_name})"
    
    # If we get here, the ticket IS in an allowed group - proceed with processing
    log_message(f"ALLOWED TICKET CONFIRMED: {ticket_id} belongs to {group_name} group")

    # Check if ETC is already set (not null/empty) - preserve existing values UNLESS force_mode is enabled
    if current_etc and current_etc.strip() and not force_mode:
        log_message(f"Skipping ticket {ticket_id} - ETC already set to '{current_etc}' (preserving existing value)")
        return False, "ETC_EXISTS|ETC already set - preserving existing value"

    # If force_mode and ETC exists, log that we're overriding it
    if current_etc and current_etc.strip() and force_mode:
        log_message(f"FORCE MODE: Overriding existing ETC '{current_etc}' for ticket {ticket_id}")
    
    # Check cache mode - skip if ticket already processed
    if cache_mode and cache is not None:
        if is_ticket_in_cache(cache, ticket_id):
            log_message(f"Skipping ticket {ticket_id} - already in cache (managers can override)")
            return False, "CACHED|Already processed - skipping to preserve manual changes"
    
    # Check if ticket is closed/resolved - skip ETC setting for closed tickets
    if ticket_status in [4, 5]:  # 4=Resolved, 5=Closed
        log_message(f"Skipping ticket {ticket_id} - ticket is {status_name}")
        return False, f"Ticket is {status_name} - ETC not calculated"
    
    # Check if we have a mapping for this ticket type
    if ticket_type not in type_mappings:
        log_message(f"No mapping found for ticket type: '{ticket_type}'")
        return False, f"No mapping found for ticket type: '{ticket_type}'"
    
    business_days = type_mappings[ticket_type]
    
    # Parse created date
    try:
        created_date = datetime.fromisoformat(created_at.replace('Z', '+00:00'))
        created_date = created_date.replace(tzinfo=None)  # Remove timezone for calculation
    except (ValueError, AttributeError) as e:
        log_message(f"Error parsing created date '{created_at}': {e}")
        return False, f"Error parsing created date: {e}"
    
    # Calculate ETC date (business days from creation, excluding weekends and holidays)
    etc_date = add_business_days(created_date, business_days, holidays)
    etc_date_str = etc_date.strftime('%Y-%m-%d')

    holiday_info = f" (excluding {len(holidays)} holidays)" if holidays else ""
    log_message(f"Calculated ETC for allowed ticket {ticket_id}: {etc_date_str} ({business_days} business days from {created_date.strftime('%Y-%m-%d')}{holiday_info})")
    
    # Determine action type for reporting
    action_type = "CALCULATED"
    if current_etc and current_etc.strip():
        if current_etc.strip() == etc_date_str:
            log_message(f"Allowed ticket {ticket_id} - calculated ETC matches current: {current_etc}")
            action_type = "CORRECT"
        else:
            log_message(f"Allowed ticket {ticket_id} - calculated ETC '{etc_date_str}' differs from current '{current_etc}'")
            action_type = "DIFFERENT"
    else:
        log_message(f"Allowed ticket {ticket_id} - calculated new ETC date: {etc_date_str}")
        action_type = "NEW"
    
    # If update_ticket is False, just return the calculation without updating
    if not update_ticket:
        log_message(f"Allowed ticket {ticket_id} - ETC calculation complete (no update performed - calculation only mode)")
        return True, f"{action_type}|Calculated ETC: {etc_date_str}"
    
    # NOW ACTUALLY UPDATE THE ALLOWED TICKET
    log_message(f"Updating allowed ticket {ticket_id} with ETC: {etc_date_str}")
    
    # Update the ticket with new ETC date
    update_data = {
        "custom_fields": {
            ETC_FIELD_NAME: etc_date_str
        }
    }
    
    url = f"https://{domain}/api/v2/tickets/{ticket_id}"
    
    try:
        response = requests.put(
            url,
            json=update_data,
            auth=(api_key, 'X'),
            headers={'Content-Type': 'application/json'},
            timeout=30
        )
        
        if response.status_code == 200:
            log_message(f"Successfully updated allowed ticket {ticket_id} with ETC date: {etc_date_str}")
            
            # Add to cache if in cache mode
            if cache_mode and cache is not None:
                add_ticket_to_cache(cache, ticket_id, etc_date_str, ticket_type)
            
            return True, f"{action_type}|ETC set to: {etc_date_str}"
        else:
            error_msg = f"Failed to update allowed ticket {ticket_id}. Status: {response.status_code}, Response: {response.text}"
            log_message(error_msg)
            return False, error_msg
            
    except requests.exceptions.RequestException as e:
        error_msg = f"Request error updating allowed ticket {ticket_id}: {e}"
        log_message(error_msg)
        return False, error_msg

def get_all_ticket_fields(domain, api_key):
    """
    Get all ticket fields from Freshdesk to find custom field names
    """
    url = f"https://{domain}/api/v2/ticket_form_fields"
    
    try:
        response = requests.get(
            url,
            auth=(api_key, 'X'),
            headers={'Accept': 'application/json'},
            timeout=30
        )
        
        if response.status_code == 200:
            fields = response.json()
            
            print("=" * 80)
            print("ALL TICKET FIELDS")
            print("=" * 80)
            
            custom_fields = []
            default_fields = []
            
            for field in fields:
                field_name = field.get('name', 'Unknown')
                field_label = field.get('label', 'No Label')
                field_type = field.get('type', 'Unknown')
                is_custom = field.get('custom', False)
                
                if is_custom:
                    custom_fields.append((field_name, field_label, field_type))
                else:
                    default_fields.append((field_name, field_label, field_type))
            
            print("CUSTOM FIELDS:")
            if custom_fields:
                for name, label, field_type in custom_fields:
                    print(f"  Field Name: '{name}'")
                    print(f"  Display Label: '{label}'")
                    print(f"  Type: {field_type}")
                    print(f"  API Usage: \"custom_fields\": {{\"{name}\": \"value\"}}")
                    print("-" * 40)
            else:
                print("  No custom fields found")
            
            print("\nDEFAULT FIELDS:")
            for name, label, field_type in default_fields[:10]:  # Show first 10
                print(f"  {name}: {label} ({field_type})")
            
            if len(default_fields) > 10:
                print(f"  ... and {len(default_fields) - 10} more default fields")
            
            print("=" * 80)
            
            return custom_fields
            
        else:
            print(f"Error fetching fields: {response.status_code} - {response.text}")
            return []
            
    except requests.exceptions.RequestException as e:
        print(f"Request error: {e}")
        return []

def debug_ticket_fields(ticket_id, domain, api_key):
    """
    Debug function to show all available fields on a ticket
    """
    url = f"https://{domain}/api/v2/tickets/{ticket_id}"
    
    try:
        response = requests.get(
            url,
            auth=(api_key, 'X'),
            headers={'Accept': 'application/json'},
            timeout=30
        )
        
        if response.status_code == 200:
            ticket = response.json()
            
            print("\n" + "=" * 60)
            print("TICKET FIELD ANALYSIS")
            print("=" * 60)
            print(f"Ticket ID: {ticket_id}")
            print(f"Subject: {ticket.get('subject', 'N/A')}")
            print(f"Type: {ticket.get('type', 'N/A')}")
            print(f"Status: {ticket.get('status', 'N/A')}")
            
            print("\nCUSTOM FIELDS:")
            custom_fields = ticket.get('custom_fields', {})
            if custom_fields:
                for field_name, field_value in custom_fields.items():
                    print(f"  {field_name}: {field_value}")
            else:
                print("  No custom fields found")
            
            print("\nALL TICKET FIELDS:")
            for field_name in sorted(ticket.keys()):
                field_value = ticket[field_name]
                if isinstance(field_value, (str, int, float, bool, type(None))):
                    print(f"  {field_name}: {field_value}")
                else:
                    print(f"  {field_name}: <{type(field_value).__name__}>")
            
            print("=" * 60)
            
            return ticket
        else:
            print(f"Error fetching ticket: {response.status_code} - {response.text}")
            return None
            
    except requests.exceptions.RequestException as e:
        print(f"Request error: {e}")
        return None

def main(enable_updates=True, updated_since=None, test_ticket_id=None, test_db=False, debug_fields_ticket_id=None, list_fields=False, field_name_override=None, cache_mode=False, clear_cache=False, list_groups=False, force_mode=False):
    """
    Main function to calculate and update ETC dates on open tickets
    """
    # Freshdesk credentials (same as your existing script)
    domain = "YOUR_FRESHDESK_DOMAIN.freshdesk.com"
    api_key = "YOUR_FRESHDESK_API_KEY"
    
    # Override field name if specified
    global ETC_FIELD_NAME
    if field_name_override:
        ETC_FIELD_NAME = field_name_override
        log_message(f"Using custom field name: {ETC_FIELD_NAME}")
    
    # Special case: list all groups
    if list_groups:
        log_message("=" * 80)
        log_message("LIST GROUPS MODE: Showing all groups")
        log_message("=" * 80)
        
        groups_dict = get_all_groups(domain, api_key)
        if groups_dict:
            print("\n" + "=" * 60)
            print("ALL FRESHDESK GROUPS")
            print("=" * 60)
            print("Group ID -> Group Name")
            print("-" * 30)
            for group_id, group_name in groups_dict.items():
                is_allowed = group_name in ALLOWED_GROUPS
                allowed_indicator = " ← ALLOWED GROUP" if is_allowed else ""
                print(f"{group_id} -> '{group_name}'{allowed_indicator}")
            
            print("=" * 60)
            print(f"\nCurrently configured allowed groups: {ALLOWED_GROUPS}")
            allowed_groups_found = [group for group in ALLOWED_GROUPS if group in groups_dict.values()]
            if allowed_groups_found:
                print(f"Found allowed groups: {allowed_groups_found}")
            else:
                print("ERROR: No allowed groups found!")
                print("Available group names:", list(groups_dict.values()))
                print("\nTo change allowed groups, update ALLOWED_GROUPS in the script.")
            
            return True
        else:
            print("No groups found or error occurred")
            return False
    
    # Special case: clear cache
    if clear_cache:
        log_message("=" * 80)
        log_message("CLEAR CACHE MODE: Clearing processed tickets cache")
        log_message("=" * 80)
        
        success = clear_ticket_cache()
        if success:
            print("Cache cleared successfully!")
            print("Next run will process all tickets regardless of previous processing.")
            return True
        else:
            print("Failed to clear cache!")
            return False
    
    # Special case: list all fields
    if list_fields:
        log_message("=" * 80)
        log_message("LIST FIELDS MODE: Showing all ticket fields")
        log_message("=" * 80)
        
        custom_fields = get_all_ticket_fields(domain, api_key)
        if custom_fields:
            print(f"\nFound {len(custom_fields)} custom fields!")
            print("\nLook for fields related to:")
            print("- ETC (Estimated Time to Complete)")
            print("- Deadline")
            print("- Due Date") 
            print("- Completion Date")
            print("- Hard Deadline")
            print(f"\nTo use a field, update ETC_FIELD_NAME in the script or use --field-name parameter")
            return True
        else:
            print("No custom fields found or error occurred")
            return False
    
    # Special case: debug ticket fields
    if debug_fields_ticket_id:
        log_message("=" * 80)
        log_message(f"DEBUG FIELDS MODE: Analyzing ticket {debug_fields_ticket_id}")
        log_message("=" * 80)
        
        ticket = debug_ticket_fields(debug_fields_ticket_id, domain, api_key)
        if ticket:
            print("\nLook for custom fields that might be related to ETC/deadline!")
            print("Common field names to look for:")
            print("  - cf_etc_date")
            print("  - cf_estimated_completion")  
            print("  - cf_deadline")
            print("  - cf_due_date")
            print("  - estimated_completion_date")
            print("  - etc_date")
            return True
        else:
            print("Failed to fetch ticket for field analysis")
            return False
    
    # Special case: test database connection
    if test_db:
        log_message("=" * 80)
        log_message("DATABASE CONNECTION TEST MODE")
        log_message("=" * 80)
        success = test_database_connection()
        if success:
            print("Database connection test PASSED!")
            return True
        else:
            print("Database connection test FAILED!")
            return False
    
    if test_ticket_id:
        log_message("=" * 80)
        log_message(f"TEST MODE: Processing ticket {test_ticket_id}")
        log_message(f"Using ETC field name: {ETC_FIELD_NAME}")
        if cache_mode:
            log_message("CACHE MODE: Will only update if ticket not in cache")
        if enable_updates:
            log_message("UPDATE MODE: Ticket WILL be updated with calculated ETC")
        else:
            log_message("CALCULATION ONLY MODE: Ticket will NOT be updated (--no-update specified)")
        log_message("=" * 80)
    else:
        log_message("=" * 80)
        log_message("Starting Freshdesk ETC Process")
        log_message(f"Using ETC field name: {ETC_FIELD_NAME}")
        if force_mode:
            log_message("FORCE MODE ENABLED: Will override ALL existing ETC values with new calculations")
        if cache_mode:
            log_message("CACHE MODE: Will only update tickets NOT in cache (preserves manual changes)")
        if enable_updates:
            log_message("UPDATE MODE:")
            log_message("- ETC dates will be calculated and UPDATED for open tickets in allowed groups")
            if cache_mode:
                log_message("- ONLY tickets not in cache will be updated")
                log_message("- Tickets in cache will be SKIPPED (preserves manual changes)")
            log_message("- Closed/Resolved tickets will be SKIPPED")
        else:
            log_message("CALCULATION ONLY MODE:")
            log_message("- ETC dates will be calculated and reported for ALL open tickets in allowed groups")
            log_message("- NO tickets will be updated (--no-update specified)")
            log_message("- Closed/Resolved tickets will be SKIPPED")
        log_message("=" * 80)
    
    # Initialize cache if in cache mode
    cache = None
    if cache_mode:
        cache = load_ticket_cache()
        log_message(f"Cache mode enabled - loaded {len(cache)} previously processed tickets")
    
    # Load ticket type mappings
    type_mappings = load_ticket_life_mappings()
    if not type_mappings:
        log_message("ERROR: No ticket type mappings loaded. Running database diagnostics...")
        print("\nRunning database connection diagnostics...")
        test_database_connection()
        return False

    # Load company holidays for accurate business day calculation
    log_message("Loading company holidays for business day calculation...")
    holidays = load_company_holidays()
    if holidays:
        log_message(f"Loaded {len(holidays)} company holidays - ETC dates will exclude these holidays")
        log_message(f"Holiday date range: {min(holidays)} to {max(holidays)}")
    else:
        log_message("WARNING: No holidays loaded - ETC dates will only exclude weekends")
        log_message("Check Company_Holidays table in Enforce_Analytics database")

    # Load groups for allowed group filtering
    log_message("Loading groups from Freshdesk for allowed group filtering...")
    groups_dict = get_all_groups(domain, api_key)
    if not groups_dict:
        log_message("WARNING: Could not load groups - allowed group filtering will be skipped")
        print("WARNING: Could not load groups - processing all tickets regardless of group")
    else:
        allowed_groups_found = [group for group in ALLOWED_GROUPS if group in groups_dict.values()]
        if allowed_groups_found:
            log_message(f"Allowed groups {allowed_groups_found} found - will only process tickets from these groups")
            print(f"Allowed groups {allowed_groups_found} found - will only process tickets from these groups")
        else:
            log_message(f"WARNING: No allowed groups {ALLOWED_GROUPS} found in groups")
            print(f"WARNING: No allowed groups {ALLOWED_GROUPS} found in available groups")
            print("Available groups:", list(groups_dict.values()))
    
    # Fetch tickets based on mode
    if test_ticket_id:
        log_message(f"Fetching ticket {test_ticket_id}...")
        
        # Fetch single ticket
        url = f"https://{domain}/api/v2/tickets/{test_ticket_id}"
        
        try:
            response = requests.get(
                url,
                auth=(api_key, 'X'),
                headers={'Accept': 'application/json'},
                timeout=30
            )
            
            if response.status_code == 200:
                ticket = response.json()
                tickets = [ticket]  # Convert to list for processing
                log_message(f"Successfully fetched ticket {test_ticket_id}")
            else:
                log_message(f"Failed to fetch ticket {test_ticket_id}. Status: {response.status_code}")
                print(f"ERROR: Could not fetch ticket {test_ticket_id}")
                return False
                
        except requests.exceptions.RequestException as e:
            log_message(f"Error fetching ticket {test_ticket_id}: {e}")
            print(f"ERROR: Could not fetch ticket {test_ticket_id}: {e}")
            return False
    else:
        # Fetch all open tickets
        log_message("Fetching all open tickets from Freshdesk...")
        tickets = get_open_tickets(domain, api_key, updated_since)
        
        if not tickets:
            log_message("No tickets found to process")
            print("No tickets found to process")
            return True
        
        log_message(f"Processing {len(tickets)} tickets...")
    
    # Process tickets
    # Statistics - FIXED: Initialize all variables
    processed = 0
    calculated = 0
    updated = 0
    correct_etc = 0
    different_etc = 0
    new_etc = 0
    skipped_closed = 0
    skipped_no_mapping = 0
    skipped_not_allowed = 0  # FIXED: Initialize this variable
    skipped_cached = 0   # FIXED: Initialize this variable
    skipped_etc_exists = 0  # NEW: Initialize counter for tickets with existing ETC
    errors = 0
    
    for ticket in tickets:
        processed += 1
        
        if test_ticket_id:
            # Show detailed info for test mode
            print("=" * 60)
            print(f"TEST MODE - Processing Ticket {test_ticket_id}")
            if enable_updates:
                print("UPDATE MODE: Will actually update ticket")
            else:
                print("CALCULATION MODE: Will NOT update ticket")
            print("=" * 60)
            print(f"Subject: {ticket.get('subject', 'N/A')}")
            print(f"Status ID: {ticket.get('status', 'N/A')}")
            print(f"Type: '{ticket.get('type', 'N/A')}'")
            print(f"Created: {ticket.get('created_at', 'N/A')}")
            
            # FIXED: Use ETC_FIELD_NAME instead of hardcoded field name
            current_etc = ticket.get('custom_fields', {}).get(ETC_FIELD_NAME)
            print(f"Current ETC: '{current_etc}'")
            print("-" * 40)
        
        # FIXED: Add missing parameters to function call
        success, message = calculate_and_set_etc(
            ticket,
            type_mappings,
            domain,
            api_key,
            update_ticket=enable_updates,
            cache=cache,
            cache_mode=cache_mode,
            groups_dict=groups_dict,
            holidays=holidays,
            force_mode=force_mode
        )
        
        if success:
            # Parse the action type from the message
            if "|" in message:
                action_type, display_message = message.split("|", 1)
                if action_type == "CORRECT":
                    correct_etc += 1
                    calculated += 1
                elif action_type == "DIFFERENT":
                    different_etc += 1
                    calculated += 1
                    if enable_updates:
                        updated += 1
                elif action_type == "NEW":
                    new_etc += 1
                    calculated += 1
                    if enable_updates:
                        updated += 1
                elif action_type == "CALCULATED":
                    calculated += 1
                
                if enable_updates and ("ETC set to:" in display_message):
                    print(f"Ticket {ticket['id']}: UPDATED - {display_message}")
                else:
                    print(f"Ticket {ticket['id']}: {display_message}")
            else:
                # Fallback for messages without action type
                calculated += 1
                print(f"Ticket {ticket['id']}: {message}")
        else:
            # FIXED: Handle different types of skips properly
            if "is Resolved" in message or "is Closed" in message:
                skipped_closed += 1
            elif "No mapping found" in message:
                skipped_no_mapping += 1
            elif "NOT_ALLOWED" in message:
                skipped_not_allowed += 1
            elif "CACHED" in message:
                skipped_cached += 1
            elif "ETC_EXISTS" in message:
                skipped_etc_exists += 1
            else:
                errors += 1
            print(f"Ticket {ticket['id']}: {message}")
        
        # Add small delay to avoid rate limiting
        time.sleep(0.1)
    
    # Save cache if in cache mode
    if cache_mode and cache is not None:
        save_ticket_cache(cache)
    
    # Summary
    log_message("=" * 80)
    log_message("PROCESSING SUMMARY:")
    log_message(f"Tickets processed: {processed}")
    log_message(f"ETC calculations completed: {calculated}")
    log_message(f"  - Correct ETC (matches existing): {correct_etc}")
    log_message(f"  - Different ETC (needed update): {different_etc}")
    log_message(f"  - New ETC (no existing value): {new_etc}")
    
    if enable_updates:
        log_message(f"Tickets actually updated: {updated}")
    else:
        log_message("NOTE: No tickets were updated (--no-update specified)")
    
    log_message(f"Skipped (closed/resolved): {skipped_closed}")
    log_message(f"Skipped (no type mapping): {skipped_no_mapping}")
    log_message(f"Skipped (not in allowed groups): {skipped_not_allowed}")
    log_message(f"Skipped (ETC already exists): {skipped_etc_exists}")
    if cache_mode:
        log_message(f"Skipped (already in cache): {skipped_cached}")
    log_message(f"Errors: {errors}")
    log_message("=" * 80)
    
    print("\n" + "=" * 60)
    print("PROCESSING SUMMARY:")
    print(f"Tickets processed: {processed}")
    print(f"ETC calculations completed: {calculated}")
    print(f"  - Correct ETC (matches existing): {correct_etc}")
    print(f"  - Different ETC (needed update): {different_etc}")
    print(f"  - New ETC (no existing value): {new_etc}")
    
    if enable_updates:
        print(f"Tickets actually updated: {updated}")
    else:
        print("\nNOTE: No tickets were updated (--no-update specified)")
        print("Remove --no-update flag to enable ticket updates")
    
    print(f"Skipped (closed/resolved): {skipped_closed}")
    print(f"Skipped (no type mapping): {skipped_no_mapping}")
    print(f"Skipped (not in allowed groups): {skipped_not_allowed}")
    if skipped_not_allowed > 0:
        print(f"^^ {skipped_not_allowed} tickets were REJECTED because they're not in allowed groups {ALLOWED_GROUPS}")
    print(f"Skipped (ETC already exists): {skipped_etc_exists}")
    if skipped_etc_exists > 0:
        print(f"^^ {skipped_etc_exists} tickets already have ETC values - preserving existing values")
    if cache_mode:
        print(f"Skipped (already in cache): {skipped_cached}")
        print("^^ These tickets were skipped to preserve manual manager changes")
    print(f"Errors: {errors}")
    print("=" * 60)
    
    if test_ticket_id:
        if enable_updates:
            print(f"\nETC Update Complete for Ticket {test_ticket_id}!")
        else:
            print(f"\nETC Calculation Complete for Ticket {test_ticket_id}!")
            print("Remove --no-update flag to actually update the ticket")
    elif cache_mode:
        print(f"\nCache Mode Complete! {len(cache) if cache else 0} tickets now in cache.")
        print("Future runs with --cache-mode will skip these tickets to preserve manual changes.")
    
    # Show allowed group filtering summary
    if skipped_not_allowed > 0:
        print(f"\nALLOWED GROUP FILTERING ACTIVE: Only tickets in {ALLOWED_GROUPS} groups are processed")
        print(f"{skipped_not_allowed} tickets were skipped due to group filtering")
    elif calculated > 0:
        print(f"\nALLOWED GROUP FILTERING CONFIRMED: All processed tickets were in allowed groups {ALLOWED_GROUPS}")
    
    return True

if __name__ == "__main__":
    # Parse command line arguments
    parser = argparse.ArgumentParser(description='Calculate and update ETC dates for Freshdesk tickets (updates enabled by default)')
    parser.add_argument('--no-update', action='store_true', 
                       help='Calculation only mode - do NOT update tickets (default is to update)')
    parser.add_argument('--update', action='store_true', 
                       help='[DEPRECATED] Updates are now enabled by default')
    parser.add_argument('--force', action='store_true',
                       help='Force override all existing ETC values (normally existing values are preserved)')
    parser.add_argument('--cache-mode', action='store_true',
                       help='Only update tickets NOT in cache (preserves manual manager changes)')
    parser.add_argument('--clear-cache', action='store_true',
                       help='Clear the processed tickets cache (for fresh starts)')
    parser.add_argument('--since', type=str,
                       help='Only process tickets updated since this date (YYYY-MM-DDTHH:MM:SSZ)')
    parser.add_argument('--test', type=str, metavar='TICKET_ID',
                       help='Test mode: process only the specified ticket ID')
    parser.add_argument('--test-db', action='store_true',
                       help='Test database connection and show diagnostics')
    parser.add_argument('--debug-fields', type=str, metavar='TICKET_ID',
                       help='Debug mode: show all fields for the specified ticket ID')
    parser.add_argument('--list-fields', action='store_true',
                       help='List all available custom fields and their API names')
    parser.add_argument('--list-groups', action='store_true',
                       help='List all available groups and their IDs (to find allowed groups)')
    parser.add_argument('--field-name', type=str, metavar='FIELD_NAME',
                       help='Override the ETC field name (useful for testing different field names)')
    
    args = parser.parse_args()
    
    # Handle cache mode flag
    cache_mode = getattr(args, 'cache_mode', False)
    clear_cache = getattr(args, 'clear_cache', False)
    list_groups = getattr(args, 'list_groups', False)
    
    # Handle update mode - updates are enabled by default now
    enable_updates = not args.no_update  # Default True unless --no-update is specified
    
    # Handle force mode flag
    force_mode = getattr(args, 'force', False)

    # Handle deprecated flags
    if args.update:
        print("NOTE: --update is no longer needed. Updates are enabled by default.")
    
    # Initialize log file
    if not os.path.exists('logs'):
        os.makedirs('logs')
    
    # Validate test mode
    if args.test:
        try:
            test_ticket_id = int(args.test)
        except ValueError:
            print("ERROR: --test requires a valid ticket ID number")
            exit(1)
    else:
        test_ticket_id = None
    
    # Validate debug fields mode
    debug_fields_value = getattr(args, 'debug_fields', None)
    if debug_fields_value:
        try:
            debug_fields_ticket_id = int(debug_fields_value)
        except ValueError:
            print("ERROR: --debug-fields requires a valid ticket ID number")
            exit(1)
    else:
        debug_fields_ticket_id = None
    
    start_time = time.time()
    try:
        success = main(enable_updates=enable_updates, updated_since=args.since,
                      test_ticket_id=test_ticket_id, test_db=args.test_db,
                      debug_fields_ticket_id=debug_fields_ticket_id,
                      list_fields=args.list_fields, field_name_override=args.field_name,
                      cache_mode=cache_mode, clear_cache=clear_cache, list_groups=args.list_groups,
                      force_mode=force_mode)
        if success:
            if test_ticket_id:
                if enable_updates:
                    print("ETC update completed successfully!")
                else:
                    print("ETC calculation completed successfully! Use --update to actually update the ticket.")
            elif args.test_db:
                print("Database test completed successfully!")
            elif debug_fields_ticket_id:
                print("Field analysis completed successfully!")
            else:
                if enable_updates:
                    print("ETC updates completed successfully!")
                else:
                    print("ETC calculations completed successfully! Use --update to actually update tickets.")
        else:
            if args.list_groups:
                print("Group listing failed! Check logs for details.")
            elif args.list_fields:
                print("Field listing failed! Check logs for details.")
            elif args.test_db:
                print("Database test failed! Check logs for details.")
            elif debug_fields_ticket_id:
                print("Field analysis failed! Check logs for details.")
            else:
                print("ETC processing completed with errors. Check logs for details.")
            
    except KeyboardInterrupt:
        print("\n\nProcess interrupted by user.")
        log_message("Script interrupted by user")
    except Exception as e:
        print(f"\nERROR: {e}")
        import traceback
        traceback.print_exc()
        log_message(f"Script failed with error: {e}")
    
    elapsed_time = time.time() - start_time
    log_message(f"ETC processing completed in {elapsed_time:.2f} seconds")
    log_message("=" * 80)
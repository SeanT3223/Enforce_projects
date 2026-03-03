import requests
import json
import time
import pickle
from datetime import datetime, timedelta
import os
import concurrent.futures
from tqdm import tqdm
import argparse
import pandas as pd
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from excel_upload_functions import upload_freshdesk_excel_to_db
import mysql.connector

# Configuration
MAX_WORKERS = 10
BATCH_SIZE = 100
CACHE_FILE = 'freshdesk_cache.pkl'
LOG_FILE = 'logs/freshdesk_sync.log'
LAST_RUN_FILE = 'last_run_timestamp.txt'
EXCEL_OUTPUT_DIR = 'excel_exports'

def get_status_mappings():
    """
    Return hard-coded status mappings
    """
    status_map = {
        2: "Open",
        3: "Pending",
        6: "Waiting on Customer",
        9: "Pending Meeting",
        7: "Waiting on Third Party",
        8: "On Hold",
        5: "Closed",
        11: "Contract Hold",
        12: "Canceled",
        13: "Unresponsive",
        14: "Completed",
        15: "Future",
        4: "Resolved"
    }
    
    # Add fallback mappings for standard Freshdesk statuses if not already defined
    default_statuses = {
        1: "New"
    }
    
    for status_id, status_name in default_statuses.items():
        if status_id not in status_map:
            status_map[status_id] = status_name
    
    return status_map

def log_message(message, print_to_console=True):
    """Log a message to file and optionally print to console"""
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    log_entry = f"{timestamp} - {message}"
    
    # Make sure logs directory exists
    if not os.path.exists('logs'):
        os.makedirs('logs')
        
    with open(LOG_FILE, 'a') as log_file:
        log_file.write(log_entry + "\n")
    
    if print_to_console:
        print(message)

def get_last_run_timestamp():
    """Get the timestamp of the last successful run"""
    try:
        if os.path.exists(LAST_RUN_FILE):
            with open(LAST_RUN_FILE, 'r') as f:
                return f.read().strip()
        else:
            # Default to a very old date if no previous run
            return "1900-01-01T00:00:00Z"
    except Exception as e:
        log_message(f"Error reading last run timestamp: {e}")
        return "1900-01-01T00:00:00Z"

def update_last_run_timestamp():
    """Update the timestamp of the last successful run"""
    try:
        current_time = datetime.now().strftime("%Y-%m-%dT%H:%M:%SZ")
        with open(LAST_RUN_FILE, 'w') as f:
            f.write(current_time)
        return current_time
    except Exception as e:
        log_message(f"Error updating last run timestamp: {e}")
        return None

def load_cache():
    """Load cached data if available"""
    try:
        if os.path.exists(CACHE_FILE):
            with open(CACHE_FILE, 'rb') as f:
                return pickle.load(f)
        return {'companies': {}, 'time_entries': {}, 'groups': {}, 'agents': {}}
    except Exception as e:
        log_message(f"Error loading cache: {e}")
        return {'companies': {}, 'time_entries': {}, 'groups': {}, 'agents': {}}

def save_cache(cache_data):
    """Save data to cache"""
    try:
        with open(CACHE_FILE, 'wb') as f:
            pickle.dump(cache_data, f)
    except Exception as e:
        log_message(f"Error saving cache: {e}")

def safe_int(value, default=0):
    """Safely convert value to integer"""
    try:
        return int(value) if value is not None else default
    except (ValueError, TypeError):
        return default

def fetch_all_tickets(domain, api_key, updated_since=None):
    """
    Fetch all tickets from Freshdesk API with pagination and rate limiting handling
    """
    
    if not updated_since:
        updated_since = get_last_run_timestamp()
    
    log_message(f"Fetching tickets updated since {updated_since}")
    
    tickets = []
    page = 1
    per_page = 100  # Max tickets per request
    retry_count = 0  # Retry counter to prevent infinite loops
    
    while True:
        # Use only valid include parameters: requester, stats, company, description
        url = f"https://{domain}/api/v2/tickets?page={page}&per_page={per_page}&updated_since={updated_since}&include=stats,company,requester"
        try:
            response = requests.get(url, auth=(api_key, 'X'), timeout=30)
            
            # Handle rate limiting (HTTP 429)
            if response.status_code == 429:
                retry_after = response.headers.get('Retry-After', 30)  # Default to 30 seconds if not provided
                log_message(f"Rate limit reached. Retrying in {retry_after} seconds...")
                time.sleep(int(retry_after))  # Sleep for the required time before retrying
                retry_count += 1
                if retry_count > 5:  # Avoid infinite retry loop
                    log_message("Max retries reached. Exiting.")
                    break
                continue
            
            if response.status_code != 200:
                log_message(f"Failed to fetch tickets: {response.status_code}, {response.text}")
                break
            
            data = response.json()
            
            tickets.extend(data)
            
            log_message(f"Fetched page {page} with {len(data)} tickets. Total so far: {len(tickets)}")
            
            # Check if the number of tickets returned is less than the per_page limit, indicating the last page
            if len(data) < per_page:
                break

            page += 1

        except requests.exceptions.RequestException as e:
            log_message(f"An error occurred: {e}")
            retry_count += 1
            if retry_count > 5:
                log_message("Max retries reached. Exiting.")
                break
            time.sleep(5)  # Wait before retrying
    
    
    log_message(f"Total tickets fetched: {len(tickets)}")
    return tickets

def fetch_ticket_time_entries(domain, api_key, ticket_id, cache_data):
    """
    Fetch time entries for a specific ticket with caching
    """
    # Check if we have this in cache
    if ticket_id in cache_data['time_entries']:
        return cache_data['time_entries'][ticket_id]
    
    url = f"https://{domain}/api/v2/tickets/{ticket_id}/time_entries"
    try:
        response = requests.get(url, auth=(api_key, 'X'), timeout=30)
        
        if response.status_code != 200:
            log_message(f"Failed to fetch time entries for ticket {ticket_id}: {response.status_code}", print_to_console=False)
            return []
        
        entries = response.json()
        # Store in cache
        cache_data['time_entries'][ticket_id] = entries
        return entries
    
    except requests.exceptions.RequestException as e:
        log_message(f"Error fetching time entries for ticket {ticket_id}: {e}", print_to_console=False)
        return []

def fetch_time_entries_batch(domain, api_key, ticket_ids, cache_data):
    """
    Fetch time entries for a batch of tickets using parallel requests
    """
    results = {}
    
    with concurrent.futures.ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        future_to_ticket = {
            executor.submit(fetch_ticket_time_entries, domain, api_key, ticket_id, cache_data): ticket_id
            for ticket_id in ticket_ids
        }
        
        for future in concurrent.futures.as_completed(future_to_ticket):
            ticket_id = future_to_ticket[future]
            try:
                entries = future.result()
                results[ticket_id] = entries
            except Exception as e:
                log_message(f"Error processing ticket {ticket_id}: {e}", print_to_console=False)
                results[ticket_id] = []
    
    return results

def fetch_companies(domain, api_key, cache_data, force_refresh=False):
    """
    Fetch all companies from Freshdesk with caching
    
    Args:
        domain: Freshdesk domain
        api_key: API key
        cache_data: Cache dictionary
        force_refresh: If True, ignore cache and fetch fresh data
    """
    # If we have companies in cache and there are more than 50, use them (unless force refresh)
    if not force_refresh and cache_data['companies'] and len(cache_data['companies']) > 50:
        log_message(f"Using {len(cache_data['companies'])} companies from cache")
        return cache_data['companies']
    
    log_message("Fetching companies from Freshdesk...")
    companies = {}
    page = 1
    per_page = 100
    
    while True:
        url = f"https://{domain}/api/v2/companies?page={page}&per_page={per_page}"
        try:
            response = requests.get(url, auth=(api_key, 'X'), timeout=30)
            
            if response.status_code != 200:
                log_message(f"Failed to fetch companies: {response.status_code}, {response.text}")
                break
            
            data = response.json()
            
            for company in data:
                company_id = company['id']
                companies[company_id] = company['name']
            
            if len(data) < per_page:
                break

            page += 1

        except requests.exceptions.RequestException as e:
            log_message(f"An error occurred fetching companies: {e}")
            break

    # Update cache
    cache_data['companies'] = companies
    
    log_message(f"Fetched {len(companies)} companies")
    return companies

def fetch_ticket_conversations(domain, api_key, ticket_id, cache_data):
    """
    Fetch conversation history for a specific ticket with caching
    """
    # Check if we have this in cache
    cache_key = f"conv_{ticket_id}"
    if cache_key in cache_data.get('conversations', {}):
        return cache_data['conversations'][cache_key]
    
    url = f"https://{domain}/api/v2/tickets/{ticket_id}/conversations"
    try:
        response = requests.get(url, auth=(api_key, 'X'), timeout=30)
        
        if response.status_code != 200:
            log_message(f"Failed to fetch conversations for ticket {ticket_id}: {response.status_code}", print_to_console=False)
            return []
        
        conversations = response.json()
        
        # Initialize conversations cache if not exists
        if 'conversations' not in cache_data:
            cache_data['conversations'] = {}
            
        # Store in cache
        cache_data['conversations'][cache_key] = conversations
        return conversations
    
    except requests.exceptions.RequestException as e:
        log_message(f"Error fetching conversations for ticket {ticket_id}: {e}", print_to_console=False)
        return []
    

def fetch_conversations_batch(domain, api_key, ticket_ids, cache_data):
    """
    Fetch conversations for a batch of tickets using parallel requests
    """
    results = {}
    
    with concurrent.futures.ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        future_to_ticket = {
            executor.submit(fetch_ticket_conversations, domain, api_key, ticket_id, cache_data): ticket_id
            for ticket_id in ticket_ids
        }
        
        for future in concurrent.futures.as_completed(future_to_ticket):
            ticket_id = future_to_ticket[future]
            try:
                conversations = future.result()
                results[ticket_id] = conversations
            except Exception as e:
                log_message(f"Error processing conversations for ticket {ticket_id}: {e}", print_to_console=False)
                results[ticket_id] = []
    
    return results


def get_most_recent_message(conversations):
    """
    Extract the most recent message text from conversations
    """
    if not conversations:
        return ""
    
    # Sort by created_at timestamp to ensure latest is last
    sorted_conversations = sorted(conversations, key=lambda x: x.get('created_at', ''))
    
    if sorted_conversations:
        most_recent = sorted_conversations[-1]
        # Get the text content - try body_text first, then fall back to body (HTML)
        message_text = most_recent.get('body_text', most_recent.get('body', ''))
        
        # Clean up the text - remove excessive whitespace
        if message_text:
            import re
            # Remove HTML tags if present
            message_text = re.sub(r'<[^>]+>', ' ', message_text)
            # Replace multiple whitespace with single space
            message_text = re.sub(r'\s+', ' ', message_text).strip()
            
            # Limit length to avoid database issues (adjust length as needed)
            if len(message_text) > 1000:
                message_text = message_text[:997] + "..."
                
        return message_text
    
    return ""

def fetch_groups(domain, api_key, cache_data):
    """
    Fetch all groups from Freshdesk with caching
    """
    # If we have groups in cache, use them
    if cache_data.get('groups') and len(cache_data['groups']) > 0:
        log_message(f"Using {len(cache_data['groups'])} groups from cache")
        return cache_data['groups']
    
    log_message("Fetching groups from Freshdesk...")
    groups = {}
    
    url = f"https://{domain}/api/v2/groups"
    try:
        response = requests.get(url, auth=(api_key, 'X'), timeout=30)
        
        if response.status_code != 200:
            log_message(f"Failed to fetch groups: {response.status_code}, {response.text}")
            return {}
        
        data = response.json()
        
        for group in data:
            group_id = group['id']
            groups[group_id] = group['name']

    except requests.exceptions.RequestException as e:
        log_message(f"An error occurred fetching groups: {e}")
    
    # Update cache
    cache_data['groups'] = groups
    
    log_message(f"Fetched {len(groups)} groups")
    return groups

def fetch_agents(domain, api_key, cache_data):
    """
    Fetch all agents from Freshdesk with caching
    """
    # If we have agents in cache, use them
    if cache_data.get('agents') and len(cache_data['agents']) > 0:
        log_message(f"Using {len(cache_data['agents'])} agents from cache")
        return cache_data['agents']
    
    log_message("Fetching agents from Freshdesk...")
    agents = {}
    page = 1
    per_page = 100
    
    while True:
        url = f"https://{domain}/api/v2/agents?page={page}&per_page={per_page}"
        try:
            response = requests.get(url, auth=(api_key, 'X'), timeout=30)
            
            if response.status_code != 200:
                log_message(f"Failed to fetch agents: {response.status_code}, {response.text}")
                break
            
            data = response.json()
            
            for agent in data:
                agent_id = agent['id']
                agents[agent_id] = agent['contact']['name']
            
            if len(data) < per_page:
                break

            page += 1

        except requests.exceptions.RequestException as e:
            log_message(f"An error occurred fetching agents: {e}")
            break
    
    # Update cache
    cache_data['agents'] = agents
    
    log_message(f"Fetched {len(agents)} agents")
    return agents

def prepare_ticket_data(ticket, time_entries, conversations, companies_map, groups_map, agents_map, status_map):
    """
    Extract and prepare ticket data for Excel export with updated field mappings
    """
    ticket_id = str(ticket.get('id', ''))
    
    # Calculate actual hours from time entries - safely convert strings to integers
    actual_hours = sum(safe_int(entry.get('time_spent', 0)) for entry in time_entries) / 3600  # Convert seconds to hours
    
    # Format dates for Excel
    created_at = ticket.get('created_at', '')
    if created_at:
        try:
            created_date = datetime.fromisoformat(created_at.replace('Z', '+00:00'))
            created_at_formatted = created_date.strftime("%Y-%m-%d %H:%M:%S")
        except:
            created_at_formatted = created_at
    else:
        created_at_formatted = ""
    
    updated_at = ticket.get('updated_at', '')
    if updated_at:
        try:
            updated_date = datetime.fromisoformat(updated_at.replace('Z', '+00:00'))
            updated_at_formatted = updated_date.strftime("%Y-%m-%d %H:%M:%S")
        except:
            updated_at_formatted = updated_at
    else:
        updated_at_formatted = ""
    
    # Get status as text using the provided status map
    status_num = ticket.get('status', 0)
    status = status_map.get(status_num, f"Status {status_num}")
    
    # Get priority as text
    priority_map = {
        1: "Low",
        2: "Medium",
        3: "High",
        4: "Urgent"
    }
    priority_num = ticket.get('priority', 0)
    priority = priority_map.get(priority_num, f"Priority {priority_num}")
    
    # Get custom fields and provide defaults if they don't exist
    custom_fields = ticket.get('custom_fields', {})
    
    # Get tags - note that we might not have tags from the API call anymore
    tags_list = ticket.get('tags', [])
    tags = ", ".join(tags_list) if tags_list else ""
    
    # Get group name if available
    group_id = ticket.get('group_id')
    group_name = groups_map.get(group_id, str(group_id)) if group_id else ''
    
    # Get agent name if available
    responder_id = ticket.get('responder_id')
    agent_name = agents_map.get(responder_id, str(responder_id)) if responder_id else ''
    
    # Get contact information from the requester object
    requester = ticket.get('requester', {})
    contact_name = requester.get('name', '') if requester else ''
    contact_email = requester.get('email', '') if requester else ''
    
     # Get most recent message
    latest_message = get_most_recent_message(conversations)
    
    # Helper function to parse hours values that may contain non-numeric characters (e.g., "2h", "1.5 hours")
    def parse_hours(value):
        if value is None or value == '':
            return 0.0
        if isinstance(value, (int, float)):
            return float(value)
        # Remove common suffixes and clean the string
        import re
        cleaned = re.sub(r'[^\d.]', '', str(value))
        try:
            return float(cleaned) if cleaned else 0.0
        except ValueError:
            return 0.0

    # Get hours values from custom fields for calculation
    hours_estimate = parse_hours(custom_fields.get('cf_hours_estimate', 0))
    actual_hours_billed = parse_hours(custom_fields.get('cf_actual_hours_billed', 0))
    # Calculate estimated hours remaining: max(0, estimate - actual) to prevent negative values
    estimated_hours_remaining = max(0, hours_estimate - actual_hours_billed)

    # Map ticket data to database columns with updated field mappings
    return {
        'Ticket_id': ticket_id,
        'Subject': ticket.get('subject', ''),
        'Tags': tags,
        'Group': group_name,
        'Agent': agent_name,
        'Type': ticket.get('type', ''),
        'Priority': priority,
        'Does This Have A Hard Deadline?': custom_fields.get('cf_does_this_have_a_hard_deadline', ''),
        'ETC Date': custom_fields.get('cf_etc', ''),
        'Revised ETC': custom_fields.get('cf_revised_etc', ''),
        'EST Start Date': custom_fields.get('cf_start_date', ''),
        'Status': status,
        'Product': custom_fields.get('cf_product', ''),
        'Hours Estimate': custom_fields.get('cf_hours_estimate', ''),
        'Estimated Hours Remaining': estimated_hours_remaining,
        'Actual_hours': actual_hours_billed,
        'Company': companies_map.get(ticket.get('company_id', ''), ''),
        'Contact_name': contact_name,
        'Contact_email': contact_email,
        'Created_at': created_at_formatted,
        'Updated_at': updated_at_formatted,
        'Latest_Message': latest_message
    }

def export_to_excel(tickets_data, filename=None):
    """
    Export tickets to an Excel file with timestamp to prevent overwriting
    """
    # Create directory if it doesn't exist
    if not os.path.exists(EXCEL_OUTPUT_DIR):
        os.makedirs(EXCEL_OUTPUT_DIR)
    
    # Generate a timestamp for unique filename
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    
    # If filename is provided, insert timestamp before extension
    if filename:
        name_parts = filename.rsplit('.', 1)  # Split at last period
        if len(name_parts) > 1:
            timestamped_filename = f"{name_parts[0]}_{timestamp}.{name_parts[1]}"
        else:
            timestamped_filename = f"{filename}_{timestamp}.xlsx"
    else:
        # Default filename with timestamp
        timestamped_filename = f"freshdesk_tickets_{timestamp}.xlsx"
    
    filepath = os.path.join(EXCEL_OUTPUT_DIR, timestamped_filename)
    
    # Convert to DataFrame
    df = pd.DataFrame(tickets_data)
    
    # Rest of your existing code...
    
    # Reorder columns for better readability with new field structure
    column_order = [
        'Ticket_id', 
        'Subject',
        'Tags', 
        'Group',
        'Agent',
        'Type',
        'Priority',
        'Does This Have A Hard Deadline?',
        'ETC Date',
        'Revised ETC',
        'EST Start Date',
        'Status',
        'Product',
        'Hours Estimate',
        'Estimated Hours Remaining',
        'Actual_hours',
        'Company',
        'Contact_name',
        'Contact_email',
        'Created_at',
        'Updated_at',
        'Latest_Message'
    ]
    
    # Select only columns that exist
    available_columns = [col for col in column_order if col in df.columns]
    df = df[available_columns]
    
    # Format the Excel output
    try:
        # Create a writer
        writer = pd.ExcelWriter(filepath, engine='openpyxl')
        
        # Write the data
        df.to_excel(writer, sheet_name='Tickets', index=False)
        
        # Get the workbook and worksheet
        workbook = writer.book
        worksheet = writer.sheets['Tickets']
        
        # Format the header row
        header_font = Font(bold=True, color="FFFFFF")
        header_fill = PatternFill(start_color="366092", end_color="366092", fill_type="solid")
        
        for col_num, column in enumerate(df.columns, 1):
            cell = worksheet.cell(row=1, column=col_num)
            cell.font = header_font
            cell.fill = header_fill
            cell.alignment = Alignment(horizontal='center', vertical='center')
            
            # Adjust column width based on content
            column_width = max(len(str(column)), df[column].astype(str).map(len).max())
            column_width = min(column_width, 50)  # Cap width at 50 characters
            worksheet.column_dimensions[get_column_letter(col_num)].width = column_width + 2
        
        # Add total row
        if 'Actual_hours' in df.columns:
            total_row = len(df) + 2
            hours_col = df.columns.get_loc('Actual_hours') + 1
            
            # Add "Total Hours" label
            worksheet.cell(row=total_row, column=1).value = "Total Hours"
            worksheet.cell(row=total_row, column=1).font = Font(bold=True)
            
            # Add sum formula
            sum_formula = f"=SUM({get_column_letter(hours_col)}2:{get_column_letter(hours_col)}{len(df)+1})"
            worksheet.cell(row=total_row, column=hours_col).value = sum_formula
            worksheet.cell(row=total_row, column=hours_col).font = Font(bold=True)
            
            # Add date range information
            if len(df) > 0 and 'Created_at' in df.columns:
                try:
                    min_date = pd.to_datetime(df['Created_at']).min().strftime('%Y-%m-%d')
                    max_date = pd.to_datetime(df['Updated_at']).max().strftime('%Y-%m-%d')
                    date_range = f"Date Range: {min_date} to {max_date}"
                    worksheet.cell(row=total_row+2, column=1).value = date_range
                except:
                    pass
        
        # Save the workbook
        writer.close()
        
        log_message(f"Successfully exported {len(df)} tickets to {filepath}")
        return filepath
    
    except Exception as e:
        log_message(f"Error exporting to Excel: {e}")
        
        # Fallback to basic export if the fancy formatting fails
        try:
            df.to_excel(filepath, index=False)
            log_message(f"Fallback export completed to {filepath}")
            return filepath
        except Exception as e2:
            log_message(f"Fallback export also failed: {e2}")
            return None

def check_and_update_database_schema(connection):
    """
    Check and update the database schema if needed to match the new field structure
    """
    if not connection:
        log_message("No database connection available.")
        return False
    
    try:
        cursor = connection.cursor()
        
        # Check if All_tickets table exists
        cursor.execute("""
        SELECT COUNT(*) 
        FROM information_schema.tables 
        WHERE table_schema = 'VIP_Tracking' 
        AND table_name = 'All_tickets'
        """)
        
        if cursor.fetchone()[0] == 0:
            log_message("All_tickets table doesn't exist. Creating it now...")
            # Create the table with updated fields
            cursor.execute("""
            CREATE TABLE All_tickets (
                Ticket_id VARCHAR(50) PRIMARY KEY,
                Subject VARCHAR(255),
                Tags TEXT,
                `Group` VARCHAR(100),
                Agent VARCHAR(100),
                Type VARCHAR(50),
                Priority VARCHAR(20),
                `Does This Have A Hard Deadline?` VARCHAR(50),
                `ETC Date` VARCHAR(50),
                `Revised ETC` VARCHAR(50),
                `EST Start Date` VARCHAR(50),
                Status VARCHAR(50),
                Product VARCHAR(100),
                `Hours Estimate` VARCHAR(50),
                `Estimated Hours Remaining` VARCHAR(50),
                Actual_hours FLOAT,
                Company VARCHAR(255),
                Contact_name VARCHAR(100),
                Contact_email VARCHAR(100),
                Created_at VARCHAR(100),
                Updated_at VARCHAR(100),
                Latest_Message TEXT
            )
            """)
            connection.commit()
            log_message("All_tickets table created successfully")
            return True
        else:
            # Check if we need to add any new columns to the existing table
            log_message("Checking for missing columns in All_tickets table...")
            
            # Get current columns
            cursor.execute("DESCRIBE All_tickets")
            existing_columns = [row[0] for row in cursor.fetchall()]
            
            # Define new columns with their data types
            new_columns = {
                "Tags": "TEXT",
                "Group": "VARCHAR(100)",
                "Agent": "VARCHAR(100)",
                "Type": "VARCHAR(50)",
                "Priority": "VARCHAR(20)",
                "Does This Have A Hard Deadline?": "VARCHAR(50)",
                "ETC Date": "VARCHAR(50)",
                "Revised ETC": "VARCHAR(50)",
                "EST Start Date": "VARCHAR(50)",
                "Status": "VARCHAR(50)",
                "Product": "VARCHAR(100)",
                "Hours Estimate": "VARCHAR(50)",
                "Estimated Hours Remaining": "VARCHAR(50)",
                "Latest_Message": "TEXT"
            }
            
            # Add any missing columns
            for column, data_type in new_columns.items():
                if column not in existing_columns:
                    safe_column = f"`{column}`" if " " in column else column
                    try:
                        cursor.execute(f"ALTER TABLE All_tickets ADD COLUMN {safe_column} {data_type}")
                        log_message(f"Added column {column} to All_tickets table")
                    except mysql.connector.Error as e:
                        log_message(f"Error adding column {column}: {e}")
            
            connection.commit()
            return True
    
    except mysql.connector.Error as e:
        log_message(f"Database error while checking schema: {e}")
        return False
    
    
def clear_cache(cache_type=None):
    """
    Clear cache data
    
    Args:
        cache_type: Specific cache to clear ('companies', 'time_entries', 'groups', 'agents')
                   If None, clears entire cache
    """
    if cache_type is None:
        # Clear entire cache
        if os.path.exists(CACHE_FILE):
            os.remove(CACHE_FILE)
            log_message("Cleared entire cache")
        else:
            log_message("No cache file found")
    else:
        # Clear specific cache type
        cache_data = load_cache()
        if cache_type in cache_data:
            cache_data[cache_type] = {}
            save_cache(cache_data)
            log_message(f"Cleared {cache_type} cache")
        else:
            log_message(f"Cache type '{cache_type}' not found")

def main(fetch_all=False, upload_to_db=False, direct_upload=False, clear_cache_type=None):
    """
    Main function to fetch and export Freshdesk tickets
    """
    # Handle cache clearing if requested
    if clear_cache_type:
        clear_cache(clear_cache_type)
        if clear_cache_type == 'all':
            log_message("Cache cleared. Proceeding with fresh data...")
            
    # Freshdesk credentials
    domain = "YOUR_FRESHDESK_DOMAIN.freshdesk.com"
    api_key = "YOUR_FRESHDESK_API_KEY"
    
    # Load cache
    cache_data = load_cache()
    
    # Get status mappings
    status_map = get_status_mappings()
    
    # Decide whether to fetch all tickets or just updates
    updated_since = None if fetch_all else get_last_run_timestamp()
    
    # Fetch tickets
    log_message("Fetching tickets from Freshdesk...")
    tickets = fetch_all_tickets(domain, api_key, updated_since)
    log_message(f"Total tickets fetched: {len(tickets)}")
    
    # If no tickets to process, exit early
    if not tickets:
        log_message("No tickets to process. Exiting.")
        return
    
    # Fetch reference data
    companies_map = fetch_companies(domain, api_key, cache_data)
    groups_map = fetch_groups(domain, api_key, cache_data)
    agents_map = fetch_agents(domain, api_key, cache_data)
    
    total_tickets = len(tickets)
    batch_count = (total_tickets + BATCH_SIZE - 1) // BATCH_SIZE  # Ceiling division
    
    log_message(f"Processing {total_tickets} tickets in {batch_count} batches of {BATCH_SIZE}")
    
    # Process tickets in batches
    all_ticket_data = []
    
    for batch_index in range(batch_count):
        start_idx = batch_index * BATCH_SIZE
        end_idx = min(start_idx + BATCH_SIZE, total_tickets)
        batch_tickets = tickets[start_idx:end_idx]
        
        batch_ticket_ids = [str(ticket.get('id', '')) for ticket in batch_tickets]
        log_message(f"Processing batch {batch_index + 1}/{batch_count} with {len(batch_tickets)} tickets...")
        
        # Fetch time entries for this batch of tickets
        log_message(f"Fetching time entries for batch {batch_index + 1}...")
        time_entries_map = fetch_time_entries_batch(domain, api_key, batch_ticket_ids, cache_data)
        
        log_message(f"Fetching conversations for batch {batch_index + 1}...")
        conversations_map = fetch_conversations_batch(domain, api_key, batch_ticket_ids, cache_data)
        
        # Prepare all ticket data
        log_message(f"Preparing data for batch {batch_index + 1}...")
        batch_ticket_data = []
        for ticket in tqdm(batch_tickets, desc=f"Batch {batch_index + 1}", unit="ticket"):
            ticket_id = str(ticket.get('id', ''))
            entries = time_entries_map.get(ticket_id, [])
            ticket_data = prepare_ticket_data(
                ticket, 
                time_entries_map.get(ticket_id, []), 
                conversations_map.get(ticket_id, []), 
                companies_map, 
                groups_map, 
                agents_map,
                status_map
            )
            batch_ticket_data.append(ticket_data)
        
        all_ticket_data.extend(batch_ticket_data)
        log_message(f"Batch {batch_index + 1} processed. Progress: {end_idx}/{total_tickets} tickets")
    
    # Generate a base filename (timestamp will be added by export_to_excel)
    today = datetime.now().strftime("%Y-%m-%d")
    base_filename = f"freshdesk_tickets_{today}.xlsx"
    excel_path = None
    
    # Export to Excel if not doing direct upload
    if not direct_upload:
        log_message(f"Exporting {len(all_ticket_data)} tickets to Excel...")
        excel_path = export_to_excel(all_ticket_data, base_filename)
        
        if excel_path:
            log_message(f"Excel file created successfully: {excel_path}")
    
    # Upload to database if requested
    if upload_to_db or direct_upload:
        if direct_upload:
            log_message("Skipping Excel file creation and uploading data directly to database...")
            
            # Create a temporary Excel file for the upload function to use
            temp_filename = f"temp_{base_filename.rsplit('.', 1)[0]}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
            temp_excel_path = os.path.join(EXCEL_OUTPUT_DIR, temp_filename)
            
            # Create the Excel file
            df = pd.DataFrame(all_ticket_data)
            if not os.path.exists(EXCEL_OUTPUT_DIR):
                os.makedirs(EXCEL_OUTPUT_DIR)
            df.to_excel(temp_excel_path, index=False)
            
            log_message("Uploading data to database...")
            if upload_freshdesk_excel_to_db(temp_excel_path):
                log_message("Data successfully uploaded to database!")
            else:
                log_message("Failed to upload data to database.")
            
            # Clean up temporary file
            try:
                os.remove(temp_excel_path)
            except:
                pass
                
        elif excel_path:
            log_message("Uploading Excel file to database...")
            if upload_freshdesk_excel_to_db(excel_path):
                log_message("Excel file successfully uploaded to database!")
            else:
                log_message("Failed to upload Excel file to database.")
    
    # Update last run timestamp
    new_timestamp = update_last_run_timestamp()
    log_message(f"Updated last run timestamp to {new_timestamp}")
    
    # Save cache
    save_cache(cache_data)
    log_message("Saved cache data")

if __name__ == "__main__":
    # Parse command line arguments
    parser = argparse.ArgumentParser(description='Fetch and export Freshdesk tickets to Excel')
    parser.add_argument('--all', action='store_true', help='Fetch all tickets, not just recent updates')
    parser.add_argument('--upload', action='store_true', help='Upload data to database after creating Excel file')
    parser.add_argument('--direct-upload', action='store_true', help='Skip Excel file creation and upload data directly to database')
    
    # Add cache management arguments
    parser.add_argument('--clear-cache', choices=['all', 'companies', 'time_entries', 'groups', 'agents'],
                       help='Clear specified cache before running')
    parser.add_argument('--force-refresh-companies', action='store_true',
                       help='Force refresh company data from Freshdesk')
    
    args = parser.parse_args()
    
    # Initialize log file
    if not os.path.exists('logs'):
        os.makedirs('logs')
    
    if not os.path.exists(LOG_FILE):
        with open(LOG_FILE, 'w') as f:
            f.write("")
    
    log_message("=" * 80)
    log_message(f"Starting Freshdesk to Excel export at {datetime.now()}")
    
    # Handle cache clearing
    clear_cache_type = None
    if args.clear_cache:
        clear_cache_type = 'all' if args.clear_cache == 'all' else args.clear_cache
    elif args.force_refresh_companies:
        clear_cache_type = 'companies'
    
    start_time = time.time()
    main(
        fetch_all=args.all, 
        upload_to_db=args.upload, 
        direct_upload=args.direct_upload,
        clear_cache_type=clear_cache_type
    )
    elapsed_time = time.time() - start_time
    
    log_message(f"Export completed in {elapsed_time:.2f} seconds")
    log_message("=" * 80)
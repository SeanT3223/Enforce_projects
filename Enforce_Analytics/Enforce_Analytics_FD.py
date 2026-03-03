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
import subprocess
import sys

# Configuration
MAX_WORKERS = 10
BATCH_SIZE = 100
CACHE_FILE = 'freshdesk_cache.pkl'
LOG_FILE = 'logs/freshdesk_sync.log'
LAST_RUN_FILE = 'last_run_timestamp.txt'
EXCEL_OUTPUT_DIR = 'excel_exports'

# Name standardization mapping - Freshdesk names -> Canonical names (match Kantata)
AGENT_NAME_MAPPING = {
    'Chris King': 'Christopher King',
    'Sam Taylor': 'Samuel Taylor',
    # Add more mappings as needed
}

def standardize_agent_name(agent_name):
    """
    Standardize agent names to match Kantata naming convention
    """
    if not agent_name:
        return agent_name
    return AGENT_NAME_MAPPING.get(agent_name, agent_name)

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

def get_last_run_timestamp(overlap_hours=24):
    """Get the timestamp of the last successful run with optional overlap buffer"""
    try:
        if os.path.exists(LAST_RUN_FILE):
            with open(LAST_RUN_FILE, 'r') as f:
                timestamp_str = f.read().strip()

            # Parse the timestamp and subtract overlap buffer
            from datetime import datetime, timedelta
            try:
                # Handle different timestamp formats
                if timestamp_str.endswith('Z'):
                    timestamp = datetime.fromisoformat(timestamp_str.replace('Z', '+00:00'))
                else:
                    timestamp = datetime.fromisoformat(timestamp_str)

                # Subtract overlap buffer to ensure we don't miss data
                buffered_timestamp = timestamp - timedelta(hours=overlap_hours)
                return buffered_timestamp.strftime("%Y-%m-%dT%H:%M:%SZ")

            except ValueError as e:
                log_message(f"Error parsing timestamp {timestamp_str}: {e}")
                return "1900-01-01T00:00:00Z"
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

def safe_float(value, default=0.0):
    """Safely convert value to float"""
    try:
        return float(value) if value is not None else default
    except (ValueError, TypeError):
        return default

def use_upload_utility(excel_file_path):
    """
    Use the upload_excel_to_db.py utility to upload the Excel file
    """
    try:
        # Check if upload utility exists
        upload_script = 'upload_excel_to_db.py'
        if not os.path.exists(upload_script):
            log_message(f"Upload utility {upload_script} not found. Using direct upload method.")
            return upload_freshdesk_excel_to_db(excel_file_path)
        
        # Use the upload utility
        log_message(f"Using upload utility to upload {excel_file_path}")
        result = subprocess.run([
            sys.executable, upload_script, 
            excel_file_path, 
            '--type', 'freshdesk'
        ], capture_output=True, text=True)
        
        if result.returncode == 0:
            log_message(f"Upload utility completed successfully: {result.stdout}")
            return True
        else:
            log_message(f"Upload utility failed: {result.stderr}")
            # Fallback to direct upload method
            log_message("Falling back to direct upload method...")
            return upload_freshdesk_excel_to_db(excel_file_path)
            
    except Exception as e:
        log_message(f"Error using upload utility: {e}")
        # Fallback to direct upload method
        log_message("Falling back to direct upload method...")
        return upload_freshdesk_excel_to_db(excel_file_path)

def calculate_first_response_time_hours(ticket):
    """
    Calculate first response time in hours
    Returns: float (hours) or empty string if no response yet
    """
    try:
        # Get created timestamp
        created_at = ticket.get('created_at', '')
        if not created_at:
            return ''
        
        # Get first response timestamp from stats
        stats = ticket.get('stats', {})
        first_responded_at = stats.get('first_responded_at') if stats else None
        
        if not first_responded_at:
            return ''  # No response yet
        
        # Parse timestamps
        created_time = datetime.fromisoformat(created_at.replace('Z', '+00:00'))
        response_time = datetime.fromisoformat(first_responded_at.replace('Z', '+00:00'))
        
        # Calculate difference in hours
        time_diff = response_time - created_time
        hours = time_diff.total_seconds() / 3600
        
        return round(hours, 2)
        
    except Exception as e:
        # Return empty if calculation fails
        return ''

def fetch_tickets_via_search(domain, api_key):
    """
    Use Freshdesk search API to find all tickets
    """
    tickets = []
    page = 1
    per_page = 100
    
    # Search for all tickets created after 2015 (very broad)
    query = "created_at:>'2015-01-01'"
    
    while page <= 100:  # Search API has different limits
        url = f"https://{domain}/api/v2/search/tickets?query=\"{query}\"&page={page}&per_page={per_page}"
        
        try:
            response = requests.get(url, auth=(api_key, 'X'), timeout=30)
            
            if response.status_code == 429:
                retry_after = int(response.headers.get('Retry-After', 30))
                log_message(f"Rate limit in search API. Waiting {retry_after}s...")
                time.sleep(retry_after)
                continue
                
            if response.status_code != 200:
                log_message(f"Search API error: {response.status_code}")
                break
            
            data = response.json()
            results = data.get('results', [])
            
            if not results:
                log_message(f"Search API - no more results at page {page}")
                break
                
            tickets.extend(results)
            log_message(f"Search API - page {page}: {len(results)} tickets. Total: {len(tickets)}")
            
            page += 1
            
        except Exception as e:
            log_message(f"Error in search API: {e}")
            break
    
    return tickets

def fetch_tickets_by_all_statuses(domain, api_key):
    """
    Fetch tickets by iterating through all possible statuses
    """
    all_tickets = []
    
    # All possible Freshdesk statuses
    statuses = [2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15]  # Open, Pending, Resolved, Closed, etc.
    
    for status in statuses:
        log_message(f"Fetching tickets with status {status}...")
        page = 1
        
        while page <= 50:  # Limit per status
            url = f"https://{domain}/api/v2/tickets?status={status}&page={page}&per_page=100&include=stats,company,requester"
            
            try:
                response = requests.get(url, auth=(api_key, 'X'), timeout=30)
                
                if response.status_code == 429:
                    retry_after = int(response.headers.get('Retry-After', 30))
                    log_message(f"Rate limit for status {status}. Waiting {retry_after}s...")
                    time.sleep(retry_after)
                    continue
                
                if response.status_code != 200:
                    break
                    
                data = response.json()
                if not data:
                    break
                    
                all_tickets.extend(data)
                log_message(f"Status {status}, page {page}: {len(data)} tickets")
                
                if len(data) < 100:  # Last page for this status
                    break
                    
                page += 1
                
            except Exception as e:
                log_message(f"Error fetching status {status}: {e}")
                break
    
    # Remove duplicates based on ticket ID
    unique_tickets = {}
    for ticket in all_tickets:
        ticket_id = ticket.get('id')
        if ticket_id not in unique_tickets:
            unique_tickets[ticket_id] = ticket
    
    log_message(f"Status-based fetch: {len(all_tickets)} total, {len(unique_tickets)} unique tickets")
    return list(unique_tickets.values())

def fetch_all_tickets_enhanced(domain, api_key, updated_since=None):
    """
    Enhanced function to fetch all tickets using multiple strategies
    """
    
    # Strategy 1: Try with very old date filter to get all tickets
    if updated_since is None:
        log_message("Fetching ALL tickets using enhanced method...")
        # Use a very old date to ensure we get all tickets
        updated_since = "2015-01-01T00:00:00Z"
        use_date_filter = True
    else:
        log_message(f"Fetching tickets updated since {updated_since}")
        use_date_filter = True
    
    tickets = []
    page = 1
    per_page = 100
    retry_count = 0
    consecutive_empty_pages = 0
    max_pages = 500  # Increased limit
    
    # Strategy 1: Standard endpoint with old date
    log_message("Strategy 1: Using standard endpoint with date filter...")
    
    while page <= max_pages:
        if use_date_filter:
            url = f"https://{domain}/api/v2/tickets?page={page}&per_page={per_page}&updated_since={updated_since}&include=stats,company,requester"
        else:
            url = f"https://{domain}/api/v2/tickets?page={page}&per_page={per_page}&include=stats,company,requester"
            
        try:
            response = requests.get(url, auth=(api_key, 'X'), timeout=30)
            
            # Handle rate limiting
            if response.status_code == 429:
                retry_after = response.headers.get('Retry-After', 30)
                log_message(f"Rate limit reached. Retrying in {retry_after} seconds...")
                time.sleep(int(retry_after))
                retry_count += 1
                if retry_count > 5:
                    log_message("Max retries reached. Exiting.")
                    break
                continue
            
            if response.status_code != 200:
                log_message(f"Failed to fetch tickets: {response.status_code}, {response.text}")
                consecutive_empty_pages += 1
                if consecutive_empty_pages >= 3:
                    break
                page += 1
                continue
            
            data = response.json()
            
            if not data:
                consecutive_empty_pages += 1
                log_message(f"Page {page} returned no tickets. Empty pages: {consecutive_empty_pages}")
                if consecutive_empty_pages >= 3:
                    log_message("Got 3 consecutive empty pages with standard method.")
                    break
            else:
                consecutive_empty_pages = 0
                tickets.extend(data)
                log_message(f"Fetched page {page} with {len(data)} tickets. Total so far: {len(tickets)}")
            
            page += 1
            
            if page % 10 == 0:
                time.sleep(0.5)

        except requests.exceptions.RequestException as e:
            log_message(f"An error occurred: {e}")
            retry_count += 1
            if retry_count > 5:
                break
            time.sleep(5)
    
    log_message(f"Strategy 1 complete. Fetched {len(tickets)} tickets")
    
    # Strategy 2: If we didn't get many tickets, try the search API
    if len(tickets) < 1000:
        log_message("Strategy 2: Trying search API for broader results...")
        search_tickets = fetch_tickets_via_search(domain, api_key)
        if len(search_tickets) > len(tickets):
            log_message(f"Search API found {len(search_tickets)} tickets (better than {len(tickets)})")
            return search_tickets
    
    # Strategy 3: Try fetching by status
    if len(tickets) < 1000:
        log_message("Strategy 3: Trying to fetch by all statuses...")
        status_tickets = fetch_tickets_by_all_statuses(domain, api_key)
        if len(status_tickets) > len(tickets):
            log_message(f"Status-based fetch found {len(status_tickets)} tickets")
            return status_tickets
    
    return tickets

def fetch_tickets_alternative(domain, api_key):
    """Alternative method to fetch tickets using different parameters"""
    tickets = []
    page = 1
    per_page = 100
    
    log_message("Trying alternative fetch with order_by parameter...")
    
    while page <= 50:  # Try first 50 pages
        url = f"https://{domain}/api/v2/tickets?page={page}&per_page={per_page}&order_by=created_at&order_type=asc"
        
        try:
            response = requests.get(url, auth=(api_key, 'X'), timeout=30)
            
            if response.status_code == 429:
                retry_after = int(response.headers.get('Retry-After', 30))
                log_message(f"Rate limit in alternative fetch. Waiting {retry_after}s...")
                time.sleep(retry_after)
                continue
                
            if response.status_code != 200:
                break
                
            data = response.json()
            if not data:
                break
                
            tickets.extend(data)
            log_message(f"Alternative method - page {page}: {len(data)} tickets. Total: {len(tickets)}")
            
            page += 1
            
        except Exception as e:
            log_message(f"Error in alternative fetch: {e}")
            break
    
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

def fetch_companies(domain, api_key, cache_data):
    """
    Fetch all companies from Freshdesk with caching - NOW INCLUDES FULL COMPANY DATA
    Auto-refreshes cache if older than 24 hours to pick up new companies
    """
    # Check if we have companies in cache AND when they were last updated
    cache_age_hours = 24  # Refresh company cache every 24 hours

    cached_companies = cache_data.get('companies', {})
    cache_is_valid = False

    if cached_companies and len(cached_companies) > 50:
        # Check if the cache is in the new format (dict) or old format (string)
        first_company = next(iter(cached_companies.values()))
        if isinstance(first_company, dict) and 'custom_fields' in first_company:
            # Check if we have a timestamp for when companies were last fetched
            companies_last_updated = cache_data.get('companies_last_updated')

            if companies_last_updated:
                try:
                    last_update_time = datetime.fromisoformat(companies_last_updated)
                    time_since_update = datetime.now() - last_update_time
                    hours_since_update = time_since_update.total_seconds() / 3600

                    if hours_since_update < cache_age_hours:
                        log_message(f"Using {len(cached_companies)} companies from cache (updated {hours_since_update:.1f}h ago)")
                        return cached_companies
                    else:
                        log_message(f"Company cache is {hours_since_update:.1f}h old (>{cache_age_hours}h), refreshing to pick up new companies...")
                except Exception as e:
                    log_message(f"Error checking company cache age: {e}, refreshing companies...")
            else:
                log_message("No timestamp in company cache, refreshing to pick up new companies...")
        else:
            log_message(f"Cache contains old format data, refreshing companies...")
            cache_is_valid = False
    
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
                # Store the FULL company object, not just the name
                companies[company_id] = {
                    'name': company.get('name', ''),
                    'custom_fields': company.get('custom_fields', {}),
                    'full_data': company  # Store everything in case we need other fields
                }
            
            if len(data) < per_page:
                break

            page += 1

        except requests.exceptions.RequestException as e:
            log_message(f"An error occurred fetching companies: {e}")
            break

    # Update cache with companies and timestamp
    cache_data['companies'] = companies
    cache_data['companies_last_updated'] = datetime.now().isoformat()

    log_message(f"Fetched {len(companies)} companies with full data including custom fields (cache timestamp updated)")
    return companies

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
    Auto-refreshes cache if older than 24 hours to pick up new hires
    """
    # Check if we have agents in cache AND when they were last updated
    cache_age_hours = 24  # Refresh agent cache every 24 hours

    if cache_data.get('agents') and len(cache_data['agents']) > 0:
        # Check if we have a timestamp for when agents were last fetched
        agents_last_updated = cache_data.get('agents_last_updated')

        if agents_last_updated:
            try:
                last_update_time = datetime.fromisoformat(agents_last_updated)
                time_since_update = datetime.now() - last_update_time
                hours_since_update = time_since_update.total_seconds() / 3600

                if hours_since_update < cache_age_hours:
                    log_message(f"Using {len(cache_data['agents'])} agents from cache (updated {hours_since_update:.1f}h ago)")
                    return cache_data['agents']
                else:
                    log_message(f"Agent cache is {hours_since_update:.1f}h old (>{cache_age_hours}h), refreshing to pick up new hires...")
            except Exception as e:
                log_message(f"Error checking cache age: {e}, refreshing agents...")
        else:
            log_message("No timestamp in cache, refreshing agents to pick up new hires...")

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
    
    # Update cache with agents and timestamp
    cache_data['agents'] = agents
    cache_data['agents_last_updated'] = datetime.now().isoformat()

    log_message(f"Fetched {len(agents)} agents (cache timestamp updated)")
    return agents

def prepare_ticket_data(ticket, time_entries, companies_map, groups_map, agents_map, status_map):
    """
    Extract and prepare ticket data for Excel export with Company custom field support
    """
    # Ensure ticket ID is properly formatted as integer string (remove any decimal places)
    raw_id = ticket.get('id', '')
    if raw_id:
        try:
            # Convert to int first to remove any decimal, then back to string
            ticket_id = str(int(float(raw_id)))
        except (ValueError, TypeError):
            ticket_id = str(raw_id)
    else:
        ticket_id = ''
    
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
    
    # IMPORTANT: Use closed_at from stats instead of updated_at for the closed date
    # The updated_at field gets modified whenever any API call updates the ticket (even just hours billing)
    # The closed_at field in stats is the actual timestamp when the ticket was closed/resolved
    stats = ticket.get('stats', {})
    closed_at = stats.get('closed_at', '') if stats else ''
    resolved_at = stats.get('resolved_at', '') if stats else ''

    # Prefer closed_at, fall back to resolved_at, then updated_at as last resort
    actual_closed_date = closed_at or resolved_at or ticket.get('updated_at', '')

    if actual_closed_date:
        try:
            closed_date = datetime.fromisoformat(actual_closed_date.replace('Z', '+00:00'))
            updated_at_formatted = closed_date.strftime("%Y-%m-%d %H:%M:%S")
        except:
            updated_at_formatted = actual_closed_date
    else:
        updated_at_formatted = ""
    
    # Calculate first response time in hours
    first_response_time_hours = calculate_first_response_time_hours(ticket)
    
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
    
    # Get tags
    tags_list = ticket.get('tags', [])
    tags = ", ".join(tags_list) if tags_list else ""
    
    # Get group name if available
    group_id = ticket.get('group_id')
    group_name = groups_map.get(group_id, str(group_id)) if group_id else ''
    
    # Get agent name if available and standardize it to match Kantata naming
    responder_id = ticket.get('responder_id')
    agent_name = agents_map.get(responder_id, str(responder_id)) if responder_id else ''
    agent_name = standardize_agent_name(agent_name)  # Standardize to match Kantata
    
    # Get contact information from the requester object
    requester = ticket.get('requester', {})
    contact_name = requester.get('name', '') if requester else ''
    contact_email = requester.get('email', '') if requester else ''
    
    # FIXED: Get company information from COMPANY'S CUSTOM FIELDS, not ticket's
    ticket_company_id = ticket.get('company_id', '')  # This is the ID that points to the company
    company_name = ''
    final_company_id = ''
    
    if ticket_company_id and ticket_company_id in companies_map:
        company_data = companies_map[ticket_company_id]
        
        # Handle both old cache format (string) and new format (dict)
        if isinstance(company_data, str):
            # Old cache format - company_data is just the name
            company_name = company_data
            final_company_id = str(ticket_company_id)  # Use ticket's company_id as fallback
            log_message(f"Ticket {ticket_id}: Using old cache format, company_id={final_company_id}", print_to_console=False)
        elif isinstance(company_data, dict):
            # New cache format - company_data has name and custom_fields
            company_name = company_data.get('name', '')
            
            # Get the custom company_id from the COMPANY's custom_fields
            company_custom_fields = company_data.get('custom_fields', {})
            custom_company_id_from_company = company_custom_fields.get('company_id', '')
            
            if custom_company_id_from_company:
                final_company_id = str(custom_company_id_from_company)
                log_message(f"Ticket {ticket_id}: Found custom company_id '{final_company_id}' in company {ticket_company_id} ({company_name})", print_to_console=False)
            else:
                # Fallback to the ticket's company_id if company doesn't have custom field
                final_company_id = str(ticket_company_id)
                log_message(f"Ticket {ticket_id}: No custom company_id found, using default {final_company_id}", print_to_console=False)
        else:
            # Unexpected format
            log_message(f"Ticket {ticket_id}: Unexpected company_data format: {type(company_data)}", print_to_console=False)
            final_company_id = str(ticket_company_id)
    else:
        # No company associated with ticket
        log_message(f"Ticket {ticket_id}: No company found for company_id {ticket_company_id}", print_to_console=False)
    
    # Map association_type integer to meaningful text
    association_type_map = {
        1: "Parent",
        2: "Child", 
        3: "Related",
        4: "Duplicate",
        5: "Linked",
        0: "None"
    }
    
    association_type_num = ticket.get('association_type', 0)
    association_type = association_type_map.get(association_type_num, f"Type {association_type_num}")
    
    # If association_type is 0 or empty, try to get meaningful info from source or type
    if association_type_num == 0 or association_type == "None":
        # Source mapping
        source_map = {
            1: "Email",
            2: "Portal", 
            3: "Phone",
            4: "Chat",
            5: "Feedback Widget",
            6: "Outbound Email",
            7: "eCommerce",
            8: "Survey"
        }
        
        source_num = ticket.get('source', 0)
        if source_num > 0:
            association_type = f"Source: {source_map.get(source_num, f'Source {source_num}')}"
        else:
            # Fall back to ticket type
            ticket_type = ticket.get('type', '')
            if ticket_type:
                association_type = f"Type: {ticket_type}"
    
    # Calculate hours remaining if we have estimates
    hours_estimate_str = custom_fields.get('cf_hours_estimate', '')
    hours_remaining = ''
    if hours_estimate_str:
        try:
            hours_estimate = float(hours_estimate_str)
            hours_remaining = round(max(0, hours_estimate - actual_hours), 2)
        except (ValueError, TypeError):
            hours_remaining = ''

    # Extract subdomain from custom fields (check all three possible subdomain fields)
    subdomain = (
        custom_fields.get('cf_subdomain194446', '') or
        custom_fields.get('cf_subdomain246901', '') or
        custom_fields.get('cf_subdomain944062', '') or
        ''
    )

    # Get the primary Type field
    ticket_type = ticket.get('type', '')

    # Determine primary domain based on Type and Subdomain
    # Define subdomain to primary domain mapping
    subdomain_mapping = {
        # Talent subdomains
        'Recruiting': 'Talent',
        'Onboarding': 'Talent',
        'Performance Management': 'Talent',
        'Compensation': 'Talent',
        'Document Management': 'Talent',

        # Benefits subdomains
        'Open Enrollment': 'Benefits',

        # Integrations subdomains
        'Carrier Feed': 'Integrations',

        # WFM subdomains
        'Time & Attendance': 'WFM',
        'Advanced Scheduling': 'WFM',

        # GL subdomains
        'GL': 'General Ledger',

        # Core HR subdomains
        'System Access': 'Core HR',
        'Password Reset': 'Core HR',

        # Project Management subdomains
        'Change Management': 'Project Management',
        'Testing': 'Project Management',

        # Data subdomains
        'Document Management': 'Data',
    }

    # Primary domains list
    primary_domains = [
        'Integrations', 'WFM', 'Payroll', 'Data', 'Reporting',
        'Benefits', 'Talent', 'Project Management', 'Core HR', 'General Ledger'
    ]

    # Determine the primary domain
    domain = ''

    # Priority 1: If Type is already a primary domain, use it
    if ticket_type in primary_domains:
        domain = ticket_type
    # Priority 2: If subdomain exists and maps to a primary domain, use the mapping
    elif subdomain and subdomain in subdomain_mapping:
        domain = subdomain_mapping[subdomain]
    # Priority 3: If Type maps to a primary domain via subdomain mapping, use it
    elif ticket_type in subdomain_mapping:
        domain = subdomain_mapping[ticket_type]
    # Priority 4: If Type is not empty, use it as-is (will need manual review)
    elif ticket_type:
        domain = ticket_type

    # Map ticket data to database columns with Company_id support
    return {
        'Ticket_id': ticket_id,
        'Subject': ticket.get('subject', ''),
        'Tags': tags,
        'Group': group_name,
        'Agent': agent_name,
        'Type': domain,  # Store mapped primary domain in Type column
        'Subdomain': subdomain,
        'Priority': priority,
        'Does This Have A Hard Deadline?': custom_fields.get('cf_does_this_have_a_hard_deadline', ''),
        'ETC Date': custom_fields.get('cf_etc', ''),
        'Status': status,
        'Was the issue Resolved?': 'Yes' if status in ['Closed', 'Resolved', 'Completed'] else 'No',
        'Hours Estimate': custom_fields.get('cf_hours_estimate', ''),
        'Actual_hours': round(actual_hours, 2),
        'Hours_remaining': hours_remaining,
        'Association_type': association_type,
        'Company': company_name,
        'Company_id': final_company_id,  # This will now be '3861211' from company's custom fields
        'Contact_name': contact_name,
        'Contact_email': contact_email,
        'First_response': first_response_time_hours,
        'Created_at': created_at_formatted,
        'Updated_at': updated_at_formatted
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
    
    # Convert to DataFrame and ensure Ticket_id stays as string
    df = pd.DataFrame(tickets_data)
    if 'Ticket_id' in df.columns:
        df['Ticket_id'] = df['Ticket_id'].astype(str)
    
    # Reorder columns for better readability with Company_id included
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
        'Status',
        'Was the issue Resolved?',
        'Hours Estimate',
        'Actual_hours',
        'Hours_remaining',
        'Association_type',
        'Company',
        'Company_id',          # NEW: Include Company_id in export
        'Contact_name',
        'Contact_email',
        'First_response',
        'Created_at',
        'Updated_at'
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
            
            # Add "Total Hours" label (moved to safe column to avoid database import issues)
            safe_label_column = len(df.columns) + 1  # Put it beyond the actual data columns
            worksheet.cell(row=total_row, column=safe_label_column).value = "Total Hours"
            worksheet.cell(row=total_row, column=safe_label_column).font = Font(bold=True)
            
            # Add sum formula
            sum_formula = f"=SUM({get_column_letter(hours_col)}2:{get_column_letter(hours_col)}{len(df)+1})"
            worksheet.cell(row=total_row, column=hours_col).value = sum_formula
            worksheet.cell(row=total_row, column=hours_col).font = Font(bold=True)
            
            # Add date range information (moved to a safe column to avoid database import issues)
            if len(df) > 0 and 'Created_at' in df.columns:
                try:
                    min_date = pd.to_datetime(df['Created_at']).min().strftime('%Y-%m-%d')
                    max_date = pd.to_datetime(df['Updated_at']).max().strftime('%Y-%m-%d')
                    date_range = f"Date Range: {min_date} to {max_date}"
                    # Put date range in a column that won't interfere with data import (beyond the data columns)
                    safe_column = len(df.columns) + 2  # Put it well beyond the actual data
                    worksheet.cell(row=total_row+2, column=safe_column).value = date_range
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

def verify_ticket_exists(domain, api_key, ticket_id):
    """
    Verify if a ticket exists in Freshdesk by attempting to fetch it
    Returns True if exists, False if deleted (404)
    """
    try:
        url = f"https://{domain}/api/v2/tickets/{ticket_id}"
        response = requests.get(url, auth=(api_key, 'X'))

        if response.status_code == 404:
            return False  # Ticket deleted
        elif response.status_code == 200:
            return True  # Ticket exists
        else:
            # For other errors, assume ticket exists to be safe
            log_message(f"Warning: Unexpected status {response.status_code} for ticket {ticket_id}")
            return True
    except Exception as e:
        log_message(f"Error verifying ticket {ticket_id}: {e}")
        return True  # Assume exists on error to be safe

def check_for_deleted_tickets_incremental(connection, domain, api_key):
    """
    Check for deleted tickets during incremental sync by verifying all active tickets
    This runs on every sync to catch deletions without requiring full reconciliation
    """
    try:
        cursor = connection.cursor()

        # Get all non-deleted tickets from database
        cursor.execute("""
            SELECT Ticket_id FROM All_tickets
            WHERE deleted_at IS NULL
        """)
        db_tickets = [str(row[0]) for row in cursor.fetchall()]

        if not db_tickets:
            log_message("No active tickets to verify")
            return 0

        log_message(f"Verifying {len(db_tickets)} active tickets for deletions...")

        deleted_tickets = []

        # Check each ticket in batches to respect rate limits
        from tqdm import tqdm
        for ticket_id in tqdm(db_tickets, desc="Checking tickets", unit="ticket"):
            if not verify_ticket_exists(domain, api_key, ticket_id):
                deleted_tickets.append(ticket_id)
            time.sleep(0.1)  # Rate limiting: 10 requests per second

        # Delete the tickets that no longer exist
        if deleted_tickets:
            log_message(f"Found {len(deleted_tickets)} deleted tickets, removing from database...")

            placeholders = ','.join(['%s'] * len(deleted_tickets))
            cursor.execute(f"""
                DELETE FROM All_tickets
                WHERE Ticket_id IN ({placeholders})
            """, deleted_tickets)

            connection.commit()
            log_message(f"Removed {cursor.rowcount} deleted tickets from database")

            # Log sample for verification
            if len(deleted_tickets) <= 10:
                log_message(f"Deleted ticket IDs: {', '.join(deleted_tickets)}")
            else:
                log_message(f"Deleted ticket IDs (first 10): {', '.join(deleted_tickets[:10])}")
        else:
            log_message("All tickets verified - no deletions found")

        cursor.close()
        return len(deleted_tickets)

    except Exception as e:
        log_message(f"Error checking for deleted tickets: {e}")
        return 0

def reconcile_deleted_tickets(connection, current_ticket_ids):
    """
    Mark tickets as deleted if they no longer exist in Freshdesk API
    This handles the edge case where tickets are deleted in Freshdesk
    DEPRECATED: Use check_for_deleted_tickets_incremental instead for daily syncs
    This function is only used during full monthly syncs for efficiency
    """
    try:
        cursor = connection.cursor()

        # Get all ticket IDs currently in database that aren't marked as deleted
        cursor.execute("""
            SELECT Ticket_id FROM All_tickets
            WHERE deleted_at IS NULL
        """)
        db_ticket_ids = {str(row[0]) for row in cursor.fetchall()}

        # Find tickets in database but not in current API fetch
        orphaned_tickets = db_ticket_ids - current_ticket_ids

        if orphaned_tickets:
            log_message(f"Found {len(orphaned_tickets)} tickets that no longer exist in Freshdesk API")

            # Delete them permanently (not soft delete)
            placeholders = ','.join(['%s'] * len(orphaned_tickets))
            cursor.execute(f"""
                DELETE FROM All_tickets
                WHERE Ticket_id IN ({placeholders})
            """, list(orphaned_tickets))

            connection.commit()
            log_message(f"Removed {cursor.rowcount} deleted tickets from database")

            # Log sample of deleted tickets for verification
            if len(orphaned_tickets) <= 10:
                log_message(f"Deleted ticket IDs: {', '.join(list(orphaned_tickets)[:10])}")
            else:
                log_message(f"Deleted ticket IDs (first 10): {', '.join(list(orphaned_tickets)[:10])}")
        else:
            log_message("No orphaned tickets found - all database tickets exist in Freshdesk")

        cursor.close()
        return len(orphaned_tickets)

    except Exception as e:
        log_message(f"Error during ticket reconciliation: {e}")
        return 0

def main(fetch_all=False, upload_to_db=False, direct_upload=False, use_utility=False, database_name='Enforce_Analytics'):
    """
    Main function to fetch and export Freshdesk tickets
    """
    # Freshdesk credentials
    domain = "YOUR_FRESHDESK_DOMAIN.freshdesk.com"
    api_key = "YOUR_FRESHDESK_API_KEY"

    # Load cache
    cache_data = load_cache()

    # Get status mappings
    status_map = get_status_mappings()

    # Decide whether to fetch all tickets or just updates
    updated_since = None if fetch_all else get_last_run_timestamp()

    # Fetch tickets using enhanced method
    log_message("Fetching tickets from Freshdesk...")
    if updated_since:
        log_message(f"Using incremental sync since: {updated_since}")
    else:
        log_message("Using full sync (all tickets)")

    tickets = fetch_all_tickets_enhanced(domain, api_key, updated_since)
    log_message(f"Total tickets fetched: {len(tickets)}")

    # Data validation logging
    if tickets:
        from datetime import datetime
        ticket_dates = [t.get('created_at', '') for t in tickets if t.get('created_at')]
        if ticket_dates:
            ticket_dates.sort()
            log_message(f"Date range: {ticket_dates[0]} to {ticket_dates[-1]}")

        # Check for potential gaps
        if updated_since and len(tickets) == 0:
            log_message("WARNING: No tickets found for incremental sync - possible gap!")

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
        
        # Prepare all ticket data
        log_message(f"Preparing data for batch {batch_index + 1}...")
        batch_ticket_data = []
        for ticket in tqdm(batch_tickets, desc=f"Batch {batch_index + 1}", unit="ticket"):
            ticket_id = str(ticket.get('id', ''))
            ticket_data = prepare_ticket_data(
                ticket, 
                time_entries_map.get(ticket_id, []), 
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
            
            # Create the Excel file and ensure Ticket_id stays as string
            df = pd.DataFrame(all_ticket_data)
            if 'Ticket_id' in df.columns:
                df['Ticket_id'] = df['Ticket_id'].astype(str)
            if not os.path.exists(EXCEL_OUTPUT_DIR):
                os.makedirs(EXCEL_OUTPUT_DIR)
            df.to_excel(temp_excel_path, index=False)
            
            log_message("Uploading data to database...")
            if use_utility:
                upload_success = use_upload_utility(temp_excel_path)
            else:
                upload_success = upload_freshdesk_excel_to_db(temp_excel_path)
            
            if upload_success:
                log_message("Data successfully uploaded to database!")
                print("Success! Data directly uploaded to database.")
            else:
                log_message("Failed to upload data to database.")
                print("Error: Failed to upload data to database.")
            
            # Clean up temporary file
            try:
                os.remove(temp_excel_path)
                log_message(f"Temporary file {temp_excel_path} removed")
            except Exception as e:
                log_message(f"Error removing temporary file: {e}")
                
        elif excel_path:
            log_message("Uploading Excel file to database...")
            if use_utility:
                upload_success = use_upload_utility(excel_path)
            else:
                upload_success = upload_freshdesk_excel_to_db(excel_path)
            
            if upload_success:
                log_message("Excel file successfully uploaded to database!")
                print("Success! Excel file uploaded to database.")
            else:
                log_message("Failed to upload Excel file to database.")
                print("Error: Failed to upload Excel file to database.")
    
    # Reconciliation: Check for deleted tickets
    deleted_count = 0
    if (upload_to_db or direct_upload) and fetch_all:
        # Only run reconciliation during full syncs (--all flag)
        log_message("\n=== Checking for Deleted Tickets ===")
        connection = mysql.connector.connect(
            host='YOUR_DB_HOST',
            database='Enforce_Analytics',
            user='YOUR_DB_USER',
            password='YOUR_DB_PASSWORD',
            buffered=True
        )

        # Full sync: Use efficient set comparison
        log_message("Using full reconciliation (comparing all tickets)")
        current_ticket_ids = {str(ticket.get('id', '')) for ticket in tickets}
        deleted_count = reconcile_deleted_tickets(connection, current_ticket_ids)

        connection.close()

    # Update last run timestamp only if NOT doing --all
    if not fetch_all:
        new_timestamp = update_last_run_timestamp()
        log_message(f"Updated last run timestamp to {new_timestamp}")
    else:
        log_message("Skipping timestamp update for --all flag")

    # Save cache
    save_cache(cache_data)
    log_message("Saved cache data")

    print("\n=== Process Complete ===")
    print(f"Processed {len(all_ticket_data)} tickets")
    if deleted_count > 0:
        print(f"Removed {deleted_count} deleted tickets from database")
    if excel_path:
        print(f"Excel file created: {excel_path}")
    elif direct_upload:
        print("Data directly uploaded to database (no Excel file saved)")
    print("=" * 40)

if __name__ == "__main__":
    # Parse command line arguments
    parser = argparse.ArgumentParser(description='Fetch and export Freshdesk tickets to Excel')
    parser.add_argument('--all', action='store_true', help='Fetch all tickets, not just recent updates')
    parser.add_argument('--upload', action='store_true', help='Upload data to database after creating Excel file')
    parser.add_argument('--direct-upload', action='store_true', help='Skip Excel file creation and upload data directly to database')
    parser.add_argument('--use-utility', action='store_true', help='Use upload_excel_to_db.py utility for database uploads')
    parser.add_argument('--database', default='Enforce_Analytics', help='Database name to use (default: Enforce_Analytics)')
    parser.add_argument('--refresh-cache', action='store_true', help='Force refresh of cached companies, agents, and groups (use when new companies are added)')
    args = parser.parse_args()

    # Handle --refresh-cache flag
    if args.refresh_cache:
        if os.path.exists(CACHE_FILE):
            os.remove(CACHE_FILE)
            print(f"Cache file {CACHE_FILE} deleted. Fresh data will be fetched.")
        else:
            print("No cache file found. Fresh data will be fetched.")
    
    # Initialize log file
    if not os.path.exists('logs'):
        os.makedirs('logs')
    
    if not os.path.exists(LOG_FILE):
        with open(LOG_FILE, 'w') as f:
            f.write("")
    
    log_message("=" * 80)
    log_message(f"Starting Freshdesk to Excel export at {datetime.now()}")
    
    start_time = time.time()
    try:
        main(fetch_all=args.all, upload_to_db=args.upload, direct_upload=args.direct_upload, 
             use_utility=args.use_utility, database_name=args.database)
    except KeyboardInterrupt:
        print("\n\nProcess interrupted by user.")
        log_message("Script interrupted by user")
    except Exception as e:
        print(f"\nERROR: {e}")
        import traceback
        traceback.print_exc()
        log_message(f"Script failed with error: {e}")
    
    elapsed_time = time.time() - start_time
    log_message(f"Export completed in {elapsed_time:.2f} seconds")
    log_message("=" * 80)
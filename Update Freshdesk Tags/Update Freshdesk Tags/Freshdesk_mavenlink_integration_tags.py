import requests
import json
import time
from datetime import datetime, timedelta
import os
import logging
import argparse
import re
from concurrent.futures import ThreadPoolExecutor
from tqdm import tqdm

# Configuration
MAX_WORKERS = 10
LOG_DIR = 'logs'
LOG_FILE = os.path.join(LOG_DIR, 'mavenlink_freshdesk_integration.log')
CACHE_DIR = 'cache'
MAVENLINK_CACHE_FILE = os.path.join(CACHE_DIR, 'mavenlink_cache.json')
FRESHDESK_CACHE_FILE = os.path.join(CACHE_DIR, 'freshdesk_cache.json')

# Status mappings
FRESHDESK_STATUS_MAP = {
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

# API credentials
MAVENLINK_API_KEY = "YOUR_KANTATA_API_KEY"
FRESHDESK_DOMAIN = "YOUR_FRESHDESK_DOMAIN.freshdesk.com"
FRESHDESK_API_KEY = "YOUR_FRESHDESK_API_KEY"

# Setup logging
def setup_logging(log_level=logging.INFO):
    """Set up logging configuration"""
    os.makedirs(LOG_DIR, exist_ok=True)
    
    logging.basicConfig(
        level=log_level,
        format='%(asctime)s - %(name)s - %(levelname)s - %(message)s',
        handlers=[
            logging.FileHandler(LOG_FILE),
            logging.StreamHandler()
        ]
    )
    return logging.getLogger('mavenlink_freshdesk_integration')

# Force clear cache at beginning of script
def clear_cache():
    """Force clear all cache files"""
    import os
    cache_files = [MAVENLINK_CACHE_FILE, FRESHDESK_CACHE_FILE]
    for cache_file in cache_files:
        if os.path.exists(cache_file):
            try:
                os.remove(cache_file)
                print(f"Cleared cache file: {cache_file}")
            except Exception as e:
                print(f"Failed to clear cache {cache_file}: {e}")

# Clear cache before anything else
clear_cache()

# Cache utilities
def ensure_cache_dir():
    """Ensure cache directory exists"""
    os.makedirs(CACHE_DIR, exist_ok=True)

def load_cache(cache_file):
    """Load data from cache file"""
    if os.path.exists(cache_file):
        try:
            with open(cache_file, 'r') as f:
                return json.load(f)
        except Exception as e:
            logging.warning(f"Failed to load cache from {cache_file}: {e}")
    return {}

def save_cache(data, cache_file):
    """Save data to cache file"""
    ensure_cache_dir()
    try:
        with open(cache_file, 'w') as f:
            json.dump(data, f, indent=2)
    except Exception as e:
        logging.warning(f"Failed to save cache to {cache_file}: {e}")

class MavenlinkClient:
    """Client for interacting with the Mavenlink API"""
    
    def __init__(self, api_key, logger):
        self.api_key = api_key
        self.base_url = "https://api.mavenlink.com/api/v1"
        self.headers = {
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
            "Content-Type": "application/json",
            "User-Agent": "Python/MavenlinkClient"
        }
        self.logger = logger
        self.cache = load_cache(MAVENLINK_CACHE_FILE)
    
    def _request(self, endpoint, method="GET", params=None, data=None):
        """Make a request to the Mavenlink API with retry logic and better error handling"""
        url = f"{self.base_url}/{endpoint}"
        max_retries = 3
        retry_count = 0
        request_timeout = 30  # Increased timeout for reliability
        
        # Don't retry for specific error codes
        no_retry_codes = [400, 401, 403, 404]
        
        while retry_count < max_retries:
            try:
                self.logger.debug(f"Sending {method} request to {endpoint}")
                
                if method == "GET":
                    response = requests.get(url, headers=self.headers, params=params, timeout=request_timeout)
                elif method == "POST":
                    response = requests.post(url, headers=self.headers, json=data, timeout=request_timeout)
                elif method == "PUT":
                    response = requests.put(url, headers=self.headers, json=data, timeout=request_timeout)
                elif method == "DELETE":
                    response = requests.delete(url, headers=self.headers, timeout=request_timeout)
                else:
                    raise ValueError(f"Unsupported HTTP method: {method}")
                
                # Handle rate limiting
                if response.status_code == 429:
                    retry_after = int(response.headers.get('Retry-After', 60))
                    self.logger.warning(f"Rate limit hit. Waiting for {retry_after} seconds...")
                    time.sleep(retry_after)
                    retry_count += 1
                    continue
                
                # Handle client and server errors differently
                if response.status_code != 200:
                    # Log the error
                    self.logger.error(f"API error: HTTP {response.status_code}, {response.text}")
                    
                    # For specific error codes, don't retry
                    if response.status_code in no_retry_codes:
                        if response.status_code == 404:
                            self.logger.warning(f"Resource not found: {endpoint}")
                        return None
                    
                    # For other errors, use exponential backoff
                    retry_count += 1
                    if retry_count < max_retries:
                        wait_time = 2 ** retry_count
                        self.logger.info(f"Retrying in {wait_time} seconds... (Attempt {retry_count+1}/{max_retries})")
                        time.sleep(wait_time)
                    continue
                
                return response.json()
            
            except requests.exceptions.Timeout as e:
                self.logger.error(f"Request timed out after {request_timeout}s: {e}")
                retry_count += 1
                if retry_count < max_retries:
                    wait_time = 2 ** retry_count
                    self.logger.info(f"Retrying in {wait_time} seconds... (Attempt {retry_count+1}/{max_retries})")
                    time.sleep(wait_time)
                else:
                    self.logger.error(f"Max retries reached for endpoint {endpoint}")
                    return None
            
            except requests.exceptions.RequestException as e:
                self.logger.error(f"Request error: {e}")
                retry_count += 1
                if retry_count < max_retries:
                    wait_time = 2 ** retry_count
                    self.logger.info(f"Retrying in {wait_time} seconds... (Attempt {retry_count+1}/{max_retries})")
                    time.sleep(wait_time)
                else:
                    self.logger.error(f"Max retries reached for endpoint {endpoint}")
                    return None
    
    def get_workspaces(self, force_refresh=False):
        """Get all workspaces/projects with caching and better error handling"""
        cache_key = 'workspaces'
        
        # Use cached data if available and not forcing refresh
        if not force_refresh and cache_key in self.cache:
            self.logger.info(f"Using {len(self.cache[cache_key])} workspaces from cache")
            return self.cache[cache_key]
        
        self.logger.info("Fetching workspaces from Mavenlink API...")
        workspaces = {}
        page = 1
        per_page = 200
        
        while True:
            params = {"page": page, "per_page": per_page}
            response = self._request("workspaces", params=params)
            
            if not response or "workspaces" not in response:
                break
            
            batch_workspaces = response.get("workspaces", {})
            
            # Process workspaces data
            for workspace_id, workspace in batch_workspaces.items():
                workspaces[workspace_id] = {
                    "id": workspace_id,
                    "title": workspace.get("title", ""),
                    "description": workspace.get("description", "")
                }
            
            self.logger.debug(f"Fetched page {page} with {len(batch_workspaces)} workspaces")
            
            if len(batch_workspaces) < per_page:
                break
                
            page += 1
        
        # Update cache
        self.cache[cache_key] = workspaces
        save_cache(self.cache, MAVENLINK_CACHE_FILE)
        
        self.logger.info(f"Fetched {len(workspaces)} workspaces")
        return workspaces
    
    def get_stories(self, force_refresh=False):
        """Get all stories/tasks with caching"""
        cache_key = 'stories'
        
        # Use cached data if available and not forcing refresh
        if not force_refresh and cache_key in self.cache:
            self.logger.info(f"Using {len(self.cache[cache_key])} stories/tasks from cache")
            return self.cache[cache_key]
        
        self.logger.info("Fetching stories/tasks from Mavenlink API...")
        stories = {}
        page = 1
        per_page = 200
        
        while True:
            params = {"page": page, "per_page": per_page}
            response = self._request("stories", params=params)
            
            if not response or "stories" not in response:
                break
            
            batch_stories = response.get("stories", {})
            
            # Process stories data
            for story_id, story in batch_stories.items():
                stories[story_id] = {
                    "id": story_id,
                    "title": story.get("title", ""),
                    "workspace_id": story.get("workspace_id", "")
                }
            
            self.logger.debug(f"Fetched page {page} with {len(batch_stories)} stories/tasks")
            
            if len(batch_stories) < per_page:
                break
                
            page += 1
        
        # Update cache
        self.cache[cache_key] = stories
        save_cache(self.cache, MAVENLINK_CACHE_FILE)
        
        self.logger.info(f"Fetched {len(stories)} stories/tasks")
        return stories
    
    def get_time_entries(self, days_back=365, force_refresh=True):
        """Get time entries with improved approaches to find recent entries"""
        cache_key = f'time_entries_{days_back}'
        
        # Always force refresh to ensure we get latest data
        force_refresh = True
        
        # Calculate date range
        end_date = datetime.now().strftime("%Y-%m-%d")
        start_date = (datetime.now() - timedelta(days=days_back)).strftime("%Y-%m-%d")
        
        # Use the properly documented date parameter format (colon-separated)
        date_range = f"{start_date}:{end_date}"
        
        self.logger.info(f"Fetching time entries from {start_date} to {end_date}")
        time_entries = {}
        
        # First try: Use the documented date_performed_between parameter
        page = 1
        per_page = 200
        max_pages = 50
        consecutive_empty_pages = 0
        
        # Convert string dates to datetime objects for filtering
        try:
            start_date_obj = datetime.strptime(start_date, "%Y-%m-%d")
            end_date_obj = datetime.strptime(end_date, "%Y-%m-%d") + timedelta(days=1)  # Include end date
        except ValueError as e:
            self.logger.error(f"Date parsing error: {e}")
            return {}
        
        self.logger.info("Attempt 1: Using documented date_performed_between parameter")
        while page <= max_pages:
            params = {
                "per_page": per_page,
                "page": page,
                "date_performed_between": date_range,
                "order": "updated_at:desc"  # Sort by most recently updated first
            }
            
            self.logger.info(f"Fetching page {page} with date range {start_date} to {end_date}")
            response = self._request("time_entries", params=params)
            
            if not response or "time_entries" not in response:
                self.logger.warning("No time entries in response or error occurred")
                break
            
            batch_entries = response.get("time_entries", {})
            
            if not batch_entries:
                self.logger.warning("No time entries found in this batch")
                break
            
            # Apply client-side date filtering to be absolutely sure
            entries_for_date_range = []
            for entry_id, entry_data in batch_entries.items():
                entry_data['id'] = entry_id  # Add ID to the entry data
                
                # Check if entry is within our date range
                entry_date_str = entry_data.get('date_performed', '')
                if entry_date_str:
                    try:
                        entry_date = datetime.strptime(entry_date_str, "%Y-%m-%d")
                        if start_date_obj <= entry_date < end_date_obj:
                            entries_for_date_range.append((entry_id, entry_data))
                    except ValueError:
                        # Skip entries with invalid dates
                        continue
            
            # Add valid entries to our collection
            for entry_id, entry_data in entries_for_date_range:
                time_entries[entry_id] = entry_data
            
            self.logger.info(f"Page {page}: Found {len(entries_for_date_range)} entries in date range ({start_date} to {end_date})")
            
            # Smart pagination:
            if len(entries_for_date_range) > 0:
                consecutive_empty_pages = 0
                if len(entries_for_date_range) > (per_page * 0.3):
                    max_pages = min(max_pages + 2, 100)  # Extend but cap at 20 pages
            else:
                consecutive_empty_pages += 1
                # If we've seen 2 consecutive pages with no entries, stop pagination
                if consecutive_empty_pages >= 2:
                    self.logger.info("No entries found in 2 consecutive pages, stopping pagination")
                    break
                    
            # Break if we got fewer than requested (last page)
            if len(batch_entries) < per_page:
                self.logger.info("Received fewer entries than requested, finishing pagination")
                break
            
            page += 1
        
        # Try alternative approaches if the first one didn't yield enough results
        if len(time_entries) < 100:
            self.logger.info(f"Found only {len(time_entries)} entries with direct approach. Trying alternative approaches.")
            
            # Try the 'updated_after'/'updated_before' parameters
            self.logger.info("Attempt 2: Using updated_after/updated_before parameters")
            page = 1
            consecutive_empty = 0
            
            while page <= 5:  # Check up to 5 pages
                params = {
                    "page": page,
                    "per_page": per_page,
                    "updated_after": start_date + "T00:00:00Z",
                    "updated_before": end_date + "T23:59:59Z",
                    "order": "updated_at:desc"
                }
                
                self.logger.info(f"Fetching page {page} with updated_after/updated_before approach")
                response = self._request("time_entries", params=params)
                
                if not response or "time_entries" not in response:
                    break
                
                batch_entries = response.get("time_entries", {})
                
                if not batch_entries:
                    consecutive_empty += 1
                    if consecutive_empty >= 2:
                        break
                    page += 1
                    continue
                
                # Apply strict date filtering client-side
                entries_for_date_range = []
                for entry_id, entry_data in batch_entries.items():
                    entry_data['id'] = entry_id  # Add ID to the entry data
                    
                    # Check if entry is within our date range
                    entry_date_str = entry_data.get('date_performed', '')
                    if entry_date_str:
                        try:
                            entry_date = datetime.strptime(entry_date_str, "%Y-%m-%d")
                            if start_date_obj <= entry_date < end_date_obj:
                                entries_for_date_range.append((entry_id, entry_data))
                        except ValueError:
                            continue
                
                # Add valid entries to our collection
                for entry_id, entry_data in entries_for_date_range:
                    time_entries[entry_id] = entry_data
                
                self.logger.info(f"Updated_after/before Page {page}: Found {len(entries_for_date_range)} entries in date range")
                
                if len(entries_for_date_range) == 0:
                    consecutive_empty += 1
                    if consecutive_empty >= 2:
                        break
                else:
                    consecutive_empty = 0
                
                # Break if we got fewer than requested (last page)
                if len(batch_entries) < per_page:
                    break
                
                page += 1
        
        # If we still don't have enough entries, fall back to the workspace-based approach
        if len(time_entries) < 100:
            self.logger.info(f"Found only {len(time_entries)} entries. Trying workspace-based approach.")
            
            # Get some workspaces
            workspaces = self.get_workspaces(force_refresh=force_refresh)
            if workspaces:
                # Take a sample of workspaces (most recent ones by ID)
                sorted_ws = sorted(workspaces.items(), key=lambda x: int(x[0]), reverse=True)
                sample_ws = dict(sorted_ws[:20])  # Check 20 most recent workspaces
                
                # Use ThreadPoolExecutor for parallel processing
                with ThreadPoolExecutor(max_workers=5) as executor:
                    futures = []
                    
                    # Submit tasks for each workspace
                    for ws_id, ws_info in sample_ws.items():
                        futures.append(executor.submit(
                            self.get_time_entries_by_workspace,
                            start_date, end_date, ws_id
                        ))
                    
                    # Process results as they complete
                    for future in futures:
                        try:
                            workspace_entries = future.result()
                            if workspace_entries:
                                self.logger.info(f"Found {len(workspace_entries)} entries from workspace-based query")
                                # Add workspace entries to overall collection
                                time_entries.update(workspace_entries)
                        except Exception as e:
                            self.logger.error(f"Error in workspace query: {e}")
        
        self.logger.info(f"Found a total of {len(time_entries)} time entries")
        
        # Save to cache
        self.cache[cache_key] = time_entries
        self.cache['timestamp'] = datetime.now().isoformat()
        save_cache(self.cache, MAVENLINK_CACHE_FILE)
        
        return time_entries
    
    def get_time_entries_by_workspace(self, start_date, end_date, workspace_id):
        """Get time entries for a specific workspace with strict date filtering"""
        # Convert string dates to datetime objects for filtering
        try:
            start_date_obj = datetime.strptime(start_date, "%Y-%m-%d")
            end_date_obj = datetime.strptime(end_date, "%Y-%m-%d") + timedelta(days=1)  # Include end date
        except ValueError as e:
            self.logger.error(f"Date parsing error: {e}")
            return {}
        
        # Use colon-separated date format for the query
        date_range = f"{start_date}:{end_date}"
            
        page = 1
        per_page = 200
        max_pages = 50  # Start with 3 pages per workspace (600 entries max)
        
        valid_entries = {}
        consecutive_empty_pages = 0  # Track consecutive pages with no entries in date range
        
        try:
            while page <= max_pages:
                params = {
                    "workspace_id": workspace_id,
                    "per_page": per_page,
                    "page": page,
                    "date_performed_between": date_range
                }
                
                ws_info = self.cache.get('workspaces', {}).get(workspace_id, {})
                ws_name = ws_info.get('title', workspace_id)
                self.logger.debug(f"Fetching time entries for workspace {ws_name}, page {page}")
                
                response = self._request("time_entries", params=params)
                
                if not response or "time_entries" not in response:
                    self.logger.debug(f"No time entries in response for workspace {workspace_id}")
                    break
                
                batch_entries = response.get("time_entries", {})
                
                if not batch_entries:
                    self.logger.debug(f"No time entries found for workspace {workspace_id}")
                    break
                
                # Apply strict date filtering client-side
                entries_for_date_range = 0
                for entry_id, entry_data in batch_entries.items():
                    entry_data['id'] = entry_id  # Add ID to the entry data
                    
                    # Check if entry is within our date range
                    entry_date_str = entry_data.get('date_performed', '')
                    if entry_date_str:
                        try:
                            entry_date = datetime.strptime(entry_date_str, "%Y-%m-%d")
                            if start_date_obj <= entry_date < end_date_obj:
                                valid_entries[entry_id] = entry_data
                                entries_for_date_range += 1
                        except ValueError:
                            # Skip entries with invalid dates
                            continue
                
                self.logger.debug(f"Workspace {workspace_id}, Page {page}: Found {entries_for_date_range} entries in date range")
                
                # Smart pagination:
                # 1. If we found entries in date range, consider more pages
                if entries_for_date_range > 0:
                    consecutive_empty_pages = 0
                    if entries_for_date_range > (per_page * 0.3):
                        max_pages = min(max_pages + 2, 100)  # Extend but cap at 8 pages
                else:
                    consecutive_empty_pages += 1
                    # If we've seen 2 consecutive pages with no entries, stop pagination
                    if consecutive_empty_pages >= 2:
                        self.logger.debug("No entries found in 2 consecutive pages, stopping pagination")
                        break
                        
                # Break if we got fewer than requested (last page)
                if len(batch_entries) < per_page:
                    self.logger.debug("Received fewer entries than requested, finishing pagination")
                    break
                
                page += 1
            
            self.logger.info(f"Total valid entries for workspace {workspace_id} in date range: {len(valid_entries)}")
            return valid_entries
        
        except Exception as e:
            self.logger.error(f"Error fetching time entries for workspace {workspace_id}: {e}")
            return valid_entries  # Return any valid entries we collected before the error


class FreshdeskClient:
    """Client for interacting with the Freshdesk API"""
    
    def __init__(self, domain, api_key, logger):
        self.domain = domain
        self.api_key = api_key
        self.base_url = f"https://{domain}/api/v2"
        self.logger = logger
        self.cache = load_cache(FRESHDESK_CACHE_FILE)
    
    def _request(self, endpoint, method="GET", params=None, data=None):
        """Make a request to the Freshdesk API with retry logic"""
        url = f"{self.base_url}/{endpoint}"
        max_retries = 3
        retry_count = 0
        
        while retry_count < max_retries:
            try:
                self.logger.debug(f"Sending {method} request to {endpoint}")
                
                if method == "GET":
                    response = requests.get(url, auth=(self.api_key, 'X'), params=params, timeout=30)
                elif method == "POST":
                    response = requests.post(url, auth=(self.api_key, 'X'), json=data, timeout=30)
                elif method == "PUT":
                    response = requests.put(url, auth=(self.api_key, 'X'), json=data, timeout=30)
                elif method == "DELETE":
                    response = requests.delete(url, auth=(self.api_key, 'X'), timeout=30)
                else:
                    raise ValueError(f"Unsupported HTTP method: {method}")
                
                # Handle rate limiting
                if response.status_code == 429:
                    retry_after = int(response.headers.get('Retry-After', 60))
                    self.logger.warning(f"Rate limit hit. Waiting for {retry_after} seconds...")
                    time.sleep(retry_after)
                    retry_count += 1
                    continue
                
                # Handle errors
                if response.status_code not in [200, 201]:
                    self.logger.error(f"API error: HTTP {response.status_code}, {response.text}")
                    
                    retry_count += 1
                    if retry_count < max_retries:
                        wait_time = 2 ** retry_count
                        self.logger.info(f"Retrying in {wait_time} seconds... (Attempt {retry_count+1}/{max_retries})")
                        time.sleep(wait_time)
                    continue
                
                return response.json() if response.content else None
            
            except requests.exceptions.RequestException as e:
                self.logger.error(f"Request error: {e}")
                retry_count += 1
                if retry_count < max_retries:
                    wait_time = 2 ** retry_count
                    self.logger.info(f"Retrying in {wait_time} seconds... (Attempt {retry_count+1}/{max_retries})")
                    time.sleep(wait_time)
                else:
                    self.logger.error(f"Max retries reached for endpoint {endpoint}")
                    return None
    
    def get_tickets(self, days_back=365, force_refresh=False):
        """Get tickets from the last N days with caching"""
        cache_key = f'tickets_{days_back}'
        
        # Use cached data if available, not forcing refresh, and cache is from today
        if not force_refresh and cache_key in self.cache and 'timestamp' in self.cache:
            cache_date = datetime.fromisoformat(self.cache['timestamp'])
            if (datetime.now() - cache_date).days < 1:  # Cache is less than 1 day old
                self.logger.info(f"Using {len(self.cache[cache_key])} tickets from cache")
                return self.cache[cache_key]
        
        # Calculate date for updated_since parameter
        updated_since = (datetime.now() - timedelta(days=days_back)).strftime("%Y-%m-%dT00:00:00Z")
        
        self.logger.info(f"Fetching tickets updated since {updated_since} from Freshdesk API...")
        tickets = {}
        page = 1
        per_page = 100
        
        while True:
            # Use only valid include parameters for Freshdesk API
            params = {
                "page": page,
                "per_page": per_page,
                "updated_since": updated_since,
                "include": "stats,requester"  # FIXED: Using only valid parameters
            }
            
            self.logger.info(f"Calling Freshdesk API: page {page}")
            response = self._request("tickets", params=params)
            
            if not response:
                self.logger.warning(f"No response from Freshdesk API or error occurred on page {page}")
                break
            
            # Process tickets
            for ticket in response:
                ticket_id = str(ticket.get('id', ''))
                if ticket_id:
                    # Tags are included in the response by default
                    tickets[ticket_id] = {
                        "id": ticket_id,
                        "subject": ticket.get('subject', ''),
                        "tags": ticket.get('tags', []),
                        "status": ticket.get('status', 0),
                        "priority": ticket.get('priority', 0),
                        "created_at": ticket.get('created_at', ''),
                        "updated_at": ticket.get('updated_at', '')
                    }
            
            self.logger.info(f"Fetched page {page} with {len(response)} tickets")
            
            # Check if this is the last page
            if len(response) < per_page:
                break
                
            page += 1
        
        # Update cache
        self.cache[cache_key] = tickets
        self.cache['timestamp'] = datetime.now().isoformat()
        save_cache(self.cache, FRESHDESK_CACHE_FILE)
        
        self.logger.info(f"Fetched {len(tickets)} tickets from Freshdesk API")
        return tickets
    
    def update_ticket_tags(self, ticket_id, tags):
        """Update a ticket's tags"""
        endpoint = f"tickets/{ticket_id}"
        data = {"tags": tags}
        
        response = self._request(endpoint, method="PUT", data=data)
        
        if response:
            self.logger.info(f"Successfully updated tags for ticket {ticket_id}")
            return True
        else:
            self.logger.error(f"Failed to update tags for ticket {ticket_id}")
            return False


def extract_ticket_number(notes):
    """Extract ticket number from notes"""
    if not notes or not isinstance(notes, str) or len(notes) < 5:
        return None
    
    # Try to extract a 5-digit number from the beginning of the notes
    match = re.match(r'^(\d{5})', notes.strip())
    if match:
        return match.group(1)
    
    return None


def integrate_mavenlink_freshdesk(logger, days_back=365, force_refresh=False, dry_run=False, force_update=False, clean_all_tickets=False):
    """Main function to integrate Mavenlink and Freshdesk data"""
    logger.info("Starting Mavenlink-Freshdesk integration")
    logger.info(f"Looking back {days_back} days for time entries and tickets")
    
    # Initialize clients
    mavenlink_client = MavenlinkClient(MAVENLINK_API_KEY, logger)
    freshdesk_client = FreshdeskClient(FRESHDESK_DOMAIN, FRESHDESK_API_KEY, logger)
    
    # Fetch data from Mavenlink
    logger.info("Fetching Mavenlink data...")
    workspaces = mavenlink_client.get_workspaces(force_refresh=force_refresh)
    stories = mavenlink_client.get_stories(force_refresh=force_refresh)
    
    # For longer lookback periods, fetch time entries in batches to avoid memory issues
    if days_back > 180:
        logger.info(f"Long lookback period detected ({days_back} days). Fetching time entries in batches...")
        time_entries = {}
        remaining_days = days_back
        current_end_date = datetime.now()
        
        while remaining_days > 0:
            batch_days = min(180, remaining_days)
            batch_start_date = current_end_date - timedelta(days=batch_days)
            
            logger.info(f"Fetching time entries from {batch_start_date.date()} to {current_end_date.date()}...")
            batch_entries = mavenlink_client.get_time_entries(
                days_back=batch_days, 
                force_refresh=force_refresh
            )
            
            # Add batch entries to full collection
            time_entries.update(batch_entries)
            
            # Update for next batch
            current_end_date = batch_start_date
            remaining_days -= batch_days
    else:
        # For shorter periods, fetch all at once
        time_entries = mavenlink_client.get_time_entries(days_back=days_back, force_refresh=force_refresh)
    
    logger.info(f"Retrieved {len(time_entries)} time entries from Mavenlink")
    
    # Fetch tickets from Freshdesk
    logger.info("Fetching Freshdesk tickets...")
    tickets = freshdesk_client.get_tickets(days_back=days_back, force_refresh=force_refresh)
    logger.info(f"Retrieved {len(tickets)} tickets from Freshdesk")
    
    # Create a map of workspace_id -> workspace_name for easier lookup
    workspace_name_map = {ws_id: ws["title"] for ws_id, ws in workspaces.items()}
    
    # Create a map of ticket_number -> ticket_id for easier lookup (filtering out closed tickets)
    ticket_map = {}
    active_tickets = {}
    closed_tickets = 0
    
    for ticket_id, ticket in tickets.items():
        status = ticket.get('status')
        
        # Check if ticket is closed (status 5 is "Closed" in Freshdesk)
        if status == 5:  # Only filter out closed tickets
            closed_tickets += 1
            continue
        
        # Store all active tickets if we're cleaning all tickets
        if clean_all_tickets:
            active_tickets[ticket_id] = ticket
            
        # Extract the ticket number from the ID for matching with time entries
        ticket_number = ticket_id.zfill(5)[-5:]  # Get last 5 digits and pad with zeros if needed
        ticket_map[ticket_number] = ticket_id
    
    logger.info(f"Found {len(ticket_map)} active tickets and {closed_tickets} closed tickets")
    logger.info("Note: Only tickets with 'Closed' status will be skipped; all other statuses will be processed")
    
    # Handle case where no time entries are found but user wants to clean all tickets
    if clean_all_tickets and len(time_entries) == 0:
        logger.info("No time entries found, but --clean-all-tickets flag is set")
        logger.info(f"Will process all {len(active_tickets)} active tickets to remove non-PID/TID tags")
        
        ticket_updates = {}
        for ticket_id, ticket in active_tickets.items():
            ticket_updates[ticket_id] = {
                "project_id": None,
                "task_id": None,
                "latest_date": None,
                "current_tags": ticket.get("tags", []),
                "ticket_number": ticket_id.zfill(5)[-5:]  # Extract from ticket ID
            }
            
        logger.info(f"Prepared {len(ticket_updates)} tickets for tag cleanup")
    else:
        # Normal processing with time entries
        ticket_updates = {}
        processed_entries = 0
        matching_tickets = 0
        
        logger.info("Processing time entries to identify ticket updates")
        
        # Process entries in batches to manage memory better with large datasets
        batch_size = 1000
        total_entries = len(time_entries)
        
        for i in range(0, total_entries, batch_size):
            batch_entries = list(time_entries.items())[i:i+batch_size]
            logger.debug(f"Processing batch {i//batch_size + 1}/{(total_entries+batch_size-1)//batch_size}")
            
            for entry_id, entry in batch_entries:
                processed_entries += 1
                notes = entry.get("notes", "")
                ticket_number = extract_ticket_number(notes)
                
                if not ticket_number:
                    continue
                
                if ticket_number not in ticket_map:
                    # Only log this at debug level to avoid cluttering the log with missing tickets
                    logger.debug(f"Ticket number {ticket_number} not found in Freshdesk tickets")
                    continue
                
                matching_tickets += 1
                freshdesk_ticket_id = ticket_map[ticket_number]
                story_id = entry.get("story_id", "")
                workspace_id = entry.get("workspace_id", "")
                
                # If no story_id or workspace_id, skip
                if not story_id or not workspace_id:
                    continue
                
                # Verify the workspace_id matches the story's workspace_id
                if story_id in stories:
                    story_workspace_id = stories[story_id].get("workspace_id", "")
                    if workspace_id != story_workspace_id:
                        logger.debug(f"Workspace ID mismatch for story {story_id}: entry={workspace_id}, story={story_workspace_id}")
                        # Use the one from the story as it's more reliable
                        workspace_id = story_workspace_id
                
                # Get the entry date for timestamp comparison
                entry_date = entry.get("date_performed", "")
                
                # Create or update ticket update info with timestamp tracking
                if freshdesk_ticket_id not in ticket_updates:
                    ticket_updates[freshdesk_ticket_id] = {
                        "project_id": None,
                        "task_id": None,
                        "latest_date": None,
                        "current_tags": tickets[freshdesk_ticket_id].get("tags", []),
                        "ticket_number": ticket_number
                    }
                
                # Only update if this is the most recent entry for this ticket
                if not ticket_updates[freshdesk_ticket_id]["latest_date"] or entry_date > ticket_updates[freshdesk_ticket_id]["latest_date"]:
                    logger.debug(f"Updating ticket {freshdesk_ticket_id} with newer entry from {entry_date}")
                    ticket_updates[freshdesk_ticket_id]["project_id"] = workspace_id
                    ticket_updates[freshdesk_ticket_id]["task_id"] = story_id
                    ticket_updates[freshdesk_ticket_id]["latest_date"] = entry_date
        
        logger.info(f"Completed processing {processed_entries} time entries")
        logger.info(f"Found {matching_tickets} time entries with ticket numbers")
        logger.info(f"Identified {len(ticket_updates)} unique tickets to process")
    
    # Prepare and execute ticket updates
    logger.info(f"Found {len(ticket_updates)} tickets to process")
    
    update_count = 0
    error_count = 0
    skip_count = 0
    
    for ticket_id, update_info in tqdm(ticket_updates.items(), desc="Processing tickets"):
        # CHANGED: Ensure PID comes before TID by creating tags separately
        pid_tag = None
        tid_tag = None
        
        # Get the project ID and task ID from the most recent time entry
        project_id = update_info["project_id"]
        task_id = update_info["task_id"]
        
        if project_id:
            project_name = workspace_name_map.get(project_id, "Unknown")
            pid_tag = f"PID: {project_id}"
            logger.debug(f"Adding project tag '{pid_tag}' for project '{project_name}' to ticket {ticket_id}")
        
        if task_id:
            task_name = stories.get(task_id, {}).get("title", "Unknown")
            tid_tag = f"TID: {task_id}"
            logger.debug(f"Adding task tag '{tid_tag}' for task '{task_name}' to ticket {ticket_id}")
        
        # Build the new tags array with PID always before TID
        new_tags = []
        if pid_tag:
            new_tags.append(pid_tag)
        if tid_tag:
            new_tags.append(tid_tag)
        
        # Log the tags that will be removed
        removed_tags = [tag for tag in update_info["current_tags"] if tag not in new_tags]
        if removed_tags:
            logger.info(f"Will remove {len(removed_tags)} tags from ticket {ticket_id}: {removed_tags}")
        
        # Check if the tags would actually change
        current_tag_set = set(update_info["current_tags"])
        new_tag_set = set(new_tags)
        
        if force_update or current_tag_set != new_tag_set:
            # Tags would change, so update ticket if not in dry run mode
            if not dry_run:
                if clean_all_tickets and not project_id and not task_id:
                    logger.info(f"Cleaning all tags from ticket {ticket_id} (no PID/TID available)")
                else:
                    logger.info(f"Updating ticket {ticket_id} with tags: {new_tags}")
                
                success = freshdesk_client.update_ticket_tags(ticket_id, new_tags)
                if success:
                    update_count += 1
                else:
                    error_count += 1
            else:
                if clean_all_tickets and not project_id and not task_id:
                    logger.info(f"[DRY RUN] Would clean all tags from ticket {ticket_id} (no PID/TID available)")
                else:
                    logger.info(f"[DRY RUN] Would update ticket {ticket_id} with tags: {new_tags}")
                update_count += 1
        else:
            logger.debug(f"Skipping ticket {ticket_id} - tags already up to date")
            # Count skipped tickets in stats
            skip_count += 1
    
    logger.info(f"Integration complete. Updated: {update_count} tickets, Skipped: {skip_count}, Errors: {error_count}")
    return update_count, skip_count, error_count


if __name__ == "__main__":
    # Clear cache at the beginning
    clear_cache()
    
    parser = argparse.ArgumentParser(description='Integrate Mavenlink and Freshdesk data')
    parser.add_argument('--days', type=int, default=90, help='Number of days to look back (default: 90)')
    parser.add_argument('--years', type=int, default=8, help='Number of years to look back for entries (default: 8)')
    parser.add_argument('--force-refresh', action='store_true', help='Force refresh of cached data')
    parser.add_argument('--dry-run', action='store_true', help='Perform a dry run without updating tickets')
    parser.add_argument('--debug', action='store_true', help='Enable debug logging')
    parser.add_argument('--force-update', action='store_true', help='Force update all tickets even if tags have not changed')
    parser.add_argument('--clean-all-tickets', action='store_true', help='Clean all active tickets even if no time entries found')
    parser.add_argument('--most-recent', action='store_true', help='Focus on recent entries regardless of date filter')
    
    args = parser.parse_args()
    
    # Setup logging
    log_level = logging.DEBUG if args.debug else logging.INFO
    logger = setup_logging(log_level)
    
    try:
        start_time = time.time()
        logger.info("=" * 80)
        logger.info(f"Starting integration script at {datetime.now()}")
        
        update_count, skip_count, error_count = integrate_mavenlink_freshdesk(
            logger, 
            days_back=args.days, 
            force_refresh=args.force_refresh,
            dry_run=args.dry_run,
            force_update=args.force_update,
            clean_all_tickets=args.clean_all_tickets
        )
        
        elapsed_time = time.time() - start_time
        logger.info(f"Script completed in {elapsed_time:.2f} seconds")
        logger.info(f"Results: Updated {update_count} tickets, Skipped {skip_count} tickets, Errors: {error_count}")
        logger.info("Note: Only tickets with 'Closed' status were excluded from processing")
        logger.info("=" * 80)
        
    except KeyboardInterrupt:
        logger.warning("Script interrupted by user")
    except Exception as e:
        logger.exception(f"Script failed with error: {e}")
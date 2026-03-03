import requests
import json
from datetime import datetime, timedelta
import pickle
import os
import time
import concurrent.futures
from tqdm import tqdm, trange
import argparse
import pandas as pd
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from excel_upload_functions import upload_mavenlink_excel_to_db, reconcile_deleted_time_entries, get_db_connection
import subprocess
import sys

# Configuration
CACHE_FILE = 'mavenlink_cache.pkl'
LOG_FILE = 'logs/mavenlink_sync.log'
MAX_WORKERS = 10
EXCEL_OUTPUT_DIR = 'excel_exports'
DEFAULT_START_DATE = "2024-09-01"  # Default to September 1, 2024
CORRECTION_CHECK_DAYS = 90  # Check last 90 days for corrections (beyond normal 45-day window)

def log_message(message, print_to_console=True):
    """Log a message to file and optionally print to console"""
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    log_entry = f"{timestamp} - {message}"
    
    os.makedirs('logs', exist_ok=True)
    with open(LOG_FILE, 'a') as log_file:
        log_file.write(log_entry + "\n")
    
    if print_to_console:
        print(message)

def load_cache():
    """Load cached data if available"""
    try:
        if os.path.exists(CACHE_FILE):
            with open(CACHE_FILE, 'rb') as f:
                return pickle.load(f)
        return {'workspaces': {}, 'users': {}, 'stories': {}, 'workspace_groups': {}, 'workspace_custom_field_values': {}, 'last_sync': None}
    except Exception as e:
        log_message(f"Error loading cache: {e}")
        return {'workspaces': {}, 'users': {}, 'stories': {}, 'workspace_groups': {}, 'workspace_custom_field_values': {}, 'last_sync': None}

def save_cache(cache_data):
    """Save data to cache"""
    try:
        with open(CACHE_FILE, 'wb') as f:
            pickle.dump(cache_data, f)
        log_message("Cache saved successfully", print_to_console=False)
    except Exception as e:
        log_message(f"Error saving cache: {e}")

def use_upload_utility(excel_file_path):
    """
    Use the upload_excel_to_db.py utility to upload the Excel file
    """
    try:
        # Check if upload utility exists
        upload_script = 'upload_excel_to_db.py'
        if not os.path.exists(upload_script):
            log_message(f"Upload utility {upload_script} not found. Using direct upload method.")
            return upload_mavenlink_excel_to_db(excel_file_path)
        
        # Use the upload utility
        log_message(f"Using upload utility to upload {excel_file_path}")
        result = subprocess.run([
            sys.executable, upload_script, 
            excel_file_path, 
            '--type', 'mavenlink'
        ], capture_output=True, text=True)
        
        if result.returncode == 0:
            log_message(f"Upload utility completed successfully: {result.stdout}")
            return True
        else:
            log_message(f"Upload utility failed: {result.stderr}")
            # Fallback to direct upload method
            log_message("Falling back to direct upload method...")
            return upload_mavenlink_excel_to_db(excel_file_path)
            
    except Exception as e:
        log_message(f"Error using upload utility: {e}")
        # Fallback to direct upload method
        log_message("Falling back to direct upload method...")
        return upload_mavenlink_excel_to_db(excel_file_path)

class MavenlinkClient:
    """Client for interacting with the Mavenlink API"""
    
    def __init__(self, api_key):
        self.api_key = api_key
        self.base_url = "https://api.mavenlink.com/api/v1"
        self.headers = {
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
            "Content-Type": "application/json",
            "User-Agent": "Python/MavenlinkClient"
        }
        self.cache = load_cache()
    
    def _request(self, endpoint, method="GET", params=None, data=None):
        """Make a request to the Mavenlink API with retry logic and better error handling"""
        url = f"{self.base_url}/{endpoint}"
        max_retries = 3
        retry_count = 0
        request_timeout = 20  # Reduced timeout to avoid hanging
        
        # Don't retry for specific error codes
        no_retry_codes = [400, 401, 403, 404]
        
        while retry_count < max_retries:
            try:
                print(f"Sending {method} request to {endpoint}...", end="", flush=True)
                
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
                
                print(" Done", flush=True)
                
                # Handle rate limiting
                if response.status_code == 429:
                    retry_after = int(response.headers.get('Retry-After', 60))
                    log_message(f"Rate limit hit. Waiting for {retry_after} seconds...", print_to_console=True)
                    for _ in trange(retry_after, desc="Rate limit cooldown"):
                        time.sleep(1)
                    retry_count += 1
                    continue
                
                # Handle client and server errors differently
                if response.status_code != 200:
                    # Log the error
                    print(f"\nAPI error: HTTP {response.status_code}", flush=True)
                    log_message(f"API error: HTTP {response.status_code}, {response.text}", print_to_console=True)
                    
                    # For specific error codes, don't retry
                    if response.status_code in no_retry_codes:
                        if response.status_code == 404:
                            print(f"Resource not found: {endpoint}", flush=True)
                        return None
                    
                    # For other errors, use exponential backoff
                    retry_count += 1
                    if retry_count < max_retries:
                        wait_time = 2 ** retry_count
                        print(f"Retrying in {wait_time} seconds... (Attempt {retry_count+1}/{max_retries})", flush=True)
                        time.sleep(wait_time)
                    continue
                
                return response.json()
            
            except requests.exceptions.Timeout as e:
                print(f"\nRequest timed out after {request_timeout}s: {e}", flush=True)
                log_message(f"API request timeout (attempt {retry_count+1}/{max_retries}): {e}", print_to_console=True)
                retry_count += 1
                if retry_count < max_retries:
                    wait_time = 2 ** retry_count
                    print(f"Retrying in {wait_time} seconds... (Attempt {retry_count+1}/{max_retries})", flush=True)
                    time.sleep(wait_time)
                else:
                    log_message(f"Max retries reached for endpoint {endpoint}")
                    print(f"Max retries reached for endpoint {endpoint}. Giving up.", flush=True)
                    return None
            
            except requests.exceptions.RequestException as e:
                print(f"\nRequest failed: {e}", flush=True)
                log_message(f"API request error (attempt {retry_count+1}/{max_retries}): {e}", print_to_console=True)
                retry_count += 1
                if retry_count < max_retries:
                    wait_time = 2 ** retry_count
                    print(f"Retrying in {wait_time} seconds... (Attempt {retry_count+1}/{max_retries})", flush=True)
                    time.sleep(wait_time)
                else:
                    log_message(f"Max retries reached for endpoint {endpoint}")
                    print(f"Max retries reached for endpoint {endpoint}. Giving up.", flush=True)
                    return None
    
    def get_workspaces(self, force_refresh=False, filter_keywords=None):
        """Get workspaces/projects with group information - defaults to ALL workspaces"""
        # Use cached data if available
        if not force_refresh and self.cache['workspaces'] and len(self.cache['workspaces']) > 10:
            workspaces_map = self.cache['workspaces']
            log_message(f"Using {len(workspaces_map)} workspaces from cache")
            print(f"Using {len(workspaces_map)} workspaces from cache")
        else:
            if force_refresh:
                log_message("Force refreshing workspaces from API...")
                print("Force refreshing workspaces from API...")
            workspaces_map = self._fetch_workspaces_from_api()
        
        # Filter by keywords if provided (no longer default behavior)
        if filter_keywords and workspaces_map:
            filtered_workspaces = {}
            print(f"\nFiltering workspaces for keywords: {filter_keywords}")
            
            keywords_lower = [k.lower() for k in filter_keywords]
            
            for workspace_id, workspace_data in workspaces_map.items():
                workspace_name = workspace_data.get('title', '') if isinstance(workspace_data, dict) else str(workspace_data)
                workspace_name_lower = workspace_name.lower()
                if any(keyword in workspace_name_lower for keyword in keywords_lower):
                    filtered_workspaces[workspace_id] = workspace_data
            
            if filtered_workspaces:
                print(f"Found {len(filtered_workspaces)} workspaces matching keywords")
                return filtered_workspaces
            else:
                print("No workspaces found matching the keywords.")
                return {}
        
        return workspaces_map

    def _fetch_workspaces_from_api(self):
        """Helper method to fetch workspaces from API with group information and custom fields"""
        log_message("Fetching workspaces with group information and custom fields from API...")
        print("\nFetching workspaces with group information and custom fields from API...")
        workspaces = {}
        all_custom_field_values = {}
        page = 1
        per_page = 200

        progress_bar = tqdm(desc="Fetching workspaces", unit="page")

        try:
            while True:
                params = {
                    "page": page,
                    "per_page": per_page,
                    "include": "workspace_groups,custom_field_values",  # Include group info and custom fields
                    "include_archived": "true"  # Include archived workspaces to capture all time entries
                }
                progress_bar.set_description(f"Fetching workspaces page {page}")

                response = self._request("workspaces", params=params)

                if not response or "workspaces" not in response:
                    break

                batch_workspaces = response.get("workspaces", {})
                workspaces.update(batch_workspaces)

                # Store workspace group information if available
                if "workspace_groups" in response:
                    workspace_groups = response.get("workspace_groups", {})
                    if workspace_groups:
                        # Update cache with workspace groups
                        if 'workspace_groups' not in self.cache:
                            self.cache['workspace_groups'] = {}
                        self.cache['workspace_groups'].update(workspace_groups)

                progress_bar.update(1)
                progress_bar.set_postfix(count=len(workspaces))

                if len(batch_workspaces) < per_page:
                    break

                page += 1

            progress_bar.close()

            # Store full workspace data (not just titles) to preserve group information
            workspace_map = {}
            for workspace_id, workspace_data in workspaces.items():
                if isinstance(workspace_data, dict):
                    # Keep the full workspace data including group IDs
                    workspace_map[workspace_id] = workspace_data
                else:
                    workspace_map[workspace_id] = {'title': str(workspace_data)}

            # Store custom field values in cache for Business Group lookup
            if all_custom_field_values:
                if 'workspace_custom_field_values' not in self.cache:
                    self.cache['workspace_custom_field_values'] = {}
                self.cache['workspace_custom_field_values'].update(all_custom_field_values)
                log_message(f"Stored {len(all_custom_field_values)} custom field values in cache")

            # Store custom field values in cache for Business Group lookup
            if all_custom_field_values:
                if 'workspace_custom_field_values' not in self.cache:
                    self.cache['workspace_custom_field_values'] = {}
                self.cache['workspace_custom_field_values'].update(all_custom_field_values)
                log_message(f"Stored {len(all_custom_field_values)} custom field values in cache")

            # Update cache
            self.cache['workspaces'] = workspace_map
            save_cache(self.cache)

            log_message(f"Fetched {len(workspace_map)} workspaces with group and custom field information")
            print(f"\nSuccess! Fetched {len(workspace_map)} workspaces with group and custom field information")
            return workspace_map
            
        except Exception as e:
            if 'progress_bar' in locals():
                progress_bar.close()
            log_message(f"Error fetching workspaces: {e}")
            print(f"\nError fetching workspaces: {e}")
            return {}
    
    def get_time_entries(self, start_date, end_date, workspace_id=None, user_id=None):
        """Unified method to get time entries with flexible filtering"""
        if user_id and not workspace_id:
            return self.get_time_entries_by_user_direct(start_date, end_date, user_id)
        elif user_id and workspace_id:
            return self.get_time_entries_by_workspace_for_user(start_date, end_date, workspace_id, user_id)
        elif workspace_id:
            return self.get_time_entries_by_workspace(start_date, end_date, workspace_id)
        else:
            print("WARNING: No workspace ID or user ID specified. Use filtering for better performance.")
            return []
        
    def get_time_entries_by_workspace(self, start_date, end_date, workspace_id):
        """Get time entries for a specific workspace with strict date filtering"""
        # First validate the workspace ID
        if workspace_id not in self.get_workspaces():
            log_message(f"Invalid workspace ID: {workspace_id}", print_to_console=False)
            return []
            
        page = 1
        per_page = 200
        # No hard limit - fetch ALL pages until API returns no more entries

        print(f"\nFetching time entries for workspace ID {workspace_id}")
        print(f"Date range: {start_date} to {end_date}")
        
        # Convert string dates to datetime objects for filtering
        try:
            start_date_obj = datetime.strptime(start_date, "%Y-%m-%d")
            end_date_obj = datetime.strptime(end_date, "%Y-%m-%d") + timedelta(days=1)  # Include end date
        except ValueError as e:
            print(f"Date parsing error: {e}")
            return []
        
        valid_entries = []
        consecutive_empty_pages = 0  # Track consecutive pages with no entries in date range
        
        try:
            while True:  # No page limit - fetch ALL pages
                params = {
                    "workspace_id": workspace_id,
                    "per_page": per_page,
                    "page": page,
                    "from_date": start_date,  # Add explicit date params even if API doesn't always respect them
                    "to_date": end_date
                }

                response = self._request("time_entries", params=params)

                if not response or "time_entries" not in response:
                    print("No time entries in response or error occurred")
                    break

                batch_entries = response.get("time_entries", {})

                if not batch_entries:
                    print("No more time entries found for this workspace")
                    break

                # Apply strict date filtering client-side
                entries_for_date_range = []
                for entry_id, entry_data in batch_entries.items():
                    entry_data['id'] = entry_id

                    # Check if entry is within our date range
                    entry_date_str = entry_data.get('date_performed', '')
                    if entry_date_str:
                        try:
                            entry_date = datetime.strptime(entry_date_str, "%Y-%m-%d")
                            if start_date_obj <= entry_date < end_date_obj:
                                entries_for_date_range.append(entry_data)
                        except ValueError:
                            # Skip entries with invalid dates
                            continue

                valid_entries.extend(entries_for_date_range)
                print(f"Page {page}: Found {len(entries_for_date_range)} entries in date range ({start_date} to {end_date})")

                # Track consecutive empty pages (no entries in our date range)
                if len(entries_for_date_range) > 0:
                    consecutive_empty_pages = 0
                else:
                    consecutive_empty_pages += 1
                    # If we've seen 3 consecutive pages with no entries in date range, stop
                    if consecutive_empty_pages >= 3:
                        print("No entries in date range for 3 consecutive pages, stopping pagination")
                        break

                # Break if we got fewer than requested (last page of data)
                if len(batch_entries) < per_page:
                    print("Received fewer entries than requested, finishing pagination")
                    break

                page += 1
            
            print(f"Total valid entries for workspace in date range: {len(valid_entries)}")
            return valid_entries
        
        except Exception as e:
            print(f"Error fetching time entries for workspace: {e}")
            return valid_entries  # Return any valid entries we collected before the error
            
    def get_time_entries_by_user_direct(self, start_date, end_date, user_id):
        """Get time entries directly for a specific user across all workspaces"""
        all_entries = []
        page = 1
        per_page = 200
        # No hard limit - fetch ALL pages

        print(f"\nFetching time entries for user ID {user_id}")
        print(f"Date range: {start_date} to {end_date}")
        
        # Convert string dates to datetime objects for filtering
        try:
            start_date_obj = datetime.strptime(start_date, "%Y-%m-%d")
            end_date_obj = datetime.strptime(end_date, "%Y-%m-%d") + timedelta(days=1)  # Include end date
        except ValueError as e:
            print(f"Date parsing error: {e}")
            return []
        
        valid_entries = []
        consecutive_empty_pages = 0
        try:
            while True:  # No page limit - fetch ALL pages
                params = {
                    "user_id": user_id,
                    "per_page": per_page,
                    "page": page,
                    "from_date": start_date,
                    "to_date": end_date
                }

                print(f"Fetching page {page} for user {user_id}...")
                response = self._request("time_entries", params=params)

                if not response or "time_entries" not in response:
                    print("No time entries in response or error occurred")
                    break

                batch_entries = response.get("time_entries", {})

                if not batch_entries:
                    print("No more time entries found for this user")
                    break

                # Apply strict date filtering client-side
                entries_for_date_range = []
                for entry_id, entry_data in batch_entries.items():
                    entry_data['id'] = entry_id

                    # Check if entry is within our date range
                    entry_date_str = entry_data.get('date_performed', '')
                    if entry_date_str:
                        try:
                            entry_date = datetime.strptime(entry_date_str, "%Y-%m-%d")
                            if start_date_obj <= entry_date < end_date_obj:
                                entries_for_date_range.append(entry_data)
                        except ValueError:
                            # Skip entries with invalid dates
                            continue

                valid_entries.extend(entries_for_date_range)
                print(f"Page {page}: Found {len(entries_for_date_range)} entries in date range")

                # Track consecutive empty pages
                if len(entries_for_date_range) > 0:
                    consecutive_empty_pages = 0
                else:
                    consecutive_empty_pages += 1
                    if consecutive_empty_pages >= 3:
                        print("No entries in date range for 3 consecutive pages, stopping")
                        break

                # Break if we got fewer than requested (last page)
                if len(batch_entries) < per_page:
                    print("Received fewer entries than requested, finishing pagination")
                    break

                page += 1

            print(f"Total valid entries for user in date range: {len(valid_entries)}")
            return valid_entries
        
        except Exception as e:
            print(f"Error fetching time entries for user: {e}")
            return valid_entries  # Return any valid entries we collected before the error
            
    def get_time_entries_by_workspace_for_user(self, start_date, end_date, workspace_id, user_id):
        """Get time entries for a specific workspace filtered by user with strict validation"""
        all_entries = []
        page = 1
        per_page = 200
        # No hard limit - fetch ALL pages

        print(f"\nFetching time entries for user ID {user_id} in workspace ID {workspace_id}")
        print(f"Date range: {start_date} to {end_date}")

        # Convert string dates to datetime objects for filtering
        try:
            start_date_obj = datetime.strptime(start_date, "%Y-%m-%d")
            end_date_obj = datetime.strptime(end_date, "%Y-%m-%d") + timedelta(days=1)  # Include end date
        except ValueError as e:
            print(f"Date parsing error: {e}")
            return []

        valid_entries = []
        consecutive_empty_pages = 0  # Track consecutive pages with no entries in date range

        try:
            while True:  # No page limit - fetch ALL pages
                params = {
                    "workspace_id": workspace_id,
                    "user_id": user_id,  # Critical: explicitly filter by user ID
                    "per_page": per_page,
                    "page": page,
                    "from_date": start_date,
                    "to_date": end_date
                }

                response = self._request("time_entries", params=params)

                if not response or "time_entries" not in response:
                    print("No time entries in response or error occurred")
                    break

                batch_entries = response.get("time_entries", {})

                if not batch_entries:
                    print("No more time entries found for this user in this workspace")
                    break

                # Apply strict date filtering AND user filtering client-side
                entries_for_date_range = []
                for entry_id, entry_data in batch_entries.items():
                    entry_data['id'] = entry_id

                    # VALIDATE: Ensure entry belongs to the requested user
                    entry_user_id = str(entry_data.get('user_id', ''))
                    if entry_user_id != str(user_id):
                        continue  # Skip entries from other users

                    # Check if entry is within our date range
                    entry_date_str = entry_data.get('date_performed', '')
                    if entry_date_str:
                        try:
                            entry_date = datetime.strptime(entry_date_str, "%Y-%m-%d")
                            if start_date_obj <= entry_date < end_date_obj:
                                entries_for_date_range.append(entry_data)
                        except ValueError:
                            # Skip entries with invalid dates
                            continue

                valid_entries.extend(entries_for_date_range)
                print(f"Page {page}: Found {len(entries_for_date_range)} entries for user in date range ({start_date} to {end_date})")

                # Track consecutive empty pages
                if len(entries_for_date_range) > 0:
                    consecutive_empty_pages = 0
                else:
                    consecutive_empty_pages += 1
                    # If we've seen 3 consecutive pages with no entries, stop pagination
                    if consecutive_empty_pages >= 3:
                        print("No entries in date range for 3 consecutive pages, stopping pagination")
                        break

                # Break if we got fewer than requested (last page)
                if len(batch_entries) < per_page:
                    print("Received fewer entries than requested, finishing pagination")
                    break

                page += 1

            print(f"Total valid entries for user in workspace: {len(valid_entries)}")
            return valid_entries
        
        except Exception as e:
            print(f"Error fetching time entries for user in workspace: {e}")
            return valid_entries  # Return any valid entries we collected before the error
    
    def get_users(self, force_refresh=False):
        """Get all users with caching - Auto-refreshes cache if older than 24 hours to pick up new hires"""
        # Check cache age to auto-refresh for new hires
        cache_age_hours = 24  # Refresh user cache every 24 hours

        if not force_refresh and self.cache['users'] and len(self.cache['users']) > 5:
            # Check if we have a timestamp for when users were last fetched
            users_last_updated = self.cache.get('users_last_updated')

            if users_last_updated:
                try:
                    last_update_time = datetime.fromisoformat(users_last_updated)
                    time_since_update = datetime.now() - last_update_time
                    hours_since_update = time_since_update.total_seconds() / 3600

                    if hours_since_update < cache_age_hours:
                        log_message(f"Using {len(self.cache['users'])} users from cache (updated {hours_since_update:.1f}h ago)")
                        print(f"Using {len(self.cache['users'])} users from cache (updated {hours_since_update:.1f}h ago)")
                        return self.cache['users']
                    else:
                        log_message(f"User cache is {hours_since_update:.1f}h old (>{cache_age_hours}h), refreshing to pick up new hires...")
                        print(f"User cache is {hours_since_update:.1f}h old (>{cache_age_hours}h), refreshing to pick up new hires...")
                except Exception as e:
                    log_message(f"Error checking cache age: {e}, refreshing users...")
                    print(f"Error checking cache age: {e}, refreshing users...")
            else:
                log_message("No timestamp in cache, refreshing users to pick up new hires...")
                print("No timestamp in cache, refreshing users to pick up new hires...")

        if force_refresh:
            log_message("Force refreshing users from API...")
            print("Force refreshing users from API...")
        else:
            log_message("Fetching users from API...")
            print("Fetching users from API...")
        
        users = {}
        page = 1
        per_page = 200
        
        while True:
            params = {"page": page, "per_page": per_page, "include_archived": "true"}
            response = self._request("users", params=params)
            
            if not response or "users" not in response:
                break
            
            batch_users = response.get("users", {})
            users.update(batch_users)
            
            if len(batch_users) < per_page:
                break
                
            page += 1
        
        # Create a simplified map - extract just the full_name string
        user_map = {}
        for user_id, user_data in users.items():
            if isinstance(user_data, dict):
                user_map[user_id] = user_data.get('full_name', f'User {user_id}')
            else:
                user_map[user_id] = str(user_data)
        
        # Update cache with users and timestamp
        self.cache['users'] = user_map
        self.cache['users_last_updated'] = datetime.now().isoformat()
        save_cache(self.cache)

        log_message(f"Fetched {len(user_map)} users (cache timestamp updated)")
        print(f"Fetched {len(user_map)} users (cache timestamp updated)")
        return user_map
    
    def get_stories(self, force_refresh=False):
        """Get all stories/tasks with caching"""
        # Check cache first unless force refresh is requested
        if not force_refresh and self.cache['stories'] and len(self.cache['stories']) > 100:
            log_message(f"Using {len(self.cache['stories'])} stories from cache")
            print(f"Using {len(self.cache['stories'])} stories from cache")
            return self.cache['stories']
        
        if force_refresh:
            log_message("Force refreshing stories/tasks from API...")
            print("Force refreshing stories/tasks from API...")
        else:
            log_message("Fetching stories/tasks from API...")
            print("Fetching stories/tasks from API...")
        
        stories = {}
        page = 1
        per_page = 200
        
        while True:
            params = {"page": page, "per_page": per_page, "include_archived": "true"}
            response = self._request("stories", params=params)
            
            if not response or "stories" not in response:
                break
            
            batch_stories = response.get("stories", {})
            stories.update(batch_stories)
            
            # Log progress without cluttering console
            log_message(f"Fetched page {page} with {len(batch_stories)} stories. Total: {len(stories)}", print_to_console=False)
            
            if len(batch_stories) < per_page:
                break
                
            page += 1
        
        # Create a simplified map - extract just the title string
        story_map = {}
        for story_id, story_data in stories.items():
            if isinstance(story_data, dict):
                story_map[story_id] = story_data.get('title', f'Task {story_id}')
            else:
                story_map[story_id] = str(story_data)
        
        # Update cache
        self.cache['stories'] = story_map
        save_cache(self.cache)
        
        log_message(f"Fetched {len(story_map)} stories/tasks")
        print(f"Fetched {len(story_map)} stories/tasks")
        return story_map

def prepare_time_entry_data(entry, users_map, stories_map, workspaces_map, custom_field_values_map=None, filter_user_id=None):
    """Prepare time entry data for Excel export with group ID and Business Group information"""
    entry_id = entry.get('id')

    if not entry_id:
        return None

    # Convert entry_id to string to ensure it's treated as text, not a number
    entry_id = str(entry_id) if entry_id else ''

    # Extra validation for user filtering - convert both to strings for comparison
    if filter_user_id and str(entry.get('user_id', '')) != str(filter_user_id):
        return None  # Skip entries not belonging to the specified user

    try:
        date_performed = entry.get('date_performed', '')
        time_in_minutes = int(entry.get('time_in_minutes', 0))
        billable = "Yes" if bool(entry.get('billable', False)) else "No"
        notes = entry.get('notes', '')

        # Convert all IDs to strings to prevent decimal formatting in Excel
        user_id = str(entry.get('user_id', '')) if entry.get('user_id') else ''
        story_id = str(entry.get('story_id', '')) if entry.get('story_id') else ''
        workspace_id = str(entry.get('workspace_id', '')) if entry.get('workspace_id') else ''

        # Get user name with defensive handling
        user_name = users_map.get(user_id, '')
        if isinstance(user_name, dict):
            # Fallback: extract from dict if somehow a dict was stored
            user_name = user_name.get('full_name', f'User {user_id}')

        # NOTE: Some entries (especially non-billable/PTO) may have empty user_name if the user_id
        # is not in the users_map (e.g., inactive users, API limitations).
        # The Enforce_Analytics_DB dashboard handles this via SQL JOIN to populate user_name from
        # other time entries with the same user_id.

        # Get task name with defensive handling
        task_name = stories_map.get(story_id, '')
        if isinstance(task_name, dict):
            # Fallback: extract from dict if somehow a dict was stored
            task_name = task_name.get('title', f'Task {story_id}')

        # Get project name and group ID with defensive handling
        workspace_data = workspaces_map.get(workspace_id, {})
        if isinstance(workspace_data, dict):
            project_name = workspace_data.get('title', f'Workspace {workspace_id}')
            # Extract group ID - prefer primary group, fallback to first group
            group_id = ''
            if workspace_data.get('primary_workspace_group_id'):
                group_id = str(workspace_data['primary_workspace_group_id'])
            elif workspace_data.get('workspace_group_ids') and len(workspace_data['workspace_group_ids']) > 0:
                # Use the first group ID if no primary group is set
                group_id = str(workspace_data['workspace_group_ids'][0])
        else:
            # Fallback: if workspace_data is just a string (legacy format)
            project_name = str(workspace_data) if workspace_data else f'Workspace {workspace_id}'
            group_id = ''

        # Extract Business Group from custom field values
        business_group = ''
        if custom_field_values_map:
            for cfv_id, cfv_data in custom_field_values_map.items():
                if isinstance(cfv_data, dict):
                    if (str(cfv_data.get('subject_id', '')) == workspace_id and
                        cfv_data.get('subject_type') == 'workspace' and
                        cfv_data.get('custom_field_name', '') == 'Business Group'):
                        business_group = cfv_data.get('display_value', '')
                        break

        # Format the date for Excel
        if date_performed:
            try:
                date_obj = datetime.strptime(date_performed, "%Y-%m-%d")
                date_formatted = date_obj.strftime("%Y-%m-%d")
            except:
                date_formatted = date_performed
        else:
            date_formatted = ""

        # Calculate hours from minutes
        hours = time_in_minutes / 60

        return {
            'id': entry_id,
            'date_performed': date_formatted,
            'hours': round(hours, 2),
            'billable': billable,
            'notes': notes,
            'user_id': user_id,
            'user_name': user_name,
            'task_id': story_id,
            'task_name': task_name,
            'workspace_id': workspace_id,
            'project_name': project_name,
            'group_id': group_id,  # Workspace group ID (company)
            'business_group': business_group  # Business Group custom field
        }
    
    except Exception as e:
        log_message(f"Error processing time entry {entry_id}: {e}", print_to_console=False)
        return None

def export_to_excel(time_entries_data, filename=None, user_name=None):
    """Export time entries to an Excel file with timestamp and better validation"""
    # Create directory if it doesn't exist
    os.makedirs(EXCEL_OUTPUT_DIR, exist_ok=True)
    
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
        timestamped_filename = f"mavenlink_time_entries_{timestamp}.xlsx"
    
    filepath = os.path.join(EXCEL_OUTPUT_DIR, timestamped_filename)
    
    # Convert to DataFrame
    df = pd.DataFrame(time_entries_data)
    
    # Validate if all entries are for the same user when user_name is provided
    if user_name and 'user_name' in df.columns:
        unique_users = df['user_name'].unique()
        if len(unique_users) > 1:
            # Log a warning about multiple users in the export
            log_message(f"WARNING: Found {len(unique_users)} different users in export: {', '.join(unique_users)}")
            print(f"WARNING: Found entries for multiple users in export: {', '.join(unique_users)}")
        elif len(unique_users) == 1 and unique_users[0] != user_name:
            # Log a warning about mismatched user
            log_message(f"WARNING: User in export ({unique_users[0]}) doesn't match requested user ({user_name})")
            print(f"WARNING: User in export ({unique_users[0]}) doesn't match requested user ({user_name})")
    
    # Add a validation column to show who requested this export
    if user_name:
        df['requested_for'] = user_name
    
    # Reorder columns for better readability (including group_id and business_group)
    preferred_columns = [
        'id', 'date_performed', 'workspace_id', 'project_name', 'group_id', 'business_group', 'task_id', 'task_name',
        'hours', 'billable', 'user_id', 'user_name', 'requested_for', 'notes'
    ]
    
    # Select only columns that exist
    available_columns = [col for col in preferred_columns if col in df.columns]
    df = df[available_columns]
    
    # Format the Excel output
    try:
        # Create a writer
        writer = pd.ExcelWriter(filepath, engine='openpyxl')
        
        # Write the data
        df.to_excel(writer, sheet_name='Time Entries', index=False)
        
        # Get the workbook and worksheet
        workbook = writer.book
        worksheet = writer.sheets['Time Entries']
        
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
        if 'hours' in df.columns:
            total_row = len(df) + 2
            hours_col = df.columns.get_loc('hours') + 1
            
            # Add "Total Hours" label
            worksheet.cell(row=total_row, column=1).value = "Total Hours"
            worksheet.cell(row=total_row, column=1).font = Font(bold=True)
            
            # Add sum formula
            sum_formula = f"=SUM({get_column_letter(hours_col)}2:{get_column_letter(hours_col)}{len(df)+1})"
            worksheet.cell(row=total_row, column=hours_col).value = sum_formula
            worksheet.cell(row=total_row, column=hours_col).font = Font(bold=True)
            
            # Add date range label
            if len(df) > 0 and 'date_performed' in df.columns:
                min_date = min(df['date_performed'].dropna())
                max_date = max(df['date_performed'].dropna())
                date_range = f"Date Range: {min_date} to {max_date}"
                worksheet.cell(row=total_row+2, column=1).value = date_range
        
        # Save the workbook
        writer.close()
        
        log_message(f"Successfully exported {len(df)} time entries to {filepath}")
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

def calculate_days_from_default_start():
    """Calculate days back from September 1, 2024 to today"""
    today = datetime.now()
    default_start = datetime.strptime(DEFAULT_START_DATE, "%Y-%m-%d")
    return (today - default_start).days

def check_for_time_entry_corrections(connection, days_back=CORRECTION_CHECK_DAYS):
    """
    Check for time entry corrections that occurred outside the normal sync window
    This catches corrections made to old entries (e.g., someone fixes an entry from 60+ days ago)
    """
    try:
        cursor = connection.cursor()

        # Get entries updated in API within the last X days but dated much earlier
        # This detects when someone goes back and corrects an old time entry
        cutoff_date = datetime.now() - timedelta(days=days_back)
        cutoff_date_str = cutoff_date.strftime("%Y-%m-%d")

        log_message(f"Checking for time entry corrections in last {days_back} days...")

        # Query database for entries that might need re-sync due to corrections
        # We'll look for entries older than the normal window that were recently updated
        cursor.execute(f"""
            SELECT COUNT(*) FROM Mavenlink_Time_Entries
            WHERE date_performed < DATE_SUB(CURDATE(), INTERVAL 45 DAY)
            AND last_updated > DATE_SUB(NOW(), INTERVAL {days_back} DAY)
        """)

        potential_corrections = cursor.fetchone()[0]

        if potential_corrections > 0:
            log_message(f"Found {potential_corrections} potential time entry corrections outside normal window")
            log_message("These will be re-synced in the extended correction check")

        cursor.close()
        return potential_corrections

    except Exception as e:
        log_message(f"Error checking for corrections: {e}")
        return 0

def main(days_back=None, force_refresh=False, upload_to_db=False, direct_upload=False,
         start_date=None, end_date=None, workspace_id=None, workspace_name=None,
         user_id=None, user_name=None, list_users=False, all_workspaces=True,
         list_workspaces=False, user_filter_mode='both', debug=False, max_runtime=600,
         filter_tam_vip=False, use_utility=False, refresh_workspaces=False,
         refresh_users=False, refresh_stories=False, check_corrections=False):
    """Main function to fetch Mavenlink time entries with flexible filtering and runtime limits"""
    # Start timing the execution
    start_execution_time = time.time()
    # Mavenlink API key
    api_key = "YOUR_KANTATA_API_KEY"
    
    # Initialize Mavenlink client
    client = MavenlinkClient(api_key)
    
    # Determine refresh flags - specific refresh flags override force_refresh
    workspace_refresh = force_refresh or refresh_workspaces
    user_refresh = force_refresh or refresh_users 
    story_refresh = force_refresh or refresh_stories
    
    if refresh_workspaces:
        print("Refreshing workspaces cache...")
    if refresh_users:
        print("Refreshing users cache...")
    if refresh_stories:
        print("Refreshing stories cache...")
    
    # Enable debug mode if specified
    if debug:
        print("\n=== Debug Mode Enabled ===")
    
    # Special case: list users and exit
    if list_users:
        print("\n=== Available Users ===")
        users_map = client.get_users(force_refresh=user_refresh)
        if users_map:
            print(f"Found {len(users_map)} users:")
            for u_id, u_name in sorted(users_map.items(), key=lambda x: x[1].lower()):
                print(f"  - {u_name} (ID: {u_id})")
        return
    
    # Special case: list workspaces and exit
    if list_workspaces:
        print("\n=== Available Workspaces ===")
        workspaces_map = client.get_workspaces(force_refresh=workspace_refresh)
        if workspaces_map:
            print(f"Found {len(workspaces_map)} workspaces:")
            for ws_id, ws_data in sorted(workspaces_map.items(), key=lambda x: x[1].get('title', '').lower() if isinstance(x[1], dict) else str(x[1]).lower()):
                ws_name = ws_data.get('title', f'Workspace {ws_id}') if isinstance(ws_data, dict) else str(ws_data)
                print(f"  - {ws_name} (ID: {ws_id})")
        return
    
    # Check for corrections first (if enabled)
    if check_corrections and (upload_to_db or direct_upload):
        log_message("=== Correction Check Mode ===")
        print("=== Checking for Time Entry Corrections ===")

        # Import here to avoid circular dependency
        import mysql.connector
        connection = mysql.connector.connect(
            host='YOUR_DB_HOST',
            database='Enforce_Analytics',
            user='YOUR_DB_USER',
            password='YOUR_DB_PASSWORD',
            buffered=True
        )

        check_for_time_entry_corrections(connection, days_back=CORRECTION_CHECK_DAYS)
        connection.close()

        # Override days_back to capture correction window
        if not days_back:
            days_back = CORRECTION_CHECK_DAYS
            log_message(f"Extending sync window to {CORRECTION_CHECK_DAYS} days to capture corrections")
            print(f"Extending sync window to {CORRECTION_CHECK_DAYS} days to capture corrections")

    # Calculate date range - handle days_back parameter first
    today = datetime.now()

    if days_back is not None:
        # Calculate start date from days_back parameter
        start_date_obj = today - timedelta(days=days_back)
        start_date = start_date_obj.strftime("%Y-%m-%d")
        calculated_days_back = days_back
        log_message(f"Using days_back parameter: {days_back} days, start date: {start_date}")
        print(f"Using days_back parameter: {days_back} days, start date: {start_date}")
    elif start_date:
        # Parse the start_date string to a datetime object
        try:
            start_date_obj = datetime.strptime(start_date, "%Y-%m-%d")
            # Calculate days_back from the start_date
            calculated_days_back = (today - start_date_obj).days
            log_message(f"Using custom start date: {start_date}, which is {calculated_days_back} days ago")
            print(f"Using custom start date: {start_date}, which is {calculated_days_back} days ago")
        except ValueError:
            log_message(f"Invalid start date format: {start_date}. Using default start date: {DEFAULT_START_DATE}")
            print(f"Invalid start date format: {start_date}. Using default start date: {DEFAULT_START_DATE}")
            start_date = DEFAULT_START_DATE
            calculated_days_back = calculate_days_from_default_start()
    else:
        # Use default start date of September 1, 2024
        start_date = DEFAULT_START_DATE
        calculated_days_back = calculate_days_from_default_start()
        print(f"Using default start date: {DEFAULT_START_DATE} ({calculated_days_back} days ago)")
    
    # Calculate the actual start and end dates for the query
    calculated_start_date = start_date
    calculated_end_date = today.strftime("%Y-%m-%d") if not end_date else end_date
    
    print(f"\n=== Mavenlink Export Process Started ===")
    print(f"Date range: {calculated_start_date} to {calculated_end_date}")
    print(f"Days back: {calculated_days_back}")
    print("=" * 40)
    
    print("\n=== Step 1: Fetching Reference Data ===")
    
    # Load user data first (needed for both workspace and user filtering)
    users_map = client.get_users(force_refresh=user_refresh)
    
    # Handle user filtering
    filtered_user_ids = None
    if user_id:
        print(f"Targeting specific user with ID: {user_id}")
        if user_id in users_map:
            print(f"Found user: {users_map[user_id]} (ID: {user_id})")
            filtered_user_ids = [user_id]
        else:
            log_message(f"User with ID {user_id} not found. Please check the ID.")
            print(f"\nERROR: User with ID {user_id} not found. Please check the ID.")
            return
    elif user_name:
        print(f"Searching for user containing: '{user_name}'")
        name_lower = user_name.lower()
        matching_users = {k: v for k, v in users_map.items() 
                        if name_lower in v.lower()}
        
        if not matching_users:
            log_message(f"No user found containing '{user_name}'. Please check the name.")
            print(f"\nERROR: No user found containing '{user_name}'. Please check the name.")
            return
        elif len(matching_users) > 1:
            print(f"\nFound {len(matching_users)} users matching '{user_name}':")
            for u_id, u_name in matching_users.items():
                print(f"  - {u_name} (ID: {u_id})")
            print("\nPlease specify a more unique name or use the user ID directly.")
            return
        else:
            # Exactly one match found
            user_id = next(iter(matching_users.keys()))
            print(f"Found user: {matching_users[user_id]} (ID: {user_id})")
            filtered_user_ids = [user_id]
    
    # Handle workspace selection
    if workspace_id:
        print(f"Targeting specific workspace with ID: {workspace_id}")
        # Get the full workspace map to find the name
        full_workspaces_map = client.get_workspaces(force_refresh=workspace_refresh)
        workspaces_map = {k: v for k, v in full_workspaces_map.items() if k == workspace_id}
        if not workspaces_map:
            log_message(f"Workspace with ID {workspace_id} not found. Please check the ID.")
            print(f"\nERROR: Workspace with ID {workspace_id} not found. Please check the ID.")
            return
    elif workspace_name:
        print(f"Searching for workspace containing: '{workspace_name}'")
        full_workspaces_map = client.get_workspaces(force_refresh=workspace_refresh)
        name_lower = workspace_name.lower()
        workspaces_map = {}
        for k, v in full_workspaces_map.items():
            ws_title = v.get('title', '') if isinstance(v, dict) else str(v)
            if name_lower in ws_title.lower():
                workspaces_map[k] = v
        if not workspaces_map:
            log_message(f"No workspace found containing '{workspace_name}'. Please check the name.")
            print(f"\nERROR: No workspace found containing '{workspace_name}'. Please check the name.")
            return
        elif len(workspaces_map) > 1:
            print(f"\nFound {len(workspaces_map)} workspaces matching '{workspace_name}':")
            for ws_id, ws_data in workspaces_map.items():
                ws_name = ws_data.get('title', f'Workspace {ws_id}') if isinstance(ws_data, dict) else str(ws_data)
                print(f"  - {ws_name} (ID: {ws_id})")
            print("\nPlease specify a more unique name or use the workspace ID directly.")
            return
    elif filter_tam_vip:
        # Filter workspaces for TAM/VIP keywords (old behavior)
        tam_vip_keywords = ["Technical Account Management", "TAM", "VIP"]
        workspaces_map = client.get_workspaces(force_refresh=workspace_refresh, filter_keywords=tam_vip_keywords)
        print(f"\nFiltering for TAM/VIP workspaces")
        print(f"Found {len(workspaces_map)} TAM/VIP workspaces")
    else:
        # NEW DEFAULT: Get all workspaces without filtering
        print("\nRetrieving ALL workspaces (default behavior)")
        workspaces_map = client.get_workspaces(force_refresh=workspace_refresh)
        print(f"Found {len(workspaces_map)} total workspaces")
        
        # Log warning for large workspace counts but continue automatically
        if len(workspaces_map) > 50 and not filtered_user_ids:
            log_message(f"Processing {len(workspaces_map)} workspaces - this may take a while")
            print(f"Processing {len(workspaces_map)} workspaces - this may take a while")
            print("Consider using --user-id or --user-name to filter for faster processing in the future.")
    
    if not workspaces_map:
        log_message("No workspaces found matching criteria. Exiting.")
        print("\nNo workspaces found matching criteria. Exiting.")
        return
    
    # If too many workspaces for display, just show count
    if len(workspaces_map) > 10:
        print(f"Processing data for {len(workspaces_map)} workspaces")
        # Show the first 5 as examples
        sample_workspaces = dict(list(workspaces_map.items())[:5])
        print("Sample workspaces (first 5):")
        for ws_id, ws_data in sample_workspaces.items():
            ws_name = ws_data.get('title', f'Workspace {ws_id}') if isinstance(ws_data, dict) else str(ws_data)
            print(f"  - {ws_name} (ID: {ws_id})")
        print(f"  ... and {len(workspaces_map) - 5} more workspaces")
    else:
        print(f"Processing data for {len(workspaces_map)} workspace(s):")
        for ws_id, ws_data in workspaces_map.items():
            ws_name = ws_data.get('title', f'Workspace {ws_id}') if isinstance(ws_data, dict) else str(ws_data)
            print(f"  - {ws_name} (ID: {ws_id})")
    
    # Load story data
    stories_map = client.get_stories(force_refresh=story_refresh)
    
    print("\n=== Step 2: Fetching Time Entries ===")
    time_entries = []
    
    # Standard approach for non-user-specific queries
    if not filtered_user_ids:
        all_time_entries = []
        
        # For large numbers of workspaces, add a progress bar
        if len(workspaces_map) > 10:
            workspace_iterator = tqdm(workspaces_map.items(), desc="Processing workspaces", total=len(workspaces_map))
        else:
            workspace_iterator = workspaces_map.items()
            
        for workspace_id, workspace_data in workspace_iterator:
            workspace_name = workspace_data.get('title', f'Workspace {workspace_id}') if isinstance(workspace_data, dict) else str(workspace_data)
            
            if len(workspaces_map) <= 10 or debug:
                print(f"\nProcessing workspace: {workspace_name} ({workspace_id})")
            
            # Check if we're approaching the max runtime
            current_runtime = time.time() - start_execution_time
            if max_runtime and current_runtime > max_runtime:
                print(f"\nReaching maximum runtime limit of {max_runtime} seconds. Stopping workspace processing.")
                log_message(f"Maximum runtime reached after processing workspace")
                break
                
            # Get time entries with strict date filtering
            entries = client.get_time_entries_by_workspace(
                calculated_start_date, 
                calculated_end_date,
                workspace_id
            )
            
            if entries:
                if len(workspaces_map) <= 10 or debug:
                    print(f"Found {len(entries)} entries for workspace: {workspace_name}")
                all_time_entries.extend(entries)
        
        time_entries = all_time_entries
    else:
        # For user-specific queries, use more targeted approach
        print(f"\nFetching entries for specific user across all workspaces")
        time_entries = client.get_time_entries_by_user_direct(
            calculated_start_date,
            calculated_end_date,
            filtered_user_ids[0]
        )
    
    print(f"\n=== Step 3: Processing {len(time_entries)} Time Entries ===")
    
    # CRITICAL: Perform strict user filtering before processing
    if filtered_user_ids:
        target_user_id = filtered_user_ids[0]
        original_count = len(time_entries)
        
        # Filter out any entries that don't match our target user
        time_entries = [entry for entry in time_entries if str(entry.get('user_id', '')) == str(target_user_id)]
        
        filtered_count = original_count - len(time_entries)
        if filtered_count > 0:
            print(f"Filtered out {filtered_count} entries that weren't for user ID {target_user_id}")
            
        if not time_entries:
            print(f"No time entries found for user ID {target_user_id} after filtering.")
            return
    
    if not time_entries:
        log_message("No time entries found for the specified criteria. Exiting.")
        print(f"\nNo time entries found matching all specified criteria. Exiting.")
        return
    
    # Process and prepare the data
    log_message("Preparing time entry data...")
    prepared_entries = []

    # Get custom field values from cache for Business Group lookup
    custom_field_values_map = client.cache.get('workspace_custom_field_values', {})
    if custom_field_values_map:
        log_message(f"Using {len(custom_field_values_map)} custom field values for Business Group lookup")

    # Pass the user ID filter to the processing function if it exists
    filter_user_id = filtered_user_ids[0] if filtered_user_ids else None

    with concurrent.futures.ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        futures = [
            executor.submit(prepare_time_entry_data, entry, users_map, stories_map, workspaces_map, custom_field_values_map, filter_user_id)
            for entry in time_entries
        ]
        
        for future in tqdm(concurrent.futures.as_completed(futures), total=len(futures), desc="Processing entries"):
            entry_data = future.result()
            if entry_data:
                prepared_entries.append(entry_data)

    # FIX: Populate missing user_names from other entries with the same user_id
    # This helps fill in user names for non-billable entries where Mavenlink API didn't return the user
    print("\nFilling in missing user names from batch data...")
    user_id_to_name_map = {}
    # First pass: collect all user_id -> user_name mappings from entries that have names
    for entry in prepared_entries:
        if entry.get('user_id') and entry.get('user_name'):
            user_id_to_name_map[entry['user_id']] = entry['user_name']

    # Second pass: fill in missing user_names
    fixed_count = 0
    for entry in prepared_entries:
        if entry.get('user_id') and not entry.get('user_name'):
            mapped_name = user_id_to_name_map.get(entry['user_id'])
            if mapped_name:
                entry['user_name'] = mapped_name
                fixed_count += 1

    if fixed_count > 0:
        print(f"✓ Filled in {fixed_count} missing user names from batch data")
        log_message(f"Filled in {fixed_count} missing user names from batch data")

    # FINAL VALIDATION: check all entries are for requested user
    if filtered_user_ids and prepared_entries:
        # Double-check all entries are for the requested user
        user_id_to_filter = str(filtered_user_ids[0])
        original_count = len(prepared_entries)
        prepared_entries = [entry for entry in prepared_entries if str(entry['user_id']) == user_id_to_filter]
        filtered_count = original_count - len(prepared_entries)
        
        if filtered_count > 0:
            print(f"Removed {filtered_count} entries that weren't for the specified user in final check.")
            log_message(f"Filtered out {filtered_count} entries not belonging to user ID {user_id_to_filter} in final check")
            
        if debug:
            # Print list of users in the final dataset as a sanity check
            user_ids = {entry['user_id']: entry['user_name'] for entry in prepared_entries}
            print("\nUsers in final dataset:")
            for uid, uname in user_ids.items():
                print(f"  - {uname} (ID: {uid})")
    
    # Print count and date range information
    if prepared_entries:
        print(f"\nFinal dataset: {len(prepared_entries)} entries")
        
        if filtered_user_ids:
            user_id = filtered_user_ids[0]
            user_name = users_map.get(user_id, "Unknown")
            print(f"All entries belong to: {user_name} (ID: {user_id})")
            
        # Show group ID statistics if debug mode is enabled
        if debug:
            group_ids = [entry.get('group_id', '') for entry in prepared_entries if entry.get('group_id')]
            unique_groups = set(group_ids)
            print(f"Found {len(group_ids)} entries with group IDs across {len(unique_groups)} unique groups")
            if unique_groups:
                print(f"Group IDs found: {', '.join(sorted(unique_groups))}")
    else:
        print("No entries found after all filtering steps. Exiting.")
        return
        
    # Generate a base filename with date range
    base_filename = f"mavenlink_time_entries_{calculated_start_date}_to_{calculated_end_date}"
    
    # Add user info to filename if filtered
    if filtered_user_ids:
        user_name_safe = users_map[filtered_user_ids[0]].replace(" ", "_")
        base_filename += f"_user_{user_name_safe}"
    
    # Add workspace scope to filename
    if all_workspaces and not filter_tam_vip:
        base_filename += "_all_workspaces"
    elif filter_tam_vip:
        base_filename += "_TAM_VIP"
    elif not workspace_id and not workspace_name:
        base_filename += "_all_workspaces"  # New default
    
    base_filename += ".xlsx"
    excel_path = None
    
    # Handle direct upload vs Excel export
    if direct_upload:
        print("\n=== Step 4: Directly Uploading Data to Database ===")
        log_message("Skipping Excel file creation and uploading data directly to database...")
        
        # Create a temporary Excel file for the upload function to use
        temp_filename = f"temp_{base_filename.rsplit('.', 1)[0]}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
        temp_excel_path = os.path.join(EXCEL_OUTPUT_DIR, temp_filename)
        
        # Create the Excel directory if it doesn't exist
        os.makedirs(EXCEL_OUTPUT_DIR, exist_ok=True)
            
        # Create the Excel file
        df = pd.DataFrame(prepared_entries)
        df.to_excel(temp_excel_path, index=False)
        
        log_message("Uploading data to database...")
        if use_utility:
            upload_success = use_upload_utility(temp_excel_path)
        else:
            # Upload uses change detection to automatically catch corrections
            upload_success = upload_mavenlink_excel_to_db(temp_excel_path)
        
        if upload_success:
            log_message("Data successfully uploaded to database!")
            print("Success! Data directly uploaded to database.")

            # Reconcile deleted entries - mark entries in DB that no longer exist in API
            # Only run reconciliation for full syncs (not user-filtered) to avoid false positives
            if check_corrections and not filtered_user_ids:
                print("\n=== Step 5: Reconciling Deleted Time Entries ===")
                log_message("Checking for deleted/moved time entries...")

                # Get the set of entry IDs we just fetched from the API
                current_entry_ids = {str(entry['id']) for entry in prepared_entries}

                # Get archived workspace IDs to exclude from deletion
                # The Kantata API does NOT return time entries for archived workspaces,
                # so we must not delete those entries from our database
                archived_workspace_ids = set()
                for ws_id, ws_data in workspaces_map.items():
                    if isinstance(ws_data, dict) and ws_data.get('archived', False):
                        archived_workspace_ids.add(str(ws_id))

                if archived_workspace_ids:
                    log_message(f"Found {len(archived_workspace_ids)} archived workspaces - their entries will be preserved")

                # Get a database connection for reconciliation
                reconcile_connection = get_db_connection()
                if reconcile_connection:
                    try:
                        deleted_count = reconcile_deleted_time_entries(
                            reconcile_connection,
                            current_entry_ids,
                            calculated_start_date,
                            calculated_end_date,
                            archived_workspace_ids
                        )
                        if deleted_count > 0:
                            print(f"Deleted {deleted_count} orphaned time entries from database")
                        else:
                            print("No orphaned time entries found")
                    finally:
                        reconcile_connection.close()
                else:
                    log_message("Warning: Could not connect to database for reconciliation")
            elif check_corrections and filtered_user_ids:
                log_message("Skipping reconciliation - user filter applied (reconciliation requires full sync)")
                print("Note: Reconciliation skipped (requires full sync without user filter)")
        else:
            log_message("Failed to upload data to database.")
            print("Error: Failed to upload data to database.")

        # Clean up temporary file
        try:
            os.remove(temp_excel_path)
            log_message(f"Temporary file {temp_excel_path} removed")
        except Exception as e:
            log_message(f"Error removing temporary file: {e}")
            
    else:
        # Export to Excel
        print(f"\n=== Step 4: Exporting to Excel ===")
        log_message(f"Exporting {len(prepared_entries)} time entries to Excel...")
        print(f"Exporting {len(prepared_entries)} time entries to Excel file...")
        
        excel_path = export_to_excel(prepared_entries, base_filename)
        
        if excel_path:
            log_message(f"Excel file created successfully: {excel_path}")
            print(f"Success! Excel file created: {excel_path}")
            
            # Upload to database if requested
            if upload_to_db:
                print("\n=== Step 5: Uploading Excel to Database ===")
                log_message("Uploading Excel file to database...")
                if use_utility:
                    upload_success = use_upload_utility(excel_path)
                else:
                    # Upload uses change detection to automatically catch corrections
                    upload_success = upload_mavenlink_excel_to_db(excel_path)
                
                if upload_success:
                    log_message("Excel file successfully uploaded to database!")
                    print("Success! Excel file uploaded to database.")

                    # Reconcile deleted entries - mark entries in DB that no longer exist in API
                    # Only run reconciliation for full syncs (not user-filtered) to avoid false positives
                    if check_corrections and not filtered_user_ids:
                        print("\n=== Step 6: Reconciling Deleted Time Entries ===")
                        log_message("Checking for deleted/moved time entries...")

                        # Get the set of entry IDs we just fetched from the API
                        current_entry_ids = {str(entry['id']) for entry in prepared_entries}

                        # Get archived workspace IDs to exclude from deletion
                        # The Kantata API does NOT return time entries for archived workspaces,
                        # so we must not delete those entries from our database
                        archived_workspace_ids = set()
                        for ws_id, ws_data in workspaces_map.items():
                            if isinstance(ws_data, dict) and ws_data.get('archived', False):
                                archived_workspace_ids.add(str(ws_id))

                        if archived_workspace_ids:
                            log_message(f"Found {len(archived_workspace_ids)} archived workspaces - their entries will be preserved")

                        # Get a database connection for reconciliation
                        reconcile_connection = get_db_connection()
                        if reconcile_connection:
                            try:
                                deleted_count = reconcile_deleted_time_entries(
                                    reconcile_connection,
                                    current_entry_ids,
                                    calculated_start_date,
                                    calculated_end_date,
                                    archived_workspace_ids
                                )
                                if deleted_count > 0:
                                    print(f"Marked {deleted_count} orphaned time entries as deleted")
                                else:
                                    print("No orphaned time entries found")
                            finally:
                                reconcile_connection.close()
                        else:
                            log_message("Warning: Could not connect to database for reconciliation")
                    elif check_corrections and filtered_user_ids:
                        log_message("Skipping reconciliation - user filter applied (reconciliation requires full sync)")
                        print("Note: Reconciliation skipped (requires full sync without user filter)")
                else:
                    log_message("Failed to upload Excel file to database.")
                    print("Error: Failed to upload Excel file to database.")

    # Update last sync timestamp in cache
    client.cache['last_sync'] = datetime.now()
    save_cache(client.cache)
    
    print("\n=== Process Complete ===")
    print(f"Date range: {calculated_start_date} to {calculated_end_date}")
    print(f"Processed {len(time_entries)} time entries")
    
    # Show summary of filters
    if filtered_user_ids:
        print(f"Filtered for user: {users_map[filtered_user_ids[0]]}")
    
    if all_workspaces and not filter_tam_vip:
        print(f"Data source: All workspaces ({len(workspaces_map)} workspaces)")
    elif filter_tam_vip:
        print(f"Data source: TAM/VIP workspaces ({len(workspaces_map)} workspaces)")
    elif workspace_id or workspace_name:
        print(f"Data source: 1 specific workspace")
    else:
        print(f"Data source: All workspaces ({len(workspaces_map)} workspaces)")
        
    if excel_path:
        print(f"Excel file created: {excel_path}")
    elif direct_upload:
        print("Data directly uploaded to database (no Excel file saved)")
    print("=" * 40)
    
if __name__ == "__main__":
    # Parse command line arguments
    parser = argparse.ArgumentParser(description='Fetch Mavenlink time entries and export to Excel')
    
    # Date parameters
    date_group = parser.add_argument_group('Date options')
    date_group.add_argument('--days', type=int, 
                      help='Number of days to look back for time entries (overrides default start date)')
    date_group.add_argument('--start-date', type=str, 
                        help=f'Start date in YYYY-MM-DD format (default: {DEFAULT_START_DATE})')
    date_group.add_argument('--end-date', type=str, 
                        help='End date in YYYY-MM-DD format (default: today)')
    
    # Workspace parameters
    workspace_group = parser.add_argument_group('Workspace options (default: ALL workspaces)')
    workspace_group.add_argument('--workspace-id', type=str, 
                            help='Specific workspace ID to retrieve time entries for')
    workspace_group.add_argument('--workspace-name', type=str, 
                            help='Name or partial name of workspace to retrieve time entries for')
    workspace_group.add_argument('--filter-tam-vip', action='store_true',
                            help='Filter to only TAM/VIP workspaces (overrides default all workspaces)')
    workspace_group.add_argument('--list-workspaces', action='store_true',
                            help='List available workspaces and exit')
    
    # User filter parameters
    user_group = parser.add_argument_group('User options')
    user_group.add_argument('--user-id', type=str, 
                       help='Specific user ID to retrieve time entries for')
    user_group.add_argument('--user-name', type=str, 
                       help='Name or partial name of user to retrieve time entries for')
    user_group.add_argument('--user-filter-mode', type=str, choices=['direct', 'workspace', 'both'], default='both',
                       help='How to filter for users: direct=API filtering, workspace=filter after fetching, both=try direct then workspace (default)')
    user_group.add_argument('--list-users', action='store_true',
                       help='List available users and exit')
    
    # Cache refresh options
    cache_group = parser.add_argument_group('Cache refresh options')
    cache_group.add_argument('--force-refresh', action='store_true', 
                         help='Force refresh of ALL reference data (users, projects, stories)')
    cache_group.add_argument('--refresh-workspaces', action='store_true',
                         help='Force refresh of workspaces/projects only')
    cache_group.add_argument('--refresh-users', action='store_true',
                         help='Force refresh of users only')
    cache_group.add_argument('--refresh-stories', action='store_true',
                         help='Force refresh of stories/tasks only')
    
    # Output options
    output_group = parser.add_argument_group('Output options')
    output_group.add_argument('--upload', action='store_true',
                         help='Upload data to database after creating Excel file')
    output_group.add_argument('--direct-upload', action='store_true',
                            help='Skip Excel file creation and upload data directly to database')
    output_group.add_argument('--use-utility', action='store_true',
                            help='Use upload_excel_to_db.py utility for database uploads')
    output_group.add_argument('--check-corrections', action='store_true',
                            help='Check for and sync old time entry corrections (extends window to 90 days)')
    output_group.add_argument('--debug', action='store_true',
                          help='Enable more verbose debug output')
    output_group.add_argument('--max-runtime', type=int, default=600,
                          help='Maximum runtime in seconds before gracefully stopping (default: 600)')
    output_group.add_argument('--max-errors', type=int, default=20,
                          help='Maximum number of API errors before aborting (default: 20)')
    
    args = parser.parse_args()
    
    # Initialize log file
    os.makedirs('logs', exist_ok=True)
    
    if not os.path.exists(LOG_FILE):
        with open(LOG_FILE, 'w') as f:
            f.write("")
    
    log_message("=" * 80)
    log_message(f"Starting Mavenlink to Excel export at {datetime.now()}")
    
    start_time = time.time()
    try:
        main(days_back=args.days,
             force_refresh=args.force_refresh,
             upload_to_db=args.upload,
             direct_upload=args.direct_upload,
             start_date=args.start_date,
             end_date=args.end_date,
             workspace_id=args.workspace_id,
             workspace_name=args.workspace_name,
             user_id=args.user_id,
             user_name=args.user_name,
             list_users=args.list_users,
             all_workspaces=True,
             list_workspaces=args.list_workspaces,
             user_filter_mode=args.user_filter_mode,
             debug=args.debug,
             max_runtime=args.max_runtime,
             filter_tam_vip=args.filter_tam_vip,
             use_utility=args.use_utility,
             refresh_workspaces=args.refresh_workspaces,
             refresh_users=args.refresh_users,
             refresh_stories=args.refresh_stories,
             check_corrections=args.check_corrections)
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
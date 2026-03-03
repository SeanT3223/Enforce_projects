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
import mysql.connector
import subprocess
import sys

# Configuration
CACHE_FILE = 'mavenlink_tasks_cache.pkl'
LOG_FILE = 'logs/mavenlink_tasks_sync.log'
MAX_WORKERS = 10
EXCEL_OUTPUT_DIR = 'excel_exports'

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
                cache = pickle.load(f)
                # Add workspace_custom_field_values key if it doesn't exist (for backwards compatibility)
                if 'workspace_custom_field_values' not in cache:
                    cache['workspace_custom_field_values'] = {}
                return cache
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

def upload_mavenlink_tasks_to_db(excel_file):
    """
    Upload Mavenlink Tasks Excel data to the existing database table
    """
    log_message(f"Reading Excel file: {excel_file}")
    try:
        # Read the Excel file
        df = pd.read_excel(excel_file)
        total_rows = len(df)
        log_message(f"Read {total_rows} rows from Excel")
        
        # Connect to database using the same connection logic
        connection = connect_to_database()
        if not connection:
            return False
        
        try:
            cursor = connection.cursor()
            
            # Get existing task IDs to check for updates vs inserts
            cursor.execute("SELECT Task_id FROM Mavenlink_Tasks WHERE Task_id IS NOT NULL")
            existing_tasks = {str(row[0]) for row in cursor.fetchall()}
            log_message(f"Found {len(existing_tasks)} existing tasks in database")
            
            # Process each row in batches
            batch_size = 50
            batches = (total_rows + batch_size - 1) // batch_size
            
            inserted = 0
            updated = 0
            errors = 0
            
            for batch in range(batches):
                start_idx = batch * batch_size
                end_idx = min((batch + 1) * batch_size, total_rows)
                
                log_message(f"Processing batch {batch+1}/{batches} (rows {start_idx+1}-{end_idx})")
                batch_df = df.iloc[start_idx:end_idx]
                
                for _, row in tqdm(batch_df.iterrows(), total=len(batch_df), desc=f"Batch {batch+1}"):
                    task_id = str(row.get('Task_id', ''))
                    if not task_id or task_id == 'nan':
                        errors += 1
                        continue
                    
                    # Prepare data for database - convert all values to strings for VARCHAR columns
                    try:
                        project_id = str(row.get('Project_id', '')) if pd.notna(row.get('Project_id')) else ''
                        project_name = str(row.get('Project Name', '')) if pd.notna(row.get('Project Name')) else ''
                        task_title = str(row.get('Task_title', '')) if pd.notna(row.get('Task_title')) else ''
                        owner = str(row.get('Owner', '')) if pd.notna(row.get('Owner')) else ''
                        assignees = str(row.get('Assignees', '')) if pd.notna(row.get('Assignees')) else ''
                        status = str(row.get('Status', '')) if pd.notna(row.get('Status')) else ''
                        
                        # Convert hours to strings (database expects VARCHAR)
                        est_hours = row.get('Task Est. Hours')
                        if pd.notna(est_hours) and est_hours is not None:
                            est_hours_str = str(est_hours)
                        else:
                            est_hours_str = ''
                        
                        billable_hours = row.get('Billable hours')
                        if pd.notna(billable_hours) and billable_hours is not None:
                            billable_hours_str = str(billable_hours)
                        else:
                            billable_hours_str = ''
                        
                        # Handle new fields
                        company = str(row.get('Company', '')) if pd.notna(row.get('Company')) else ''
                        domain = str(row.get('Domain', '')) if pd.notna(row.get('Domain')) else ''
                        business_group = str(row.get('Business_Group', '')) if pd.notna(row.get('Business_Group')) else ''
                        start_date = str(row.get('Start_Date', '')) if pd.notna(row.get('Start_Date')) else ''
                        due_date = str(row.get('Due_Date', '')) if pd.notna(row.get('Due_Date')) else ''
                        updated_at = str(row.get('updated_at', '')) if pd.notna(row.get('updated_at')) else ''

                        # Ensure deleted_at column exists
                        cursor.execute("SHOW COLUMNS FROM Mavenlink_Tasks LIKE 'deleted_at'")
                        if not cursor.fetchone():
                            cursor.execute("ALTER TABLE Mavenlink_Tasks ADD COLUMN deleted_at TIMESTAMP NULL")
                            log_message("Added deleted_at column to Mavenlink_Tasks table")

                        if task_id in existing_tasks:
                            # Update existing task
                            query = """
                            UPDATE Mavenlink_Tasks
                            SET Project_id = %s,
                                `Project Name` = %s,
                                Company = %s,
                                Task_title = %s,
                                Owner = %s,
                                Assignees = %s,
                                Status = %s,
                                updated_at = %s,
                                `Task Est. Hours` = %s,
                                `Billable hours` = %s,
                                Domain = %s,
                                Business_Group = %s,
                                Start_Date = %s,
                                Due_Date = %s
                            WHERE Task_id = %s
                            """
                            values = [project_id, project_name, company, task_title, owner, assignees, status, updated_at, est_hours_str, billable_hours_str, domain, business_group, start_date, due_date, task_id]
                            cursor.execute(query, values)
                            updated += 1
                        else:
                            # Insert new record - use exact column names with backticks
                            query = """
                            INSERT INTO Mavenlink_Tasks
                            (Project_id, `Project Name`, Company, Task_id, Task_title, Owner, Assignees, Status, updated_at, `Task Est. Hours`, `Billable hours`, Domain, Business_Group, Start_Date, Due_Date)
                            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                            """
                            values = [project_id, project_name, company, task_id, task_title, owner, assignees, status, updated_at, est_hours_str, billable_hours_str, domain, business_group, start_date, due_date]
                            cursor.execute(query, values)
                            inserted += 1
                            existing_tasks.add(task_id)
                    
                    except mysql.connector.Error as e:
                        log_message(f"Error processing task {task_id}: {e}", print_to_console=True)
                        errors += 1
                    except Exception as e:
                        log_message(f"Unexpected error processing task {task_id}: {e}", print_to_console=True)
                        errors += 1
                
                # Commit batch
                connection.commit()
                log_message(f"Batch {batch+1} committed")
            
            log_message(f"Database upload complete. Inserted: {inserted}, Updated: {updated}, Errors: {errors}")
            print(f"[SUCCESS] Database upload complete!")
            print(f"[RESULTS] Inserted: {inserted}, Updated: {updated}, Errors: {errors}")
            return True
        
        except mysql.connector.Error as e:
            log_message(f"Database error: {e}")
            print(f"[ERROR] Database error: {e}")
            return False
        
        finally:
            if connection.is_connected():
                cursor.close()
                connection.close()
                log_message("Database connection closed")
    
    except Exception as e:
        log_message(f"Error reading Excel file: {e}")
        print(f"[ERROR] Error reading Excel file: {e}")
        return False

def connect_to_database():
    """Establish connection to the MySQL database with SSL disabled"""
    for attempt in range(3):
        try:
            connection = mysql.connector.connect(
                host='YOUR_DB_HOST',
                database='Enforce_Analytics',
                user='YOUR_DB_USER',
                password='YOUR_DB_PASSWORD',
                buffered=True,
                ssl_disabled=False,
                connection_timeout=60,
                autocommit=False
            )
            
            if connection.is_connected():
                log_message(f"Connected to MySQL Database: {connection.database}")
                return connection
        
        except mysql.connector.Error as e:
            log_message(f"Error connecting to MySQL database (attempt {attempt+1}/3): {e}")
            if attempt < 2:
                wait_time = 2 ** attempt
                log_message(f"Retrying in {wait_time} seconds...")
                time.sleep(wait_time)
    
    log_message("Failed to connect to database after 3 attempts")
    return None

class MavenlinkTasksClient:
    """Client for interacting with the Mavenlink API to fetch tasks"""
    
    def __init__(self, api_key):
        self.api_key = api_key
        self.base_url = "https://api.mavenlink.com/api/v1"
        self.headers = {
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
            "Content-Type": "application/json",
            "User-Agent": "Python/MavenlinkTasksClient"
        }
        self.cache = load_cache()
    
    def _request(self, endpoint, method="GET", params=None, data=None):
        """Make a request to the Mavenlink API with retry logic"""
        url = f"{self.base_url}/{endpoint}"
        max_retries = 3
        retry_count = 0
        request_timeout = 20
        
        no_retry_codes = [400, 401, 403, 404]
        
        while retry_count < max_retries:
            try:
                print(f"Sending {method} request to {endpoint}...", end="", flush=True)
                
                if method == "GET":
                    response = requests.get(url, headers=self.headers, params=params, timeout=request_timeout)
                elif method == "POST":
                    response = requests.post(url, headers=self.headers, json=data, timeout=request_timeout)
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
                
                if response.status_code != 200:
                    print(f"\nAPI error: HTTP {response.status_code}", flush=True)
                    log_message(f"API error: HTTP {response.status_code}, {response.text}", print_to_console=True)
                    
                    if response.status_code in no_retry_codes:
                        if response.status_code == 404:
                            print(f"Resource not found: {endpoint}", flush=True)
                        return None
                    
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
                    time.sleep(wait_time)
                else:
                    return None
            
            except requests.exceptions.RequestException as e:
                print(f"\nRequest failed: {e}", flush=True)
                log_message(f"API request error (attempt {retry_count+1}/{max_retries}): {e}", print_to_console=True)
                retry_count += 1
                if retry_count < max_retries:
                    wait_time = 2 ** retry_count
                    time.sleep(wait_time)
                else:
                    return None
    
    def get_workspaces(self, force_refresh=False, debug=False, include_archived=False):
        """Get all workspaces/projects"""
        # Check if we can use cache - only if we're not forcing refresh AND we have cache data
        # AND the cache includes archived projects when they're requested
        cache_valid = (not force_refresh and 
                      self.cache['workspaces'] and 
                      len(self.cache['workspaces']) > 10)
        
        # If archived projects are requested, we need to check if cache includes them
        if cache_valid and include_archived:
            # Count archived projects in cache
            cached_archived = sum(1 for ws in self.cache['workspaces'].values() 
                                if isinstance(ws, dict) and ws.get('archived', False))
            # If no archived projects in cache but we want them, force refresh
            if cached_archived == 0:
                cache_valid = False
                if debug:
                    print("DEBUG: Cache doesn't include archived projects, forcing refresh")
        
        if cache_valid:
            workspaces_map = self.cache['workspaces']
            archived_count = sum(1 for ws in workspaces_map.values() 
                               if isinstance(ws, dict) and ws.get('archived', False))
            status_text = f"({archived_count} archived)" if archived_count > 0 else "(active only)"
            log_message(f"Using {len(workspaces_map)} workspaces from cache {status_text}")
            print(f"Using {len(workspaces_map)} workspaces from cache {status_text}")
        else:
            workspaces_map = self._fetch_workspaces_from_api(debug, include_archived)
        
        return workspaces_map

    def _fetch_workspaces_from_api(self, debug=False, include_archived=False):
        """Fetch all workspaces from API with robust pagination"""
        status_text = "archived and unarchived" if include_archived else "active"
        log_message(f"Fetching {status_text} workspaces from API...")
        print(f"\nFetching {status_text} workspaces from API...")
        workspaces = {}
        all_custom_field_values = {}
        all_workspace_groups = {}
        page = 1
        per_page = 200
        max_pages = 50  # Safety limit
        consecutive_empty_pages = 0

        progress_bar = tqdm(desc="Fetching workspaces", unit="page")

        try:
            while page <= max_pages:
                params = {
                    "page": page,
                    "per_page": per_page,
                    "include": "workspace_groups,custom_field_values"
                }
                
                # Include archived projects if requested
                if include_archived:
                    params["include_archived"] = "true"
                progress_bar.set_description(f"Fetching workspaces page {page}")
                
                if debug:
                    print(f"\nDEBUG: Requesting page {page} with {per_page} items per page")
                
                response = self._request("workspaces", params=params)
                
                if not response:
                    print(f"\nNo response received for page {page}, stopping pagination")
                    break
                    
                if "workspaces" not in response:
                    print(f"\nNo 'workspaces' key in response for page {page}, stopping pagination")
                    break
                
                batch_workspaces = response.get("workspaces", {})
                batch_count = len(batch_workspaces)
                
                if debug:
                    print(f"DEBUG: Page {page} returned {batch_count} workspaces")
                    if batch_count > 0:
                        sample_ids = list(batch_workspaces.keys())[:3]
                        print(f"DEBUG: Sample workspace IDs: {sample_ids}")
                
                if batch_count == 0:
                    consecutive_empty_pages += 1
                    print(f"\nEmpty page {page} (consecutive empty: {consecutive_empty_pages})")
                    
                    # If we get 2 consecutive empty pages, we're probably done
                    if consecutive_empty_pages >= 2:
                        print("Two consecutive empty pages, stopping pagination")
                        break
                else:
                    consecutive_empty_pages = 0
                    workspaces.update(batch_workspaces)

                    # Store workspace_groups if available
                    if "workspace_groups" in response:
                        workspace_groups_batch = response.get("workspace_groups", {})
                        if workspace_groups_batch:
                            all_workspace_groups.update(workspace_groups_batch)

                    # Store custom field values if available
                    if "custom_field_values" in response:
                        custom_field_values = response.get("custom_field_values", {})
                        if custom_field_values:
                            all_custom_field_values.update(custom_field_values)

                progress_bar.update(1)
                progress_bar.set_postfix(count=len(workspaces))
                
                # Standard pagination logic - if we got fewer than requested, we're done
                if batch_count < per_page:
                    print(f"\nReceived {batch_count} workspaces (less than {per_page}), finishing pagination")
                    break
                    
                page += 1
            
            if page > max_pages:
                print(f"\nReached maximum page limit ({max_pages}), stopping pagination")
            
            progress_bar.close()
            
            # Store workspace data
            workspace_map = {}
            for workspace_id, workspace_data in workspaces.items():
                if isinstance(workspace_data, dict):
                    workspace_map[workspace_id] = workspace_data
                else:
                    workspace_map[workspace_id] = {'title': str(workspace_data)}

            # Update cache with workspaces, workspace_groups, and custom field values
            self.cache['workspaces'] = workspace_map
            if all_workspace_groups:
                self.cache['workspace_groups'] = all_workspace_groups
                log_message(f"Stored {len(all_workspace_groups)} workspace groups in cache")
            if all_custom_field_values:
                self.cache['workspace_custom_field_values'] = all_custom_field_values
                log_message(f"Stored {len(all_custom_field_values)} custom field values in cache")
            save_cache(self.cache)
            
            log_message(f"Fetched {len(workspace_map)} workspaces across {page-1} pages")
            print(f"\nSuccess! Fetched {len(workspace_map)} workspaces across {page-1} pages")
            
            if debug:
                print(f"\nDEBUG: Final workspace count: {len(workspace_map)}")
                print("DEBUG: Sample workspaces:")
                for i, (ws_id, ws_data) in enumerate(list(workspace_map.items())[:5]):
                    title = ws_data.get('title', 'No Title') if isinstance(ws_data, dict) else str(ws_data)
                    print(f"  {i+1}. ID: {ws_id} - {title}")
            
            return workspace_map
            
        except Exception as e:
            if 'progress_bar' in locals():
                progress_bar.close()
            log_message(f"Error fetching workspaces: {e}")
            print(f"\nError fetching workspaces: {e}")
            return {}
    
    def get_users(self, force_refresh=False):
        """Get all users with caching"""
        if not force_refresh and self.cache['users'] and len(self.cache['users']) > 5:
            log_message(f"Using {len(self.cache['users'])} users from cache")
            print(f"Using {len(self.cache['users'])} users from cache")
            return self.cache['users']
        
        log_message("Fetching users from API...")
        print("Fetching users from API...")
        
        users = {}
        page = 1
        per_page = 200
        
        while True:
            params = {"page": page, "per_page": per_page}
            response = self._request("users", params=params)
            
            if not response or "users" not in response:
                break
            
            batch_users = response.get("users", {})
            users.update(batch_users)
            
            if len(batch_users) < per_page:
                break
                
            page += 1
        
        # Create a simplified map
        user_map = {}
        for user_id, user_data in users.items():
            if isinstance(user_data, dict):
                user_map[user_id] = user_data.get('full_name', f'User {user_id}')
            else:
                user_map[user_id] = str(user_data)
        
        # Update cache
        self.cache['users'] = user_map
        save_cache(self.cache)
        
        log_message(f"Fetched {len(user_map)} users")
        print(f"Fetched {len(user_map)} users")
        return user_map
    
    def get_story_state_changes(self, story_id, debug=False):
        """Get state changes for a specific story to find status change timestamps"""
        try:
            params = {
                "story_id": story_id,
                "per_page": 100
            }

            response = self._request("story_state_changes", params=params)

            if not response or "story_state_changes" not in response:
                if debug:
                    print(f"DEBUG: No state changes found for story {story_id}")
                return []

            state_changes = response.get("story_state_changes", {})

            if debug and state_changes:
                print(f"DEBUG: Found {len(state_changes)} state changes for story {story_id}")

            return state_changes

        except Exception as e:
            if debug:
                print(f"DEBUG: Error fetching state changes for story {story_id}: {e}")
            return []

    def get_stories_for_workspace(self, workspace_id, debug=False):
        """Get all stories/tasks for a specific workspace with robust pagination"""
        stories = {}
        all_custom_field_values = {}
        page = 1
        per_page = 200
        max_pages = 20  # Safety limit per workspace
        consecutive_empty_pages = 0

        if debug:
            print(f"\nDEBUG: Fetching stories for workspace {workspace_id}")

        while page <= max_pages:
            params = {
                "workspace_id": workspace_id,
                "page": page,
                "per_page": per_page,
                "include": "assignees,custom_field_values,story_state_change_ids"  # Include state change IDs
            }
            
            if debug:
                print(f"DEBUG: Requesting stories page {page} for workspace {workspace_id}")
            
            response = self._request("stories", params=params)
            
            if not response:
                if debug:
                    print(f"DEBUG: No response for stories page {page}")
                break
                
            if "stories" not in response:
                if debug:
                    print(f"DEBUG: No 'stories' key in response for page {page}")
                break
            
            batch_stories = response.get("stories", {})
            batch_count = len(batch_stories)
            
            if debug:
                print(f"DEBUG: Page {page} returned {batch_count} stories for workspace {workspace_id}")
            
            if batch_count == 0:
                consecutive_empty_pages += 1
                if debug:
                    print(f"DEBUG: Empty page {page} (consecutive empty: {consecutive_empty_pages})")
                
                # If we get 2 consecutive empty pages, we're probably done
                if consecutive_empty_pages >= 2:
                    if debug:
                        print("DEBUG: Two consecutive empty pages, stopping story pagination")
                    break
            else:
                consecutive_empty_pages = 0
                
                # Store stories
                stories.update(batch_stories)
                
                # Store custom field values from this response
                if "custom_field_values" in response:
                    custom_field_values = response.get("custom_field_values", {})
                    all_custom_field_values.update(custom_field_values)
                    if debug:
                        print(f"DEBUG: Page {page} added {len(custom_field_values)} custom field values")
            
            # Standard pagination logic
            if batch_count < per_page:
                if debug:
                    print(f"DEBUG: Received {batch_count} stories (less than {per_page}), finishing story pagination")
                break
                
            page += 1
        
        if debug:
            print(f"DEBUG: Total stories found for workspace {workspace_id}: {len(stories)}")
            print(f"DEBUG: Total custom field values found: {len(all_custom_field_values)}")
        
        return stories, all_custom_field_values
    
    def get_all_tasks(self, workspaces_map, users_map, debug=False, fetch_state_changes=True):
        """Get all tasks from all workspaces"""
        all_tasks = []
        # Store all custom field values globally
        all_custom_field_values = {}
        # Store all story state changes globally
        all_story_state_changes = {}

        if debug:
            print(f"\nDEBUG: Loaded {len(users_map)} users for mapping")
            print("Sample users:")
            for i, (user_id, user_name) in enumerate(list(users_map.items())[:5]):
                print(f"  - {user_id}: {user_name}")

        # Process workspaces with progress bar
        workspace_iterator = tqdm(workspaces_map.items(), desc="Processing workspaces", total=len(workspaces_map))

        for workspace_id, workspace_data in workspace_iterator:
            workspace_name = workspace_data.get('title', f'Workspace {workspace_id}') if isinstance(workspace_data, dict) else str(workspace_data)
            workspace_iterator.set_description(f"Processing: {workspace_name[:30]}...")

            # Get stories for this workspace
            stories, custom_field_values = self.get_stories_for_workspace(workspace_id, debug)

            # Store custom field values globally
            all_custom_field_values.update(custom_field_values)

            if stories:
                if debug:
                    print(f"\nDEBUG: Found {len(stories)} stories in workspace {workspace_name}")
                    print(f"DEBUG: Found {len(custom_field_values)} custom field values")

                # Fetch story state changes for each story if enabled
                if fetch_state_changes:
                    if debug:
                        print(f"DEBUG: Fetching state changes for {len(stories)} stories...")

                    for story_id in stories.keys():
                        state_changes = self.get_story_state_changes(story_id, debug)
                        if state_changes:
                            all_story_state_changes[story_id] = state_changes

                # Get workspace custom field values from cache
                workspace_custom_field_values = self.cache.get('workspace_custom_field_values', {})

                for story_id, story_data in stories.items():
                    task_info = self.prepare_task_data(story_id, story_data, workspace_id, workspace_name, workspace_data, users_map, all_custom_field_values, all_story_state_changes, workspace_custom_field_values, debug)
                    if task_info:
                        all_tasks.append(task_info)
            elif debug:
                print(f"\nDEBUG: No stories found in workspace {workspace_name}")

        return all_tasks
    
    def prepare_task_data(self, story_id, story_data, workspace_id, workspace_name, workspace_data, users_map, all_custom_field_values, all_story_state_changes, workspace_custom_field_values={}, debug=False):
        """Prepare task data for database"""
        try:
            # Basic task information
            task_id = str(story_id)
            task_title = story_data.get('title', '')
            # Use custom 'status' field if available (e.g., "Projections"), fall back to 'state' (e.g., "needs info")
            status = story_data.get('status', '') or story_data.get('state', '')
            
            # Project creation date - extract from workspace data
            project_created_at = ''
            if isinstance(workspace_data, dict) and 'created_at' in workspace_data:
                project_created_at = workspace_data['created_at']
                # Convert to readable format if needed (remove timezone for consistency)
                try:
                    created_dt = datetime.fromisoformat(project_created_at.replace('Z', '+00:00'))
                    project_created_at = created_dt.strftime("%Y-%m-%d %H:%M:%S")
                except:
                    # If parsing fails, keep original format
                    pass
            
            # Owner information - extract ONLY from custom fields
            owner = ''
            
            # Get custom field values for this specific story
            custom_field_value_ids = story_data.get('custom_field_value_ids', [])
            
            if debug:
                print(f"DEBUG: Task {task_id} ({task_title}) has custom field value IDs: {custom_field_value_ids}")
            
            # Look for "Owner" custom field among this story's custom field values
            for cf_value_id in custom_field_value_ids:
                cf_value_data = all_custom_field_values.get(str(cf_value_id), {})
                cf_name = cf_value_data.get('custom_field_name', '')
                
                if debug:
                    print(f"DEBUG: Custom field {cf_value_id}: name='{cf_name}', subject_id={cf_value_data.get('subject_id')}")
                
                # Check if this is the Owner field AND it belongs to this story
                if (cf_name.lower() == 'owner' and 
                    str(cf_value_data.get('subject_id', '')) == str(story_id)):
                    owner = cf_value_data.get('display_value', '')
                    if debug:
                        print(f"DEBUG: [OK] Found Owner custom field for task {task_id}: '{owner}'")
                    break
            
            # If no Owner custom field found, leave it blank (no fallbacks)
            if not owner:
                if debug:
                    print(f"DEBUG: [SKIP] No Owner custom field found for task {task_id} - leaving blank")
            
            if debug:
                print(f"DEBUG: Final Owner for task {task_id}: '{owner}'")
            
            
            # Assignees information - map assignee_ids to user names, skip unknowns
            assignee_ids = story_data.get('assignee_ids', [])
            assignees_str = ''
            if isinstance(assignee_ids, list) and assignee_ids:
                assignees = []
                for assignee_id in assignee_ids:
                    assignee_name = users_map.get(str(assignee_id), '')  # Empty string if not found
                    if assignee_name:  # Only add if we found a real name
                        assignees.append(assignee_name)
                        if debug:
                            print(f"DEBUG: Mapped assignee {assignee_id} -> {assignee_name}")
                    elif debug:
                        print(f"DEBUG: Skipped unknown assignee {assignee_id}")
                
                assignees_str = ', '.join(assignees)  # Will be empty if no valid assignees found
            
            # Hours information - convert from minutes to hours
            estimated_hours = None
            billable_hours = None
            
            # Get estimated hours from time_estimate_in_minutes
            if 'time_estimate_in_minutes' in story_data and story_data['time_estimate_in_minutes']:
                try:
                    minutes = float(story_data['time_estimate_in_minutes'])
                    estimated_hours = round(minutes / 60, 2)  # Convert to hours and round to 2 decimals
                    if debug:
                        print(f"DEBUG: Converted estimate {minutes} minutes -> {estimated_hours} hours")
                except (ValueError, TypeError):
                    if debug:
                        print(f"DEBUG: Failed to convert estimate minutes: {story_data['time_estimate_in_minutes']}")
            
            # Get billable hours from logged_billable_time_in_minutes
            if 'logged_billable_time_in_minutes' in story_data and story_data['logged_billable_time_in_minutes']:
                try:
                    minutes = float(story_data['logged_billable_time_in_minutes'])
                    billable_hours = round(minutes / 60, 2)  # Convert to hours and round to 2 decimals
                    if debug:
                        print(f"DEBUG: Converted billable {minutes} minutes -> {billable_hours} hours")
                except (ValueError, TypeError):
                    if debug:
                        print(f"DEBUG: Failed to convert billable minutes: {story_data['logged_billable_time_in_minutes']}")
            
            # Extract domain, start date, and due date from story data
            domain = ''
            start_date = ''
            due_date = ''
            
            # Look for domain in custom fields
            for cf_value_id in custom_field_value_ids:
                cf_value_data = all_custom_field_values.get(str(cf_value_id), {})
                cf_name = cf_value_data.get('custom_field_name', '')
                
                if (cf_name.lower() == 'domain' and 
                    str(cf_value_data.get('subject_id', '')) == str(story_id)):
                    domain = cf_value_data.get('display_value', '')
                    if debug:
                        print(f"DEBUG: Found Domain custom field for task {task_id}: '{domain}'")
                    break
            
            # Extract start date from story data - could be in 'start_date' or custom field
            if 'start_date' in story_data and story_data['start_date']:
                start_date = story_data['start_date']
            else:
                # Look for start date in custom fields
                for cf_value_id in custom_field_value_ids:
                    cf_value_data = all_custom_field_values.get(str(cf_value_id), {})
                    cf_name = cf_value_data.get('custom_field_name', '')
                    
                    if (cf_name.lower() in ['start date', 'start_date'] and 
                        str(cf_value_data.get('subject_id', '')) == str(story_id)):
                        start_date = cf_value_data.get('display_value', '')
                        if debug:
                            print(f"DEBUG: Found Start Date custom field for task {task_id}: '{start_date}'")
                        break
            
            # Extract due date from story data - could be in 'due_date' or custom field
            if 'due_date' in story_data and story_data['due_date']:
                due_date = story_data['due_date']
            else:
                # Look for due date in custom fields
                for cf_value_id in custom_field_value_ids:
                    cf_value_data = all_custom_field_values.get(str(cf_value_id), {})
                    cf_name = cf_value_data.get('custom_field_name', '')
                    
                    if (cf_name.lower() in ['due date', 'due_date'] and 
                        str(cf_value_data.get('subject_id', '')) == str(story_id)):
                        due_date = cf_value_data.get('display_value', '')
                        if debug:
                            print(f"DEBUG: Found Due Date custom field for task {task_id}: '{due_date}'")
                        break
            
            # Extract Business Group from workspace custom field values
            business_group = ''
            if workspace_custom_field_values:
                for cfv_id, cfv_data in workspace_custom_field_values.items():
                    if isinstance(cfv_data, dict):
                        # Check if this custom field value belongs to this workspace and is Business Group
                        if (str(cfv_data.get('subject_id', '')) == str(workspace_id) and
                            cfv_data.get('subject_type') == 'workspace' and
                            cfv_data.get('custom_field_name', '') == 'Business Group'):
                            business_group = cfv_data.get('display_value', '')
                            if debug:
                                print(f"DEBUG: Found Business Group for workspace {workspace_id}: '{business_group}'")
                            break

            if debug:
                print(f"DEBUG: Task {task_id} - Est: {estimated_hours}h, Billable: {billable_hours}h, Owner: '{owner}', Assignees: '{assignees_str}', Domain: '{domain}', Business Group: '{business_group}', Start: '{start_date}', Due: '{due_date}'")
                print("DEBUG: " + "="*50)

            # Get updated_at timestamp from API
            updated_at_timestamp = ''
            if 'updated_at' in story_data and story_data['updated_at']:
                try:
                    updated_dt = datetime.fromisoformat(story_data['updated_at'].replace('Z', '+00:00'))
                    updated_at_timestamp = updated_dt.strftime("%Y-%m-%d %H:%M:%S")
                except Exception as e:
                    if debug:
                        print(f"DEBUG: Error parsing updated_at timestamp for task {task_id}: {e}")

            # Extract company name from workspace_group
            company_name = ''
            if isinstance(workspace_data, dict) and 'workspace_group_ids' in workspace_data:
                workspace_group_ids = workspace_data.get('workspace_group_ids', [])
                if workspace_group_ids and len(workspace_group_ids) > 0:
                    # Get the workspace_groups from cache
                    workspace_groups = self.cache.get('workspace_groups', {})
                    first_group_id = str(workspace_group_ids[0])
                    if first_group_id in workspace_groups:
                        company_name = workspace_groups[first_group_id].get('name', '')

            # If no company name found from workspace_group, extract from project name
            if not company_name and workspace_name and '|' in workspace_name:
                company_name = workspace_name.split('|')[0].strip()
            elif not company_name and workspace_name:
                company_name = workspace_name.strip()

            return {
                'Project_id': str(workspace_id),
                'Project Name': workspace_name,
                'Company': company_name,
                'Project_created_at': project_created_at,
                'Task_id': task_id,
                'Task_title': task_title,
                'Owner': owner,
                'Assignees': assignees_str,
                'Status': status,
                'updated_at': updated_at_timestamp,
                'Task Est. Hours': estimated_hours,
                'Billable hours': billable_hours,
                'Domain': domain,
                'Business_Group': business_group,
                'Start_Date': start_date,
                'Due_Date': due_date
            }
        
        except Exception as e:
            log_message(f"Error processing task {story_id}: {e}", print_to_console=False)
            return None

def export_to_excel(tasks_data, filename=None):
    """Export tasks to an Excel file"""
    os.makedirs(EXCEL_OUTPUT_DIR, exist_ok=True)
    
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    
    if filename:
        name_parts = filename.rsplit('.', 1)
        if len(name_parts) > 1:
            timestamped_filename = f"{name_parts[0]}_{timestamp}.{name_parts[1]}"
        else:
            timestamped_filename = f"{filename}_{timestamp}.xlsx"
    else:
        timestamped_filename = f"mavenlink_tasks_{timestamp}.xlsx"
    
    filepath = os.path.join(EXCEL_OUTPUT_DIR, timestamped_filename)
    
    # Convert to DataFrame
    df = pd.DataFrame(tasks_data)
    
    # Reorder columns to match the expected structure
    preferred_columns = [
        'Project_id', 'Project Name', 'Company', 'Task_id', 'Task_title', 'Owner',
        'Assignees', 'Status', 'updated_at', 'Task Est. Hours', 'Billable hours',
        'Domain', 'Business_Group', 'Start_Date', 'Due_Date'
    ]
    
    # Select only columns that exist
    available_columns = [col for col in preferred_columns if col in df.columns]
    df = df[available_columns]
    
    try:
        # Create a writer
        writer = pd.ExcelWriter(filepath, engine='openpyxl')
        
        # Write the data
        df.to_excel(writer, sheet_name='Mavenlink Tasks', index=False)
        
        # Get the workbook and worksheet
        workbook = writer.book
        worksheet = writer.sheets['Mavenlink Tasks']
        
        # Format the header row
        header_font = Font(bold=True, color="FFFFFF")
        header_fill = PatternFill(start_color="366092", end_color="366092", fill_type="solid")
        
        for col_num, column in enumerate(df.columns, 1):
            cell = worksheet.cell(row=1, column=col_num)
            cell.font = header_font
            cell.fill = header_fill
            cell.alignment = Alignment(horizontal='center', vertical='center')
            
            # Adjust column width
            column_width = max(len(str(column)), df[column].astype(str).map(len).max() if len(df) > 0 else 0)
            column_width = min(column_width, 50)
            worksheet.column_dimensions[get_column_letter(col_num)].width = column_width + 2
        
        # Save the workbook
        writer.close()
        
        log_message(f"Successfully exported {len(df)} tasks to {filepath}")
        return filepath
    
    except Exception as e:
        log_message(f"Error exporting to Excel: {e}")
        
        # Fallback to basic export
        try:
            df.to_excel(filepath, index=False)
            log_message(f"Fallback export completed to {filepath}")
            return filepath
        except Exception as e2:
            log_message(f"Fallback export also failed: {e2}")
            return None

def reconcile_deleted_tasks(connection, current_task_ids):
    """
    Mark tasks as deleted if they no longer exist in Mavenlink API
    This handles the edge case where tasks are deleted in Mavenlink
    """
    try:
        cursor = connection.cursor()

        # Get all task IDs currently in database that aren't marked as deleted
        cursor.execute("""
            SELECT Task_id FROM Mavenlink_Tasks
            WHERE deleted_at IS NULL OR deleted_at = ''
        """)
        db_task_ids = {str(row[0]) for row in cursor.fetchall()}

        # Find tasks in database but not in current API fetch
        orphaned_tasks = db_task_ids - current_task_ids

        if orphaned_tasks:
            log_message(f"Found {len(orphaned_tasks)} tasks that no longer exist in Mavenlink API")

            # Mark them as deleted (soft delete)
            placeholders = ','.join(['%s'] * len(orphaned_tasks))
            cursor.execute(f"""
                UPDATE Mavenlink_Tasks
                SET deleted_at = CURRENT_TIMESTAMP,
                    updated_at = CURRENT_TIMESTAMP
                WHERE Task_id IN ({placeholders})
                AND (deleted_at IS NULL OR deleted_at = '')
            """, list(orphaned_tasks))

            connection.commit()
            log_message(f"Marked {cursor.rowcount} tasks as deleted")

            # Log sample of deleted tasks for verification
            if len(orphaned_tasks) <= 10:
                log_message(f"Deleted task IDs: {', '.join(list(orphaned_tasks)[:10])}")
        else:
            log_message("No orphaned tasks found - all database tasks exist in Mavenlink")

        cursor.close()
        return len(orphaned_tasks)

    except Exception as e:
        log_message(f"Error during task reconciliation: {e}")
        return 0

def main(force_refresh=False, upload_to_db=False, direct_upload=False,
         debug=False, max_runtime=1800, include_archived=True):
    """Main function to fetch Mavenlink tasks"""
    start_execution_time = time.time()

    # Mavenlink API key (same as in the original script)
    api_key = "YOUR_KANTATA_API_KEY"

    # Initialize client
    client = MavenlinkTasksClient(api_key)
    
    print(f"\n=== Mavenlink Tasks Export Process Started ===")
    if debug:
        print("DEBUG: Debug mode enabled - detailed output will be shown")
    if force_refresh:
        print("REFRESH: Force refresh enabled - will fetch fresh data from API")
    if include_archived:
        print("ARCHIVED: Include archived projects enabled - will fetch both active and archived projects")
    else:
        print("ACTIVE: Fetching active projects only - use --include-archived to include archived projects")
    print("ENHANCED: Enhanced pagination - will capture ALL projects and tasks")
    print("=" * 50)
    
    print("\n=== Step 1: Fetching Reference Data ===")
    
    # Get users first (needed for task owner/assignee information)
    users_map = client.get_users(force_refresh=force_refresh)
    
    # Get all workspaces
    workspaces_map = client.get_workspaces(force_refresh=force_refresh, debug=debug, include_archived=include_archived)
    
    if not workspaces_map:
        log_message("No workspaces found. Exiting.")
        print("No workspaces found. Exiting.")
        return
    
    print(f"Processing tasks for {len(workspaces_map)} workspaces")
    
    if debug:
        print(f"DEBUG: First 10 workspace IDs: {list(workspaces_map.keys())[:10]}")
    
    # Alert if workspace count seems low
    if len(workspaces_map) < 5:
        print(f"⚠️  WARNING: Only found {len(workspaces_map)} workspaces - this seems low!")
        print("   Consider using --force-refresh or --debug to investigate")
    
    print("\n=== Step 2: Fetching Tasks ===")
    
    # Get all tasks
    all_tasks = client.get_all_tasks(workspaces_map, users_map, debug)
    
    if not all_tasks:
        log_message("No tasks found. Exiting.")
        print("No tasks found. Exiting.")
        return
    
    print(f"\n=== Step 3: Processing {len(all_tasks)} Tasks ===")
    
    if debug and all_tasks:
        print("\nDEBUG: Sample of processed tasks:")
        for i, task in enumerate(all_tasks[:3]):
            print(f"Task {i+1}:")
            print(f"  - ID: {task.get('Task_id')}")
            print(f"  - Title: {task.get('Task_title', '')[:50]}...")
            print(f"  - Owner: {task.get('Owner')}")
            print(f"  - Assignees: {task.get('Assignees')}")
            print(f"  - Est Hours: {task.get('Task Est. Hours')}")
            print(f"  - Billable Hours: {task.get('Billable hours')}")
            print(f"  - Domain: {task.get('Domain')}")
            print(f"  - Start Date: {task.get('Start_Date')}")
            print(f"  - Due Date: {task.get('Due_Date')}")
    
    # Count tasks with populated fields
    if all_tasks:
        tasks_with_est_hours = sum(1 for task in all_tasks if task.get('Task Est. Hours') is not None)
        tasks_with_billable_hours = sum(1 for task in all_tasks if task.get('Billable hours') is not None)
        tasks_with_owner = sum(1 for task in all_tasks if task.get('Owner'))
        tasks_with_assignees = sum(1 for task in all_tasks if task.get('Assignees'))
        tasks_with_domain = sum(1 for task in all_tasks if task.get('Domain'))
        tasks_with_start_date = sum(1 for task in all_tasks if task.get('Start_Date'))
        tasks_with_due_date = sum(1 for task in all_tasks if task.get('Due_Date'))
        
        print(f"\nField Population Summary:")
        print(f"  - Tasks with Estimated Hours: {tasks_with_est_hours}/{len(all_tasks)}")
        print(f"  - Tasks with Billable Hours: {tasks_with_billable_hours}/{len(all_tasks)}")
        print(f"  - Tasks with Owner: {tasks_with_owner}/{len(all_tasks)}")
        print(f"  - Tasks with Assignees: {tasks_with_assignees}/{len(all_tasks)}")
        print(f"  - Tasks with Domain: {tasks_with_domain}/{len(all_tasks)}")
        print(f"  - Tasks with Start Date: {tasks_with_start_date}/{len(all_tasks)}")
        print(f"  - Tasks with Due Date: {tasks_with_due_date}/{len(all_tasks)}")
    
    # Generate filename
    timestamp = datetime.now().strftime("%Y%m%d")
    base_filename = f"mavenlink_tasks_{timestamp}.xlsx"
    excel_path = None
    
    # Handle direct upload vs Excel export
    if direct_upload:
        print("\n=== Step 4: Directly Uploading Data to Database ===")
        log_message("Skipping Excel file creation and uploading data directly to database...")
        
        # Create temporary Excel file
        temp_filename = f"temp_mavenlink_tasks_{datetime.now().strftime('%Y%m%d_%H%M%S')}.xlsx"
        temp_excel_path = os.path.join(EXCEL_OUTPUT_DIR, temp_filename)
        
        os.makedirs(EXCEL_OUTPUT_DIR, exist_ok=True)
        
        # Create the Excel file
        df = pd.DataFrame(all_tasks)
        df.to_excel(temp_excel_path, index=False)
        
        log_message("Uploading data to database...")
        upload_success = upload_mavenlink_tasks_to_db(temp_excel_path)
        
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
    else:
        # Export to Excel
        print(f"\n=== Step 4: Exporting to Excel ===")
        log_message(f"Exporting {len(all_tasks)} tasks to Excel...")
        print(f"Exporting {len(all_tasks)} tasks to Excel file...")
        
        excel_path = export_to_excel(all_tasks, base_filename)
        
        if excel_path:
            log_message(f"Excel file created successfully: {excel_path}")
            print(f"Success! Excel file created: {excel_path}")
            
            # Upload to database if requested
            if upload_to_db:
                print("\n=== Step 5: Uploading Excel to Database ===")
                log_message("Uploading Excel file to database...")
                upload_success = upload_mavenlink_tasks_to_db(excel_path)
                
                if upload_success:
                    log_message("Excel file successfully uploaded to database!")
                    print("Success! Excel file uploaded to database.")
                else:
                    log_message("Failed to upload Excel file to database.")
                    print("Error: Failed to upload Excel file to database.")
    
    # Update last sync timestamp
    client.cache['last_sync'] = datetime.now()
    save_cache(client.cache)

    # Reconciliation: Mark deleted tasks
    deleted_count = 0
    if upload_to_db or direct_upload:
        print("\n=== Step 5: Reconciling Deleted Tasks ===")
        log_message("Reconciling deleted tasks...")

        connection = connect_to_database()
        if connection:
            # Get set of current task IDs from API
            current_task_ids = {str(task['Task_id']) for task in all_tasks if task.get('Task_id')}

            # Mark tasks that no longer exist in Mavenlink
            deleted_count = reconcile_deleted_tasks(connection, current_task_ids)

            connection.close()

    print("\n=== Process Complete ===")
    print(f"Processed {len(all_tasks)} tasks from {len(workspaces_map)} workspaces")
    if deleted_count > 0:
        print(f"Marked {deleted_count} deleted tasks")
    
    # Show workspace summary if debug mode
    if debug and workspaces_map:
        print(f"\nDEBUG: Workspace Summary:")
        print(f"  - Total workspaces processed: {len(workspaces_map)}")
        print(f"  - Sample workspace IDs: {list(workspaces_map.keys())[:10]}")
        
        # Count tasks per workspace
        workspace_task_counts = {}
        for task in all_tasks:
            ws_id = task.get('Project_id')
            workspace_task_counts[ws_id] = workspace_task_counts.get(ws_id, 0) + 1
        
        workspaces_with_tasks = len(workspace_task_counts)
        workspaces_without_tasks = len(workspaces_map) - workspaces_with_tasks
        
        print(f"  - Workspaces with tasks: {workspaces_with_tasks}")
        print(f"  - Workspaces without tasks: {workspaces_without_tasks}")
        
        if workspaces_without_tasks > 0:
            print(f"  - Consider checking if these {workspaces_without_tasks} workspaces should have tasks")
    
    if excel_path:
        print(f"Excel file created: {excel_path}")
    elif direct_upload:
        print("Data directly uploaded to database (no Excel file saved)")
    
    elapsed_time = time.time() - start_execution_time
    print(f"Total execution time: {elapsed_time:.2f} seconds")
    print("=" * 50)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description='Fetch Mavenlink tasks and export to Excel/Database')
    
    parser.add_argument('--force-refresh', action='store_true', 
                       help='Force refresh of reference data (users, projects)')
    parser.add_argument('--upload', action='store_true', 
                       help='Upload data to database after creating Excel file')
    parser.add_argument('--direct-upload', action='store_true', 
                       help='Skip Excel file creation and upload data directly to database')
    parser.add_argument('--debug', action='store_true',
                       help='Enable more verbose debug output')
    parser.add_argument('--max-runtime', type=int, default=1800,
                       help='Maximum runtime in seconds (default: 1800 = 30 minutes)')
    parser.add_argument('--include-archived', action='store_true', default=True,
                       help='Include archived projects (default: True). Use --no-include-archived to disable.')
    parser.add_argument('--no-include-archived', dest='include_archived', action='store_false',
                       help='Exclude archived projects (fetch only active projects)')
    
    args = parser.parse_args()
    
    # Initialize log file
    os.makedirs('logs', exist_ok=True)
    
    log_message("=" * 80)
    log_message(f"Starting Mavenlink Tasks export at {datetime.now()}")
    
    start_time = time.time()
    try:
        main(force_refresh=args.force_refresh, 
             upload_to_db=args.upload, 
             direct_upload=args.direct_upload,
             debug=args.debug,
             max_runtime=args.max_runtime,
             include_archived=args.include_archived)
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
import mysql.connector
import pandas as pd
import time
from tqdm import tqdm
import os

def log_message(message, print_to_console=True):
    """Log a message to file and optionally print to console"""
    from datetime import datetime
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    log_entry = f"{timestamp} - {message}"
    
    # Create logs directory if it doesn't exist
    if not os.path.exists('logs'):
        os.makedirs('logs')
    
    with open("logs/database_upload.log", 'a') as log_file:
        log_file.write(log_entry + "\n")
    
    if print_to_console:
        print(message)

def connect_to_database():
    """
    Establish connection to the MySQL database with SSL disabled
    """
    for attempt in range(3):  # Try 3 times
        try:
            connection = mysql.connector.connect(
                host='YOUR_DB_HOST',
                database='Enforce_Analytics',
                user='YOUR_DB_USER',
                password='YOUR_DB_PASSWORD',
                buffered=True,
                ssl_disabled=False,  # Disable SSL to avoid SSL errors
                connection_timeout=60,  # Longer timeout
                autocommit=False  # Explicitly control transactions
            )
            
            if connection.is_connected():
                log_message(f"Connected to MySQL Database: {connection.database}")
                return connection
        
        except mysql.connector.Error as e:
            log_message(f"Error connecting to MySQL database (attempt {attempt+1}/3): {e}")
            if attempt < 2:  # If not the last attempt
                wait_time = 2 ** attempt
                log_message(f"Retrying in {wait_time} seconds...")
                time.sleep(wait_time)
    
    log_message("Failed to connect to database after 3 attempts")
    return None


def upload_freshdesk_excel_to_db(excel_file):
    """
    Upload Freshdesk Excel data to the database with updated field structure including Company_id
    """
    log_message(f"Reading Excel file: {excel_file}")
    try:
        # Read the Excel file - force Ticket_id to string to prevent float conversion
        df = pd.read_excel(excel_file, dtype={'Ticket_id': str})
        total_rows = len(df)
        log_message(f"Read {total_rows} rows from Excel")
        
        # Connect to database
        connection = connect_to_database()
        if not connection:
            return False
        
        try:
            cursor = connection.cursor()
            
            # Check if All_tickets table exists
            cursor.execute("""
            SELECT COUNT(*) 
            FROM information_schema.tables 
            WHERE table_schema = 'Enforce_Analytics' 
            AND table_name = 'All_tickets'
            """)
            
            if cursor.fetchone()[0] == 0:
                log_message("All_tickets table doesn't exist. Creating it now...")
                # Create the table with required columns including Company_id
                cursor.execute("""
                CREATE TABLE All_tickets (
                    Ticket_id VARCHAR(50) PRIMARY KEY,
                    Subject VARCHAR(500),
                    Tags TEXT,
                    `Group` VARCHAR(255),
                    Agent VARCHAR(255),
                    Type VARCHAR(100),
                    Priority VARCHAR(50),
                    `Does This Have A Hard Deadline?` VARCHAR(10),
                    `ETC Date` VARCHAR(100),
                    Status VARCHAR(100),
                    `Was the issue Resolved?` VARCHAR(10),
                    `Hours Estimate` VARCHAR(50),
                    Actual_hours FLOAT,
                    Hours_remaining FLOAT,
                    Association_type VARCHAR(100),
                    Company VARCHAR(255),
                    Company_id VARCHAR(50),
                    Contact_name VARCHAR(255),
                    Contact_email VARCHAR(255),
                    First_response VARCHAR(100),
                    Created_at DATETIME,
                    Updated_at DATETIME,
                    last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
                )
                """)
                connection.commit()
                log_message("All_tickets table created successfully with Company_id support")
            else:
                # Check for any missing columns
                cursor.execute("DESCRIBE All_tickets")
                existing_columns = [row[0] for row in cursor.fetchall()]
                
                # Ensure all needed columns exist including Company_id and deleted_at
                needed_columns = {
                    "Was the issue Resolved?": "VARCHAR(10)",
                    "Hours_remaining": "FLOAT",
                    "Association_type": "VARCHAR(100)",
                    "Company_id": "VARCHAR(50)",  # NEW: Ensure Company_id column exists
                    "First_response": "VARCHAR(100)",
                    "deleted_at": "TIMESTAMP NULL",  # NEW: Track deleted tickets
                    "last_updated": "TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP"
                }
                
                for col_name, col_type in needed_columns.items():
                    # Handle column names with spaces
                    safe_col_name = f"`{col_name}`" if ' ' in col_name else col_name
                    clean_col_name = col_name.replace('`', '')
                    
                    if clean_col_name not in existing_columns:
                        log_message(f"Adding missing column {col_name} to All_tickets table")
                        try:
                            cursor.execute(f"ALTER TABLE All_tickets ADD COLUMN {safe_col_name} {col_type}")
                        except mysql.connector.Error as e:
                            log_message(f"Error adding column {col_name}: {e}")
                
                connection.commit()
            
            # Get column names from the table
            cursor.execute("DESCRIBE All_tickets")
            db_columns = [row[0] for row in cursor.fetchall()]
            log_message(f"Database columns: {db_columns}")
            
            # Get existing ticket IDs to avoid duplicates
            cursor.execute("SELECT Ticket_id FROM All_tickets")
            existing_tickets = {str(row[0]) for row in cursor.fetchall()}
            log_message(f"Found {len(existing_tickets)} existing tickets in database")
            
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
                    ticket_id = str(row.get('Ticket_id', ''))
                    if not ticket_id:
                        errors += 1
                        continue
                    
                    # Prepare data for database - only include columns that exist in the database
                    row_data = {}
                    for col in df.columns:
                        # Convert column name to match database (case insensitive)
                        db_col = next((c for c in db_columns if c.lower() == col.lower()), None)
                        if db_col:
                            # Handle NaN values
                            value = row[col]
                            if pd.isna(value):
                                value = None
                            # Special handling for Company_id - convert to string and handle empty values
                            elif col.lower() == 'company_id':
                                if value == '' or value is None:
                                    value = None
                                else:
                                    # Convert numeric company_id to string
                                    value = str(int(float(value))) if isinstance(value, (int, float)) and not pd.isna(value) else str(value)
                            # Special handling for Type - convert "Carrier Feeds" to "Integrations"
                            elif col.lower() == 'type' and value and isinstance(value, str):
                                if value.strip().lower() == 'carrier feeds':
                                    value = 'Integrations'
                            row_data[db_col] = value
                    
                    try:
                        if ticket_id in existing_tickets:
                            # Update existing record
                            set_clause = ", ".join([f"`{col}` = %s" for col in row_data.keys() if col != 'Ticket_id'])
                            values = [row_data[col] for col in row_data.keys() if col != 'Ticket_id'] + [ticket_id]
                            
                            if set_clause:  # Only update if we have columns to update
                                query = f"UPDATE All_tickets SET {set_clause} WHERE Ticket_id = %s"
                                cursor.execute(query, values)
                                updated += 1
                        else:
                            # Insert new record
                            cols = ", ".join([f"`{col}`" for col in row_data.keys()])
                            placeholders = ", ".join(["%s"] * len(row_data))
                            values = list(row_data.values())
                            
                            query = f"INSERT INTO All_tickets ({cols}) VALUES ({placeholders})"
                            cursor.execute(query, values)
                            inserted += 1
                            existing_tickets.add(ticket_id)
                    
                    except mysql.connector.Error as e:
                        log_message(f"Error processing ticket {ticket_id}: {e}", print_to_console=False)
                        errors += 1
                
                # Commit batch
                connection.commit()
                log_message(f"Batch {batch+1} committed")
            
            # Log Company_id statistics if Company_id column exists
            if 'Company_id' in db_columns:
                # Check how many tickets have company_ids
                cursor.execute("SELECT COUNT(*) FROM All_tickets WHERE Company_id IS NOT NULL AND Company_id != ''")
                tickets_with_companies = cursor.fetchone()[0]
                cursor.execute("SELECT COUNT(DISTINCT Company_id) FROM All_tickets WHERE Company_id IS NOT NULL AND Company_id != ''")
                unique_companies = cursor.fetchone()[0]
                log_message(f"Company ID statistics: {tickets_with_companies} tickets have company IDs across {unique_companies} unique companies")
            
            log_message(f"Database upload complete. Inserted: {inserted}, Updated: {updated}, Errors: {errors}")
            return True
        
        except mysql.connector.Error as e:
            log_message(f"Database error: {e}")
            return False
        
        finally:
            if connection.is_connected():
                cursor.close()
                connection.close()
                log_message("Database connection closed")
    
    except Exception as e:
        log_message(f"Error reading Excel file: {e}")
        return False


def reconcile_deleted_time_entries(connection, current_entry_ids, date_range_start, date_range_end, archived_workspace_ids=None):
    """
    Hard delete time entries that no longer exist in Mavenlink/Kantata API.
    This handles the case where time entries are deleted or moved to different dates in Kantata.

    IMPORTANT: Entries from archived workspaces are excluded from deletion because the Kantata API
    does not return time entries for archived projects, even though those entries still exist.

    Args:
        connection: Active MySQL database connection
        current_entry_ids: Set of entry IDs returned from the API for the given date range
        date_range_start: Start date of the sync range (YYYY-MM-DD string)
        date_range_end: End date of the sync range (YYYY-MM-DD string)
        archived_workspace_ids: Optional set of workspace IDs that are archived (entries from these won't be deleted)

    Returns:
        Number of entries deleted
    """
    try:
        cursor = connection.cursor()

        # Get all entry IDs currently in database for the date range
        # EXCLUDE entries from archived workspaces since the API doesn't return them
        if archived_workspace_ids and len(archived_workspace_ids) > 0:
            archived_placeholders = ','.join(['%s'] * len(archived_workspace_ids))
            cursor.execute(f"""
                SELECT id, workspace_id FROM Mavenlink_Time_Entries
                WHERE date_performed >= %s AND date_performed <= %s
                AND (workspace_id IS NULL OR workspace_id NOT IN ({archived_placeholders}))
            """, [date_range_start, date_range_end] + list(archived_workspace_ids))
        else:
            cursor.execute("""
                SELECT id, workspace_id FROM Mavenlink_Time_Entries
                WHERE date_performed >= %s AND date_performed <= %s
            """, [date_range_start, date_range_end])

        db_entries = cursor.fetchall()
        db_entry_ids = {str(row[0]) for row in db_entries}

        log_message(f"Reconciliation: Found {len(db_entry_ids)} entries in DB for date range {date_range_start} to {date_range_end}")
        if archived_workspace_ids:
            log_message(f"Reconciliation: Excluding {len(archived_workspace_ids)} archived workspaces from deletion check")
        log_message(f"Reconciliation: API returned {len(current_entry_ids)} entries for the same range")

        # Find entries in database but not in current API fetch
        orphaned_entries = db_entry_ids - current_entry_ids

        if orphaned_entries:
            log_message(f"Found {len(orphaned_entries)} time entries that no longer exist in Kantata API")

            # Log details of entries about to be deleted for audit purposes
            placeholders = ','.join(['%s'] * len(orphaned_entries))
            cursor.execute(f"""
                SELECT id, user_name, date_performed, hours, project_name
                FROM Mavenlink_Time_Entries
                WHERE id IN ({placeholders})
                LIMIT 5
            """, list(orphaned_entries))
            deleted_details = cursor.fetchall()
            for entry in deleted_details:
                log_message(f"  Deleting: ID {entry[0]}, {entry[1]}, {entry[2]}, {entry[3]}h, {entry[4][:40] if entry[4] else 'N/A'}...")

            # Hard delete orphaned entries
            cursor.execute(f"""
                DELETE FROM Mavenlink_Time_Entries
                WHERE id IN ({placeholders})
            """, list(orphaned_entries))

            connection.commit()
            log_message(f"Deleted {cursor.rowcount} time entries from database")

            # Log sample of deleted entry IDs for verification
            if len(orphaned_entries) <= 10:
                log_message(f"Deleted entry IDs: {', '.join(list(orphaned_entries))}")
            else:
                log_message(f"Deleted entry IDs (first 10): {', '.join(list(orphaned_entries)[:10])}")
        else:
            log_message("No orphaned time entries found - all database entries exist in Kantata API")

        cursor.close()
        return len(orphaned_entries)

    except Exception as e:
        log_message(f"Error during time entry reconciliation: {e}")
        return 0


def get_db_connection():
    """
    Get a database connection for use in reconciliation.
    Returns a MySQL connection object.
    """
    return connect_to_database()


def upload_mavenlink_excel_to_db(excel_file):
    """
    Upload Mavenlink Excel data to the database with Group_id support and improved update handling.
    Uses change detection to automatically capture late corrections and updates without needing TRUNCATE.

    Args:
        excel_file: Path to the Excel file to upload
    """
    log_message(f"Reading Excel file: {excel_file}")
    try:
        # Read the Excel file
        df = pd.read_excel(excel_file)
        total_rows = len(df)
        log_message(f"Read {total_rows} rows from Excel")
        
        # Connect to database
        connection = connect_to_database()
        if not connection:
            return False
        
        try:
            cursor = connection.cursor()
            
            # Check if Mavenlink_Time_Entries table exists
            cursor.execute("""
            SELECT COUNT(*) 
            FROM information_schema.tables 
            WHERE table_schema = 'Enforce_Analytics' 
            AND table_name = 'Mavenlink_Time_Entries'
            """)
            
            if cursor.fetchone()[0] == 0:
                log_message("Mavenlink_Time_Entries table doesn't exist. Creating it now...")
                # Create the table with required columns including Group_id
                cursor.execute("""
                CREATE TABLE Mavenlink_Time_Entries (
                    id VARCHAR(50) PRIMARY KEY,
                    date_performed DATE,
                    project_name VARCHAR(255),
                    task_name VARCHAR(255),
                    hours FLOAT,
                    billable VARCHAR(10),
                    user_name VARCHAR(100),
                    notes TEXT,
                    workspace_id VARCHAR(50),
                    user_id VARCHAR(50),
                    task_id VARCHAR(50),
                    group_id VARCHAR(50),
                    business_group VARCHAR(100),
                    last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
                )
                """)
                connection.commit()
                log_message("Mavenlink_Time_Entries table created successfully with Group_id support")
            else:
                # Check for any missing columns
                cursor.execute("DESCRIBE Mavenlink_Time_Entries")
                existing_columns = [row[0] for row in cursor.fetchall()]

                # Ensure all needed columns exist, including group_id and deleted_at
                needed_columns = {
                    "workspace_id": "VARCHAR(50)",
                    "user_id": "VARCHAR(50)",
                    "task_id": "VARCHAR(50)",
                    "group_id": "VARCHAR(50)",  # Add group_id column
                    "business_group": "VARCHAR(100)",  # Add business_group column
                    "deleted_at": "TIMESTAMP NULL",  # Track deleted time entries
                    "last_updated": "TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP"
                }
                
                for col_name, col_type in needed_columns.items():
                    if col_name not in existing_columns:
                        log_message(f"Adding missing column {col_name} to Mavenlink_Time_Entries table")
                        try:
                            cursor.execute(f"ALTER TABLE Mavenlink_Time_Entries ADD COLUMN {col_name} {col_type}")
                        except mysql.connector.Error as e:
                            log_message(f"Error adding column {col_name}: {e}")
                
                connection.commit()
            
            # Get column names from the table
            cursor.execute("DESCRIBE Mavenlink_Time_Entries")
            db_columns = [row[0] for row in cursor.fetchall()]
            log_message(f"Database columns: {db_columns}")

            # Get existing entry IDs and their current data to check for changes
            # Note: We don't use TRUNCATE anymore - instead we rely on change detection
            # This ensures corrections and updates are properly captured even if they come in late
            cursor.execute("SELECT * FROM Mavenlink_Time_Entries")
            existing_entries = {}
            column_names = [i[0] for i in cursor.description]

            for row in cursor.fetchall():
                entry_id = str(row[0])  # First column is id
                entry_data = {}
                for i, col_name in enumerate(column_names):
                    if col_name != 'last_updated':  # Skip the timestamp column for comparison
                        entry_data[col_name] = row[i]
                existing_entries[entry_id] = entry_data

            log_message(f"Found {len(existing_entries)} existing time entries in database")
            
            # Process each row in batches
            batch_size = 50
            batches = (total_rows + batch_size - 1) // batch_size
            
            inserted = 0
            updated = 0
            unchanged = 0
            errors = 0
            
            for batch in range(batches):
                start_idx = batch * batch_size
                end_idx = min((batch + 1) * batch_size, total_rows)
                
                log_message(f"Processing batch {batch+1}/{batches} (rows {start_idx+1}-{end_idx})")
                batch_df = df.iloc[start_idx:end_idx]
                
                for _, row in tqdm(batch_df.iterrows(), total=len(batch_df), desc=f"Batch {batch+1}"):
                    entry_id = str(row.get('id', ''))
                    if not entry_id:
                        errors += 1
                        continue
                    
                    # Prepare data for database - only include columns that exist in the database
                    row_data = {}
                    for col in df.columns:
                        # Convert column name to match database (case insensitive)
                        db_col = next((c for c in db_columns if c.lower() == col.lower()), None)
                        if db_col and db_col != 'last_updated':  # Skip the timestamp column
                            # Handle NaN values
                            value = row[col]
                            if pd.isna(value):
                                value = None
                            # Convert empty strings to None for group_id to handle missing group data
                            elif col.lower() == 'group_id' and value == '':
                                value = None
                            # Handle numeric IDs that might have decimals (convert to int then string)
                            elif col.lower() in ['group_id', 'user_id', 'workspace_id', 'task_id', 'id'] and isinstance(value, (int, float)) and value is not None:
                                value = str(int(value))
                            row_data[db_col] = value
                    
                    try:
                        if entry_id in existing_entries:
                            # Check if data has actually changed
                            current_data = existing_entries[entry_id]
                            has_changes = False
                            
                            for col, new_value in row_data.items():
                                # Skip ID column for comparison
                                if col == 'id':
                                    continue
                                
                                # Compare current and new values
                                # Handle float comparison separately to account for precision issues
                                if col in current_data:
                                    current_value = current_data[col]
                                    
                                    if isinstance(new_value, float) and isinstance(current_value, float):
                                        # Use approximate equality for floats
                                        if abs(new_value - current_value) > 0.001:  # Tolerance of 0.001
                                            has_changes = True
                                            break
                                    elif new_value != current_value:
                                        has_changes = True
                                        break
                                else:
                                    # New column that didn't exist before
                                    if new_value is not None:
                                        has_changes = True
                                        break
                            
                            if has_changes:
                                # Update existing record
                                set_clause = ", ".join([f"`{col}` = %s" for col in row_data.keys() if col != 'id'])
                                values = [row_data[col] for col in row_data.keys() if col != 'id'] + [entry_id]
                                
                                if set_clause:  # Only update if we have columns to update
                                    query = f"UPDATE Mavenlink_Time_Entries SET {set_clause} WHERE id = %s"
                                    cursor.execute(query, values)
                                    updated += 1
                            else:
                                unchanged += 1
                        else:
                            # Insert new record
                            cols = ", ".join([f"`{col}`" for col in row_data.keys()])
                            placeholders = ", ".join(["%s"] * len(row_data))
                            values = list(row_data.values())
                            
                            query = f"INSERT INTO Mavenlink_Time_Entries ({cols}) VALUES ({placeholders})"
                            cursor.execute(query, values)
                            inserted += 1
                            # Add to existing entries to avoid duplicate processing
                            existing_entries[entry_id] = row_data
                    
                    except mysql.connector.Error as e:
                        log_message(f"Error processing entry {entry_id}: {e}", print_to_console=False)
                        errors += 1
                
                # Commit batch
                connection.commit()
                log_message(f"Batch {batch+1} committed")
            
            # Log summary including group_id statistics if group_id column exists
            if 'group_id' in db_columns:
                # Check how many entries have group_ids
                cursor.execute("SELECT COUNT(*) FROM Mavenlink_Time_Entries WHERE group_id IS NOT NULL AND group_id != ''")
                entries_with_groups = cursor.fetchone()[0]
                cursor.execute("SELECT COUNT(DISTINCT group_id) FROM Mavenlink_Time_Entries WHERE group_id IS NOT NULL AND group_id != ''")
                unique_groups = cursor.fetchone()[0]
                log_message(f"Group ID statistics: {entries_with_groups} entries have group IDs across {unique_groups} unique groups")
            
            log_message(f"Database upload complete. Inserted: {inserted}, Updated: {updated}, Unchanged: {unchanged}, Errors: {errors}")
            return True
        
        except mysql.connector.Error as e:
            log_message(f"Database error: {e}")
            return False
        
        finally:
            if connection.is_connected():
                cursor.close()
                connection.close()
                log_message("Database connection closed")
    
    except Exception as e:
        log_message(f"Error reading Excel file: {e}")
        return False
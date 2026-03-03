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
                database='VIP_Tracking',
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
    Upload Freshdesk Excel data to the database with updated field structure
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
                    "Estimated Hours Remaining": "VARCHAR(50)"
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


def upload_mavenlink_excel_to_db(excel_file):
    """
    Upload Mavenlink Excel data to the database with improved update handling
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
            WHERE table_schema = 'VIP_Tracking' 
            AND table_name = 'Mavenlink_Time_Entries'
            """)
            
            if cursor.fetchone()[0] == 0:
                log_message("Mavenlink_Time_Entries table doesn't exist. Creating it now...")
                # Create the table with required columns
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
                    last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
                )
                """)
                connection.commit()
                log_message("Mavenlink_Time_Entries table created successfully")
            else:
                # Check for any missing columns
                cursor.execute("DESCRIBE Mavenlink_Time_Entries")
                existing_columns = [row[0] for row in cursor.fetchall()]
                
                # Ensure all needed columns exist
                needed_columns = {
                    "workspace_id": "VARCHAR(50)",
                    "user_id": "VARCHAR(50)",
                    "task_id": "VARCHAR(50)",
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
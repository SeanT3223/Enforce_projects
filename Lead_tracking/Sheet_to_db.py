import gspread
import pandas as pd
import mysql.connector
from google.oauth2.service_account import Credentials
import logging
from datetime import datetime
import os
from fuzzywuzzy import fuzz
from fuzzywuzzy import process
import hashlib

# Setup logging
os.makedirs('logs', exist_ok=True)
logging.basicConfig(
    filename='logs/google_to_mysql_sync.log',
    level=logging.INFO,
    format='%(asctime)s - %(levelname)s - %(message)s'
)

def log_message(message, print_to_console=True):
    """Log a message to file and optionally print to console"""
    logging.info(message)
    if print_to_console:
        print(message)

def create_record_hash(row):
    """Create a hash of key fields to identify duplicates"""
    # Use key fields that should be unique per prospect
    key_fields = [
        str(row.get('Prospect_name', '')).strip().lower(),
        str(row.get('Submitter', '')).strip().lower(),
        str(row.get('Dayforce_rep', '')).strip().lower()
    ]
    
    # Create a hash of these combined fields
    combined = ''.join(key_fields)
    return hashlib.md5(combined.encode()).hexdigest()

def get_existing_records_from_db(connection_params, table_name):
    """Get existing records from database for duplicate checking"""
    conn = None
    cursor = None
    
    try:
        conn = mysql.connector.connect(**connection_params)
        cursor = conn.cursor(dictionary=True)
        
        # Get all existing records
        query = f"SELECT * FROM `{table_name}`"
        cursor.execute(query)
        existing_records = cursor.fetchall()
        
        log_message(f"Retrieved {len(existing_records)} existing records from database")
        return existing_records
        
    except Exception as e:
        log_message(f"Error retrieving existing records: {e}")
        return []
        
    finally:
        if cursor:
            cursor.close()
        if conn and conn.is_connected():
            conn.close()

def find_similar_records(new_record, existing_records, similarity_threshold=85):
    """Find similar records using fuzzy matching"""
    similar_records = []
    
    new_prospect = str(new_record.get('Prospect_name', '')).strip()
    new_submitter = str(new_record.get('Submitter', '')).strip()
    new_dayforce_rep = str(new_record.get('Dayforce_rep', '')).strip()
    
    for existing in existing_records:
        existing_prospect = str(existing.get('Prospect_name', '')).strip()
        existing_submitter = str(existing.get('Submitter', '')).strip()
        existing_dayforce_rep = str(existing.get('Dayforce_rep', '')).strip()
        
        # Calculate similarity scores
        prospect_similarity = fuzz.ratio(new_prospect.lower(), existing_prospect.lower())
        submitter_similarity = fuzz.ratio(new_submitter.lower(), existing_submitter.lower())
        dayforce_similarity = fuzz.ratio(new_dayforce_rep.lower(), existing_dayforce_rep.lower())
        
        # Check if any combination is highly similar
        # Made more restrictive to avoid false positives with same submitter
        conditions = [
            # Same prospect name and submitter (both must be very high)
            prospect_similarity >= 90 and submitter_similarity >= 90,
            # Same prospect name and dayforce rep (both must be very high)
            prospect_similarity >= 90 and dayforce_similarity >= 90,
            # All three fields must be similar (more restrictive)
            prospect_similarity >= 80 and submitter_similarity >= 90 and dayforce_similarity >= 80,
            # Exact match on prospect name only if it's meaningful (not empty or very short)
            prospect_similarity == 100 and len(new_prospect.strip()) > 3
        ]
        
        if any(conditions):
            similarity_info = {
                'existing_record': existing,
                'prospect_similarity': prospect_similarity,
                'submitter_similarity': submitter_similarity,
                'dayforce_similarity': dayforce_similarity,
                'overall_score': (prospect_similarity + submitter_similarity + dayforce_similarity) / 3
            }
            similar_records.append(similarity_info)
    
    return similar_records

def detect_duplicates_in_new_data(df):
    """Detect duplicates within the new data itself"""
    log_message("Checking for duplicates within new data...")
    
    # Create hash for each record
    df['record_hash'] = df.apply(create_record_hash, axis=1)
    
    # Find duplicates
    duplicate_hashes = df[df.duplicated(['record_hash'], keep=False)]['record_hash'].unique()
    
    duplicates_info = []
    for hash_val in duplicate_hashes:
        duplicate_rows = df[df['record_hash'] == hash_val]
        duplicates_info.append({
            'hash': hash_val,
            'count': len(duplicate_rows),
            'rows': duplicate_rows.to_dict('records')
        })
        
        log_message(f"Found {len(duplicate_rows)} identical records for hash {hash_val[:8]}...")
        for idx, row in duplicate_rows.iterrows():
            log_message(f"  - Row {idx}: {row['Prospect_name']} ({row['Submitter']})")
    
    # Remove duplicates, keep first occurrence
    df_cleaned = df.drop_duplicates(['record_hash'], keep='first')
    removed_count = len(df) - len(df_cleaned)
    
    if removed_count > 0:
        log_message(f"Removed {removed_count} duplicate records from new data")
    
    return df_cleaned.drop('record_hash', axis=1), duplicates_info

def check_against_existing_records(df, existing_records, similarity_threshold=85):
    """Check new records against existing database records"""
    log_message(f"Checking {len(df)} new records against {len(existing_records)} existing records...")
    
    new_records = []
    similar_records = []
    exact_duplicates = []
    
    for idx, new_record in df.iterrows():
        new_hash = create_record_hash(new_record)
        
        # Check for exact duplicates first
        exact_match = False
        for existing in existing_records:
            existing_hash = create_record_hash(existing)
            if new_hash == existing_hash:
                exact_duplicates.append({
                    'new_record': new_record.to_dict(),
                    'existing_record': existing,
                    'match_type': 'exact'
                })
                exact_match = True
                break
        
        if exact_match:
            continue
        
        # Check for similar records
        similar_matches = find_similar_records(new_record.to_dict(), existing_records, similarity_threshold)
        
        if similar_matches:
            # Sort by overall score, get best match
            best_match = max(similar_matches, key=lambda x: x['overall_score'])
            similar_records.append({
                'new_record': new_record.to_dict(),
                'best_match': best_match,
                'all_matches': similar_matches
            })
        else:
            # This is a genuinely new record
            new_records.append(new_record.to_dict())
    
    log_message(f"Analysis complete:")
    log_message(f"  - New unique records: {len(new_records)}")
    log_message(f"  - Exact duplicates found: {len(exact_duplicates)}")
    log_message(f"  - Similar records found: {len(similar_records)}")
    
    return new_records, exact_duplicates, similar_records

def log_duplicate_analysis(exact_duplicates, similar_records):
    """Log detailed information about duplicates found"""
    
    if exact_duplicates:
        log_message("\n=== EXACT DUPLICATES FOUND ===")
        for i, dup in enumerate(exact_duplicates, 1):
            new_rec = dup['new_record']
            existing_rec = dup['existing_record']
            log_message(f"Duplicate #{i}:")
            log_message(f"  New: {new_rec['Prospect_name']} | {new_rec['Submitter']} | {new_rec['Dayforce_rep']}")
            log_message(f"  Existing: {existing_rec['Prospect_name']} | {existing_rec['Submitter']} | {existing_rec['Dayforce_rep']}")
            log_message(f"  Existing Entry ID: {existing_rec.get('Entry_id', 'N/A')}")
    
    if similar_records:
        log_message("\n=== SIMILAR RECORDS FOUND ===")
        for i, sim in enumerate(similar_records, 1):
            new_rec = sim['new_record']
            best_match = sim['best_match']['existing_record']
            scores = sim['best_match']
            
            log_message(f"Similar Record #{i}:")
            log_message(f"  New: {new_rec['Prospect_name']} | {new_rec['Submitter']} | {new_rec['Dayforce_rep']}")
            log_message(f"  Similar: {best_match['Prospect_name']} | {best_match['Submitter']} | {best_match['Dayforce_rep']}")
            log_message(f"  Similarity Scores - Prospect: {scores['prospect_similarity']}%, Submitter: {scores['submitter_similarity']}%, Rep: {scores['dayforce_similarity']}%")
            log_message(f"  Overall Score: {scores['overall_score']:.1f}%")
            log_message(f"  Existing Entry ID: {best_match.get('Entry_id', 'N/A')}")

def get_data_from_google_sheet(spreadsheet_key, sheet_name, table_range=None):
    """Pull data from a specific tab in a Google spreadsheet"""
    try:
        # Define the scope
        scope = ['https://spreadsheets.google.com/feeds',
                'https://www.googleapis.com/auth/drive']
        
        # Authenticate using credentials file
        creds = Credentials.from_service_account_file('credentials.json', scopes=scope)
        client = gspread.authorize(creds)
        
        log_message(f"Connecting to Google Sheet...")
        
        # Open the spreadsheet and specific sheet
        spreadsheet = client.open_by_key(spreadsheet_key)
        sheet = spreadsheet.worksheet(sheet_name)
        
        # Get data based on range
        if table_range:
            log_message(f"Getting data from range: {table_range}")
            data = sheet.get_values(table_range)
        else:
            # Get all data
            log_message("Getting all data from sheet")
            data = sheet.get_all_values()
        
        # Convert to DataFrame with the first row as headers
        if len(data) > 0:
            df = pd.DataFrame(data[1:], columns=data[0])
            
            # Remove empty rows
            df = df.dropna(how='all')
            df = df[df.apply(lambda x: x.str.strip().ne('').any(), axis=1)]
            
            log_message(f"Successfully retrieved {len(df)} rows from Google Sheet")
            return df
        else:
            log_message("No data found in the specified sheet")
            return pd.DataFrame()
        
    except Exception as e:
        log_message(f"Error in getting data from Google Sheet: {e}")
        return pd.DataFrame()

def map_columns_to_database_structure(df):
    """Map columns from Google Sheet to match database structure"""
    log_message("Mapping columns to match database structure...")
    
    # Get current column names
    current_columns = df.columns.tolist()
    log_message(f"Original columns: {current_columns}")
    
    # Define mapping between Google Sheet columns and database columns
    # Include both form headers AND manual entry column names
    column_mapping = {
        # Form submission headers
        'Name of Dayforce Rep that provided the lead': 'Dayforce_rep',
        'Name of the Prospect': 'Prospect_name',
        'What Service are they interested in?': 'Service_interest',
        'If a package, which one?': 'Package_interest',
        'Email Address': 'Submitter',
        # Manual entry headers (database column names)
        'Dayforce_rep': 'Dayforce_rep',
        'Prospect_name': 'Prospect_name',
        'Service_interest': 'Service_interest',
        'Package_interest': 'Package_interest',
        'Submitter': 'Submitter'
    }
    
    # Create new DataFrame with correctly mapped columns
    new_df = pd.DataFrame()
    
    # Map existing columns
    for db_col in ['Dayforce_rep', 'Prospect_name', 'Service_interest', 
                  'Package_interest', 'Submitter']:
        # Find corresponding column from Google Sheet
        mapped_col = None
        for sheet_col, mapped_name in column_mapping.items():
            if mapped_name == db_col and sheet_col in df.columns:
                mapped_col = sheet_col
                break
        
        if mapped_col:
            new_df[db_col] = df[mapped_col].astype(str).str.strip()
        else:
            # If column not found, add empty column
            new_df[db_col] = ''
            log_message(f"Warning: No mapping found for {db_col}")
    
    # Add current timestamp for Submission_timestamp
    current_date = datetime.now().strftime('%Y-%m-%d')
    new_df['Submission_timestamp'] = current_date
    log_message(f"Using current date for all entries: {current_date}")
    
    # Set Converted_to_client to NULL
    new_df['Converted_to_client'] = None
    log_message("Setting 'Converted_to_client' to NULL for all entries")
    
    log_message(f"Mapped columns: {new_df.columns.tolist()}")
    return new_df

def upload_to_mysql(df, connection_params, table_name):
    """Upload data to MySQL database table"""
    conn = None
    cursor = None
    
    try:
        if df.empty:
            log_message("DataFrame is empty. Nothing to upload to database.")
            return False
            
        # Create a connection to MySQL
        conn = mysql.connector.connect(**connection_params)
        cursor = conn.cursor()
        
        log_message(f"Connected to MySQL database: {connection_params['database']}")
        
        # Convert DataFrame to list of dicts for easier processing
        records_to_insert = df.to_dict('records')
        
        # Get column names for SQL query
        columns_str = ", ".join([f"`{col}`" for col in df.columns])
        
        # Create placeholders for values
        placeholders = ", ".join(["%s"] * len(df.columns))
        
        # Prepare insert SQL
        insert_sql = f"""
        INSERT INTO `{table_name}` ({columns_str})
        VALUES ({placeholders})
        """
        
        # Convert records to tuples for executemany
        values = []
        for record in records_to_insert:
            row_values = []
            for col in df.columns:
                value = record[col]
                # Handle None values
                if value is None or (isinstance(value, str) and value.strip() == ''):
                    row_values.append(None)
                else:
                    row_values.append(str(value).strip())
            values.append(tuple(row_values))
        
        # Execute the insert
        cursor.executemany(insert_sql, values)
        conn.commit()
        
        # Consume any remaining results
        while cursor.nextset():
            pass
        
        log_message(f"Successfully uploaded {len(df)} rows to MySQL table: {table_name}")
        
        return True
        
    except Exception as e:
        log_message(f"Error in uploading to MySQL: {e}")
        if conn:
            try:
                conn.rollback()
            except:
                pass
        return False
        
    finally:
        # Always ensure cursor and connection are properly closed
        if cursor:
            try:
                cursor.close()
            except:
                pass
        if conn:
            try:
                if conn.is_connected():
                    conn.close()
            except:
                pass

def main():
    # Configuration
    SPREADSHEET_KEY = 'YOUR_SPREADSHEET_KEY'
    SHEET_NAME = 'Q2 LEADS'
    TABLE_RANGE = 'A:F'
    
    # MySQL connection details
    MYSQL_CONFIG = {
        'host': 'YOUR_DB_HOST',
        'user': 'YOUR_DB_USER',
        'password': 'YOUR_DB_PASSWORD',
        'database': 'Leads_Tracking'
    }
    
    MYSQL_TABLE_NAME = 'Form_Submissions'
    
    # Duplicate detection settings
    SIMILARITY_THRESHOLD = 85  # Percentage threshold for similarity matching
    
    log_message("=" * 80)
    log_message(f"Starting enhanced data sync with duplicate detection at {datetime.now()}")
    log_message(f"Similarity threshold: {SIMILARITY_THRESHOLD}%")
    
    # Step 1: Get data from Google Sheet
    df = get_data_from_google_sheet(SPREADSHEET_KEY, SHEET_NAME, TABLE_RANGE)
    
    if df.empty:
        log_message("No data retrieved from Google Sheet. Exiting.")
        return False
    
    log_message(f"Retrieved {len(df)} records from Google Sheet")
    log_message(f"Column names in the sheet: {', '.join(df.columns)}")
    
    # Step 2: Map columns to match database structure
    mapped_df = map_columns_to_database_structure(df)
    
    # Step 3: Check for duplicates within new data
    cleaned_df, internal_duplicates = detect_duplicates_in_new_data(mapped_df)
    
    # Step 4: Get existing records from database
    existing_records = get_existing_records_from_db(MYSQL_CONFIG, MYSQL_TABLE_NAME)
    
    # Step 5: Check new records against existing database records
    new_records, exact_duplicates, similar_records = check_against_existing_records(
        cleaned_df, existing_records, SIMILARITY_THRESHOLD
    )
    
    # Step 6: Log duplicate analysis
    log_duplicate_analysis(exact_duplicates, similar_records)
    
    # Step 7: Create DataFrame with only new records to upload
    if new_records:
        upload_df = pd.DataFrame(new_records)
        log_message(f"\nPreparing to upload {len(upload_df)} new unique records...")
        
        # Upload to MySQL
        result = upload_to_mysql(upload_df, MYSQL_CONFIG, MYSQL_TABLE_NAME)
        
        if result:
            log_message("✅ Data sync completed successfully!")
            log_message(f"📊 Summary:")
            log_message(f"   - Records processed: {len(df)}")
            log_message(f"   - Internal duplicates removed: {len(df) - len(cleaned_df)}")
            log_message(f"   - Exact duplicates skipped: {len(exact_duplicates)}")
            log_message(f"   - Similar records skipped: {len(similar_records)}")
            log_message(f"   - New records added: {len(new_records)}")
        else:
            log_message("❌ Data sync completed with errors. Check the log for details.")
    else:
        log_message("🔍 No new unique records to upload. All records were duplicates or similar to existing entries.")
        result = True  # Consider this successful since we prevented duplicates
    
    log_message("=" * 80)
    return result

if __name__ == "__main__":
    main()
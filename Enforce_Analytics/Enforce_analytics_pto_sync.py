#!/usr/bin/env python3
"""
PTO Calendar Sync - Google Calendar to MySQL

This script:
1. Connects to Google Calendar API
2. Fetches PTO entries (events with "PTO -" prefix)
3. Parses consultant name and hours (Full Day, AM Only, PM Only)
4. Syncs to PTO_Calendar table in MySQL

Usage:
  python Enforce_analytics_pto_sync.py --sync
  python Enforce_analytics_pto_sync.py --days 90 --sync
"""

import mysql.connector
from datetime import datetime, timedelta
import os
import argparse
import re
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
from google.auth.transport.requests import Request
from googleapiclient.discovery import build
import pickle

# Google Calendar API setup
SCOPES = ['https://www.googleapis.com/auth/calendar.readonly']
CALENDAR_ID = 'YOUR_PTO_CALENDAR_ID@group.calendar.google.com'

# Database connection
DB_CONFIG = {
    'host': 'YOUR_DB_HOST',
    'user': 'YOUR_DB_USER',
    'password': 'YOUR_DB_PASSWORD',
    'database': 'Enforce_Analytics',
    'port': 3306
}

# Name mapping cache - loaded from database
NAME_MAPPING = {}

def load_name_mapping_from_db():
    """Load consultant names from Consultant_Activity table"""
    global NAME_MAPPING
    try:
        conn = mysql.connector.connect(**DB_CONFIG)
        cursor = conn.cursor()
        cursor.execute("""
            SELECT consultant_name, email
            FROM Consultant_Activity
            WHERE email IS NOT NULL
        """)

        NAME_MAPPING = {}
        for full_name, email in cursor.fetchall():
            # Add full name mapping
            NAME_MAPPING[full_name] = full_name

            # Add first name mapping
            first_name = full_name.split()[0]
            NAME_MAPPING[first_name] = full_name

            # Add email prefix mapping (before @)
            email_prefix = email.split('@')[0]
            NAME_MAPPING[email_prefix] = full_name

        # Add common nickname mappings
        nickname_mappings = {
            'Chris': 'Christopher King',
            'Chris King': 'Christopher King',
            'Sam': 'Sam Taylor',
            'Alex': 'Alex Chapman',
            'Jack': 'Jack Woodward',
        }
        for nickname, full_name in nickname_mappings.items():
            if full_name in NAME_MAPPING.values():
                NAME_MAPPING[nickname] = full_name

        cursor.close()
        conn.close()
        log_message(f"Loaded {len(set(NAME_MAPPING.values()))} consultants from database")
    except Exception as e:
        log_message(f"Warning: Could not load name mapping from database: {e}")
        # Fallback to basic mapping
        NAME_MAPPING = {
            'Alex': 'Alex Chapman',
            'Brooks': 'Brooks Friedman',
            'Jack': 'Jack Woodward',
            'Devam': 'Devam Patel',
            'Cade': 'Cade McCarter',
            'Christopher': 'Christopher King',
            'Christopher King': 'Christopher King',
            'Chris': 'Christopher King',
            'Chris King': 'Christopher King',
            'Tyler': 'Tyler Deem',
            'Paisley': 'Paisley Luna',
            'Sam': 'Sam Taylor',
            'Anna': 'Anna Pham',
            'John': 'John Laverde'
        }

# Log file
LOG_FILE = 'logs/pto_sync.log'

def log_message(message):
    """Write message to log file and print to console"""
    timestamp = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    log_entry = f"[{timestamp}] {message}"

    # Print with UTF-8 encoding support
    try:
        print(log_entry)
    except UnicodeEncodeError:
        # Fallback to ASCII if console doesn't support UTF-8
        print(log_entry.encode('ascii', 'replace').decode('ascii'))

    # Create logs directory if it doesn't exist
    os.makedirs('logs', exist_ok=True)

    with open(LOG_FILE, 'a', encoding='utf-8') as f:
        f.write(log_entry + '\n')

def get_google_calendar_service():
    """Authenticate and return Google Calendar service"""
    creds = None

    # Token file stores the user's access and refresh tokens
    if os.path.exists('token.pickle'):
        with open('token.pickle', 'rb') as token:
            creds = pickle.load(token)

    # If there are no valid credentials, let the user log in
    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(Request())
        else:
            flow = InstalledAppFlow.from_client_secrets_file(
                'credentials.json', SCOPES)
            # Force account selection to ensure correct Google account is used
            creds = flow.run_local_server(port=0, prompt='select_account')

        # Save credentials for next run
        with open('token.pickle', 'wb') as token:
            pickle.dump(creds, token)

    return build('calendar', 'v3', credentials=creds)

def parse_time_range(time_str):
    """
    Parse time range like (11a-3p) and calculate hours
    Returns hours as float
    """
    import re

    # Match patterns like (11a-3p), (9a-12p), (1p-5p)
    match = re.search(r'\((\d+)([ap])-(\d+)([ap])\)', time_str.lower())
    if not match:
        return None

    start_hour = int(match.group(1))
    start_period = match.group(2)
    end_hour = int(match.group(3))
    end_period = match.group(4)

    # Convert to 24-hour format
    if start_period == 'p' and start_hour != 12:
        start_hour += 12
    elif start_period == 'a' and start_hour == 12:
        start_hour = 0

    if end_period == 'p' and end_hour != 12:
        end_hour += 12
    elif end_period == 'a' and end_hour == 12:
        end_hour = 0

    # Calculate hours
    hours = end_hour - start_hour
    if hours < 0:
        hours += 24

    return float(hours)

def normalize_consultant_name(name):
    """
    Normalize consultant name using NAME_MAPPING
    Handles both short names and full names
    """
    name = name.strip()

    # Remove common suffixes that shouldn't be part of the name
    name = name.replace('(pending approval)', '').strip()
    name = name.replace('PM only', '').strip()
    name = name.replace('AM only', '').strip()

    # Check if exact match in mapping
    if name in NAME_MAPPING:
        return NAME_MAPPING[name]

    # Check if first word matches (for short names like "Chris" alone)
    # Only do this if the input is a single word, not a full name like "Chris Richmond"
    name_parts = name.split()
    if len(name_parts) == 1:
        first_name = name_parts[0]
        if first_name in NAME_MAPPING:
            return NAME_MAPPING[first_name]

    # Return as-is if no mapping found (keeps "Chris Richmond" as-is since it's not in mapping)
    return name

def parse_pto_event(event_title):
    """
    Parse PTO/OOO event title to extract consultant name and hours

    Expected formats:
    - "PTO - Bridget Tharp" -> (Bridget Tharp, 8.0, Full Day)
    - "OOO - Alex" -> (Alex Chapman, 8.0, Full Day)
    - "PTO - Jack Woodward AM Only" -> (Jack Woodward, 4.0, AM Only)
    - "PTO - Kai Peng PM Only" -> (Kai Peng, 4.0, PM Only)
    - "OOO - Bridget (11a-3p)" -> (Bridget Tharp, 4.0, Partial Day)
    """
    if not event_title:
        return None

    # Check for PTO or OOO prefix (various formats)
    clean_title = None
    if 'PTO -' in event_title:
        clean_title = event_title.replace('PTO -', '').strip()
    elif 'PTO-' in event_title:
        clean_title = event_title.replace('PTO-', '').strip()
    elif 'PTO:' in event_title:
        clean_title = event_title.replace('PTO:', '').strip()
    elif 'OOO -' in event_title:
        clean_title = event_title.replace('OOO -', '').strip()
    elif 'OOO-' in event_title:
        clean_title = event_title.replace('OOO-', '').strip()
    elif 'OOO:' in event_title:
        clean_title = event_title.replace('OOO:', '').strip()

    if clean_title is None:
        return None

    # Check for time range pattern like (11a-3p)
    time_range_hours = parse_time_range(clean_title)
    if time_range_hours:
        # Extract name before the time range
        consultant_name = re.sub(r'\([^)]+\)', '', clean_title).strip()
        consultant_name = normalize_consultant_name(consultant_name)
        return (consultant_name, time_range_hours, 'Partial Day')

    # Check for AM/PM only
    if 'AM Only' in clean_title.upper():
        consultant_name = clean_title.replace('AM Only', '').replace('am only', '').strip()
        consultant_name = normalize_consultant_name(consultant_name)
        return (consultant_name, 4.0, 'AM Only')
    elif 'PM Only' in clean_title.upper():
        consultant_name = clean_title.replace('PM Only', '').replace('pm only', '').strip()
        consultant_name = normalize_consultant_name(consultant_name)
        return (consultant_name, 4.0, 'PM Only')
    else:
        # Full day PTO/OOO
        consultant_name = normalize_consultant_name(clean_title)
        return (consultant_name, 8.0, 'Full Day')

def fetch_pto_events(service, days_back=90, days_forward=365):
    """Fetch PTO events from Google Calendar"""
    now = datetime.utcnow()
    time_min = (now - timedelta(days=days_back)).isoformat() + 'Z'
    time_max = (now + timedelta(days=days_forward)).isoformat() + 'Z'

    log_message(f"[CALENDAR] Fetching PTO events from {days_back} days ago to {days_forward} days forward...")

    events_result = service.events().list(
        calendarId=CALENDAR_ID,
        timeMin=time_min,
        timeMax=time_max,
        singleEvents=True,
        orderBy='startTime'
    ).execute()

    events = events_result.get('items', [])

    pto_entries = []
    skipped_events = []
    for event in events:
        summary = event.get('summary', '')

        # Log any event that mentions Chris/Christopher/King for debugging
        if any(name in summary.lower() for name in ['chris', 'king', 'ck ']):
            log_message(f"[DEBUG] Found potential Chris King event: {summary}")

        # Only process PTO or OOO events (with or without space after dash)
        is_pto_event = any(prefix in summary for prefix in ['PTO -', 'PTO-', 'OOO -', 'OOO-', 'PTO:', 'OOO:'])
        if not is_pto_event:
            # Log skipped events that might look like PTO
            if 'pto' in summary.lower() or 'ooo' in summary.lower() or 'off' in summary.lower():
                skipped_events.append(summary)
            continue

        # Parse event
        parsed = parse_pto_event(summary)
        if not parsed:
            log_message(f"[WARNING] Could not parse: {summary}")
            continue

        consultant_name, hours, pto_type = parsed

        # Get event date
        start = event['start'].get('date') or event['start'].get('dateTime')
        if not start:
            continue

        # Parse date (handle both date and dateTime formats)
        if 'T' in start:
            event_date = datetime.fromisoformat(start.replace('Z', '')).date()
        else:
            event_date = datetime.strptime(start, '%Y-%m-%d').date()

        pto_entries.append({
            'consultant_name': consultant_name,
            'pto_date': event_date,
            'hours': hours,
            'pto_type': pto_type,
            'event_title': summary
        })

    log_message(f"[SUCCESS] Found {len(pto_entries)} PTO entries")

    # Log skipped events that looked like they might be PTO
    if skipped_events:
        log_message(f"[INFO] Skipped {len(skipped_events)} events that contained 'pto', 'ooo', or 'off' but didn't match expected format:")
        for event in skipped_events[:10]:  # Show first 10
            log_message(f"  - {event}")
        if len(skipped_events) > 10:
            log_message(f"  ... and {len(skipped_events) - 10} more")

    # Check if Chris King was found
    chris_entries = [e for e in pto_entries if 'chris' in e['consultant_name'].lower() or 'king' in e['consultant_name'].lower()]
    if chris_entries:
        log_message(f"[INFO] Found {len(chris_entries)} entries for Chris King: {[e['event_title'] for e in chris_entries[:5]]}")
    else:
        log_message(f"[WARNING] No PTO entries found for Chris King - check if calendar events use 'PTO - Chris King' format")

    return pto_entries

def sync_pto_to_database(pto_entries):
    """Sync PTO entries to MySQL database"""
    log_message("[DATABASE] Syncing PTO entries to database...")

    conn = mysql.connector.connect(**DB_CONFIG)
    cursor = conn.cursor()

    # Clear old PTO entries to ensure fresh data with no stale entries
    cursor.execute("TRUNCATE TABLE PTO_Calendar")
    log_message("[DATABASE] Truncated PTO_Calendar table for fresh sync")

    inserted = 0
    updated = 0
    skipped = 0

    for entry in pto_entries:
        try:
            # Insert or update PTO entry
            query = """
                INSERT INTO PTO_Calendar
                (consultant_name, pto_date, hours, pto_type, event_title)
                VALUES (%s, %s, %s, %s, %s)
                ON DUPLICATE KEY UPDATE
                    hours = VALUES(hours),
                    pto_type = VALUES(pto_type),
                    event_title = VALUES(event_title),
                    updated_at = CURRENT_TIMESTAMP
            """

            cursor.execute(query, (
                entry['consultant_name'],
                entry['pto_date'],
                entry['hours'],
                entry['pto_type'],
                entry['event_title']
            ))

            if cursor.rowcount == 1:
                inserted += 1
            elif cursor.rowcount == 2:
                updated += 1
            else:
                skipped += 1

        except Exception as e:
            log_message(f"[ERROR] Error inserting {entry['consultant_name']} on {entry['pto_date']}: {e}")

    conn.commit()
    cursor.close()
    conn.close()

    log_message(f"[SUCCESS] Sync complete: {inserted} inserted, {updated} updated, {skipped} skipped")
    return inserted, updated, skipped

def main():
    parser = argparse.ArgumentParser(description='Sync PTO from Google Calendar to MySQL')
    parser.add_argument('--sync', action='store_true', help='Sync PTO data')
    parser.add_argument('--days', type=int, default=90, help='Days back to fetch (default: 90)')
    parser.add_argument('--forward', type=int, default=365, help='Days forward to fetch (default: 365)')

    args = parser.parse_args()

    if not args.sync:
        parser.print_help()
        return

    log_message("=" * 80)
    log_message("[START] Starting PTO Calendar Sync")
    log_message("=" * 80)

    try:
        # Load consultant name mappings from database
        load_name_mapping_from_db()

        # Get Google Calendar service
        service = get_google_calendar_service()

        # Fetch PTO events
        pto_entries = fetch_pto_events(service, days_back=args.days, days_forward=args.forward)

        if pto_entries:
            # Sync to database
            sync_pto_to_database(pto_entries)
        else:
            log_message("[WARNING] No PTO entries found")

        log_message("=" * 80)
        log_message("[SUCCESS] PTO sync completed successfully")
        log_message("=" * 80)

    except Exception as e:
        log_message(f"[ERROR] Error: {e}")
        import traceback
        log_message(traceback.format_exc())

if __name__ == '__main__':
    main()

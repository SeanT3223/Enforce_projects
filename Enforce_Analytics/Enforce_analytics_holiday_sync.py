#!/usr/bin/env python3
"""
Company Holidays Sync - Google Calendar to MySQL

This script:
1. Connects to Google Calendar API
2. Fetches company holiday events
3. Syncs to Company_Holidays table in MySQL

Usage:
  python Enforce_analytics_holiday_sync.py --sync
  python Enforce_analytics_holiday_sync.py --days 90 --forward 365 --sync
"""

import mysql.connector
from datetime import datetime, timedelta
import os
import argparse
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
from google.auth.transport.requests import Request
from googleapiclient.discovery import build
import pickle

# Google Calendar API setup
SCOPES = ['https://www.googleapis.com/auth/calendar.readonly']
CALENDAR_ID = 'YOUR_GOOGLE_CALENDAR_ID@group.calendar.google.com'

# Database connection
DB_CONFIG = {
    'host': 'YOUR_DB_HOST',
    'user': 'YOUR_DB_USER',
    'password': 'YOUR_DB_PASSWORD',
    'database': 'Enforce_Analytics',
    'port': 3306
}

# Log file
LOG_FILE = 'logs/holiday_sync.log'

def log_message(message):
    """Write message to log file and print to console"""
    timestamp = datetime.now().strftime('%Y-%m-%d %H:%M:%S')
    log_entry = f"[{timestamp}] {message}"

    print(log_entry)

    # Create logs directory if it doesn't exist
    os.makedirs('logs', exist_ok=True)

    with open(LOG_FILE, 'a', encoding='utf-8') as f:
        f.write(log_entry + '\n')

def get_google_calendar_service():
    """Authenticate and return Google Calendar service"""
    creds = None

    # Token file stores the user's access and refresh tokens
    if os.path.exists('token_holidays.pickle'):
        with open('token_holidays.pickle', 'rb') as token:
            creds = pickle.load(token)

    # If there are no valid credentials, let the user log in
    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(Request())
        else:
            flow = InstalledAppFlow.from_client_secrets_file(
                'credentials.json', SCOPES)
            creds = flow.run_local_server(port=0, prompt='select_account')

        # Save credentials for next run
        with open('token_holidays.pickle', 'wb') as token:
            pickle.dump(creds, token)

    return build('calendar', 'v3', credentials=creds)

def fetch_holiday_events(service, days_back=90, days_forward=365):
    """Fetch company holiday events from Google Calendar"""
    now = datetime.utcnow()
    time_min = (now - timedelta(days=days_back)).isoformat() + 'Z'
    time_max = (now + timedelta(days=days_forward)).isoformat() + 'Z'

    log_message(f"Fetching holidays from {days_back} days ago to {days_forward} days forward...")

    try:
        events_result = service.events().list(
            calendarId=CALENDAR_ID,
            timeMin=time_min,
            timeMax=time_max,
            singleEvents=True,
            orderBy='startTime'
        ).execute()

        events = events_result.get('items', [])
        log_message(f"Found {len(events)} events in calendar")

        holidays = []
        for event in events:
            holiday_name = event.get('summary', 'Unnamed Holiday')

            # Get start date (handle both all-day and timed events)
            start = event['start'].get('date') or event['start'].get('dateTime', '').split('T')[0]

            if not start:
                log_message(f"  Skipping event with no date: {holiday_name}")
                continue

            # Parse start date
            start_date = datetime.strptime(start, '%Y-%m-%d').date()

            # Get end date (handle both all-day and timed events)
            # For all-day events, 'end' date is exclusive (the day AFTER the last day)
            # For timed events, we just use the start date
            end = event['end'].get('date') or event['end'].get('dateTime', '').split('T')[0]

            if end:
                end_date = datetime.strptime(end, '%Y-%m-%d').date()
                # For all-day events, Google Calendar sets end date to the day AFTER
                # So we subtract 1 day to get the actual last day of the holiday
                if event['end'].get('date'):
                    end_date = end_date - timedelta(days=1)
            else:
                end_date = start_date

            # Get description if available
            description = event.get('description', '')

            # Handle multi-day holidays by creating an entry for each day
            current_date = start_date
            while current_date <= end_date:
                holidays.append({
                    'holiday_name': holiday_name,
                    'holiday_date': current_date,
                    'hours_off': 8.0,  # Full day by default
                    'description': description
                })
                current_date += timedelta(days=1)

            # Log the holiday (show date range if multi-day)
            if start_date == end_date:
                log_message(f"  Found: {holiday_name} on {start_date}")
            else:
                log_message(f"  Found: {holiday_name} from {start_date} to {end_date} ({(end_date - start_date).days + 1} days)")

        log_message(f"Parsed {len(holidays)} company holiday dates (including multi-day expansions)")
        return holidays

    except Exception as e:
        log_message(f"Error fetching holiday events: {e}")
        import traceback
        log_message(traceback.format_exc())
        return []

def sync_holidays_to_database(holidays):
    """Sync holiday entries to MySQL database"""
    if not holidays:
        log_message("No holidays to sync")
        return

    try:
        conn = mysql.connector.connect(**DB_CONFIG)
        cursor = conn.cursor()

        inserted = 0
        updated = 0
        skipped = 0

        log_message("Syncing holidays to database...")

        for holiday in holidays:
            # Check if holiday already exists
            cursor.execute("""
                SELECT id FROM Company_Holidays
                WHERE holiday_date = %s
            """, (holiday['holiday_date'],))

            existing = cursor.fetchone()

            if existing:
                # Update existing holiday
                cursor.execute("""
                    UPDATE Company_Holidays
                    SET holiday_name = %s,
                        hours_off = %s,
                        description = %s,
                        updated_at = CURRENT_TIMESTAMP
                    WHERE holiday_date = %s
                """, (
                    holiday['holiday_name'],
                    holiday['hours_off'],
                    holiday['description'],
                    holiday['holiday_date']
                ))
                updated += 1
            else:
                # Insert new holiday
                cursor.execute("""
                    INSERT INTO Company_Holidays
                    (holiday_name, holiday_date, hours_off, description)
                    VALUES (%s, %s, %s, %s)
                """, (
                    holiday['holiday_name'],
                    holiday['holiday_date'],
                    holiday['hours_off'],
                    holiday['description']
                ))
                inserted += 1

        conn.commit()
        cursor.close()
        conn.close()

        log_message(f"Sync complete: {inserted} inserted, {updated} updated, {skipped} skipped")

    except Exception as e:
        log_message(f"Database error: {e}")
        import traceback
        log_message(traceback.format_exc())

def main():
    parser = argparse.ArgumentParser(description='Sync company holidays from Google Calendar to MySQL')
    parser.add_argument('--sync', action='store_true', help='Sync holiday data')
    parser.add_argument('--days', type=int, default=90, help='Days back to fetch (default: 90)')
    parser.add_argument('--forward', type=int, default=365, help='Days forward to fetch (default: 365)')

    args = parser.parse_args()

    if not args.sync:
        parser.print_help()
        return

    log_message("=" * 80)
    log_message("Starting Company Holidays Sync")
    log_message("=" * 80)

    try:
        # Get Google Calendar service
        service = get_google_calendar_service()

        # Fetch holiday events
        holidays = fetch_holiday_events(service, days_back=args.days, days_forward=args.forward)

        if holidays:
            # Sync to database
            sync_holidays_to_database(holidays)
        else:
            log_message("No holidays found")

        log_message("=" * 80)
        log_message("Holiday sync completed successfully")
        log_message("=" * 80)

    except Exception as e:
        log_message(f"Error: {e}")
        import traceback
        log_message(traceback.format_exc())

if __name__ == '__main__':
    main()

#!/usr/bin/env python3
"""
Expected Due Date Calculator

This script adds and maintains an 'expected_due_date' column in the All_tickets table.
The expected due date is calculated as:
    expected_due_date = Created_at + Average_Business_Days (from Ticket_Lifespan_Summary)

For tickets with types not in the summary table, a default of 30 business days is used.

Usage:
  python Enforce_analytics_expected_due_dates.py --update          # Update all tickets
  python Enforce_analytics_expected_due_dates.py --recent          # Update recent tickets only
  python Enforce_analytics_expected_due_dates.py --open-only       # Update only open tickets
"""

import mysql.connector
import pandas as pd
from datetime import datetime, timedelta
import os
import time
import argparse
import numpy as np

# Configuration
LOG_FILE = 'logs/expected_due_dates.log'
DEFAULT_DAYS = 30  # Default business days if type not in summary

# Database connection settings
DB_CONFIG = {
    'host': 'YOUR_DB_HOST',
    'database': 'Enforce_Analytics',
    'user': 'YOUR_DB_USER',
    'password': 'YOUR_DB_PASSWORD',
    'buffered': True,
    'ssl_disabled': False,
    'connection_timeout': 60,
    'autocommit': False
}

def log_message(message, print_to_console=True):
    """Log a message to file and optionally print to console"""
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    log_entry = f"{timestamp} - {message}"

    os.makedirs('logs', exist_ok=True)
    with open(LOG_FILE, 'a') as log_file:
        log_file.write(log_entry + "\n")

    if print_to_console:
        print(message)

def connect_to_database():
    """Establish connection to the MySQL database"""
    for attempt in range(3):
        try:
            connection = mysql.connector.connect(**DB_CONFIG)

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

def add_expected_due_date_column(connection):
    """Add expected_due_date column to All_tickets table if it doesn't exist"""
    cursor = connection.cursor()

    try:
        # Check if column already exists
        cursor.execute("""
            SELECT COUNT(*)
            FROM information_schema.columns
            WHERE table_schema = 'Enforce_Analytics'
            AND table_name = 'All_tickets'
            AND column_name = 'expected_due_date'
        """)

        if cursor.fetchone()[0] == 0:
            log_message("Adding expected_due_date column to All_tickets table...")
            cursor.execute("""
                ALTER TABLE All_tickets
                ADD COLUMN expected_due_date DATE,
                ADD INDEX idx_expected_due_date (expected_due_date)
            """)
            connection.commit()
            log_message("Column added successfully with index")
        else:
            log_message("expected_due_date column already exists")

        return True

    except mysql.connector.Error as e:
        log_message(f"Error adding column: {e}")
        connection.rollback()
        return False
    finally:
        cursor.close()

def fetch_company_holidays(connection):
    """Fetch company holidays from the Company_Holidays table"""
    cursor = connection.cursor(dictionary=True)

    try:
        query = """
        SELECT DISTINCT holiday_date
        FROM Company_Holidays
        WHERE holiday_date IS NOT NULL
        ORDER BY holiday_date
        """
        cursor.execute(query)
        holidays = cursor.fetchall()

        holiday_dates = []
        for row in holidays:
            if row['holiday_date']:
                if isinstance(row['holiday_date'], datetime):
                    holiday_dates.append(row['holiday_date'].date())
                elif isinstance(row['holiday_date'], str):
                    try:
                        holiday_dates.append(datetime.strptime(row['holiday_date'], '%Y-%m-%d').date())
                    except ValueError:
                        pass

        log_message(f"Loaded {len(holiday_dates)} company holidays")
        return holiday_dates

    except mysql.connector.Error as e:
        log_message(f"Error fetching company holidays: {e}")
        return []
    finally:
        cursor.close()

def add_business_days(start_date, business_days, holidays):
    """
    Add business_days to start_date, excluding weekends and holidays

    Args:
        start_date: datetime.date object, datetime, or string
        business_days: int - number of business days to add
        holidays: list of datetime.date objects

    Returns:
        datetime.date object
    """
    if not start_date:
        return None

    # Convert string to datetime if needed
    if isinstance(start_date, str):
        try:
            start_date = datetime.strptime(start_date, '%Y-%m-%d %H:%M:%S')
        except ValueError:
            try:
                start_date = datetime.strptime(start_date, '%Y-%m-%d')
            except ValueError:
                return None

    # Convert to date if datetime
    if isinstance(start_date, datetime):
        start_date = start_date.date()

    # If business_days is 0 or negative, return start_date
    if business_days <= 0:
        return start_date

    current_date = start_date
    days_added = 0

    # Keep adding days until we've added the required business days
    while days_added < business_days:
        current_date += timedelta(days=1)

        # Check if it's a weekday and not a holiday
        if current_date.weekday() < 5 and current_date not in holidays:
            days_added += 1

    return current_date

def fetch_average_days_by_type(connection):
    """Fetch average business days from Ticket_Lifespan_Summary"""
    cursor = connection.cursor(dictionary=True)

    try:
        query = """
        SELECT Type, ROUND(Average_Business_Days) as Avg_Days
        FROM Ticket_Lifespan_Summary
        WHERE Type IS NOT NULL
        """
        cursor.execute(query)
        results = cursor.fetchall()

        # Convert to dictionary
        avg_days_map = {}
        for row in results:
            avg_days_map[row['Type']] = int(row['Avg_Days'])

        log_message(f"Loaded average days for {len(avg_days_map)} ticket types")

        # Log the values for transparency
        for ticket_type, days in sorted(avg_days_map.items(), key=lambda x: x[1], reverse=True):
            log_message(f"  {ticket_type:25s}: {days:3d} business days", print_to_console=False)

        return avg_days_map

    except mysql.connector.Error as e:
        log_message(f"Error fetching average days: {e}")
        return {}
    finally:
        cursor.close()

def update_expected_due_dates(connection, avg_days_map, holidays, open_only=False, recent_only=False):
    """
    Update expected_due_date for all tickets

    Args:
        connection: MySQL connection
        avg_days_map: dict mapping Type to average business days
        holidays: list of holiday dates
        open_only: if True, only update open tickets
        recent_only: if True, only update tickets created/updated in last 30 days
    """
    cursor = connection.cursor(dictionary=True)

    try:
        # Build WHERE clause
        where_conditions = []

        if open_only:
            where_conditions.append("Status NOT IN ('Closed', 'Resolved', 'Completed', 'Canceled')")
            log_message("Updating expected due dates for OPEN tickets only...")
        else:
            log_message("Updating expected due dates for ALL tickets...")

        if recent_only:
            where_conditions.append("(Created_at >= DATE_SUB(NOW(), INTERVAL 30 DAY) OR Updated_at >= DATE_SUB(NOW(), INTERVAL 30 DAY))")
            log_message("Filtering to tickets from last 30 days...")

        where_clause = "WHERE " + " AND ".join(where_conditions) if where_conditions else ""

        # Fetch tickets that need updating
        query = f"""
        SELECT Ticket_id, Type, Created_at
        FROM All_tickets
        {where_clause}
        ORDER BY Ticket_id
        """

        cursor.execute(query)
        tickets = cursor.fetchall()

        log_message(f"Found {len(tickets)} tickets to update")

        if len(tickets) == 0:
            return 0

        # Process in batches
        batch_size = 1000
        total_updated = 0
        update_cursor = connection.cursor()

        log_message(f"Processing in batches of {batch_size}...")

        for i in range(0, len(tickets), batch_size):
            batch = tickets[i:i+batch_size]
            batch_data = []

            for ticket in batch:
                ticket_id = str(ticket['Ticket_id'])  # Ensure string
                ticket_type = ticket['Type']
                created_at = ticket['Created_at']

                if not created_at:
                    continue  # Skip tickets with no created date

                # Get average days for this type
                if ticket_type and ticket_type in avg_days_map:
                    avg_days = avg_days_map[ticket_type]
                else:
                    avg_days = DEFAULT_DAYS  # Use default for unknown types

                # Calculate expected due date
                expected_due_date = add_business_days(created_at, avg_days, holidays)

                if expected_due_date:
                    batch_data.append((expected_due_date, ticket_id))

            # Batch update
            if batch_data:
                update_query = """
                UPDATE All_tickets
                SET expected_due_date = %s
                WHERE Ticket_id = %s
                """
                update_cursor.executemany(update_query, batch_data)
                connection.commit()

                total_updated += len(batch_data)
                log_message(f"Updated batch {i//batch_size + 1}/{(len(tickets)-1)//batch_size + 1} ({len(batch_data)} tickets)", print_to_console=False)

        update_cursor.close()

        log_message(f"Successfully updated expected_due_date for {total_updated:,} tickets")
        return total_updated

    except mysql.connector.Error as e:
        log_message(f"Error updating expected due dates: {e}")
        connection.rollback()
        return 0
    finally:
        cursor.close()

def show_sample_results(connection):
    """Display sample tickets with their expected due dates"""
    cursor = connection.cursor(dictionary=True)

    try:
        # Show sample of open tickets with expected due dates
        query = """
        SELECT
            Ticket_id,
            Type,
            Status,
            Created_at,
            expected_due_date,
            DATEDIFF(expected_due_date, CURDATE()) as Days_Until_Due
        FROM All_tickets
        WHERE Status NOT IN ('Closed', 'Resolved', 'Completed', 'Canceled')
        AND expected_due_date IS NOT NULL
        ORDER BY expected_due_date ASC
        LIMIT 10
        """

        cursor.execute(query)
        results = cursor.fetchall()

        if results:
            log_message("\n" + "="*100)
            log_message("SAMPLE: Next 10 Open Tickets by Expected Due Date")
            log_message("="*100)
            log_message(f"{'Ticket ID':<12} {'Type':<20} {'Status':<15} {'Created':<12} {'Expected Due':<15} {'Days Until Due':<15}")
            log_message("-"*100)

            for row in results:
                ticket_id = str(row['Ticket_id'])
                ticket_type = row['Type'] or 'N/A'
                status = row['Status'] or 'N/A'

                # Handle Created_at (could be datetime or string)
                if row['Created_at']:
                    if isinstance(row['Created_at'], str):
                        created = row['Created_at'][:10]  # Take just date part
                    else:
                        created = row['Created_at'].strftime('%Y-%m-%d')
                else:
                    created = 'N/A'

                # Handle expected_due_date (could be date or string)
                if row['expected_due_date']:
                    if isinstance(row['expected_due_date'], str):
                        expected = row['expected_due_date'][:10]  # Take just date part
                    else:
                        expected = row['expected_due_date'].strftime('%Y-%m-%d')
                else:
                    expected = 'N/A'

                days_until = str(row['Days_Until_Due']) if row['Days_Until_Due'] is not None else 'N/A'

                log_message(f"{ticket_id:<12} {ticket_type:<20} {status:<15} {created:<12} {expected:<15} {days_until:<15}")

            log_message("="*100 + "\n")

        # Show summary statistics
        cursor.execute("""
            SELECT
                COUNT(*) as Total_Open,
                SUM(CASE WHEN expected_due_date < CURDATE() THEN 1 ELSE 0 END) as Overdue,
                SUM(CASE WHEN expected_due_date BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 7 DAY) THEN 1 ELSE 0 END) as Due_This_Week,
                SUM(CASE WHEN expected_due_date > DATE_ADD(CURDATE(), INTERVAL 7 DAY) THEN 1 ELSE 0 END) as Due_Later
            FROM All_tickets
            WHERE Status NOT IN ('Closed', 'Resolved', 'Completed', 'Canceled')
            AND expected_due_date IS NOT NULL
        """)

        stats = cursor.fetchone()

        if stats:
            log_message("="*100)
            log_message("OPEN TICKETS SUMMARY")
            log_message("="*100)
            log_message(f"Total open tickets with expected due dates: {stats['Total_Open']:,}")
            log_message(f"  - Overdue (past expected due date):      {stats['Overdue']:,}")
            log_message(f"  - Due this week (next 7 days):           {stats['Due_This_Week']:,}")
            log_message(f"  - Due later (>7 days):                   {stats['Due_Later']:,}")
            log_message("="*100 + "\n")

    except mysql.connector.Error as e:
        log_message(f"Error showing sample results: {e}")
    finally:
        cursor.close()

def main():
    """Main execution function"""
    parser = argparse.ArgumentParser(description='Expected Due Date Calculator')
    parser.add_argument('--update', action='store_true', help='Update all tickets (default)')
    parser.add_argument('--recent', action='store_true', help='Update only recent tickets (last 30 days)')
    parser.add_argument('--open-only', action='store_true', help='Update only open tickets')

    args = parser.parse_args()

    # Default to update if no args provided
    if not args.update and not args.recent:
        args.update = True

    log_message("="*100)
    log_message("EXPECTED DUE DATE CALCULATOR - Starting")
    log_message("="*100)

    start_time = time.time()

    # Connect to database
    connection = connect_to_database()
    if not connection:
        log_message("Failed to connect to database. Exiting.")
        return 1

    try:
        # Step 1: Add column if needed
        if not add_expected_due_date_column(connection):
            log_message("Failed to add/verify column. Exiting.")
            return 1

        # Step 2: Fetch holidays
        holidays = fetch_company_holidays(connection)

        # Step 3: Fetch average days by type
        avg_days_map = fetch_average_days_by_type(connection)

        if not avg_days_map:
            log_message("Warning: No average days found in Ticket_Lifespan_Summary table")
            log_message(f"Using default of {DEFAULT_DAYS} business days for all tickets")

        # Step 4: Update expected due dates
        updated = update_expected_due_dates(
            connection,
            avg_days_map,
            holidays,
            open_only=args.open_only,
            recent_only=args.recent
        )

        if updated > 0:
            # Step 5: Show sample results
            show_sample_results(connection)

        # Log completion
        elapsed_time = time.time() - start_time
        log_message("="*100)
        log_message(f"EXPECTED DUE DATE CALCULATOR - Completed in {elapsed_time:.2f} seconds")
        log_message("="*100)

        return 0

    except Exception as e:
        log_message(f"Unexpected error: {e}")
        import traceback
        log_message(traceback.format_exc())
        return 1

    finally:
        if connection and connection.is_connected():
            connection.close()
            log_message("Database connection closed")

if __name__ == "__main__":
    exit(main())

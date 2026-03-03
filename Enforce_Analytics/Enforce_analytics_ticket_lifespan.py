#!/usr/bin/env python3
"""
Ticket Lifespan Analytics Script

This script calculates the average lifespan (in business days) for closed tickets
grouped by ticket type. It creates and maintains two tables:

1. Ticket_Lifespan_Detail - Individual closed ticket records with business days calculation
2. Ticket_Lifespan_Summary - Aggregated statistics by ticket type

Business day calculation excludes weekends and company holidays from the Company_Holidays table.

Usage:
  python Enforce_analytics_ticket_lifespan.py --sync              # Incremental sync (default)
  python Enforce_analytics_ticket_lifespan.py --full-refresh      # Recalculate all tickets
  python Enforce_analytics_ticket_lifespan.py --days 90           # Custom lookback period
"""

import mysql.connector
import pandas as pd
from datetime import datetime, timedelta
import os
import time
import argparse
import numpy as np

# Configuration
LOG_FILE = 'logs/ticket_lifespan_sync.log'

# Ticket types to track
TRACKED_TICKET_TYPES = [
    'Integrations',
    'WFM',
    'Payroll',
    'Data',
    'Benefits',
    'Talent',
    'Core HR',
    'Reporting',
    'General Ledger'
]

# Statuses that indicate a ticket is closed
CLOSED_STATUSES = ['Closed', 'Resolved', 'Completed']

# Database connection settings
DB_CONFIG = {
    'host': 'YOUR_DB_HOST',
    'database': 'Enforce_Analytics',
    'user': 'YOUR_DB_USER',
    'password': 'YOUR_DB_PASSWORD',
    'buffered': True,
    'ssl_disabled': False,
    'connection_timeout': 60,
    'autocommit': False  # We want to control transactions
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

def create_tables(connection):
    """Create the ticket lifespan tables if they don't exist"""
    cursor = connection.cursor()

    # Create detail table
    detail_table_sql = """
    CREATE TABLE IF NOT EXISTS Ticket_Lifespan_Detail (
        Ticket_id VARCHAR(50) PRIMARY KEY,
        Type VARCHAR(100),
        Subject TEXT,
        Created_at DATETIME,
        Closed_at DATETIME,
        Business_Days_To_Close INT,
        Calendar_Days_To_Close INT,
        Status VARCHAR(50),
        Agent VARCHAR(100),
        Company VARCHAR(255),
        Last_Updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_type (Type),
        INDEX idx_created (Created_at),
        INDEX idx_closed (Closed_at),
        INDEX idx_status (Status)
    )
    """

    # Create summary table
    summary_table_sql = """
    CREATE TABLE IF NOT EXISTS Ticket_Lifespan_Summary (
        Type VARCHAR(100) PRIMARY KEY,
        Total_Closed_Tickets INT,
        Average_Business_Days DECIMAL(10,2),
        Median_Business_Days DECIMAL(10,2),
        Min_Business_Days INT,
        Max_Business_Days INT,
        Percentile_25 DECIMAL(10,2),
        Percentile_75 DECIMAL(10,2),
        Percentile_90 DECIMAL(10,2),
        Std_Dev_Business_Days DECIMAL(10,2),
        Average_Calendar_Days DECIMAL(10,2),
        Last_Updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    )
    """

    try:
        log_message("Creating/verifying Ticket_Lifespan_Detail table...")
        cursor.execute(detail_table_sql)

        log_message("Creating/verifying Ticket_Lifespan_Summary table...")
        cursor.execute(summary_table_sql)

        connection.commit()
        log_message("Tables created/verified successfully")
        return True

    except mysql.connector.Error as e:
        log_message(f"Error creating tables: {e}")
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

        # Convert to list of datetime dates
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

def calculate_business_days(start_date, end_date, holidays):
    """
    Calculate the number of business days between two dates,
    excluding weekends and company holidays.

    Args:
        start_date: datetime object for start
        end_date: datetime object for end
        holidays: list of datetime.date objects representing holidays

    Returns:
        int: number of business days
    """
    if not start_date or not end_date:
        return None

    # Convert to date objects if they're datetime
    if isinstance(start_date, datetime):
        start_date = start_date.date()
    if isinstance(end_date, datetime):
        end_date = end_date.date()

    # If end is before start, return 0
    if end_date < start_date:
        return 0

    # Same day closure
    if end_date == start_date:
        # If it's a weekend or holiday, count as 0, otherwise 1
        if end_date.weekday() >= 5 or end_date in holidays:
            return 0
        return 1

    # Use numpy's busday_count for weekends
    try:
        # numpy.busday_count excludes weekends automatically
        # We need to also exclude holidays
        bdays = np.busday_count(start_date, end_date, holidays=holidays)
        return int(bdays)
    except Exception as e:
        log_message(f"Error calculating business days: {e}", print_to_console=False)
        # Fallback to simple calculation
        days = 0
        current = start_date
        while current < end_date:
            if current.weekday() < 5 and current not in holidays:  # Monday=0, Sunday=6
                days += 1
            current += timedelta(days=1)
        return days

def fetch_closed_tickets(connection, full_refresh=False, days_back=None):
    """
    Fetch closed tickets from All_tickets table

    Args:
        connection: MySQL connection
        full_refresh: If True, fetch all closed tickets. If False, only recent updates
        days_back: Number of days to look back (default: 30 for incremental, all time for full)

    Returns:
        DataFrame with closed ticket data
    """
    cursor = connection.cursor(dictionary=True)

    try:
        # Build WHERE clause with status and type filtering
        # ONLY include tickets created on or after January 1, 2025
        where_clause = """WHERE Status IN ('Closed', 'Resolved', 'Completed')
        AND Type IN ('Integrations', 'WFM', 'Payroll', 'Data', 'Benefits',
                     'Talent', 'Core HR', 'Reporting', 'General Ledger')
        AND Created_at >= '2025-01-01'"""

        if not full_refresh:
            if days_back is None:
                days_back = 30  # Default incremental lookback

            cutoff_date = (datetime.now() - timedelta(days=days_back)).strftime('%Y-%m-%d')
            where_clause += f" AND Updated_at >= '{cutoff_date}'"
            log_message(f"Fetching tickets closed or updated since {cutoff_date} (created >= 2025-01-01)...")
        else:
            log_message("Fetching all closed tickets created >= 2025-01-01 (full refresh)...")

        query = f"""
        SELECT
            Ticket_id,
            Type,
            Subject,
            Created_at,
            Updated_at,
            Status,
            Agent,
            Company
        FROM All_tickets
        {where_clause}
        ORDER BY Updated_at DESC
        """

        cursor.execute(query)
        tickets = cursor.fetchall()

        log_message(f"Fetched {len(tickets)} closed tickets (filtered to tracked types only)")

        # Convert to DataFrame
        df = pd.DataFrame(tickets)

        if len(df) == 0:
            log_message("No closed tickets found")
            return df

        # Convert date columns to datetime
        df['Created_at'] = pd.to_datetime(df['Created_at'], errors='coerce')
        df['Updated_at'] = pd.to_datetime(df['Updated_at'], errors='coerce')

        # Filter out tickets with missing dates
        initial_count = len(df)
        df = df.dropna(subset=['Created_at', 'Updated_at'])
        if len(df) < initial_count:
            log_message(f"Filtered out {initial_count - len(df)} tickets with missing dates")

        return df

    except mysql.connector.Error as e:
        log_message(f"Error fetching closed tickets: {e}")
        return pd.DataFrame()
    finally:
        cursor.close()

def process_ticket_lifespans(tickets_df, holidays):
    """
    Calculate business days for each ticket

    Args:
        tickets_df: DataFrame with ticket data
        holidays: list of holiday dates

    Returns:
        DataFrame with business_days_to_close calculated
    """
    if len(tickets_df) == 0:
        return tickets_df

    log_message(f"Calculating business days for {len(tickets_df)} tickets...")

    # Calculate calendar days
    tickets_df['Calendar_Days_To_Close'] = (
        tickets_df['Updated_at'] - tickets_df['Created_at']
    ).dt.days

    # Calculate business days for each ticket
    business_days = []
    for idx, row in tickets_df.iterrows():
        bdays = calculate_business_days(
            row['Created_at'],
            row['Updated_at'],
            holidays
        )
        business_days.append(bdays)

    tickets_df['Business_Days_To_Close'] = business_days

    # Filter out any None values
    tickets_df = tickets_df.dropna(subset=['Business_Days_To_Close'])

    log_message(f"Successfully calculated business days for {len(tickets_df)} tickets")

    return tickets_df

def update_detail_table(connection, tickets_df):
    """
    Update the Ticket_Lifespan_Detail table with ticket data
    Uses UPSERT (INSERT ... ON DUPLICATE KEY UPDATE)

    Args:
        connection: MySQL connection
        tickets_df: DataFrame with processed ticket data

    Returns:
        int: number of rows updated/inserted
    """
    if len(tickets_df) == 0:
        log_message("No tickets to update in detail table")
        return 0

    cursor = connection.cursor()

    # Prepare UPSERT query
    upsert_query = """
    INSERT INTO Ticket_Lifespan_Detail
        (Ticket_id, Type, Subject, Created_at, Closed_at, Business_Days_To_Close,
         Calendar_Days_To_Close, Status, Agent, Company)
    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
    ON DUPLICATE KEY UPDATE
        Type = VALUES(Type),
        Subject = VALUES(Subject),
        Created_at = VALUES(Created_at),
        Closed_at = VALUES(Closed_at),
        Business_Days_To_Close = VALUES(Business_Days_To_Close),
        Calendar_Days_To_Close = VALUES(Calendar_Days_To_Close),
        Status = VALUES(Status),
        Agent = VALUES(Agent),
        Company = VALUES(Company),
        Last_Updated = CURRENT_TIMESTAMP
    """

    try:
        # Prepare data for batch insert
        batch_data = []
        for idx, row in tickets_df.iterrows():
            ticket_data = (
                str(row['Ticket_id']),
                str(row['Type']) if pd.notna(row['Type']) else None,
                str(row['Subject']) if pd.notna(row['Subject']) else None,
                row['Created_at'],
                row['Updated_at'],  # Using Updated_at as Closed_at proxy
                int(row['Business_Days_To_Close']),
                int(row['Calendar_Days_To_Close']),
                str(row['Status']) if pd.notna(row['Status']) else None,
                str(row['Agent']) if pd.notna(row['Agent']) else None,
                str(row['Company']) if pd.notna(row['Company']) else None
            )
            batch_data.append(ticket_data)

        # Execute batch insert
        log_message(f"Updating {len(batch_data)} tickets in detail table...")
        cursor.executemany(upsert_query, batch_data)
        connection.commit()

        rows_affected = cursor.rowcount
        log_message(f"Successfully updated {rows_affected} rows in Ticket_Lifespan_Detail")

        return rows_affected

    except mysql.connector.Error as e:
        log_message(f"Error updating detail table: {e}")
        connection.rollback()
        return 0
    finally:
        cursor.close()

def calculate_summary_statistics(connection):
    """
    Calculate summary statistics from the detail table and update summary table

    Returns:
        int: number of ticket types processed
    """
    cursor = connection.cursor(dictionary=True)

    try:
        # Fetch all data from detail table grouped by type
        query = """
        SELECT
            Type,
            Business_Days_To_Close,
            Calendar_Days_To_Close
        FROM Ticket_Lifespan_Detail
        WHERE Type IS NOT NULL
        AND Business_Days_To_Close IS NOT NULL
        ORDER BY Type, Business_Days_To_Close
        """

        cursor.execute(query)
        detail_data = cursor.fetchall()

        if not detail_data:
            log_message("No data in detail table to summarize")
            return 0

        # Convert to DataFrame for easier aggregation
        df = pd.DataFrame(detail_data)

        log_message(f"Calculating summary statistics for {df['Type'].nunique()} ticket types...")

        # Group by Type and calculate statistics
        summary_data = []

        for ticket_type in df['Type'].unique():
            type_df = df[df['Type'] == ticket_type]

            bdays = type_df['Business_Days_To_Close']
            cdays = type_df['Calendar_Days_To_Close']

            # Handle NaN values - convert to None for NULL in database
            summary = {
                'Type': str(ticket_type) if pd.notna(ticket_type) else 'Unknown',
                'Total_Closed_Tickets': len(type_df),
                'Average_Business_Days': float(bdays.mean()) if pd.notna(bdays.mean()) else 0.0,
                'Median_Business_Days': float(bdays.median()) if pd.notna(bdays.median()) else 0.0,
                'Min_Business_Days': int(bdays.min()) if pd.notna(bdays.min()) else 0,
                'Max_Business_Days': int(bdays.max()) if pd.notna(bdays.max()) else 0,
                'Percentile_25': float(bdays.quantile(0.25)) if pd.notna(bdays.quantile(0.25)) else 0.0,
                'Percentile_75': float(bdays.quantile(0.75)) if pd.notna(bdays.quantile(0.75)) else 0.0,
                'Percentile_90': float(bdays.quantile(0.90)) if pd.notna(bdays.quantile(0.90)) else 0.0,
                'Std_Dev_Business_Days': float(bdays.std()) if pd.notna(bdays.std()) else 0.0,
                'Average_Calendar_Days': float(cdays.mean()) if pd.notna(cdays.mean()) else 0.0
            }

            summary_data.append(summary)

        # Update summary table
        upsert_query = """
        INSERT INTO Ticket_Lifespan_Summary
            (Type, Total_Closed_Tickets, Average_Business_Days, Median_Business_Days,
             Min_Business_Days, Max_Business_Days, Percentile_25, Percentile_75,
             Percentile_90, Std_Dev_Business_Days, Average_Calendar_Days)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        ON DUPLICATE KEY UPDATE
            Total_Closed_Tickets = VALUES(Total_Closed_Tickets),
            Average_Business_Days = VALUES(Average_Business_Days),
            Median_Business_Days = VALUES(Median_Business_Days),
            Min_Business_Days = VALUES(Min_Business_Days),
            Max_Business_Days = VALUES(Max_Business_Days),
            Percentile_25 = VALUES(Percentile_25),
            Percentile_75 = VALUES(Percentile_75),
            Percentile_90 = VALUES(Percentile_90),
            Std_Dev_Business_Days = VALUES(Std_Dev_Business_Days),
            Average_Calendar_Days = VALUES(Average_Calendar_Days),
            Last_Updated = CURRENT_TIMESTAMP
        """

        cursor_update = connection.cursor()

        batch_data = [
            (
                s['Type'], s['Total_Closed_Tickets'], s['Average_Business_Days'],
                s['Median_Business_Days'], s['Min_Business_Days'], s['Max_Business_Days'],
                s['Percentile_25'], s['Percentile_75'], s['Percentile_90'],
                s['Std_Dev_Business_Days'], s['Average_Calendar_Days']
            )
            for s in summary_data
        ]

        log_message(f"Updating summary table with {len(batch_data)} ticket types...")
        cursor_update.executemany(upsert_query, batch_data)
        connection.commit()

        log_message(f"Successfully updated {len(batch_data)} ticket types in summary table")

        # Log summary for console output
        log_message("\n" + "="*70)
        log_message("TICKET LIFESPAN SUMMARY BY TYPE")
        log_message("="*70)
        for s in sorted(summary_data, key=lambda x: x['Average_Business_Days'], reverse=True):
            log_message(
                f"{s['Type']:20s} | Tickets: {s['Total_Closed_Tickets']:5d} | "
                f"Avg: {s['Average_Business_Days']:6.1f} days | "
                f"Median: {s['Median_Business_Days']:6.1f} days | "
                f"Range: {s['Min_Business_Days']}-{s['Max_Business_Days']} days"
            )
        log_message("="*70 + "\n")

        cursor_update.close()
        return len(batch_data)

    except mysql.connector.Error as e:
        log_message(f"Error calculating summary statistics: {e}")
        connection.rollback()
        return 0
    finally:
        cursor.close()

def main():
    """Main execution function"""
    parser = argparse.ArgumentParser(description='Ticket Lifespan Analytics')
    parser.add_argument('--sync', action='store_true', help='Run incremental sync (default)')
    parser.add_argument('--full-refresh', action='store_true', help='Recalculate all closed tickets')
    parser.add_argument('--days', type=int, help='Number of days to look back (default: 30 for incremental)')

    args = parser.parse_args()

    # Default to sync mode if no arguments provided
    if not args.sync and not args.full_refresh:
        args.sync = True

    log_message("="*70)
    log_message("TICKET LIFESPAN ANALYTICS - Starting")
    log_message("="*70)

    start_time = time.time()

    # Connect to database
    connection = connect_to_database()
    if not connection:
        log_message("Failed to connect to database. Exiting.")
        return 1

    try:
        # Create tables if needed
        if not create_tables(connection):
            log_message("Failed to create/verify tables. Exiting.")
            return 1

        # Fetch company holidays
        holidays = fetch_company_holidays(connection)

        # Fetch closed tickets
        tickets_df = fetch_closed_tickets(
            connection,
            full_refresh=args.full_refresh,
            days_back=args.days
        )

        if len(tickets_df) == 0:
            log_message("No tickets to process. Exiting.")
            return 0

        # Calculate business days
        tickets_df = process_ticket_lifespans(tickets_df, holidays)

        if len(tickets_df) == 0:
            log_message("No valid tickets after processing. Exiting.")
            return 0

        # Update detail table
        rows_updated = update_detail_table(connection, tickets_df)

        if rows_updated > 0:
            # Calculate and update summary statistics
            types_processed = calculate_summary_statistics(connection)
            log_message(f"Summary statistics calculated for {types_processed} ticket types")

        # Log completion
        elapsed_time = time.time() - start_time
        log_message("="*70)
        log_message(f"TICKET LIFESPAN ANALYTICS - Completed in {elapsed_time:.2f} seconds")
        log_message("="*70)

        return 0

    except Exception as e:
        log_message(f"Unexpected error: {e}")
        return 1

    finally:
        if connection and connection.is_connected():
            connection.close()
            log_message("Database connection closed")

if __name__ == "__main__":
    exit(main())

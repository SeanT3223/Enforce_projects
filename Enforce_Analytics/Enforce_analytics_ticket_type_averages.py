#!/usr/bin/env python3
"""
Ticket Type Averages Sync Script

This script calculates the average hours per ticket type from closed tickets
and maintains the Ticket_Type_Averages table in Enforce_Analytics.

Data Source:
- All_tickets: Get closed tickets with their Type (domain)
- Mavenlink_Time_Entries: Get hours billed to each ticket (via ticket_id)

Calculation Logic:
- For each ticket type (domain), find all closed tickets from Jan 1, 2025 forward
- Sum the hours billed to those tickets from Mavenlink_Time_Entries
- Calculate average = total_hours / ticket_count

This data is used by the Capacity Planning dashboard for contract-based hour allocation:
- Allocated Hours = Avg Hours per Type × Open Ticket Count per Type

Usage:
    python Enforce_analytics_ticket_type_averages.py --sync     # Update averages (default)
    python Enforce_analytics_ticket_type_averages.py --preview  # Preview calculation only
"""

import mysql.connector
import argparse
from datetime import datetime, date
from decimal import Decimal
import statistics
import os
import time

# Configuration
LOG_FILE = 'logs/ticket_type_averages_sync.log'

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

# Data collection start date - only use tickets closed from this date forward
DATA_START_DATE = '2025-01-01'

# Closed ticket statuses
CLOSED_STATUSES = ['Closed', 'Complete', 'Resolved']

# Domain normalization mapping (matches capacity controller logic)
DOMAIN_NORMALIZATION = {
    'Carrier Feeds': 'Integrations',
    'Integration': 'Integrations',
    'GL': 'General Ledger',
    'General': 'Core HR',
    'PM': 'Project Management',
}


def log_message(message, print_to_console=True):
    """Log a message to file and optionally print to console"""
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    log_entry = f"{timestamp} - {message}"

    os.makedirs('logs', exist_ok=True)
    with open(LOG_FILE, 'a', encoding='utf-8') as log_file:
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


def normalize_domain(domain):
    """Normalize domain name to match capacity controller logic"""
    if not domain:
        return None
    return DOMAIN_NORMALIZATION.get(domain, domain)


def create_tables(connection):
    """Create the Ticket_Type_Averages tables if they don't exist"""
    cursor = connection.cursor()

    # Create main averages table
    main_table_sql = """
    CREATE TABLE IF NOT EXISTS Ticket_Type_Averages (
        id INT AUTO_INCREMENT PRIMARY KEY,
        ticket_type VARCHAR(100) NOT NULL UNIQUE,
        avg_hours_per_ticket DECIMAL(10, 2) NOT NULL DEFAULT 0,
        total_hours_billed DECIMAL(12, 2) NOT NULL DEFAULT 0,
        closed_ticket_count INT NOT NULL DEFAULT 0,
        min_hours DECIMAL(10, 2) DEFAULT 0,
        max_hours DECIMAL(10, 2) DEFAULT 0,
        median_hours DECIMAL(10, 2) DEFAULT 0,
        stddev_hours DECIMAL(10, 2) DEFAULT 0,
        data_start_date DATE NOT NULL,
        data_end_date DATE NOT NULL,
        last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        notes TEXT,
        INDEX idx_ticket_type (ticket_type),
        INDEX idx_last_updated (last_updated)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """

    # Create history table
    history_table_sql = """
    CREATE TABLE IF NOT EXISTS Ticket_Type_Averages_History (
        id INT AUTO_INCREMENT PRIMARY KEY,
        ticket_type VARCHAR(100) NOT NULL,
        avg_hours_per_ticket DECIMAL(10, 2) NOT NULL,
        total_hours_billed DECIMAL(12, 2) NOT NULL,
        closed_ticket_count INT NOT NULL,
        snapshot_date DATE NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_ticket_type_date (ticket_type, snapshot_date),
        INDEX idx_snapshot_date (snapshot_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    """

    try:
        cursor.execute(main_table_sql)
        cursor.execute(history_table_sql)
        connection.commit()
        log_message("Tables created/verified successfully")
    except mysql.connector.Error as e:
        log_message(f"Error creating tables: {e}")
        raise
    finally:
        cursor.close()


def get_closed_tickets_with_hours(connection):
    """
    Get all closed tickets from Jan 2025 forward with their billed hours.

    For closed tickets, we calculate actual hours as:
    Hours Estimate - Hours_remaining = Actual Hours Billed

    If Hours_remaining is 0 or null for a closed ticket, we assume all estimated hours were used.
    """
    cursor = connection.cursor(dictionary=True)

    # Build status placeholders
    status_placeholders = ', '.join(['%s'] * len(CLOSED_STATUSES))

    # Query to get closed tickets with their actual hours billed
    # For closed tickets: actual_hours = Hours Estimate - Hours_remaining
    # Note: All_tickets uses Updated_at (which stores closed_at date for closed tickets)
    query = f"""
        SELECT
            Ticket_id,
            Type as ticket_type,
            Status,
            Updated_at as closed_date,
            `Hours Estimate` as hours_estimate,
            Hours_remaining,
            CASE
                WHEN `Hours Estimate` IS NOT NULL AND `Hours Estimate` != '' THEN
                    CAST(`Hours Estimate` AS DECIMAL(10,2)) - COALESCE(CAST(Hours_remaining AS DECIMAL(10,2)), 0)
                ELSE 0
            END as hours_billed
        FROM All_tickets
        WHERE Status IN ({status_placeholders})
          AND Type IS NOT NULL
          AND Type != ''
          AND Updated_at >= %s
        ORDER BY Type, Ticket_id
    """

    params = list(CLOSED_STATUSES) + [DATA_START_DATE]
    cursor.execute(query, params)
    tickets = cursor.fetchall()
    cursor.close()

    log_message(f"Found {len(tickets)} closed tickets from {DATA_START_DATE} forward")
    return tickets


def calculate_averages_by_type(tickets):
    """
    Calculate average hours per ticket type from the ticket data.
    """
    # Group tickets by type
    type_data = {}

    for ticket in tickets:
        raw_type = ticket['ticket_type']
        normalized_type = normalize_domain(raw_type)

        if not normalized_type:
            continue

        if normalized_type not in type_data:
            type_data[normalized_type] = {
                'tickets': [],
                'hours_list': [],
                'total_hours': Decimal('0'),
                'ticket_count': 0
            }

        hours = Decimal(str(ticket['hours_billed'])) if ticket['hours_billed'] else Decimal('0')

        type_data[normalized_type]['tickets'].append(ticket)
        type_data[normalized_type]['hours_list'].append(float(hours))
        type_data[normalized_type]['total_hours'] += hours
        type_data[normalized_type]['ticket_count'] += 1

    # Calculate statistics for each type
    results = {}

    for ticket_type, data in type_data.items():
        hours_list = data['hours_list']
        ticket_count = data['ticket_count']
        total_hours = data['total_hours']

        # Filter out zero-hour tickets for some stats
        nonzero_hours = [h for h in hours_list if h > 0]

        # Calculate average (include all tickets)
        avg_hours = float(total_hours) / ticket_count if ticket_count > 0 else 0

        # Calculate other statistics
        min_hours = min(hours_list) if hours_list else 0
        max_hours = max(hours_list) if hours_list else 0
        median_hours = statistics.median(hours_list) if hours_list else 0
        stddev_hours = statistics.stdev(hours_list) if len(hours_list) >= 2 else 0

        results[ticket_type] = {
            'avg_hours_per_ticket': round(avg_hours, 2),
            'total_hours_billed': round(float(total_hours), 2),
            'closed_ticket_count': ticket_count,
            'min_hours': round(min_hours, 2),
            'max_hours': round(max_hours, 2),
            'median_hours': round(median_hours, 2),
            'stddev_hours': round(stddev_hours, 2),
            'tickets_with_hours': len(nonzero_hours),
            'tickets_without_hours': ticket_count - len(nonzero_hours)
        }

        log_message(f"  {ticket_type}: {ticket_count} tickets, "
                   f"avg={avg_hours:.2f}h, total={float(total_hours):.2f}h, "
                   f"median={median_hours:.2f}h")

    return results


def update_database(connection, averages, apply_changes=True):
    """
    Update the Ticket_Type_Averages table with calculated values.
    """
    if not apply_changes:
        log_message("\n*** PREVIEW MODE - No changes will be applied ***")
        log_message("\nCalculated averages:")
        for ticket_type, stats in sorted(averages.items()):
            log_message(f"  {ticket_type}:")
            log_message(f"    Average hours: {stats['avg_hours_per_ticket']:.2f}h")
            log_message(f"    Total hours billed: {stats['total_hours_billed']:.2f}h")
            log_message(f"    Closed ticket count: {stats['closed_ticket_count']}")
            log_message(f"    Min/Max: {stats['min_hours']:.2f}h / {stats['max_hours']:.2f}h")
        return

    cursor = connection.cursor()
    today = date.today()
    data_end_date = today.strftime('%Y-%m-%d')

    try:
        # Clear existing data
        cursor.execute("DELETE FROM Ticket_Type_Averages")
        log_message(f"Cleared existing Ticket_Type_Averages data")

        # Insert new averages
        insert_query = """
            INSERT INTO Ticket_Type_Averages
            (ticket_type, avg_hours_per_ticket, total_hours_billed, closed_ticket_count,
             min_hours, max_hours, median_hours, stddev_hours, data_start_date, data_end_date, notes)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """

        history_query = """
            INSERT INTO Ticket_Type_Averages_History
            (ticket_type, avg_hours_per_ticket, total_hours_billed, closed_ticket_count, snapshot_date)
            VALUES (%s, %s, %s, %s, %s)
        """

        for ticket_type, stats in sorted(averages.items()):
            notes = f"Tickets with hours: {stats['tickets_with_hours']}, without: {stats['tickets_without_hours']}"

            cursor.execute(insert_query, (
                ticket_type,
                stats['avg_hours_per_ticket'],
                stats['total_hours_billed'],
                stats['closed_ticket_count'],
                stats['min_hours'],
                stats['max_hours'],
                stats['median_hours'],
                stats['stddev_hours'],
                DATA_START_DATE,
                data_end_date,
                notes
            ))

            # Also insert into history table
            cursor.execute(history_query, (
                ticket_type,
                stats['avg_hours_per_ticket'],
                stats['total_hours_billed'],
                stats['closed_ticket_count'],
                today
            ))

            log_message(f"  Inserted: {ticket_type} - avg={stats['avg_hours_per_ticket']:.2f}h from {stats['closed_ticket_count']} tickets")

        connection.commit()
        log_message(f"\nUpdated {len(averages)} ticket types in Ticket_Type_Averages table")

    except mysql.connector.Error as e:
        connection.rollback()
        log_message(f"Error updating database: {e}")
        raise
    finally:
        cursor.close()


def main():
    parser = argparse.ArgumentParser(
        description="Calculate and sync average hours per ticket type from closed tickets"
    )
    parser.add_argument("--sync", action="store_true", default=True,
                       help="Update averages in database (default)")
    parser.add_argument("--preview", action="store_true",
                       help="Preview calculation without updating database")

    args = parser.parse_args()
    apply_changes = not args.preview

    log_message("=" * 60)
    log_message(f"Ticket Type Averages Sync - {datetime.now()}")
    log_message(f"Mode: {'SYNC' if apply_changes else 'PREVIEW'}")
    log_message(f"Data start date: {DATA_START_DATE}")
    log_message("=" * 60)

    connection = None
    try:
        # Connect to database
        connection = connect_to_database()
        if not connection:
            log_message("Failed to connect to database")
            return 1

        # Create tables if needed
        create_tables(connection)

        # Get closed tickets with hours
        log_message("\nFetching closed tickets with billed hours...")
        tickets = get_closed_tickets_with_hours(connection)

        if not tickets:
            log_message("No closed tickets found!")
            return 0

        # Calculate averages
        log_message("\nCalculating averages by ticket type...")
        averages = calculate_averages_by_type(tickets)

        if not averages:
            log_message("No averages calculated!")
            return 0

        log_message(f"\nCalculated averages for {len(averages)} ticket types")

        # Update database
        update_database(connection, averages, apply_changes=apply_changes)

        log_message("\n" + "=" * 60)
        log_message("Sync completed successfully")
        log_message("=" * 60)

        if not apply_changes:
            log_message("\n*** Run with --sync to save changes to database ***")

        return 0

    except Exception as e:
        log_message(f"Error: {e}")
        import traceback
        log_message(traceback.format_exc())
        return 1

    finally:
        if connection and connection.is_connected():
            connection.close()
            log_message("Database connection closed")


if __name__ == "__main__":
    exit(main())

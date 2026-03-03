#!/usr/bin/env python3
"""
Ticket Type Averages Sync Script

This script calculates the average hours per ticket type from closed tickets
and populates the Ticket_Type_Averages table in Enforce_Analytics.

Data Source:
- All_tickets: Get closed tickets with their Type (domain)
- Mavenlink_Time_Entries: Get hours billed to each ticket (via ticket_id)

Calculation Logic:
- For each ticket type (domain), find all closed tickets from Jan 1, 2025 forward
- Sum the hours billed to those tickets from Mavenlink_Time_Entries
- Calculate average = total_hours / ticket_count

Usage:
    python sync_ticket_type_averages.py                    # Preview calculation (dry run)
    python sync_ticket_type_averages.py --apply            # Apply to database
    python sync_ticket_type_averages.py --apply --verbose  # Apply with detailed logging
"""

import mysql.connector
import argparse
from datetime import datetime, date
from decimal import Decimal
import statistics

# Configuration - matches other sync scripts
DB_CONFIG = {
    "host": "YOUR_DB_HOST",
    "user": "YOUR_DB_USER",
    "password": "YOUR_DB_PASSWORD",
    "database": "Enforce_Analytics"
}

# Data collection start date - only use tickets closed from this date forward
DATA_START_DATE = "2025-01-01"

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

LOG_FILE = "logs/ticket_type_averages_sync.log"


def log_message(message, print_to_console=True):
    """Log a message to file and optionally print to console"""
    import os
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    log_entry = f"{timestamp} - {message}"

    os.makedirs("logs", exist_ok=True)
    with open(LOG_FILE, "a", encoding="utf-8") as f:
        f.write(log_entry + "\n")

    if print_to_console:
        print(message)


def normalize_domain(domain):
    """Normalize domain name to match capacity controller logic"""
    if not domain:
        return None
    return DOMAIN_NORMALIZATION.get(domain, domain)


def get_closed_tickets_with_hours(connection, verbose=False):
    """
    Get all closed tickets from Jan 2025 forward with their billed hours.

    Returns a list of dicts with:
    - ticket_id
    - ticket_type (domain)
    - closed_date
    - hours_billed (sum of time entries)
    """
    cursor = connection.cursor(dictionary=True)

    # Query to get closed tickets with their billed hours
    # Join All_tickets with Mavenlink_Time_Entries on ticket_id
    query = """
        SELECT
            at.Ticket_id,
            at.Type as ticket_type,
            at.Status,
            COALESCE(at.Resolved_at, at.Updated_at) as closed_date,
            COALESCE(SUM(mte.hours), 0) as hours_billed,
            COUNT(DISTINCT mte.id) as time_entry_count
        FROM All_tickets at
        LEFT JOIN Mavenlink_Time_Entries mte ON at.Ticket_id = mte.ticket_id
        WHERE at.Status IN (%s, %s, %s)
          AND at.Type IS NOT NULL
          AND at.Type != ''
          AND (at.Resolved_at >= %s OR at.Updated_at >= %s)
        GROUP BY at.Ticket_id, at.Type, at.Status, at.Resolved_at, at.Updated_at
        ORDER BY at.Type, at.Ticket_id
    """

    cursor.execute(query, (*CLOSED_STATUSES, DATA_START_DATE, DATA_START_DATE))
    tickets = cursor.fetchall()
    cursor.close()

    if verbose:
        log_message(f"Found {len(tickets)} closed tickets from {DATA_START_DATE} forward")

    return tickets


def calculate_averages_by_type(tickets, verbose=False):
    """
    Calculate average hours per ticket type from the ticket data.

    Returns a dict of ticket_type -> stats dict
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

        # Filter out zero-hour tickets for some stats (optional)
        nonzero_hours = [h for h in hours_list if h > 0]

        # Calculate average (include all tickets, even those with 0 hours)
        avg_hours = float(total_hours) / ticket_count if ticket_count > 0 else 0

        # Calculate other statistics
        min_hours = min(hours_list) if hours_list else 0
        max_hours = max(hours_list) if hours_list else 0

        # Median
        median_hours = statistics.median(hours_list) if hours_list else 0

        # Standard deviation (need at least 2 data points)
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

        if verbose:
            log_message(f"  {ticket_type}: {ticket_count} tickets, "
                       f"avg={avg_hours:.2f}h, total={float(total_hours):.2f}h, "
                       f"median={median_hours:.2f}h, min={min_hours:.2f}h, max={max_hours:.2f}h")

    return results


def update_database(connection, averages, apply_changes=False, verbose=False):
    """
    Update the Ticket_Type_Averages table with calculated values.
    """
    if not apply_changes:
        log_message("\n*** DRY RUN - No changes will be applied ***")
        log_message("\nCalculated averages:")
        for ticket_type, stats in sorted(averages.items()):
            log_message(f"  {ticket_type}:")
            log_message(f"    Average hours: {stats['avg_hours_per_ticket']:.2f}h")
            log_message(f"    Total hours billed: {stats['total_hours_billed']:.2f}h")
            log_message(f"    Closed ticket count: {stats['closed_ticket_count']}")
            log_message(f"    Min/Max: {stats['min_hours']:.2f}h / {stats['max_hours']:.2f}h")
            log_message(f"    Median: {stats['median_hours']:.2f}h")
            log_message(f"    Tickets with hours: {stats['tickets_with_hours']}, without: {stats['tickets_without_hours']}")
        return

    cursor = connection.cursor()
    today = date.today()
    data_end_date = today.strftime('%Y-%m-%d')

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

        if verbose:
            log_message(f"  Inserted: {ticket_type} - avg={stats['avg_hours_per_ticket']:.2f}h from {stats['closed_ticket_count']} tickets")

    connection.commit()
    cursor.close()

    log_message(f"\nUpdated {len(averages)} ticket types in Ticket_Type_Averages table")


def main():
    parser = argparse.ArgumentParser(
        description="Calculate and sync average hours per ticket type from closed tickets"
    )
    parser.add_argument("--apply", action="store_true",
                       help="Apply changes to database (default is dry run)")
    parser.add_argument("--verbose", "-v", action="store_true",
                       help="Show detailed output")

    args = parser.parse_args()

    log_message("=" * 60)
    log_message(f"Ticket Type Averages Sync - {datetime.now()}")
    log_message(f"Mode: {'APPLY CHANGES' if args.apply else 'DRY RUN'}")
    log_message(f"Data start date: {DATA_START_DATE}")
    log_message("=" * 60)

    try:
        # Connect to database
        connection = mysql.connector.connect(**DB_CONFIG)
        log_message("Connected to database")

        # Get closed tickets with hours
        log_message("\nFetching closed tickets with billed hours...")
        tickets = get_closed_tickets_with_hours(connection, verbose=args.verbose)

        if not tickets:
            log_message("No closed tickets found!")
            connection.close()
            return

        log_message(f"Found {len(tickets)} closed tickets with time entries")

        # Calculate averages
        log_message("\nCalculating averages by ticket type...")
        averages = calculate_averages_by_type(tickets, verbose=args.verbose)

        if not averages:
            log_message("No averages calculated!")
            connection.close()
            return

        log_message(f"Calculated averages for {len(averages)} ticket types")

        # Update database
        update_database(connection, averages, apply_changes=args.apply, verbose=args.verbose)

        connection.close()

        log_message("\n" + "=" * 60)
        log_message("Sync completed successfully")
        log_message("=" * 60)

        if not args.apply:
            log_message("\n*** Run with --apply to save changes to database ***")

    except mysql.connector.Error as e:
        log_message(f"Database error: {e}")
        raise
    except Exception as e:
        log_message(f"Error: {e}")
        raise


if __name__ == "__main__":
    main()

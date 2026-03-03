#!/usr/bin/env python3
"""
Consultant Activity Analytics - Roster Management Script

This script:
1. Maintains the Consultant_Activity table as an active roster
2. Only includes consultants with 60-day time entries
3. Determines PRIMARY domain based on CURRENT OPEN WORK
4. Enforces exclusions (leadership, management, inactive)

Data Sources (CURRENT OPEN WORK ONLY):
- Mavenlink Tasks: Status NOT IN ('completed', 'archived') with Domain field populated
- Freshdesk Tickets: Status NOT IN ('Closed', 'Resolved', 'Completed', 'Canceled') with Type field populated
- Consultants with no open work items default to "General" domain

Usage:
  python Enforce_analytics_consultant_activity.py --refresh
  python Enforce_analytics_consultant_activity.py --force-refresh
"""

import mysql.connector
import pandas as pd
from datetime import datetime, timedelta
import os
import time
from tqdm import tqdm
import argparse

# Configuration
LOG_FILE = 'logs/consultant_activity_sync.log'

# Original exclusion list - these consultants should NEVER be in the active roster
EXCLUDED_CONSULTANTS = {
    'Leadership': [],
    'Management': ['Michael McKay', 'Taylor Denton', 'John Laverde'],
    'Inactive': []
}

# Name variations mapping - maps alternate names to the canonical name in time entries
NAME_VARIATIONS = {
    'Christopher King': ['Chris King', 'Christopher King'],
    'Samuel Taylor': ['Sam Taylor', 'Samuel Taylor'],
    # Add more variations as discovered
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
    for attempt in range(3):  # Try 3 times
        try:
            connection = mysql.connector.connect(
                host='YOUR_DB_HOST',
                database='Enforce_Analytics',
                user='YOUR_DB_USER',
                password='YOUR_DB_PASSWORD',
                buffered=True,
                ssl_disabled=False,
                connection_timeout=60,
                autocommit=True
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

def create_consultant_activity_table(connection):
    """Create the Consultant_Activity table if it doesn't exist"""
    cursor = connection.cursor()

    # Check if table exists
    cursor.execute("""
    SELECT COUNT(*)
    FROM information_schema.tables
    WHERE table_schema = 'Enforce_Analytics'
    AND table_name = 'Consultant_Activity'
    """)

    if cursor.fetchone()[0] == 0:
        log_message("Consultant_Activity table doesn't exist. Creating it now...")
        cursor.execute("""
        CREATE TABLE Consultant_Activity (
            consultant_id VARCHAR(50) PRIMARY KEY,
            consultant_name VARCHAR(255) NOT NULL,
            domain VARCHAR(50) NOT NULL DEFAULT '',
            is_active BOOLEAN NOT NULL DEFAULT FALSE,
            last_time_entry_date DATE,
            total_hours_last_60_days DECIMAL(10,2) DEFAULT 0,
            last_updated TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

            INDEX idx_domain (domain),
            INDEX idx_is_active (is_active),
            INDEX idx_last_time_entry (last_time_entry_date)
        )
        """)
        log_message("Consultant_Activity table created successfully")
    else:
        log_message("Consultant_Activity table already exists")

    cursor.close()

def get_name_variations(consultant_name):
    """Get all name variations for a consultant"""
    # Check if this name has variations defined
    for canonical_name, variations in NAME_VARIATIONS.items():
        if consultant_name in variations:
            return variations

    # If no variations defined, return just the original name
    return [consultant_name]

def determine_consultant_domain(cursor, consultant_name):
    """Determine consultant's primary domain based on current open work

    Returns: str - the primary domain name
    """
    try:
        domain_counts = {}
        name_variations = get_name_variations(consultant_name)

        # 1. Check Mavenlink_Tasks - use Domain field directly - ACTIVE TASKS ONLY
        for name_variant in name_variations:
            cursor.execute("""
                SELECT mt.Domain
                FROM Mavenlink_Tasks mt
                WHERE mt.Owner LIKE %s
                AND mt.Status NOT IN ('completed', 'archived')
            """, (f"%{name_variant}%",))

            for row in cursor.fetchall():
                domain = row[0]
                if domain and domain.strip():
                    domain = domain.strip()
                    domain_counts[domain] = domain_counts.get(domain, 0) + 1

        # 2. Check All_tickets - use Type field directly - OPEN TICKETS ONLY
        for name_variant in name_variations:
            cursor.execute("""
                SELECT at.Type
                FROM All_tickets at
                WHERE at.Agent LIKE %s
                AND at.Status NOT IN ('Closed', 'Resolved', 'Completed', 'Canceled')
            """, (f"%{name_variant}%",))

            for row in cursor.fetchall():
                ticket_type = row[0]
                if ticket_type and ticket_type.strip():
                    domain = ticket_type.strip()
                    domain_counts[domain] = domain_counts.get(domain, 0) + 1

        # Return the domain with the highest count
        if domain_counts:
            primary_domain = max(domain_counts, key=domain_counts.get)
            log_message(f"  {consultant_name}: {domain_counts} -> Primary: {primary_domain}", print_to_console=False)
            return primary_domain

        # If no domain data found, return General
        return "General"

    except Exception as e:
        log_message(f"Error determining domain for {consultant_name}: {e}")
        return "General"


def is_consultant_excluded(consultant_name):
    """Check if a consultant should be excluded from the active roster"""
    all_excluded = []
    for reason, names in EXCLUDED_CONSULTANTS.items():
        all_excluded.extend(names)
    return consultant_name in all_excluded

def get_exclusion_reason(consultant_name):
    """Get the exclusion reason for a consultant"""
    for reason, names in EXCLUDED_CONSULTANTS.items():
        if consultant_name in names:
            return reason
    return None

def sync_consultant_roster(connection, force_refresh=False):
    """Sync the consultant roster with 60-day active consultants, enforcing exclusions"""

    log_message("Starting consultant roster sync...")
    log_message(f"Force refresh: {force_refresh}")

    cursor = connection.cursor()

    # Get consultants with 60-day activity
    log_message("Getting consultants with 60-day time entries...")
    cursor.execute("""
        SELECT DISTINCT
            mte.user_name as consultant_name,
            MAX(mte.date_performed) as last_entry,
            SUM(mte.hours) as total_hours
        FROM Mavenlink_Time_Entries mte
        WHERE mte.user_name IS NOT NULL
            AND mte.user_name != ''
            AND mte.user_name NOT LIKE 'User %'
            AND mte.date_performed >= DATE_SUB(CURDATE(), INTERVAL 60 DAY)
        GROUP BY mte.user_name
        ORDER BY consultant_name
    """)

    active_consultants = cursor.fetchall()
    log_message(f"Found {len(active_consultants)} consultants with 60-day activity")

    # Filter out excluded consultants
    filtered_consultants = []
    excluded_found = []

    for consultant_name, last_entry, total_hours in active_consultants:
        name = consultant_name.strip()
        if is_consultant_excluded(name):
            reason = get_exclusion_reason(name)
            excluded_found.append((name, reason))
            log_message(f"  Excluded: {name} (Reason: {reason})")
        else:
            filtered_consultants.append((name, last_entry, total_hours))

    log_message(f"After exclusions: {len(filtered_consultants)} consultants remain")
    if excluded_found:
        log_message(f"Excluded {len(excluded_found)} consultants from roster")

    # Clear existing table if force refresh
    if force_refresh:
        log_message("Force refresh - clearing existing Consultant_Activity table...")
        cursor.execute("DELETE FROM Consultant_Activity")

    # Update roster
    log_message("Updating consultant roster...")

    updated = 0
    inserted = 0

    for consultant_name, last_entry, total_hours in tqdm(filtered_consultants, desc="Processing consultants"):
        # Determine primary domain
        primary_domain = determine_consultant_domain(cursor, consultant_name)

        consultant_id = f"{consultant_name.replace(' ', '_').lower()}_{primary_domain.lower()}"

        # Check if consultant already exists
        cursor.execute("""
            SELECT consultant_id FROM Consultant_Activity
            WHERE consultant_name = %s
        """, (consultant_name,))

        existing = cursor.fetchone()

        if existing:
            # Update existing
            cursor.execute("""
                UPDATE Consultant_Activity
                SET domain = %s,
                    is_active = TRUE,
                    last_time_entry_date = %s,
                    total_hours_last_60_days = %s,
                    last_updated = CURRENT_TIMESTAMP
                WHERE consultant_name = %s
            """, (primary_domain, last_entry, total_hours or 0, consultant_name))
            updated += 1
        else:
            # Insert new with auto-generated email
            # Email format: first_initial + last_name @ yourcompany.com
            name_parts = consultant_name.split()
            if len(name_parts) >= 2:
                email = f"{name_parts[0][0].lower()}{name_parts[-1].lower()}@yourcompany.com"
            else:
                email = None

            cursor.execute("""
                INSERT INTO Consultant_Activity
                (consultant_id, consultant_name, email, domain, is_active, last_time_entry_date, total_hours_last_60_days)
                VALUES (%s, %s, %s, %s, TRUE, %s, %s)
            """, (consultant_id, consultant_name, email, primary_domain, last_entry, total_hours or 0))
            inserted += 1

    # Deactivate consultants no longer in 60-day window
    active_names = [name for name, _, _ in filtered_consultants]
    if active_names:
        placeholders = ','.join(['%s'] * len(active_names))
        cursor.execute(f"""
            UPDATE Consultant_Activity
            SET is_active = FALSE, last_updated = CURRENT_TIMESTAMP
            WHERE consultant_name NOT IN ({placeholders})
            AND is_active = TRUE
        """, active_names)

        cursor.execute(f"""
            SELECT COUNT(*) FROM Consultant_Activity
            WHERE consultant_name NOT IN ({placeholders})
            AND is_active = FALSE
        """, active_names)
        deactivated = cursor.fetchone()[0]
    else:
        deactivated = 0

    # Remove any excluded consultants that might have snuck in
    all_excluded_names = []
    for names in EXCLUDED_CONSULTANTS.values():
        all_excluded_names.extend(names)

    if all_excluded_names:
        placeholders = ','.join(['%s'] * len(all_excluded_names))
        cursor.execute(f"""
            DELETE FROM Consultant_Activity
            WHERE consultant_name IN ({placeholders})
        """, all_excluded_names)
        removed_excluded = cursor.rowcount
        if removed_excluded > 0:
            log_message(f"Removed {removed_excluded} excluded consultants from roster")

    cursor.close()

    log_message("Consultant roster sync completed:")
    log_message(f"  - Inserted: {inserted} new consultants")
    log_message(f"  - Updated: {updated} existing consultants")
    log_message(f"  - Deactivated: {deactivated} consultants (no 60-day activity)")
    log_message(f"  - Excluded: {len(excluded_found)} consultants")

def generate_consultant_report(connection):
    """Generate consultant roster report"""
    cursor = connection.cursor()

    # Get roster summary
    cursor.execute("SELECT COUNT(*) FROM Consultant_Activity WHERE is_active = TRUE")
    total_active = cursor.fetchone()[0]

    cursor.execute("""
        SELECT domain, COUNT(*) as count
        FROM Consultant_Activity
        WHERE is_active = TRUE
        GROUP BY domain
        ORDER BY count DESC
    """)
    domain_breakdown = cursor.fetchall()

    # Get detailed roster
    cursor.execute("""
        SELECT consultant_name, domain, last_time_entry_date, total_hours_last_60_days
        FROM Consultant_Activity
        WHERE is_active = TRUE
        ORDER BY domain, consultant_name
    """)
    detailed_roster = cursor.fetchall()

    log_message("\n" + "="*60)
    log_message("CONSULTANT ROSTER REPORT")
    log_message("="*60)
    log_message(f"Total active consultants: {total_active}")
    log_message(f"Domains: {len(domain_breakdown)}")

    log_message(f"\nDomain breakdown:")
    for domain, count in domain_breakdown:
        log_message(f"  {domain}: {count} consultants")

    log_message(f"\nDetailed roster:")
    current_domain = None
    for consultant_name, domain, last_entry, hours in detailed_roster:
        if domain != current_domain:
            log_message(f"\n--- {domain} ---")
            current_domain = domain

        log_message(f"  {consultant_name} (last: {last_entry}, hours: {hours})")

    cursor.close()

def main():
    parser = argparse.ArgumentParser(description='Consultant Activity Analytics')
    parser.add_argument('--refresh', action='store_true', help='Refresh consultant roster')
    parser.add_argument('--force-refresh', action='store_true', help='Force complete refresh of roster')

    args = parser.parse_args()

    start_time = datetime.now()
    log_message("="*80)
    log_message(f"Starting consultant activity update at {start_time}")

    connection = connect_to_database()
    if not connection:
        log_message("Failed to connect to database. Exiting.")
        return 1

    try:
        # Create table if needed
        create_consultant_activity_table(connection)

        # Sync roster (default behavior or if refresh requested)
        if args.refresh or args.force_refresh or True:  # Always sync by default
            sync_consultant_roster(connection, force_refresh=args.force_refresh)

        # Generate report
        generate_consultant_report(connection)

        end_time = datetime.now()
        duration = (end_time - start_time).total_seconds()

        log_message(f"Consultant activity update completed successfully")
        log_message(f"Process completed in {duration:.2f} seconds")
        log_message("="*80)

        return 0

    except Exception as e:
        log_message(f"Error during consultant activity update: {e}")
        return 1

    finally:
        if connection and connection.is_connected():
            connection.close()
            log_message("Database connection closed")

if __name__ == '__main__':
    exit(main())
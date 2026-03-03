import requests
import mysql.connector
import time
import os
from datetime import datetime
from tqdm import tqdm

# Configuration
DOMAIN = "YOUR_FRESHDESK_DOMAIN.freshdesk.com"
API_KEY = "YOUR_FRESHDESK_API_KEY"
LOG_FILE = 'logs/deleted_tickets_check.log'

def log_message(message):
    """Log a message to file and console"""
    timestamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    log_entry = f"{timestamp} - {message}"

    # Ensure logs directory exists
    if not os.path.exists('logs'):
        os.makedirs('logs')

    with open(LOG_FILE, 'a') as log_file:
        log_file.write(log_entry + "\n")

    print(message)

def verify_ticket_exists(domain, api_key, ticket_id):
    """
    Verify if a ticket exists in Freshdesk by attempting to fetch it
    Returns True if exists, False if deleted (404)
    """
    try:
        url = f"https://{domain}/api/v2/tickets/{ticket_id}"
        response = requests.get(url, auth=(api_key, 'X'))

        if response.status_code == 404:
            return False  # Ticket deleted
        elif response.status_code == 200:
            return True  # Ticket exists
        else:
            # For other errors, assume ticket exists to be safe
            return True
    except Exception as e:
        log_message(f"Error verifying ticket {ticket_id}: {e}")
        return True  # Assume exists on error to be safe

def check_for_deleted_tickets(days_back=90):
    """
    Check for deleted tickets by verifying recently updated tickets
    Only checks tickets updated in the last X days to keep check times reasonable
    """
    log_message("=" * 80)
    log_message(f"Starting deleted tickets check (last {days_back} days)")

    try:
        # Connect to database
        connection = mysql.connector.connect(
            host='YOUR_DB_HOST',
            database='Enforce_Analytics',
            user='YOUR_DB_USER',
            password='YOUR_DB_PASSWORD',
            buffered=True
        )
        cursor = connection.cursor()

        # Get tickets updated in the last X days (more likely to be deleted recently)
        cursor.execute("""
            SELECT Ticket_id FROM All_tickets
            WHERE deleted_at IS NULL
            AND Updated_at >= DATE_SUB(NOW(), INTERVAL %s DAY)
        """, (days_back,))
        db_tickets = [str(row[0]) for row in cursor.fetchall()]

        if not db_tickets:
            log_message(f"No tickets updated in last {days_back} days to verify")
            connection.close()
            return 0

        log_message(f"Verifying {len(db_tickets)} recently updated tickets for deletions...")

        deleted_tickets = []

        # Check each ticket (with rate limiting)
        for ticket_id in tqdm(db_tickets, desc="Checking tickets", unit="ticket"):
            if not verify_ticket_exists(DOMAIN, API_KEY, ticket_id):
                deleted_tickets.append(ticket_id)
                log_message(f"Found deleted ticket: {ticket_id}")
            time.sleep(0.1)  # Rate limiting: 10 requests per second

        # Delete the tickets that no longer exist
        if deleted_tickets:
            log_message(f"Found {len(deleted_tickets)} deleted tickets, removing from database...")

            placeholders = ','.join(['%s'] * len(deleted_tickets))
            cursor.execute(f"""
                DELETE FROM All_tickets
                WHERE Ticket_id IN ({placeholders})
            """, deleted_tickets)

            connection.commit()
            log_message(f"Removed {cursor.rowcount} deleted tickets from database")

            # Log all deleted tickets
            log_message(f"Deleted ticket IDs: {', '.join(deleted_tickets)}")
        else:
            log_message("All tickets verified - no deletions found")

        cursor.close()
        connection.close()

        log_message(f"Check complete. Removed {len(deleted_tickets)} tickets")
        log_message("=" * 80)

        return len(deleted_tickets)

    except Exception as e:
        log_message(f"Error checking for deleted tickets: {e}")
        import traceback
        log_message(traceback.format_exc())
        return 0

if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description='Check for deleted Freshdesk tickets')
    parser.add_argument('--days', type=int, default=90,
                       help='Check tickets updated in the last X days (default: 90)')
    args = parser.parse_args()

    deleted_count = check_for_deleted_tickets(days_back=args.days)

    print(f"\n=== Summary ===")
    print(f"Removed {deleted_count} deleted tickets")

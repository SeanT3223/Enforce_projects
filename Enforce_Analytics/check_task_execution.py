"""
Check if scheduled tasks and database events ran successfully
Monitors the new 4x daily sync and calculation schedule
"""

import mysql.connector
from datetime import datetime, timedelta
import subprocess
import re

# Database configuration
DB_CONFIG = {
    'host': 'YOUR_DB_HOST',
    'database': 'Enforce_Analytics',
    'user': 'YOUR_DB_USER',
    'password': 'YOUR_DB_PASSWORD',
    'buffered': True
}

def check_database_events():
    """Check if database events ran on schedule"""
    print("\n" + "="*80)
    print("DATABASE EVENTS STATUS")
    print("="*80 + "\n")

    try:
        connection = mysql.connector.connect(**DB_CONFIG)
        cursor = connection.cursor()

        # Get all events and their last execution time
        cursor.execute("""
            SELECT
                EVENT_NAME,
                STATUS,
                LAST_EXECUTED,
                EVENT_COMMENT
            FROM information_schema.EVENTS
            WHERE EVENT_SCHEMA = 'Enforce_Analytics'
            ORDER BY EVENT_NAME
        """)

        events = cursor.fetchall()

        if not events:
            print("[WARNING] No events found in database!")
            return False

        print(f"Found {len(events)} scheduled events:\n")

        now = datetime.now()
        issues = []

        for event_name, status, last_executed, comment in events:
            status_icon = "[OK]" if status == "ENABLED" else "[!]"

            # Check if event should have run today
            if last_executed:
                time_since = now - last_executed
                hours_since = time_since.total_seconds() / 3600

                # Extract expected time from comment
                time_match = re.search(r'\((\d{1,2}):(\d{2})\s*(AM|PM)\)', comment)
                if time_match:
                    expected_hour = int(time_match.group(1))
                    expected_min = int(time_match.group(2))
                    am_pm = time_match.group(3)

                    if am_pm == "PM" and expected_hour != 12:
                        expected_hour += 12
                    elif am_pm == "AM" and expected_hour == 12:
                        expected_hour = 0

                    expected_time = now.replace(hour=expected_hour, minute=expected_min, second=0, microsecond=0)

                    # If event should have run today
                    if now.time() > expected_time.time():
                        # Check if it ran today
                        if last_executed.date() == now.date():
                            print(f"{status_icon} {event_name:40s} Last: {last_executed.strftime('%I:%M %p')}")
                        else:
                            print(f"[MISS] {event_name:40s} Expected today, last ran: {last_executed.strftime('%m/%d %I:%M %p')}")
                            issues.append(f"{event_name} did not run today")
                    else:
                        # Event scheduled for later today
                        print(f"{status_icon} {event_name:40s} Scheduled: {expected_time.strftime('%I:%M %p')} (not yet)")
                else:
                    print(f"{status_icon} {event_name:40s} Last: {last_executed.strftime('%m/%d %I:%M %p')}")
            else:
                print(f"[NEVER] {event_name:40s} Never executed")
                issues.append(f"{event_name} has never run")

        cursor.close()
        connection.close()

        if issues:
            print("\n[ISSUES FOUND]")
            for issue in issues:
                print(f"  - {issue}")
            return False
        else:
            print("\n[OK] All events are running on schedule!")
            return True

    except Exception as e:
        print(f"[ERROR] Could not check database events: {e}")
        return False

def check_windows_tasks():
    """Check if Windows scheduled tasks ran successfully"""
    print("\n" + "="*80)
    print("WINDOWS SCHEDULED TASKS STATUS")
    print("="*80 + "\n")

    try:
        # Get tasks from Dashboard Tasks folder
        result = subprocess.run(
            ['schtasks', '/query', '/fo', 'LIST', '/tn', '\\Dashboard Tasks\\*'],
            capture_output=True, text=True
        )

        if result.returncode != 0:
            print("[ERROR] Could not query scheduled tasks")
            return False

        output = result.stdout

        # Parse tasks
        tasks = {}
        current_task = None

        for line in output.split('\n'):
            line = line.strip()

            if line.startswith('TaskName:'):
                task_name = line.replace('TaskName:', '').strip()
                current_task = task_name.split('\\')[-1]
                tasks[current_task] = {}
            elif line.startswith('Last Run Time:') and current_task:
                last_run = line.replace('Last Run Time:', '').strip()
                tasks[current_task]['last_run'] = last_run
            elif line.startswith('Last Result:') and current_task:
                result_code = line.replace('Last Result:', '').strip()
                tasks[current_task]['result'] = result_code
            elif line.startswith('Status:') and current_task:
                status = line.replace('Status:', '').strip()
                tasks[current_task]['status'] = status

        # Check sync tasks specifically
        sync_tasks = [
            'Enforce Analytics - Morning Sync',
            'Enforce Analytics - Midday Sync',
            'Enforce Analytics - Afternoon Sync',
            'Enforce Analytics - End of Day Cleanup',
            'Enforce Analytics - Daily Correction Check'
        ]

        issues = []
        now = datetime.now()

        print("ENFORCE ANALYTICS SYNC TASKS:\n")

        for task_name in sync_tasks:
            if task_name in tasks:
                task = tasks[task_name]
                last_run = task.get('last_run', 'Never')
                result = task.get('result', 'Unknown')
                status = task.get('status', 'Unknown')

                # Check if result is success (0x0)
                if result == '0':
                    icon = "[OK]"
                elif result == '0x0':
                    icon = "[OK]"
                elif last_run == 'N/A' or last_run == 'Never':
                    icon = "[PENDING]"
                else:
                    icon = "[ERROR]"
                    issues.append(f"{task_name} - Last result: {result}")

                print(f"{icon} {task_name:45s} Last: {last_run:20s} Result: {result}")
            else:
                print(f"[MISSING] {task_name} - Task not found!")
                issues.append(f"{task_name} not found in Task Scheduler")

        print("\n\nALL DASHBOARD TASKS:\n")

        for task_name in sorted(tasks.keys()):
            if task_name not in sync_tasks:
                task = tasks[task_name]
                last_run = task.get('last_run', 'Never')
                result = task.get('result', 'Unknown')

                if result == '0' or result == '0x0':
                    icon = "[OK]"
                elif last_run == 'N/A' or last_run == 'Never':
                    icon = "[PENDING]"
                else:
                    icon = "[!]"

                print(f"{icon} {task_name:45s} Result: {result}")

        if issues:
            print("\n[ISSUES FOUND]")
            for issue in issues:
                print(f"  - {issue}")
            return False
        else:
            print("\n[OK] All tasks are running successfully!")
            return True

    except Exception as e:
        print(f"[ERROR] Could not check Windows tasks: {e}")
        import traceback
        traceback.print_exc()
        return False

def check_data_freshness():
    """Check if database has fresh data"""
    print("\n" + "="*80)
    print("DATA FRESHNESS CHECK")
    print("="*80 + "\n")

    try:
        connection = mysql.connector.connect(**DB_CONFIG)
        cursor = connection.cursor()

        checks = []

        # Check Mavenlink time entries
        cursor.execute("""
            SELECT MAX(date_performed) as latest_entry, COUNT(*) as total_entries
            FROM Mavenlink_Time_Entries
            WHERE date_performed >= DATE_SUB(CURDATE(), INTERVAL 7 DAY)
        """)
        result = cursor.fetchone()
        if result:
            latest_entry, total_entries = result
            if latest_entry:
                days_old = (datetime.now().date() - latest_entry).days
                icon = "[OK]" if days_old <= 1 else "[WARNING]"
                print(f"{icon} Mavenlink Time Entries: Latest entry from {latest_entry} ({days_old} days old)")
                print(f"     {total_entries} entries in last 7 days")
                checks.append(days_old <= 1)

        # Check Freshdesk tickets
        cursor.execute("""
            SELECT MAX(Updated_at) as latest_update, COUNT(*) as total_tickets
            FROM All_tickets
            WHERE Updated_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)
        """)
        result = cursor.fetchone()
        if result:
            latest_update, total_tickets = result
            if latest_update:
                # Handle both datetime and string types
                if isinstance(latest_update, str):
                    latest_update = datetime.strptime(latest_update, '%Y-%m-%d %H:%M:%S')
                hours_old = (datetime.now() - latest_update).total_seconds() / 3600
                icon = "[OK]" if hours_old <= 24 else "[WARNING]"
                print(f"{icon} Freshdesk Tickets: Latest update {latest_update.strftime('%m/%d %I:%M %p')} ({hours_old:.1f} hours ago)")
                print(f"     {total_tickets} tickets updated in last 7 days")
                checks.append(hours_old <= 24)

        # Check Ticket_Hours_All_Time last update
        cursor.execute("""
            SELECT MAX(last_updated) as last_calc
            FROM Ticket_Hours_All_Time
        """)
        result = cursor.fetchone()
        if result and result[0]:
            last_calc = result[0]
            hours_old = (datetime.now() - last_calc).total_seconds() / 3600
            icon = "[OK]" if hours_old <= 6 else "[WARNING]"
            print(f"{icon} Ticket Hours Calculation: Last run {last_calc.strftime('%m/%d %I:%M %p')} ({hours_old:.1f} hours ago)")
            checks.append(hours_old <= 6)

        cursor.close()
        connection.close()

        if all(checks):
            print("\n[OK] All data is fresh!")
            return True
        else:
            print("\n[WARNING] Some data may be stale")
            return False

    except Exception as e:
        print(f"[ERROR] Could not check data freshness: {e}")
        return False

def main():
    """Main monitoring function"""
    print("\n" + "="*80)
    print("ENFORCE ANALYTICS MONITORING REPORT")
    print(f"Generated: {datetime.now().strftime('%Y-%m-%d %I:%M:%S %p')}")
    print("="*80)

    # Run all checks
    db_events_ok = check_database_events()
    windows_tasks_ok = check_windows_tasks()
    data_fresh_ok = check_data_freshness()

    # Overall status
    print("\n" + "="*80)
    print("OVERALL STATUS")
    print("="*80 + "\n")

    print(f"Database Events:     {'[OK]' if db_events_ok else '[ISSUES]'}")
    print(f"Windows Tasks:       {'[OK]' if windows_tasks_ok else '[ISSUES]'}")
    print(f"Data Freshness:      {'[OK]' if data_fresh_ok else '[WARNING]'}")

    if db_events_ok and windows_tasks_ok and data_fresh_ok:
        print("\n[SUCCESS] All systems running perfectly!")
    else:
        print("\n[ATTENTION] Some issues detected - review details above")

    print("\n" + "="*80 + "\n")

if __name__ == "__main__":
    main()

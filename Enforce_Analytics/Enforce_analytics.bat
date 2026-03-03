@echo off
REM Enforce Analytics - Daily Sync Batch Script
REM This script runs all data synchronization tasks in the correct order

cd /d "%~dp0"

REM Step 1: Refresh consultant roster (establishes active consultants)
echo [Step 1/14] Refreshing consultant roster...
python Enforce_analytics_consultant_activity.py --force-refresh

REM Step 2-4: Refresh Mavenlink reference data (workspaces, users, stories)
echo [Step 2/14] Refreshing Mavenlink workspaces...
python Enforce_analytics_ML.py --refresh-workspaces

echo [Step 3/14] Refreshing Mavenlink users...
python Enforce_analytics_ML.py --refresh-users

echo [Step 4/14] Refreshing Mavenlink stories...
python Enforce_analytics_ML.py --refresh-stories

REM Step 5: Sync Mavenlink time entries (45 days default)
REM Note: Use --check-corrections flag weekly to catch old entry corrections
echo [Step 5/14] Syncing Mavenlink time entries...
python Enforce_analytics_ML.py --days 45 --upload

REM Step 6: Sync Freshdesk tickets (incremental)
REM Note: Deleted tickets are checked daily in Step 13
echo [Step 6/14] Syncing Freshdesk tickets (incremental)...
python Enforce_analytics_FD.py --upload

REM Step 7: Sync Mavenlink tasks (full refresh with reconciliation)
echo [Step 7/14] Syncing Mavenlink tasks...
python Enforce_analytics_ML_tasks.py --force-refresh --direct-upload

REM Step 8: Sync PTO calendar
echo [Step 8/14] Syncing PTO calendar...
python Enforce_analytics_pto_sync.py --sync --days 90 --forward 365

REM Step 9: Sync company holidays
echo [Step 9/14] Syncing company holidays...
python Enforce_analytics_holiday_sync.py --sync --days 90 --forward 365

REM Step 10: Calculate ticket lifespan analytics
echo [Step 10/14] Calculating ticket lifespan analytics...
python Enforce_analytics_ticket_lifespan.py --sync --days 30

REM Step 11: Update expected due dates for all tickets
echo [Step 11/14] Updating expected due dates...
python Enforce_analytics_expected_due_dates.py --recent

REM Step 12: Capture original metric values for new tickets and tasks
echo [Step 12/14] Capturing original values for tracking metric changes...
python Enforce_analytics_capture_originals.py

REM Step 13: Check for deleted Freshdesk tickets (last 90 days)
echo [Step 13/14] Checking for deleted Freshdesk tickets...
python check_deleted_tickets.py --days 90

REM Step 14: Calculate ticket type averages for capacity planning
echo [Step 14/14] Calculating ticket type averages for capacity planning...
python Enforce_analytics_ticket_type_averages.py --sync

echo.
echo ========================================
echo All sync tasks completed successfully!
echo ========================================
echo.
echo NOTE: Monthly maintenance tasks:
echo  - Run Freshdesk full sync: python Enforce_analytics_FD.py --all --upload
echo  - Run time entry correction check: python Enforce_analytics_ML.py --check-corrections --upload
echo.
exit /b 0

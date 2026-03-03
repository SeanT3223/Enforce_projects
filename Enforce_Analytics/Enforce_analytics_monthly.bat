@echo off
REM Enforce Analytics - Monthly Full Reconciliation Script
REM Run this script once per month to perform full data reconciliation

cd /d "%~dp0"

echo ========================================
echo MONTHLY FULL RECONCILIATION
echo ========================================
echo.
echo This script will:
echo  1. Perform full Freshdesk ticket sync with deletion reconciliation
echo  2. Check for time entry corrections beyond 45-day window
echo  3. Full refresh of all Mavenlink tasks with deletion reconciliation
echo  4. Full recalculation of ticket lifespan analytics (all closed tickets)
echo.
echo This may take 30-60 minutes to complete.
echo.

REM Step 1: Full Freshdesk sync with deletion reconciliation
echo.
echo [Monthly Step 1/4] Full Freshdesk ticket sync...
python Enforce_analytics_FD.py --all --upload

REM Step 2: Check for old time entry corrections (90 days)
echo.
echo [Monthly Step 2/4] Checking for time entry corrections...
python Enforce_analytics_ML.py --check-corrections --upload

REM Step 3: Full Mavenlink tasks refresh (already has reconciliation)
echo.
echo [Monthly Step 3/4] Full Mavenlink tasks refresh...
python Enforce_analytics_ML_tasks.py --force-refresh --include-archived --direct-upload

REM Step 4: Full recalculation of ticket lifespan analytics
echo.
echo [Monthly Step 4/4] Recalculating all ticket lifespan analytics...
python Enforce_analytics_ticket_lifespan.py --full-refresh

echo.
echo ========================================
echo Monthly reconciliation completed!
echo ========================================
echo.
echo Summary of what was checked:
echo  - All Freshdesk tickets synced and deleted tickets marked
echo  - Time entries checked for corrections up to 90 days old
echo  - All Mavenlink tasks synced (including archived) with deletion check
echo  - All ticket lifespan analytics recalculated from historical data
echo.
exit /b 0

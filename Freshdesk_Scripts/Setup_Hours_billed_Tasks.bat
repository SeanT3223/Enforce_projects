@echo off
REM Setup Hours_billed Scheduled Tasks
REM This script creates three scheduled tasks for syncing hours to Freshdesk
REM Tasks will be organized in the "Dashboard Tasks" folder in Windows Task Scheduler
REM Run this as Administrator

echo ======================================
echo Setting up Hours_billed Scheduled Tasks
echo ======================================
echo.

REM Delete the old single Hours_billed task if it exists
echo Removing old Hours_billed task (if exists)...
schtasks /Delete /TN "Hours_billed" /F >nul 2>&1

REM Delete old tasks if they exist (both root and in Dashboard Tasks folder)
schtasks /Delete /TN "Hours_billed - Morning Sync" /F >nul 2>&1
schtasks /Delete /TN "Hours_billed - Midday Sync" /F >nul 2>&1
schtasks /Delete /TN "Hours_billed - Afternoon Sync" /F >nul 2>&1
schtasks /Delete /TN "Dashboard Tasks\Hours_billed - Morning Sync" /F >nul 2>&1
schtasks /Delete /TN "Dashboard Tasks\Hours_billed - Midday Sync" /F >nul 2>&1
schtasks /Delete /TN "Dashboard Tasks\Hours_billed - Afternoon Sync" /F >nul 2>&1

echo.
echo Creating new scheduled tasks in Dashboard Tasks folder...
echo.

REM Create Morning Hours_billed task (6:30 AM Mon-Fri) in Dashboard Tasks folder
echo [1/3] Creating Morning Sync task (6:30 AM Mon-Fri)...
schtasks /Create /TN "Dashboard Tasks\Hours_billed - Morning Sync" /TR "C:\Users\YOUR_USERNAME\Desktop\Freshdesk_Scripts\Hours_billed_morning.bat" /SC WEEKLY /D MON,TUE,WED,THU,FRI /ST 06:30 /RL HIGHEST /F
if %errorlevel% equ 0 (
    echo     SUCCESS: Morning Sync task created in Dashboard Tasks folder
) else (
    echo     ERROR: Failed to create Morning Sync task
)

echo.

REM Create Midday Hours_billed task (1:00 PM Mon-Fri) in Dashboard Tasks folder
echo [2/3] Creating Midday Sync task (1:00 PM Mon-Fri)...
schtasks /Create /TN "Dashboard Tasks\Hours_billed - Midday Sync" /TR "C:\Users\YOUR_USERNAME\Desktop\Freshdesk_Scripts\Hours_billed_midday.bat" /SC WEEKLY /D MON,TUE,WED,THU,FRI /ST 13:00 /RL HIGHEST /F
if %errorlevel% equ 0 (
    echo     SUCCESS: Midday Sync task created in Dashboard Tasks folder
) else (
    echo     ERROR: Failed to create Midday Sync task
)

echo.

REM Create Afternoon Hours_billed task (5:00 PM Mon-Fri) in Dashboard Tasks folder
echo [3/3] Creating Afternoon Sync task (5:00 PM Mon-Fri)...
schtasks /Create /TN "Dashboard Tasks\Hours_billed - Afternoon Sync" /TR "C:\Users\YOUR_USERNAME\Desktop\Freshdesk_Scripts\Hours_billed_afternoon.bat" /SC WEEKLY /D MON,TUE,WED,THU,FRI /ST 17:00 /RL HIGHEST /F
if %errorlevel% equ 0 (
    echo     SUCCESS: Afternoon Sync task created in Dashboard Tasks folder
) else (
    echo     ERROR: Failed to create Afternoon Sync task
)

echo.
echo ======================================
echo Setup Complete!
echo ======================================
echo.
echo New Schedule (in Dashboard Tasks folder):
echo   - Dashboard Tasks\Hours_billed - Morning Sync: 6:30 AM Mon-Fri
echo   - Dashboard Tasks\Hours_billed - Midday Sync: 1:00 PM Mon-Fri
echo   - Dashboard Tasks\Hours_billed - Afternoon Sync: 5:00 PM Mon-Fri
echo.
echo These tasks sync actual hours to Freshdesk after database events complete.
echo.
echo Batch files location: C:\Users\YOUR_USERNAME\Desktop\Freshdesk_Scripts\
echo Task Scheduler location: Task Scheduler Library -^> Dashboard Tasks folder
echo.

pause

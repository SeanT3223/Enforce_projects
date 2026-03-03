@echo off
REM Hours_billed Afternoon Sync - Runs after Afternoon Database Events
REM Schedule: 5:00 PM Monday-Friday (after AfternoonHoursCumulativeCalculation at 4:54 PM)

cd /d "%~dp0"
cd /d "C:\Users\YOUR_USERNAME\Desktop\Freshdesk_Scripts"

echo.
echo ======================================
echo Hours_billed - Afternoon Sync
echo Started: %date% %time%
echo ======================================
echo.

python Hours_billed_setter.py --update-all

echo.
echo ======================================
echo Completed: %date% %time%
echo ======================================
echo.

exit /b 0

@echo off
REM Hours_billed Morning Sync - Runs after Morning Database Events
REM Schedule: 6:30 AM Monday-Friday (after MorningHoursCumulativeCalculation at 6:24 AM)

cd /d "%~dp0"
cd /d "C:\Users\YOUR_USERNAME\Desktop\Freshdesk_Scripts"

echo.
echo ======================================
echo Hours_billed - Morning Sync
echo Started: %date% %time%
echo ======================================
echo.

python Hours_billed_setter.py --update-all

echo.
echo ======================================
echo Completed: %date% %time%
echo ======================================
echo.

exit

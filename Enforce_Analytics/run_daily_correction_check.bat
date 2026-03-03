@echo off
REM Daily Mavenlink Correction Check
REM This script re-syncs time entries from the last 90 days to catch any corrections
REM Runs every weekday at 9:00 PM

cd /d "c:\Users\YOUR_USERNAME\Desktop\Enforce_Analytics"

echo ========================================
echo Daily Mavenlink Correction Check
echo Started at %date% %time%
echo ========================================

REM Run the Mavenlink sync with correction check enabled
REM --check-corrections: Checks for and syncs corrected entries from last 90 days
REM --direct-upload: Uploads directly to database without creating Excel file
python Enforce_analytics_ML.py --check-corrections --direct-upload

echo ========================================
echo Correction check completed at %date% %time%
echo ========================================

exit /b 0

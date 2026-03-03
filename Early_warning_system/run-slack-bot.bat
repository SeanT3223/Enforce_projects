@echo off
cd /d "%~dp0"
echo [%date% %time%] Starting Slack Bot...
cd /d "C:\Users\YOUR_USERNAME\Desktop\Early_warning_system"
if errorlevel 1 (
    echo [%date% %time%] ERROR: Failed to change directory
    exit /b 1
)

python project_warning_slack_bot.py
if errorlevel 1 (
    echo [%date% %time%] ERROR: Python script failed with error code %errorlevel%
    exit /b 1
)
echo [%date% %time%] Slack Bot completed successfully
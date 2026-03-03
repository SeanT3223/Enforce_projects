@echo off
cd /d "%~dp0"
echo Starting Lead Tracking Dashboard...

cd /d "C:\Users\YOUR_USERNAME\Desktop\Lead_tracking\WebApp"

echo Stopping any existing PM2 processes...
call pm2 stop lead-tracking-webapp >nul 2>&1
call pm2 delete lead-tracking-webapp >nul 2>&1

echo Starting application with PM2...
call pm2 start ecosystem.config.js
if %ERRORLEVEL% NEQ 0 (
    echo ERROR: PM2 failed to start lead-tracking-webapp
    exit /b 1
)
call pm2 save

echo Start up complete!
echo Access the app at: http://YOUR_APP_SERVER_HOST:5004

REM Exit with code 0 to indicate success to Task Scheduler
exit /b 0
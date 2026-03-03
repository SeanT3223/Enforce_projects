@echo off
cd /d "%~dp0\WebApp"
echo Starting Early Warning System WebApp...

echo Stopping any existing PM2 processes...
call pm2 stop early-warning-system >nul 2>&1
call pm2 delete early-warning-system >nul 2>&1

echo Starting application with PM2...
call pm2 start ecosystem.config.js
if %ERRORLEVEL% NEQ 0 (
    echo ERROR: PM2 failed to start early-warning-system
    exit /b 1
)
call pm2 save

echo Start up complete!
echo Access the app at: http://YOUR_APP_SERVER_HOST:5006

REM Exit with code 0 to indicate success to Task Scheduler
exit /b 0


@echo off
cd /d "%~dp0"
echo Starting Capacity Plan Dashboard...

REM Commented out to skip npm install on every run - uncomment if you need to reinstall dependencies
REM echo Installing dependencies...
REM call npm install

echo Stopping any existing PM2 processes...
call pm2 stop capacity-plan-dashboard >nul 2>&1
call pm2 delete capacity-plan-dashboard >nul 2>&1

echo Starting application with PM2...
call pm2 start ecosystem.config.js
if %ERRORLEVEL% NEQ 0 (
    echo ERROR: PM2 failed to start capacity-plan-dashboard
    exit /b 1
)
call pm2 save

echo Start up complete!
echo Access the app at: http://YOUR_APP_SERVER_HOST:5008

REM Exit with code 0 to indicate success to Task Scheduler
exit /b 0

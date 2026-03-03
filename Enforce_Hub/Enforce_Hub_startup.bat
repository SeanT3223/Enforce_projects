@echo off
cd /d "%~dp0"
echo Starting Enforce Hub Dashboard...

REM Commented out to skip npm install on every run - uncomment if you need to reinstall dependencies
REM echo Installing dependencies...
REM call npm install

echo Stopping any existing PM2 processes...
call pm2 stop enforce-hub >nul 2>&1
call pm2 delete enforce-hub >nul 2>&1

echo Starting application with PM2...
call pm2 start ecosystem.config.js
call pm2 save

echo Start up complete!
echo Access the app at: http://YOUR_APP_SERVER_HOST:5007
echo.
echo Use 'pm2 status' to check app status
echo Use 'pm2 logs enforce-hub' to view logs
echo Use 'pm2 stop enforce-hub' to stop the app

REM Exit with code 0 to indicate success to Task Scheduler
exit /b 0

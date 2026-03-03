@echo off
cd /d "%~dp0"
echo Starting OTD Project Creator...

echo Stopping any existing PM2 processes...
call pm2 stop OTD_Project_creator >nul 2>&1
call pm2 delete OTD_Project_creator >nul 2>&1

echo Starting application with PM2...
call pm2 start ecosystem.config.js
if %ERRORLEVEL% NEQ 0 (
    echo ERROR: PM2 failed to start OTD_Project_creator
    exit /b 1
)
call pm2 save

echo Start up complete!
echo Access the app at: http://localhost:5010

REM Exit with code 0 to indicate success to Task Scheduler
exit /b 0

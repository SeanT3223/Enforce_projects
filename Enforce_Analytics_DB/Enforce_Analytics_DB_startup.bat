@echo off
cd /d "%~dp0"
echo Starting Quarterly Performance Dashboard...

echo Stopping any existing PM2 processes...
call pm2 stop consultant-merit-dashboard >nul 2>&1
call pm2 delete consultant-merit-dashboard >nul 2>&1
call pm2 stop quarterly-performance-dashboard >nul 2>&1
call pm2 delete quarterly-performance-dashboard >nul 2>&1

echo Starting application with PM2...
call pm2 start ecosystem.config.js
if %ERRORLEVEL% NEQ 0 (
    echo ERROR: PM2 failed to start quarterly-performance-dashboard
    exit /b 1
)
call pm2 save

echo.
echo ========================================
echo Start up complete!
echo Access the dashboard at:
echo   http://localhost:5005
echo   http://YOUR_DB_HOST:5005
echo ========================================

REM Exit with code 0 to indicate success to Task Scheduler
exit /b 0

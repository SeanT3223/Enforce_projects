@echo off
REM PM2 Health Check - Ensures all dashboard apps are running
REM This script can be run on boot or periodically to verify app health

echo ============================================
echo PM2 Dashboard Health Check
echo %date% %time%
echo ============================================

REM Try to resurrect saved PM2 processes first
echo Attempting to resurrect saved PM2 processes...
call pm2 resurrect >nul 2>&1

REM Check if PM2 daemon is running
call pm2 ping >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo PM2 daemon not running, starting it...
    call pm2 resurrect
)

REM Get current status
echo.
echo Current PM2 Status:
call pm2 list

REM Check each critical app and start if not running
echo.
echo Verifying critical apps...

REM Capacity Plan Dashboard
call pm2 describe capacity-plan-dashboard >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo Starting capacity-plan-dashboard...
    cd /d "C:\Users\YOUR_USERNAME\Desktop\Capacity_plan"
    call pm2 start ecosystem.config.js
)

REM Lead Tracking
call pm2 describe lead-tracking-webapp >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo Starting lead-tracking-webapp...
    cd /d "C:\Users\YOUR_USERNAME\Desktop\Lead_tracking\WebApp"
    call pm2 start ecosystem.config.js
)

REM Opportunity Matrix
call pm2 describe opportunity-matrix-app >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo Starting opportunity-matrix-app...
    cd /d "C:\Users\YOUR_USERNAME\Desktop\Opportunity_Matrix_App"
    call pm2 start ecosystem.config.js
)

REM OTD Project Creator
call pm2 describe OTD_Project_creator >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo Starting OTD_Project_creator...
    cd /d "C:\Users\YOUR_USERNAME\Desktop\OTD_Project_creator"
    call pm2 start ecosystem.config.js
)

REM Project Organization DB
call pm2 describe project-organization-db >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo Starting project-organization-db...
    cd /d "C:\Users\YOUR_USERNAME\Desktop\Project_Organization_DB"
    call pm2 start server.js --name "project-organization-db"
)

REM Sponsor Meetings DB
call pm2 describe sponsor-meetings-db >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo Starting sponsor-meetings-db...
    cd /d "C:\Users\YOUR_USERNAME\Desktop\Sponsor_meetings_DB"
    call pm2 start server.js --name "sponsor-meetings-db"
)

REM Early Warning System
call pm2 describe early-warning-system >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo Starting early-warning-system...
    cd /d "C:\Users\YOUR_USERNAME\Desktop\Early_warning_system\WebApp"
    call pm2 start ecosystem.config.js
)

REM Enforce Hub
call pm2 describe enforce-hub >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo Starting enforce-hub...
    cd /d "C:\Users\YOUR_USERNAME\Desktop\Enforce_Hub"
    call pm2 start ecosystem.config.js
)

REM Quarterly Performance Dashboard
call pm2 describe quarterly-performance-dashboard >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo Starting quarterly-performance-dashboard...
    cd /d "C:\Users\YOUR_USERNAME\Desktop\Enforce_Analytics_DB"
    call pm2 start ecosystem.config.js
)

REM Client Hours Dashboard
call pm2 describe client-hours-dashboard >nul 2>&1
if %ERRORLEVEL% NEQ 0 (
    echo Starting client-hours-dashboard...
    cd /d "C:\Users\YOUR_USERNAME\Desktop\client_hours_dashboard"
    call pm2 start ecosystem.config.js
)

REM Save the current state
echo.
echo Saving PM2 process list...
call pm2 save

echo.
echo ============================================
echo Health check complete!
echo ============================================
call pm2 list

exit /b 0

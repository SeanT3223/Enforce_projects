@echo off
echo ===================================================
echo  Creating Scheduled Task for Opportunity Matrix
echo ===================================================
echo.

cd /d "%~dp0"

set TASK_NAME=Opportunity Matrix Generator Startup
set XML_PATH=%~dp0Opportunity_Matrix_Task.xml

echo Task Name: %TASK_NAME%
echo XML Path: %XML_PATH%
echo.

echo Checking for existing task...
schtasks /query /tn "%TASK_NAME%" >nul 2>&1
if %errorlevel% equ 0 (
    echo Task already exists. Deleting old task...
    schtasks /delete /tn "%TASK_NAME%" /f
    echo.
)

echo Creating new scheduled task...
schtasks /create /tn "%TASK_NAME%" /xml "%XML_PATH%" /ru "YOUR_USERNAME" /f

if %errorlevel% equ 0 (
    echo.
    echo ===================================================
    echo  SUCCESS! Scheduled task created successfully!
    echo ===================================================
    echo.
    echo Task Details:
    echo   Name: %TASK_NAME%
    echo   Schedule: Daily at 9:01 AM
    echo   Action: Start Opportunity Matrix Generator
    echo.
    echo You can view this task in Task Scheduler
    echo Or run it manually with:
    echo   schtasks /run /tn "%TASK_NAME%"
    echo.
) else (
    echo.
    echo ===================================================
    echo  ERROR: Failed to create scheduled task
    echo ===================================================
    echo.
    echo Make sure you're running this batch file as Administrator
    echo Right-click and select "Run as administrator"
    echo.
)

pause

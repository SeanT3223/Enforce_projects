@echo off
echo Creating Scheduled Task for Sponsor Meetings Dashboard...
echo.

schtasks /create /tn "Dashboard Tasks\Sponsor_meetings_DB_startup" /tr "C:\Users\YOUR_USERNAME\Desktop\Sponsor_meetings_DB\Sponsor_meetings_startup.bat" /sc weekly /d MON,TUE,WED,THU,FRI /st 08:00 /f /ru YOUR_USERNAME

if %ERRORLEVEL% EQU 0 (
    echo.
    echo SUCCESS: Scheduled task created successfully!
    echo Task Name: Dashboard Tasks\Sponsor_meetings_DB_startup
    echo Schedule: Monday-Friday at 8:00 AM
    echo Repeats: Every 4 hours for 12 hours
    echo.

    REM Add the repeat interval
    schtasks /change /tn "Dashboard Tasks\Sponsor_meetings_DB_startup" /ri 240 /du 12:00

    echo Task will start at 8:00 AM and repeat every 4 hours until 8:00 PM
    echo Dashboard will be available at: http://localhost:5002
) else (
    echo.
    echo ERROR: Failed to create scheduled task
    echo Please run this batch file as Administrator
)

echo.
pause

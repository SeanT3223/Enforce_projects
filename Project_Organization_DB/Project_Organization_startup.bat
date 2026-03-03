@echo off
REM Project Organization Dashboard Startup Script

echo Starting Project Organization Dashboard...

REM Change to the dashboard directory
cd /d "C:\Users\YOUR_USERNAME\Desktop\Project_Organization_DB"

echo Stopping any existing PM2 processes...
call pm2 stop project-organization-db >nul 2>&1
call pm2 delete project-organization-db >nul 2>&1

REM Start the Node.js server using PM2
call pm2 start server.js --name "project-organization-db"
call pm2 save

echo Project Organization Dashboard started successfully!
echo Access the dashboard at: http://localhost:5006

REM Exit with code 0 to indicate success to Task Scheduler
exit /b 0

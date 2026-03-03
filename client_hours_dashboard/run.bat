cd /d C:\Users\YOUR_USERNAME\Desktop\client_hours_dashboard
@echo off
echo Starting Client Hours Dashboard...

echo Starting application with PM2...
call pm2 stop client-hours-dashboard
call pm2 delete client-hours-dashboard
call pm2 start ecosystem.config.js
call pm2 save

echo Start up complete!

pause
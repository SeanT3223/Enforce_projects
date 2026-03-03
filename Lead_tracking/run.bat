cd /d "%~dp0\WebApp"
@echo off
echo Starting Lead Tracking Dashboard...

echo Starting application with PM2...
call pm2 stop lead-tracking-webapp
call pm2 delete lead-tracking-webapp
call pm2 start ecosystem.config.js
call pm2 save

echo Start up complete!
echo Access the app at: http://YOUR_APP_SERVER_HOST:5004

pause
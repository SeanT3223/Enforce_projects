# run.bat
@echo off
cd /d "%~dp0"
echo Starting OPT Dashboard...

echo Starting application with PM2...
call pm2 stop optimization-dashboard
call pm2 delete optimization-dashboard
call pm2 start ecosystem.config.js --name optimization-dashboard
call pm2 save

echo Start up complete!
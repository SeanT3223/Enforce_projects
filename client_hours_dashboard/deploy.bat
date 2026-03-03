cd /d "%~dp0"
# deploy.bat
@echo off
echo Building and deploying Client Hours Dashboard...

echo Installing server dependencies...
cd server
call npm install
cd ..

echo Installing client dependencies and building...
cd client
call npm install
call npm run build
cd ..

echo Starting application with PM2...
call pm2 stop client-hours-dashboard
call pm2 delete client-hours-dashboard
call pm2 start ecosystem.config.js
call pm2 save

echo Deployment complete!
@echo off
cd /d "%~dp0"
echo Building and deploying Optimization Dashboard...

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
call pm2 stop optimization-dashboard
call pm2 delete optimization-dashboard
call pm2 start ecosystem.config.js --name optimization-dashboard
call pm2 save

echo Deployment complete!
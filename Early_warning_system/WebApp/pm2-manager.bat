@echo off
REM =============================================================================
REM                 EARLY WARNING SYSTEM - PM2 MANAGER (ALL-IN-ONE)
REM =============================================================================
REM 
REM *** IMPORTANT: UPDATE THIS PATH TO YOUR WEBAPP DIRECTORY ***
REM Current path: %~dp0 (uses the directory where this batch file is located)
REM 
REM If you move this file, change the line below to point to your WebApp folder:
REM cd /d "C:\Your\New\Path\To\Early_warning_system\WebApp"
REM =============================================================================

echo 📁 Using WebApp directory: %~dp0
cd /d "%~dp0"

:MENU
echo.
echo ================================================================
echo                 EARLY WARNING SYSTEM - PM2 MANAGER
echo ================================================================
echo.
echo Choose an option:
echo.
echo   1. 🚀 START   - Start the Early Warning System
echo   2. 🛑 STOP    - Stop the server
echo   3. 🔄 RESTART - Restart the server
echo   4. 📊 STATUS  - Check server status and performance
echo   5. 📄 LOGS    - View real-time logs
echo   6. 🗑️  DELETE  - Remove from PM2 completely
echo   7. ❌ EXIT    - Close this manager
echo.
set /p choice="Enter your choice (1-7): "

if "%choice%"=="1" goto START
if "%choice%"=="2" goto STOP  
if "%choice%"=="3" goto RESTART
if "%choice%"=="4" goto STATUS
if "%choice%"=="5" goto LOGS
if "%choice%"=="6" goto DELETE
if "%choice%"=="7" goto EXIT
echo Invalid choice. Please try again.
goto MENU

:START
echo.
echo 🚀 Starting Early Warning System with PM2...
echo.

REM Check if PM2 is installed
pm2 --version >nul 2>&1
if errorlevel 1 (
    echo ❌ PM2 is not installed. Installing PM2...
    npm install -g pm2
    if errorlevel 1 (
        echo ❌ Failed to install PM2. Please install manually: npm install -g pm2
        pause
        goto MENU
    )
    echo ✅ PM2 installed successfully
    echo.
)

pm2 start ecosystem.config.js --env production

echo.
echo ⏳ Waiting for server to start...
timeout /t 2 /nobreak >nul

echo.
echo 📊 Application Status:
pm2 status

echo.
echo 🌐 Dashboard Links:
echo    ┌─ Local:    http://localhost:5003/
echo    ├─ Debug:    http://localhost:5003/debug-test
echo    └─ DB Test:  http://localhost:5003/debug-db
echo.
echo ✅ Early Warning System is ready!
echo 🔗 Open: http://localhost:5003/

pause
goto MENU

:STOP
echo.
echo 🛑 Stopping Early Warning System...
pm2 stop early-warning-system
echo.
echo 📊 Current Status:
pm2 status
echo.
echo ✅ Early Warning System stopped successfully
pause
goto MENU

:RESTART
echo.
echo 🔄 Restarting Early Warning System...
pm2 restart early-warning-system
echo.
echo 📊 Current Status:
pm2 status
echo.
echo ✅ Early Warning System restarted successfully
echo 🌐 Dashboard available at: http://localhost:5003/
pause
goto MENU

:STATUS
echo.
echo 📊 Early Warning System Status
echo =====================================
echo.
echo 📋 PM2 Process List:
pm2 status
echo.
echo 📈 Detailed Info:
pm2 show early-warning-system
echo.
pause
goto MENU

:LOGS
echo.
echo 📄 Early Warning System Logs
echo ===============================
echo.
echo Press Ctrl+C to return to menu
echo.
pm2 logs early-warning-system
goto MENU

:DELETE
echo.
echo 🗑️  WARNING: This will completely remove Early Warning System from PM2
set /p confirm="Are you sure? (y/n): "
if /i "%confirm%"=="y" (
    pm2 delete early-warning-system
    echo.
    echo ✅ Early Warning System removed from PM2
) else (
    echo Operation cancelled.
)
pause
goto MENU

:EXIT
echo.
echo 👋 Goodbye!
exit
@echo off
REM ============================================================================
REM CHECK ENFORCE ANALYTICS SYSTEM STATUS
REM Run this anytime to verify all tasks and events are running correctly
REM ============================================================================

cd /d "%~dp0"

echo.
echo Running system status check...
echo.

python check_task_execution.py

echo.
echo ============================================================================
echo.
echo To run this check again, just double-click this file or run:
echo   python check_task_execution.py
echo.
exit /b 0

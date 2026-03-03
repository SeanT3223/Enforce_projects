@echo off
cd /d "%~dp0"
echo Running freshdesk tag update ...
python Freshdesk_mavenlink_integration_tags.py
echo.
echo Done!
exit /b 0

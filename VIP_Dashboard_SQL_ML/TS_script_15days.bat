@echo off
echo Running freshdesk_to_excel.py...
python freshdesk_to_excel.py --direct-upload
echo.
echo Running mavenlink_to_excel.py...
python mavenlink_to_excel.py --days 3 --direct-upload
echo.
echo Done!
exit /b 0

@echo off
cd /d C:\Users\YOUR_USERNAME\Desktop\VIP_Dashboard_SQL_ML
echo update users
python mavenlink_to_excel.py --force-refresh --list-users
echo.
cd /d C:\Users\YOUR_USERNAME\Desktop\VIP_Dashboard_SQL_ML
echo update workspaces
python mavenlink_to_excel.py --force-refresh --list-workspaces
echo.
cd /d C:\Users\YOUR_USERNAME\Desktop\VIP_Dashboard_SQL_ML
echo Update stories
python mavenlink_to_excel.py --force-refresh --list-stories
echo.
cd /d C:\Users\YOUR_USERNAME\Desktop\VIP_Dashboard_SQL_ML
echo Force refresh mavenlink table
python mavenlink_to_excel.py --start-date 2025-01-01 --force-refresh --direct-upload
echo.
cd /d C:\Users\YOUR_USERNAME\Desktop\VIP_Dashboard_SQL_ML
echo Force refresh freshdesk company cache
python freshdesk_to_excel.py --clear-cache companies --direct-upload
echo.
cd /d C:\Users\YOUR_USERNAME\Desktop\VIP_Dashboard_SQL_ML
echo Force refresh freshdesk agent cache
python freshdesk_to_excel.py --clear-cache agents --direct-upload
echo.
echo Done!
exit /b 0

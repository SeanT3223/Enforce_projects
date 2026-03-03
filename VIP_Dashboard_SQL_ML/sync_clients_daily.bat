@echo off
cd /d "C:\Users\YOUR_USERNAME\Desktop\VIP_Dashboard_SQL_ML"
echo ============================================================
echo Running VIP/TAM/MAS Client Sync at %date% %time%
echo ============================================================
echo.
echo Syncing clients from Kantata to Clients_Table...
python sync_clients_table.py --apply --force-refresh
echo.
echo Done!
exit /b 0

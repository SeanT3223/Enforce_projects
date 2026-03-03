# Opportunity Matrix Generator - Startup Instructions

## Automated Startup (Recommended)

The app is configured to start automatically at **9:01 AM daily** using Windows Task Scheduler.

### Setting Up Automated Startup

1. **Right-click** on `Create_Scheduled_Task.ps1`
2. Select **"Run with PowerShell"** (as Administrator)
3. The scheduled task will be created automatically

### Manual Task Scheduler Setup (Alternative)

If the PowerShell script doesn't work:

1. Open **Task Scheduler** (Win + R, type `taskschd.msc`)
2. Click **"Import Task..."** in the Actions panel
3. Browse to: `C:\Users\YOUR_USERNAME\Desktop\Opportunity_Matrix_App\Opportunity_Matrix_Task.xml`
4. Click **Open** and then **OK**

## Manual Startup

To start the app manually without Task Scheduler:

### Option 1: Using the Batch Script
Double-click `Opportunity_Matrix_startup.bat`

### Option 2: Using PM2 Command Line
```bash
cd C:\Users\YOUR_USERNAME\Desktop\Opportunity_Matrix_App
pm2 start ecosystem.config.js
pm2 save
```

### Option 3: Using Node Directly (for development)
```bash
cd C:\Users\YOUR_USERNAME\Desktop\Opportunity_Matrix_App
npm start
```

## Managing the App

### Check Status
```bash
pm2 status
```

### View Logs
```bash
pm2 logs opportunity-matrix-app
```

### Stop the App
```bash
pm2 stop opportunity-matrix-app
```

### Restart the App
```bash
pm2 restart opportunity-matrix-app
```

### Delete from PM2
```bash
pm2 delete opportunity-matrix-app
```

## Accessing the App

- **Local**: http://localhost:5009
- **Network**: http://YOUR_APP_SERVER_HOST:5009
- **Via Enforce Hub**: http://YOUR_APP_SERVER_HOST:5007

## Scheduled Task Details

- **Task Name**: Opportunity Matrix Generator Startup
- **Schedule**: Daily at 9:01 AM
- **User**: YOUR_USERNAME
- **Run Level**: Highest Available
- **Startup Script**: `Opportunity_Matrix_startup.bat`

## Troubleshooting

### Task didn't start automatically
1. Check Task Scheduler to see if the task exists
2. Right-click the task and select "Run" to test manually
3. Check the task's Last Run Result (should be 0x0 for success)
4. View logs: `pm2 logs opportunity-matrix-app`

### App not accessible
1. Check if PM2 is running: `pm2 status`
2. Check if port 5009 is in use: `netstat -ano | findstr :5009`
3. Check firewall settings for port 5009

### Python errors
Make sure Python packages are installed:
```bash
python -m pip install python-pptx openpyxl pandas
```

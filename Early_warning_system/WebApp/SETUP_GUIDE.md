# Early Warning System - Complete Setup Guide

## 🚀 Quick Start

### 1. Start the Dashboard
```bash
pm2-manager.bat
# Choose option 1 to start
```

### 2. Access the Dashboard
- **Local**: http://localhost:5003/
- **Debug**: http://localhost:5003/debug-test
- **DB Test**: http://localhost:5003/debug-db

## 📁 File Structure
```
Early_warning_system/
├── WebApp/
│   ├── server.js                    # Main server file
│   ├── ecosystem.config.js          # PM2 configuration
│   ├── pm2-manager.bat              # All-in-one PM2 manager
│   ├── package.json                 # Dependencies and scripts
│   ├── logs/                        # PM2 log files
│   ├── public/                      # Frontend dashboard
│   ├── routes/                      # API routes
│   └── config/                      # Database configuration
├── run_slack_monitor.bat            # Slack bot runner
├── project_warning_slack_bot.py     # Slack notification bot
└── simple_workspace_fetch.py        # Data fetcher from Mavenlink
```

## 🛠️ Management Commands

### PM2 Manager (Interactive Menu)
```bash
pm2-manager.bat
```
**Options:**
- 🚀 START - Start the server
- 🛑 STOP - Stop the server  
- 🔄 RESTART - Restart the server
- 📊 STATUS - Check status and performance
- 📄 LOGS - View real-time logs
- 🗑️ DELETE - Remove from PM2 completely

### Slack Bot Commands
```bash
run_slack_monitor.bat changes     # Monitor project changes
run_slack_monitor.bat summary     # Send daily summary
run_slack_monitor.bat both        # Both modes
```

### Data Refresh
```bash
python simple_workspace_fetch.py  # Update project data from Mavenlink
```

## 📅 Recommended Schedules (Windows Task Scheduler)

### 1. WebApp Startup
- **When:** At system startup
- **Command:** `pm2-manager.bat` (then choose option 1)
- **Purpose:** Ensure dashboard is always available

### 2. Data Refresh
- **When:** Every 2 hours (8 AM - 6 PM)
- **Command:** `python simple_workspace_fetch.py`
- **Purpose:** Keep project data current

### 3. Change Monitoring  
- **When:** Every 30 minutes (8 AM - 6 PM)
- **Command:** `run_slack_monitor.bat changes`
- **Purpose:** Real-time Slack alerts for project changes

### 4. Daily Summary
- **When:** 6:00 PM daily
- **Command:** `run_slack_monitor.bat summary`
- **Purpose:** End-of-day summary report

## 🔧 Configuration

### Database Settings
Located in `.env` file:
```
DB_HOST=YOUR_DB_HOST
DB_USER=YOUR_DB_USER
DB_PASSWORD=YOUR_DB_PASSWORD
DB_NAME=Enforce_Analytics
DB_PORT=3306
```

### Slack Settings
Located in `project_warning_slack_bot.py`:
- Slack token and channel configuration
- Warning level thresholds
- Message formatting

## 📊 Warning Levels
- 🚨 **CRITICAL**: 100%+ of budget used
- 🔴 **DANGER**: 90-99% of budget used  
- 🟠 **WARNING**: 80-89% of budget used
- 🟡 **ATTENTION**: 70-79% of budget used
- ✅ **NORMAL**: <70% of budget used
- 📊 **REQUIRES_ESTIMATES**: No budget set

## 📁 Moving Files to New Location

When you move the project, update paths in these files:

### WebApp Files
Update `pm2-manager.bat` line ~13:
```batch
cd /d "C:\Your\New\Path\To\Early_warning_system\WebApp"
```

### Slack Bot File
Update `run_slack_monitor.bat` line ~16:
```batch
cd /d "C:\Your\New\Path\To\Early_warning_system"
```

### Examples
If you move to `C:\Projects\EarlyWarning\`:
- **pm2-manager.bat**: `cd /d "C:\Projects\EarlyWarning\WebApp"`
- **run_slack_monitor.bat**: `cd /d "C:\Projects\EarlyWarning"`

## 🔍 Troubleshooting

### Dashboard Not Loading
```bash
pm2-manager.bat
# Choose option 4 (STATUS) to check if server is running
# Choose option 1 (START) if stopped
```

### Database Connection Issues
```bash
# Test database connectivity
curl http://localhost:5003/debug-db
```

### Slack Bot Not Working
```bash
# Test manually
run_slack_monitor.bat changes
```

### View Logs
```bash
pm2-manager.bat
# Choose option 5 (LOGS)
```

## 🎯 Pro Tips

1. **Keep it Simple**: Use `pm2-manager.bat` for all webapp management
2. **Auto-Start**: Set up system startup schedule for webapp
3. **Monitor Regularly**: Check logs if issues occur
4. **Test Changes**: Always test Slack bot manually before scheduling

This setup provides enterprise-level process management with automatic restarts, monitoring, and logging for your Early Warning System!
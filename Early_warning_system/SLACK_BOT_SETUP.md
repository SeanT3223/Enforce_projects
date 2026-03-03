# Slack Bot Setup Instructions

## Overview
Your Enhanced Slack bot now supports two main functions:
1. **Change Notifications**: Alerts when projects change warning categories
2. **Daily Summaries**: End-of-day reports with project status overview

## Running the Bot

### Manual Execution
```bash
# For category change monitoring (default)
python project_warning_slack_bot.py --mode changes

# For daily summary
python project_warning_slack_bot.py --mode summary

# For both functions
python project_warning_slack_bot.py --mode both
```

### Using Batch Files
```bash
# Change monitoring
run_slack_monitor.bat changes

# Daily summary
run_slack_monitor.bat summary

# Both modes
run_slack_monitor.bat both
```

## Scheduling with Windows Task Scheduler

### 1. Change Monitoring (Every 30 minutes)
1. Open **Task Scheduler** (Windows + R, type `taskschd.msc`)
2. Click **Create Task** in the right panel
3. **General Tab:**
   - Name: `Early Warning - Change Monitor`
   - Description: `Monitors project category changes`
   - Run whether user is logged on or not: ✓
   - Run with highest privileges: ✓

4. **Triggers Tab:**
   - New → Daily
   - Start time: 8:00 AM
   - Repeat task every: 30 minutes
   - Duration: 1 day
   - Stop task if runs longer than: 30 minutes

5. **Actions Tab:**
   - New → Start a program
   - Program: `C:\Users\YOUR_USERNAME\Desktop\Early_warning_system\run_slack_monitor.bat`
   - Arguments: `changes`
   - Start in: `C:\Users\YOUR_USERNAME\Desktop\Early_warning_system`

### 2. Daily Summary (End of day)
1. Create another task: `Early Warning - Daily Summary`
2. **Triggers Tab:**
   - New → Daily
   - Start time: 6:00 PM (or your preferred end-of-day time)
   - Recur every: 1 day

3. **Actions Tab:**
   - Program: `C:\Users\YOUR_USERNAME\Desktop\Early_warning_system\run_slack_monitor.bat`
   - Arguments: `summary`
   - Start in: `C:\Users\YOUR_USERNAME\Desktop\Early_warning_system`

## Sample Messages

### Change Notification
```
🚨 PROJECT ALERT: *Chosen Foods | Dayforce Implementation* has moved from WARNING to CRITICAL status (412.3% of budget) - has EXCEEDED its budget 🚨
```

### Daily Summary
```
📊 Daily Project Status Summary - September 10, 2025

🔍 Overview:
• Total Projects: 67
• 🚨 Critical: 11 (100%+ budget used)
• 🔴 Danger: 4 (90-99% budget used)
• 🟠 Warning: 2 (80-89% budget used)
• 🟡 Attention: 1 (70-79% budget used)
• ✅ Normal: 32 (<70% budget used)
• 📊 Requires Estimates: 17

🚨 CRITICAL Projects (Immediate Attention Required):
   • Pregis | CTD Dayforce Payroll Regular Rate of Pay (2742.8%)
   • Savvas Learning Company | Optimize, Test & Deploy (641.2%)
   • ... and 9 more critical projects

📈 Trends & Recommendations:
⚠️ 11 projects have exceeded budget - immediate action recommended
🔥 4 projects approaching budget limits - close monitoring needed
📊 17 projects need budget estimates for proper tracking
```

## Configuration
- Slack token and channel are configured in the script
- State is tracked in `project_warning_state.json`
- Logs are written to `project_warning_monitor.log`

## Testing
Test the bot manually before scheduling:
```bash
# Test change monitoring
python project_warning_slack_bot.py --mode changes

# Test daily summary
python project_warning_slack_bot.py --mode summary
```

## Troubleshooting
- Check `project_warning_monitor.log` for errors
- Ensure Python path is correct in Task Scheduler
- Verify Slack token has proper permissions
- Make sure database connection is working
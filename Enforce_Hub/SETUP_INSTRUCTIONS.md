# Enforce Hub - Windows Scheduled Task Setup

## Overview
This sets up the Enforce Hub webapp to start automatically at **8:58 AM daily** (2 minutes before Lead Tracking Dashboard).

---

## Option 1: Import Using Task Scheduler (RECOMMENDED)

### Steps:
1. **Open Task Scheduler**
   - Press `Windows + R`
   - Type `taskschd.msc`
   - Click OK

2. **Import the Task**
   - In Task Scheduler, click **Action** → **Import Task...**
   - Navigate to: `C:\Users\YOUR_USERNAME\Desktop\Enforce_Hub\`
   - Select: `Enforce_Hub_Task.xml`
   - Click **Open**

3. **Review and Create**
   - Review the settings (should show 8:58 AM daily)
   - Click **OK** to create the task

4. **Verify**
   - Find "Enforce_Hub_Startup" in the task list
   - Right-click → **Run** to test it
   - Check that the webapp starts at http://YOUR_APP_SERVER_HOST:5007

---

## Option 2: Using PowerShell (Requires Admin)

### Steps:
1. **Open PowerShell as Administrator**
   - Press `Windows + X`
   - Select "Windows PowerShell (Admin)"

2. **Run the Setup Script**
   ```powershell
   cd C:\Users\YOUR_USERNAME\Desktop\Enforce_Hub
   .\Create_Scheduled_Task.ps1
   ```

3. **Verify**
   ```powershell
   Get-ScheduledTask -TaskName "Enforce_Hub_Startup"
   ```

---

## Option 3: Manual Creation

### Steps:
1. **Open Task Scheduler** (`taskschd.msc`)

2. **Create Basic Task**
   - Click **Create Basic Task...**
   - Name: `Enforce_Hub_Startup`
   - Description: `Starts Enforce Hub at 8:58 AM daily`
   - Click **Next**

3. **Trigger**
   - Select **Daily**
   - Click **Next**
   - Start: Tomorrow's date
   - Time: **8:58:00 AM**
   - Recur every: **1** days
   - Click **Next**

4. **Action**
   - Select **Start a program**
   - Click **Next**
   - Program/script: `C:\Users\YOUR_USERNAME\Desktop\Enforce_Hub\Enforce_Hub_startup.bat`
   - Click **Next**

5. **Finish**
   - Check "Open the Properties dialog"
   - Click **Finish**

6. **Configure Properties**
   - Go to **General** tab
     - Check "Run with highest privileges"
   - Go to **Conditions** tab
     - Uncheck "Start the task only if the computer is on AC power"
     - Check "Start the task only if the network is available"
   - Go to **Settings** tab
     - Check "Allow task to be run on demand"
     - Check "Run task as soon as possible after a scheduled start is missed"
   - Click **OK**

---

## Schedule Comparison

| Webapp | Scheduled Time | Port |
|--------|---------------|------|
| **Enforce Hub** | 8:58 AM | 5007 |
| Lead Tracking | 9:00 AM | 5004 |

**Enforce Hub starts 2 minutes before Lead Tracking** ✓

---

## Files Created

1. **Enforce_Hub_startup.bat** - Startup script
2. **Create_Scheduled_Task.ps1** - PowerShell automation script
3. **Enforce_Hub_Task.xml** - Task Scheduler XML (for import)
4. **SETUP_INSTRUCTIONS.md** - This file

---

## Testing

### Test the Batch File Manually
```cmd
cd C:\Users\YOUR_USERNAME\Desktop\Enforce_Hub
Enforce_Hub_startup.bat
```

Expected output:
- PM2 starts the enforce-hub app
- Access at http://YOUR_APP_SERVER_HOST:5007

### Test the Scheduled Task
In Task Scheduler:
1. Find "Enforce_Hub_Startup"
2. Right-click → **Run**
3. Verify the webapp starts

### Check PM2 Status
```cmd
pm2 status
```

Should show:
```
│ enforce-hub  │ 0  │ online │
```

---

## Management Commands

### Check if the task is scheduled:
```powershell
Get-ScheduledTask -TaskName "Enforce_Hub_Startup"
```

### Disable the task:
```powershell
Disable-ScheduledTask -TaskName "Enforce_Hub_Startup"
```

### Enable the task:
```powershell
Enable-ScheduledTask -TaskName "Enforce_Hub_Startup"
```

### Delete the task:
```powershell
Unregister-ScheduledTask -TaskName "Enforce_Hub_Startup" -Confirm:$false
```

### Check PM2 apps:
```cmd
pm2 status
pm2 logs enforce-hub
```

### Stop the webapp:
```cmd
pm2 stop enforce-hub
```

### Start the webapp:
```cmd
pm2 start enforce-hub
```

---

## Troubleshooting

### Task doesn't run
1. Check Task Scheduler History:
   - Open Task Scheduler
   - View → **Show History**
   - Find the task and check for errors

2. Check if batch file works manually:
   ```cmd
   C:\Users\YOUR_USERNAME\Desktop\Enforce_Hub\Enforce_Hub_startup.bat
   ```

3. Verify PM2 is installed:
   ```cmd
   pm2 --version
   ```

### Webapp doesn't start
1. Check PM2 logs:
   ```cmd
   pm2 logs enforce-hub
   ```

2. Check if port 5007 is available:
   ```cmd
   netstat -ano | findstr :5007
   ```

3. Try starting manually:
   ```cmd
   cd C:\Users\YOUR_USERNAME\Desktop\Enforce_Hub
   pm2 start ecosystem.config.js
   ```

---

## Success Checklist

- [ ] Enforce_Hub_startup.bat works when run manually
- [ ] Scheduled task created in Task Scheduler
- [ ] Task is enabled and set for 8:58 AM daily
- [ ] Test run successful (Right-click → Run in Task Scheduler)
- [ ] Webapp accessible at http://YOUR_APP_SERVER_HOST:5007
- [ ] PM2 shows enforce-hub as "online"

---

**Setup Date:** October 3, 2025
**Schedule Time:** 8:58 AM Daily (2 minutes before Lead Tracking)
**Port:** 5007
**Status:** Ready for use

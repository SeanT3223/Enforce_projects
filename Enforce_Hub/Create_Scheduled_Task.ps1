# PowerShell script to create Windows Scheduled Task for Enforce Hub
# Runs at 8:58 AM daily (2 minutes before Lead Tracking at 9:00 AM)

$taskName = "Enforce_Hub_Startup"
$description = "Starts the Enforce Hub dashboard webapp at 8:58 AM daily"
$batchFilePath = "C:\Users\YOUR_USERNAME\Desktop\Enforce_Hub\Enforce_Hub_startup.bat"

# Check if task already exists and delete it
$existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existingTask) {
    Write-Host "Removing existing task '$taskName'..."
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
}

# Create action - run the batch file
$action = New-ScheduledTaskAction -Execute $batchFilePath

# Create trigger - daily at 8:58 AM
$trigger = New-ScheduledTaskTrigger -Daily -At "8:58 AM"

# Create settings
$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -RunOnlyIfNetworkAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Hours 1)

# Create principal - run as current user
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Highest

# Register the scheduled task
Register-ScheduledTask `
    -TaskName $taskName `
    -Description $description `
    -Action $action `
    -Trigger $trigger `
    -Settings $settings `
    -Principal $principal

Write-Host ""
Write-Host "=========================================="
Write-Host "Scheduled Task Created Successfully!"
Write-Host "=========================================="
Write-Host "Task Name: $taskName"
Write-Host "Schedule: Daily at 8:58 AM"
Write-Host "Action: Start Enforce Hub webapp"
Write-Host "Port: 5007"
Write-Host ""
Write-Host "To verify the task:"
Write-Host "  Get-ScheduledTask -TaskName '$taskName'"
Write-Host ""
Write-Host "To run the task manually:"
Write-Host "  Start-ScheduledTask -TaskName '$taskName'"
Write-Host ""
Write-Host "To disable the task:"
Write-Host "  Disable-ScheduledTask -TaskName '$taskName'"
Write-Host "=========================================="

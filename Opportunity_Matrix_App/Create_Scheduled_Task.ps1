# PowerShell script to create the Opportunity Matrix scheduled task
# Run this as Administrator

$taskName = "Opportunity Matrix Generator Startup"
$xmlPath = Join-Path $PSScriptRoot "Opportunity_Matrix_Task.xml"

Write-Host "Creating scheduled task: $taskName" -ForegroundColor Cyan
Write-Host "Using XML configuration: $xmlPath" -ForegroundColor Cyan

try {
    # Check if task already exists
    $existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue

    if ($existingTask) {
        Write-Host "Task already exists. Deleting old task..." -ForegroundColor Yellow
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    }

    # Register the new task
    Register-ScheduledTask -Xml (Get-Content $xmlPath | Out-String) -TaskName $taskName -Force

    Write-Host "`nScheduled task created successfully!" -ForegroundColor Green
    Write-Host "Task Name: $taskName" -ForegroundColor Green
    Write-Host "Schedule: Daily at 9:01 AM" -ForegroundColor Green
    Write-Host "`nYou can manage this task in Task Scheduler or with these commands:" -ForegroundColor Cyan
    Write-Host "  Start task manually: Start-ScheduledTask -TaskName '$taskName'" -ForegroundColor White
    Write-Host "  View task status: Get-ScheduledTask -TaskName '$taskName'" -ForegroundColor White
    Write-Host "  Disable task: Disable-ScheduledTask -TaskName '$taskName'" -ForegroundColor White
    Write-Host "  Enable task: Enable-ScheduledTask -TaskName '$taskName'" -ForegroundColor White
    Write-Host "  Remove task: Unregister-ScheduledTask -TaskName '$taskName' -Confirm:`$false" -ForegroundColor White

} catch {
    Write-Host "`nError creating scheduled task: $_" -ForegroundColor Red
    Write-Host "Make sure you're running PowerShell as Administrator" -ForegroundColor Red
    exit 1
}

Write-Host "`nPress any key to exit..."
$null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")

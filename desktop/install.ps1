$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
node desktop/worker.mjs
if ($LASTEXITCODE -ne 0) { throw "Run setup and verify Tally first." }
if ((Read-Host "Confirm company, date and import/export settings. Type LIVE to allow real accounting entries") -cne "LIVE") {return}
$action=New-ScheduledTaskAction -Execute (Get-Command node.exe).Source -WorkingDirectory $root -Argument 'desktop/worker.mjs --live'
$user=[System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$trigger=New-ScheduledTaskTrigger -AtLogOn -User $user
$settings=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 5 -RestartInterval (New-TimeSpan -Minutes 2)
Register-ScheduledTask -TaskName 'KhataTallySync' -Action $action -Trigger $trigger -Settings $settings -User $user -RunLevel Limited -Force
Start-ScheduledTask -TaskName 'KhataTallySync'

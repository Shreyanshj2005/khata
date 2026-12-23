$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)
if (!(Test-Path desktop/settings.json)) { Copy-Item desktop/settings.example.json desktop/settings.json }
if (!(Test-Path desktop/public.env)) {
 @("VITE_SUPABASE_URL=https://YOURPROJECT.supabase.co","VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLIC_KEY") | Set-Content -Encoding ASCII desktop/public.env
}
Write-Host "Save and close each editor after filling the values. Use the public key only."
Start-Process notepad.exe -ArgumentList desktop/public.env -Wait
Start-Process notepad.exe -ArgumentList desktop/settings.json -Wait
$cred = Get-Credential -Message "Khata owner email and password"
[Console]::OutputEncoding = $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
@{email=$cred.UserName;password=$cred.GetNetworkCredential().Password} | ConvertTo-Json -Compress | node desktop/worker.mjs --login
if ($LASTEXITCODE -ne 0) { throw "Preview failed. Check the configuration and try again." }
Write-Host "Preview only. Review the output before enabling live sync."

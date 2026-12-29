# Daily run (Windows Task Scheduler, 8:45 AM): start the portal, then scrape and re-rank.
# Never submits an application or sends an email.
$Root = Split-Path -Parent $PSScriptRoot
$Log = Join-Path $Root "data\daily_run.log"
Set-Location $Root
$env:PYTHONUTF8 = "1"
"=== Run started $(Get-Date -Format 'yyyy-MM-dd HH:mm') ===" | Out-File $Log -Encoding utf8
if (-not (Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue)) {
    Start-Process (Join-Path $Root ".venv\Scripts\python.exe") -ArgumentList "portal\server.py", "--no-open" -WorkingDirectory $Root -WindowStyle Hidden
}
# 168 hours keeps a week of jobs in the list; use the "Last 24 hours" filter to see the new ones.
& (Join-Path $PSScriptRoot "run_all.ps1") -HoursOld 168 *>&1 | Out-File $Log -Append -Encoding utf8
# Telegram groups, once you have signed in. A window opens for a minute and closes itself.
if ((Get-Content (Join-Path $Root "data\logins.json") -Raw -ErrorAction SilentlyContinue) -match '"telegram":\s*true') {
    try { Invoke-RestMethod -Method Post http://127.0.0.1:8787/api/telegram/login_collect | Out-Null }
    catch { "Telegram collect did not start: $_" | Out-File $Log -Append -Encoding utf8 }
}
"=== Run finished $(Get-Date -Format 'yyyy-MM-dd HH:mm') ===" | Out-File $Log -Append -Encoding utf8

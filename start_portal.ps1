# Launch the local AI Job Search Portal (Windows PowerShell)
$Root = $PSScriptRoot
$Py = Join-Path $Root ".venv\Scripts\python.exe"
if (-not (Test-Path $Py)) {
    Write-Error "Python venv not found at $Py. Run .\scripts\setup.ps1 first."
    exit 1
}
# A portal from earlier (for example the hidden one the daily run starts) may still be running old code.
if (-not $args) {
    foreach ($conn in Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue) {
        $old = Get-CimInstance Win32_Process -Filter "ProcessId=$($conn.OwningProcess)"
        if ($old.CommandLine -like "*portal*server.py*") { Write-Host "Restarting the portal that was already running."; Stop-Process -Id $old.ProcessId -Force }
    }
}
& $Py (Join-Path $Root "portal\server.py") @args

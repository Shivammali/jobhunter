# Launch the local AI Job Search Portal (Windows PowerShell)
$Root = $PSScriptRoot
$Py = Join-Path $Root ".venv\Scripts\python.exe"
if (-not (Test-Path $Py)) {
    Write-Error "Python venv not found at $Py. Run .\scripts\setup.ps1 first."
    exit 1
}
& $Py (Join-Path $Root "portal\server.py") @args

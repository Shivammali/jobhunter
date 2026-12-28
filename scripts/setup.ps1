# One-command bootstrap script for Windows PowerShell 5.1
# Clones the 3 job-search repos, installs dependencies, creates local-only folders,
# and copies safe starter configs WITHOUT overwriting any existing personal data.

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

Write-Host "=== 1. Creating local-only folders ===" -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path `
    data\telegram_pdfs, data\jobs_raw, data\jobs_scored, data\email_drafts, `
    resume\improved, config | Out-Null

Write-Host "=== 2. Cloning missing repositories ===" -ForegroundColor Cyan
$Repos = @(
    @{ Name = "career-ops"; Url = "https://github.com/career-ops-hq/career-ops.git" },
    @{ Name = "freehire";   Url = "https://github.com/strelov1/freehire.git" },
    @{ Name = "JobSpy";     Url = "https://github.com/speedyapply/JobSpy.git" }
)
foreach ($r in $Repos) {
    if (-not (Test-Path $r.Name)) {
        git clone $r.Url $r.Name
    } else {
        Write-Host "  Already exists: $($r.Name)"
    }
}

Write-Host "=== 3. Installing career-ops Node dependencies + Playwright Chromium ===" -ForegroundColor Cyan
Set-Location (Join-Path $Root "career-ops")
npm install
Set-Location $Root

Write-Host "=== 4. Setting up Python 3.12 venv + JobSpy + PDF libs ===" -ForegroundColor Cyan
$uv = (Get-Command uv -ErrorAction SilentlyContinue).Source
if (-not $uv) {
    Write-Host "  uv not found; attempting winget install..." -ForegroundColor Yellow
    winget install --id astral-sh.uv -e --accept-package-agreements --accept-source-agreements
    $uv = "$env:LOCALAPPDATA\Microsoft\WinGet\Links\uv.exe"
}
& $uv venv .venv --python 3.12
& $uv pip install --python .venv\Scripts\python.exe -e ./JobSpy pypdf pdfplumber pyyaml requests beautifulsoup4 pandas

Write-Host "=== 5. Copying starter configs (only if missing) ===" -ForegroundColor Cyan
if (-not (Test-Path "config\search.yml") -and (Test-Path "config\search.example.yml")) {
    Copy-Item "config\search.example.yml" "config\search.yml"
}
if (-not (Test-Path "career-ops\config\profile.yml") -and (Test-Path "career-ops\config\profile.example.yml")) {
    Copy-Item "career-ops\config\profile.example.yml" "career-ops\config\profile.yml"
}

Write-Host "`nSetup complete!" -ForegroundColor Green
Write-Host "Next:"
Write-Host "  1. Fill in your personal CV (career-ops\cv.md) & profile (career-ops\config\profile.yml)"
Write-Host "  2. Customize config\search.yml"
Write-Host "  3. Launch local portal: .venv\Scripts\python.exe portal\server.py"

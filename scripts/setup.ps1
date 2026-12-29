# One-click setup for Windows (run SETUP.bat). Installs what is missing, then proves each part works.
# Safe to run again. Never overwrites personal files.
param([switch]$NoPrompt, [switch]$CheckOnly)

$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
$Py = Join-Path $Root ".venv\Scripts\python.exe"
$env:PYTHONUTF8 = "1"
New-Item -ItemType Directory -Force -Path data\telegram_pdfs, data\jobs_raw, data\jobs_scored, data\email_drafts, resume\improved, config | Out-Null
Start-Transcript -Path data\setup.log -Force | Out-Null

function Step($text) { Write-Host "`n=== $text ===" -ForegroundColor Cyan }
function Has($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }

# A tool installed a moment ago is not on this window's PATH yet.
function Update-Path {
    $env:Path = @(
        [Environment]::GetEnvironmentVariable("Path", "Machine"),
        [Environment]::GetEnvironmentVariable("Path", "User"),
        "$env:LOCALAPPDATA\Microsoft\WinGet\Links", "$env:USERPROFILE\.local\bin", "$env:ProgramFiles\nodejs"
    ) -join ";"
}

function Install-App($id) {
    if (-not (Has winget)) { Write-Host "winget is missing. Install 'App Installer' from the Microsoft Store, then run SETUP.bat again." -ForegroundColor Yellow; return }
    winget install --id $id -e --silent --accept-package-agreements --accept-source-agreements
    Update-Path
}

# career-ops needs Node ^22.19.0 or >=23.4.0
function Test-Node {
    if (-not (Has node)) { return $false }
    $v = [version]((node -v) -replace '^v|-.*$')
    ($v.Major -eq 22 -and $v.Minor -ge 19) -or ($v.Major -eq 23 -and $v.Minor -ge 4) -or ($v.Major -ge 24)
}

function Test-Claude {
    (Has claude) -or [bool](Get-ChildItem "$env:USERPROFILE\.vscode\extensions\anthropic.claude-code-*\resources\native-binary\claude*" -ErrorAction SilentlyContinue)
}

Update-Path

if (-not $CheckOnly) {
    Step "1/6 Node.js"
    if (Test-Node) { Write-Host "OK: $(node -v)" }
    else {
        Install-App "OpenJS.NodeJS.LTS"
        if (-not (Test-Node) -and (Has winget)) { winget upgrade --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements; Update-Path }
    }

    Step "2/6 uv (manages Python)"
    if (-not (Has uv)) { Install-App "astral-sh.uv" }
    if (-not (Has uv)) { Invoke-RestMethod https://astral.sh/uv/install.ps1 | Invoke-Expression; Update-Path }

    Step "3/6 Python 3.12 and libraries"
    if (Has uv) {
        # A .venv copied from another computer does not run; rebuild it.
        $venvOk = $false
        if (Test-Path $Py) { & $Py -c "pass"; $venvOk = ($LASTEXITCODE -eq 0) }
        if (-not $venvOk) {
            if (Test-Path .venv) { Remove-Item -Recurse -Force .venv }
            uv venv .venv --python 3.12
        }
        uv pip install --python $Py -e ./JobSpy pypdf pdfplumber pyyaml requests beautifulsoup4 pandas
    }

    Step "4/6 Node packages and the automation browser (a few hundred MB)"
    if (Test-Node) {
        Push-Location career-ops
        npm.cmd install
        npx.cmd playwright install chromium
        Pop-Location
    }

    Step "5/6 Claude Code (answers the harder form questions)"
    if (Test-Claude) { Write-Host "OK: already installed" } else { Install-App "Anthropic.ClaudeCode" }
    if (-not (Has git)) { Install-App "Git.Git" }

    Step "6/6 Starter files"
    if (-not (Test-Path config\search.yml)) { Copy-Item config\search.example.yml config\search.yml }
    if (-not (Test-Path career-ops\config\profile.yml)) { Copy-Item config\profile.template.yml career-ops\config\profile.yml }
    if (-not (Test-Path data\unknown_values.md)) { Set-Content data\unknown_values.md "# Values we don't know yet" -Encoding utf8 }
}

Step "Checking that everything really works"
$script:failed = 0
function Check($name, $ok, $fix) {
    if ($ok) { Write-Host "  PASS  $name" -ForegroundColor Green }
    else { Write-Host "  FAIL  $name  ->  $fix" -ForegroundColor Red; $script:failed++ }
}
$again = "run SETUP.bat again; if it still fails, send data\setup.log"

Check "Node.js" (Test-Node) "install Node 22 LTS or newer from https://nodejs.org, then run SETUP.bat again"

$ok = $false
if (Test-Path $Py) { & $Py -c "import jobspy, pypdf, pdfplumber, yaml, requests, bs4, pandas"; $ok = ($LASTEXITCODE -eq 0) }
Check "Python libraries and JobSpy" $ok $again

$ok = $false
if (Test-Node) {
    Push-Location career-ops
    node -e "require('playwright').chromium.launch({channel:'chromium'}).then(b=>b.close()).catch(e=>{console.error(e.message);process.exit(1)})"
    $ok = ($LASTEXITCODE -eq 0)
    Pop-Location
}
Check "Automation browser opens" $ok $again

$ok = $false
if (Test-Path $Py) {
    $server = Start-Process $Py -ArgumentList "portal\server.py", "--port", "8790", "--no-open" -WorkingDirectory $Root -WindowStyle Hidden -PassThru
    for ($i = 0; $i -lt 20 -and -not $ok; $i++) {
        Start-Sleep -Milliseconds 500
        try { $ok = (Invoke-WebRequest http://127.0.0.1:8790/api/profile -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch {}
    }
    Stop-Process -Id $server.Id -ErrorAction SilentlyContinue
}
Check "Portal starts and answers" $ok $again
Check "Claude Code" (Test-Claude) "install it from https://claude.com/claude-code, then sign in"

Write-Host "`nOnly you can do these:" -ForegroundColor Yellow
$profileText = Get-Content career-ops\config\profile.yml -Raw -ErrorAction SilentlyContinue
if (-not $profileText -or $profileText -match 'full_name:\s*""') { Write-Host "  [ ] Fill in your details: career-ops\config\profile.yml" }
foreach ($t in "QA", "BA") {
    if (-not (Get-ChildItem resume\improved\*.pdf -ErrorAction SilentlyContinue | Where-Object Name -match "(^|[_ -])$t([_ .-])")) {
        Write-Host "  [ ] Put your $t resume in resume\improved\ with $t in the name, e.g. My_${t}_Resume.pdf"
    }
}
Write-Host "  [ ] Put your CV text in career-ops\cv.md (and cv-ba.md) so Claude can answer questions from it"
Write-Host "  [ ] Change job titles and cities in config\search.yml"
Write-Host "  [ ] Sign in to Claude once: open a terminal, type  claude"
Write-Host "  [ ] Add the extension: chrome://extensions, turn on Developer mode, Load unpacked, pick the 'extension' folder"

if (-not $CheckOnly -and -not $NoPrompt -and $script:failed -eq 0) {
    if ((Read-Host "`nSearch for jobs automatically every day at 8:45 AM? (y/N)") -eq "y") {
        schtasks /Create /F /SC DAILY /ST 08:45 /TN "AI Job Search" /TR "powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File \`"$Root\scripts\daily_run.ps1\`""
    }
}

if ($script:failed) { Write-Host "`n$($script:failed) check(s) failed." -ForegroundColor Red }
else { Write-Host "`nAll checks passed. Double-click START.bat to open the portal." -ForegroundColor Green }
Stop-Transcript | Out-Null
exit $script:failed

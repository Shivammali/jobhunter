# One-command daily job search pipeline (Windows PowerShell 5.1)
# Scrapes Naukri + LinkedIn via JobSpy, parses any new PDFs in ./data/telegram_pdfs/,
# merges optional freehire public API, deduplicates, and ranks against both CV tracks.
# Does NOT submit any applications or send any emails.

param(
    [switch]$SkipScrape,
    [switch]$IncludeFreehire,
    [int]$HoursOld = 72
)

$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
$Py = Join-Path $Root ".venv\Scripts\python.exe"

if (-not (Test-Path $Py)) {
    Write-Error "Python venv not found at $Py. See PROGRESS.md Section 5b."
    exit 1
}

if (-not $SkipScrape) {
    Write-Host "`n=== Step 1: Scraping Naukri & LinkedIn via JobSpy ===" -ForegroundColor Cyan
    & $Py (Join-Path $Root "scripts\scrape_jobs.py") --hours-old $HoursOld
}

Write-Host "`n=== Step 2a: Scraping freehire + career-ops public feeds ===" -ForegroundColor Cyan
& $Py (Join-Path $Root "scripts\scrape_extra_sources.py")

Write-Host "`n=== Step 2b: Scraping public Telegram channels (t.me/s/...) ===" -ForegroundColor Cyan
& $Py (Join-Path $Root "scripts\scrape_telegram_public.py")

Write-Host "`n=== Step 2c: Parsing daily Telegram PDFs (./data/telegram_pdfs/) ===" -ForegroundColor Cyan
& $Py (Join-Path $Root "scripts\parse_telegram_pdf.py")

Write-Host "`n=== Step 3: Merging, deduplicating & scoring against both CVs ===" -ForegroundColor Cyan
$ScoreArgs = @((Join-Path $Root "scripts\score_and_merge.py"))
if ($IncludeFreehire) { $ScoreArgs += "--include-freehire" }
& $Py @ScoreArgs

Write-Host "`nDone! Review matches at: data\jobs_scored\latest_ranked.md" -ForegroundColor Green
Write-Host "Pre-fill a form (NO auto-submit): node scripts\autofill_assist.mjs --url <job_url> --resume <pdf>" -ForegroundColor Yellow
Write-Host "Draft recruiter email (NO auto-send): .venv\Scripts\python.exe scripts\draft_recruiter_email.py --to <email> --company <name> --role <role> --track qa|ba" -ForegroundColor Yellow

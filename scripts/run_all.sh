#!/usr/bin/env bash
# One-command daily job search pipeline (macOS / Linux)
# Does NOT submit any applications or send any emails.
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PY="$ROOT/.venv/bin/python"

if [[ ! -x "$PY" ]]; then
  echo "Python venv not found at $PY. See PROGRESS.md Section 5b." >&2
  exit 1
fi

SKIP_SCRAPE=0
FREEHIRE_FLAG=""
HOURS_OLD=72

for arg in "$@"; do
  case "$arg" in
    --skip-scrape) SKIP_SCRAPE=1 ;;
    --include-freehire) FREEHIRE_FLAG="--include-freehire" ;;
    --hours-old=*) HOURS_OLD="${arg#*=}" ;;
  esac
done

if [[ "$SKIP_SCRAPE" -eq 0 ]]; then
  echo "=== Step 1: Scraping Naukri & LinkedIn via JobSpy ==="
  "$PY" "$ROOT/scripts/scrape_jobs.py" --hours-old "$HOURS_OLD"
fi

echo "=== Step 2a: Scraping freehire + career-ops public feeds ==="
"$PY" "$ROOT/scripts/scrape_extra_sources.py"

echo "=== Step 2b: Scraping public Telegram channels (t.me/s/...) ==="
"$PY" "$ROOT/scripts/scrape_telegram_public.py"

echo "=== Step 2c: Parsing daily Telegram PDFs (./data/telegram_pdfs/) ==="
"$PY" "$ROOT/scripts/parse_telegram_pdf.py"

echo "=== Step 3: Merging, deduplicating & scoring against both CVs ==="
"$PY" "$ROOT/scripts/score_and_merge.py" $FREEHIRE_FLAG

echo "Done! Review matches at: data/jobs_scored/latest_ranked.md"

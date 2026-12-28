#!/usr/bin/env bash
# One-command bootstrap script for macOS / Linux
# Clones the 3 job-search repos, installs dependencies, creates local-only folders,
# and copies safe starter configs WITHOUT overwriting any existing personal data.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

echo "=== 1. Creating local-only folders ==="
mkdir -p data/telegram_pdfs data/jobs_raw data/jobs_scored data/email_drafts resume/improved config

echo "=== 2. Cloning missing repositories ==="
[[ -d career-ops ]] || git clone https://github.com/career-ops-hq/career-ops.git career-ops
[[ -d freehire ]]   || git clone https://github.com/strelov1/freehire.git freehire
[[ -d JobSpy ]]     || git clone https://github.com/speedyapply/JobSpy.git JobSpy

echo "=== 3. Installing career-ops Node dependencies + Playwright Chromium ==="
(cd career-ops && npm install)

echo "=== 4. Setting up Python 3.12 venv + JobSpy + PDF libs ==="
if ! command -v uv >/dev/null 2>&1; then
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi
uv venv .venv --python 3.12
uv pip install --python .venv/bin/python -e ./JobSpy pypdf pdfplumber pyyaml requests beautifulsoup4 pandas

echo "=== 5. Copying starter configs (only if missing) ==="
[[ -f config/search.yml ]] || cp config/search.example.yml config/search.yml
[[ -f career-ops/config/profile.yml ]] || cp career-ops/config/profile.example.yml career-ops/config/profile.yml

echo "Setup complete! Launch local portal: .venv/bin/python portal/server.py"

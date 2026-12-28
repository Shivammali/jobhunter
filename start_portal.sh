#!/usr/bin/env bash
# Launch the local AI Job Search Portal (macOS / Linux)
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PY="$ROOT/.venv/bin/python"
if [[ ! -x "$PY" ]]; then
  echo "Python venv not found at $PY. Run ./scripts/setup.sh first." >&2
  exit 1
fi
exec "$PY" "$ROOT/portal/server.py" "$@"

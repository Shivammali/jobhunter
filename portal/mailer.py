"""Which email drafts the user has sent from their own Gmail. The portal never sends."""
from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
SENT = DATA / "sent_emails.json"


def _load(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _save(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")


def sent() -> dict:
    return _load(SENT)


def mark_sent(name: str, to: str, how: str, on: bool = True) -> None:
    data = sent()
    if on:
        data[name] = {"to": to, "how": how, "at": datetime.now().strftime("%Y-%m-%d %H:%M")}
    else:
        data.pop(name, None)
    _save(SENT, data)

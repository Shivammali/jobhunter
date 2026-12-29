"""The roles to search for, kept in config/search.yml (each track's queries and title_keywords)."""
from __future__ import annotations

import re
import threading
from pathlib import Path

import yaml  # type: ignore

CONFIG = Path(__file__).resolve().parent.parent / "config" / "search.yml"
ROLE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 +#/&().\-]{1,59}$")
LOCK = threading.Lock()


def listing() -> list[dict[str, str]]:
    try:
        tracks = yaml.safe_load(CONFIG.read_text(encoding="utf-8"))["tracks"]
        return [{"role": str(r), "track": t} for t, cfg in tracks.items() for r in cfg.get("queries") or []]
    except Exception:
        return []


def _items(lines: list[str], track: str, key: str) -> list[int]:
    """Line numbers of the "- value" entries under tracks.<track>.<key>."""
    in_track = in_key = False
    found: list[int] = []
    for i, line in enumerate(lines):
        if m := re.match(r"^ {0,2}(\w+):", line):
            in_track, in_key = m[1] == track, False
        elif m := re.match(r"^ {4}(\w+):", line):
            in_key = in_track and m[1] == key
        elif in_key and re.match(r"^ {6}- ", line):
            found.append(i)
    return found


def _value(line: str) -> str:
    return line.split("- ", 1)[1].strip().strip("\"'").lower()


def change(role: str, track: str, add: bool) -> str:
    """Add or remove one role. Returns a problem in plain words, or "" when saved."""
    role = " ".join(role.split())
    if track not in ("qa", "ba"):
        track = "ba" if re.search(r"analyst|business|product", role, re.I) and not re.search(r"\bqa\b|quality|test", role, re.I) else "qa"
    if add and not ROLE_RE.match(role):
        return "Type a role name using letters and numbers, up to 60 characters."
    with LOCK:
        if not CONFIG.exists():
            return "config/search.yml was not found. Run SETUP.bat first."
        lines = CONFIG.read_text(encoding="utf-8").splitlines()
        for key, value in (("queries", role), ("title_keywords", role.lower())):
            items = _items(lines, track, key)
            same = [i for i in items if _value(lines[i]) == role.lower()]
            if add and not same:
                if not items:
                    return f"Could not find the {key} list for this track in config/search.yml."
                lines.insert(items[-1] + 1, f'      - "{value}"')
            elif not add:
                for i in reversed(same):
                    del lines[i]
        CONFIG.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return ""


def hidden_by(role: str) -> list[str]:
    """Words in this role that the "exclude_title_words" filter would hide."""
    try:
        words = yaml.safe_load(CONFIG.read_text(encoding="utf-8"))["filters"]["exclude_title_words"]
        return [str(w) for w in words if re.search(rf"\b{re.escape(str(w))}\b", role, re.I)]
    except Exception:
        return []

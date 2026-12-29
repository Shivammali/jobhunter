#!/usr/bin/env python3
"""
portal/server.py — Lightweight local web portal for the AI Job Search workspace.

Zero extra packages required (Python stdlib only). Binds strictly to 127.0.0.1.
Reads and writes directly to workspace files so CLI scripts, PROGRESS.md, and UI stay in sync.

SAFETY GUARANTEES:
  - Strictly human-in-the-loop: launching autofill opens a visible browser and NEVER clicks Submit.
  - Recruiter email action creates DRAFT-ONLY .md + .eml files and NEVER sends emails.
  - No personal data is hardcoded here; everything loads dynamically from local files.

Usage:
  .venv\\Scripts\\python.exe portal\\server.py [--port 8787]
"""
from __future__ import annotations

import argparse
import base64
import csv
import json
import mimetypes
import re
import subprocess
import sys
import threading
import time
import webbrowser
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

import ai_fill
import mailer
import roles

ROOT = Path(__file__).resolve().parent.parent
PORTAL_DIR = Path(__file__).resolve().parent
DATA_DIR = ROOT / "data"
RANKED_CSV = DATA_DIR / "jobs_scored" / "latest_ranked.csv"
TRACKER_JSON = DATA_DIR / "tracker.json"
DRAFTS_DIR = DATA_DIR / "email_drafts"
TG_PDF_DIR = DATA_DIR / "telegram_pdfs"
RESUME_DIR = ROOT / "resume"
IMPROVED_DIR = RESUME_DIR / "improved"
CAREER_OPS_DIR = ROOT / "career-ops"
EXTENSION_PROFILE_JSON = DATA_DIR / "extension_profile.json"
LOGINS_JSON = DATA_DIR / "logins.json"
LOGINS_CONFIRMED_JSON = DATA_DIR / "logins_confirmed.json"
BROWSER_LOG = DATA_DIR / "job_browser.log"

LOGIN_SITES = {
    "naukri": ("Naukri", "https://www.naukri.com/nlogin/login"),
    "linkedin": ("LinkedIn", "https://www.linkedin.com/login"),
    "indeed": ("Indeed", "https://secure.indeed.com/auth"),
    "foundit": ("Foundit", "https://www.foundit.in/rio/login/seeker"),
    "instahyre": ("Instahyre", "https://www.instahyre.com/login/"),
    "glassdoor": ("Glassdoor", "https://www.glassdoor.co.in/profile/login_input.htm"),
    "shine": ("Shine", "https://www.shine.com/myshine/login/"),
    "iimjobs": ("iimjobs", "https://www.iimjobs.com/login"),
    "unstop": ("Unstop", "https://unstop.com/auth/login"),
    "cutshort": ("Cutshort", "https://cutshort.io/"),
    "wellfound": ("Wellfound", "https://wellfound.com/login"),
    "bayt": ("Bayt", "https://www.bayt.com/en/login/"),
    "telegram": ("Telegram", "https://web.telegram.org/k/"),
}

BROWSER_LOCK = threading.Lock()
BROWSER: subprocess.Popen | None = None


def browser_open() -> bool:
    return BROWSER is not None and BROWSER.poll() is None


def send_to_browser(command: str) -> tuple[bool, str]:
    """Open the shared Job Browser if needed, then pass it one command."""
    global BROWSER
    with BROWSER_LOCK:
        started = not browser_open()
        if started:
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            with BROWSER_LOG.open("w", encoding="utf-8") as log:
                BROWSER = subprocess.Popen(
                    ["node", str(ROOT / "scripts" / "job_browser.mjs")],
                    cwd=str(ROOT), stdin=subprocess.PIPE, stdout=log, stderr=subprocess.STDOUT,
                    text=True, encoding="utf-8",
                )
        try:
            BROWSER.stdin.write(command + "\n")
            BROWSER.stdin.flush()
        except OSError:
            pass
        if started:
            time.sleep(4)
        if not browser_open():
            return False, "Job Browser could not start. Close any other Job Browser window and try again."
        return True, "Opened in the Job Browser window."


def open_in_user_browser(url: str) -> tuple[bool, str]:
    """Open a page in the user's own Chrome, or their default browser without it."""
    try:
        import winreg
        key = r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\chrome.exe"
        for hive in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
            try:
                subprocess.Popen([winreg.QueryValue(hive, key), url])
                return True, "Opened in Chrome."
            except OSError:
                pass
    except ImportError:
        pass
    if webbrowser.open(url):
        return True, "Opened in your browser."
    return False, "Could not open a browser."


# Application systems where the fill test reached a form without logging in.
DIRECT_FORM_SITES = ("zohorecruit", "keka", "greythr", "freshteam", "greenhouse", "lever", "dover", "bamboohr")


def apply_url(url: str) -> str:
    """Follow a freehire link to the employer's own page; other links are returned as they are."""
    if urlparse(url).netloc != "freehire.me":
        return url
    run = subprocess.run(["curl", "-s", "-o", "NUL" if sys.platform == "win32" else "/dev/null", "-w", "%{redirect_url}",
                          "-A", "Mozilla/5.0", "--max-time", "20", url], capture_output=True, text=True)
    return run.stdout.strip() or url


def read_json_file(path: Path) -> dict[str, Any]:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}


def login_status() -> dict[str, Any]:
    detected = read_json_file(LOGINS_JSON)
    confirmed = read_json_file(LOGINS_CONFIRMED_JSON)
    sites = []
    for key, (name, _url) in LOGIN_SITES.items():
        # Sign-ins happen in the user's own browser, so they are ticked by hand.
        # Telegram is read by the Job Browser, which detects its login.
        auto = key == "telegram"
        sites.append({"id": key, "name": name, "auto": auto,
                      "logged_in": bool((detected if auto else confirmed).get(key))})
    log = BROWSER_LOG.read_text(encoding="utf-8", errors="replace") if BROWSER_LOG.exists() else ""
    ranked = RANKED_CSV.stat().st_mtime if RANKED_CSV.exists() else 0
    return {"sites": sites, "browser_open": browser_open(), "log": log.splitlines()[-6:],
            "telegram_needed": telegram_groups_set() and not detected.get("telegram"), "ranked_at": ranked}


def telegram_groups_set() -> bool:
    try:
        import yaml  # type: ignore
        cfg = yaml.safe_load((ROOT / "config" / "search.yml").read_text(encoding="utf-8")) or {}
        return bool(cfg.get("telegram_groups"))
    except Exception:
        return False

ALLOWED_CV_FILES = {"cv.md", "cv-ba.md"}
SAFE_FILENAME_RE = re.compile(r"[^a-zA-Z0-9._\- ]+")

TASK_LOCK = threading.Lock()
TASK_STATE: dict[str, Any] = {
    "running": False,
    "name": "",
    "started_at": "",
    "finished_at": "",
    "exit_code": None,
    "logs": [],
}


def ensure_dirs() -> None:
    for d in (DATA_DIR / "jobs_raw", DATA_DIR / "jobs_scored", DRAFTS_DIR, TG_PDF_DIR, IMPROVED_DIR):
        d.mkdir(parents=True, exist_ok=True)


def load_tracker() -> dict[str, dict[str, Any]]:
    if not TRACKER_JSON.exists():
        return {}
    try:
        return json.loads(TRACKER_JSON.read_text(encoding="utf-8"))
    except Exception:
        return {}


def save_tracker(data: dict[str, dict[str, Any]]) -> None:
    TRACKER_JSON.parent.mkdir(parents=True, exist_ok=True)
    TRACKER_JSON.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def read_ranked_jobs() -> list[dict[str, Any]]:
    tracker = load_tracker()
    if not RANKED_CSV.exists():
        return []
    rows: list[dict[str, Any]] = []
    with RANKED_CSV.open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            key = (row.get("job_url") or f"{row.get('company','')}|{row.get('title','')}").strip().lower()
            meta = tracker.get(key, {})
            row["_key"] = key
            row["direct_form"] = str(row.get("source", "")).split(":")[-1] in DIRECT_FORM_SITES
            row["status"] = meta.get("status", "New")
            row["notes"] = meta.get("notes", "")
            row["updated_at"] = meta.get("updated_at", "")
            try:
                row["score"] = float(row.get("score") or 0)
            except ValueError:
                row["score"] = 0.0
            rows.append(row)
    rows.sort(key=lambda r: r["score"], reverse=True)
    return rows


def list_drafts() -> list[dict[str, Any]]:
    if not DRAFTS_DIR.exists():
        return []
    out: list[dict[str, Any]] = []
    for md in sorted(DRAFTS_DIR.glob("*.md"), reverse=True):
        eml = md.with_suffix(".eml")
        content = md.read_text(encoding="utf-8", errors="replace")
        to_m = re.search(r"\*\*To:\*\*\s*`?([^`\n]+)`?", content)
        sub_m = re.search(r"\*\*Subject:\*\*\s*(.+)", content)
        link = re.search(r"^Posting link: (\S+)", content, re.M)
        out.append({
            "sent": mailer.sent().get(md.name),
            "url": link.group(1) if link else "",
            "name": md.name,
            "eml_name": eml.name if eml.exists() else "",
            "to": to_m.group(1).strip() if to_m else "",
            "subject": sub_m.group(1).strip() if sub_m else md.stem,
            "modified": datetime.fromtimestamp(md.stat().st_mtime).strftime("%Y-%m-%d %H:%M"),
            "content": content,
        })
    return out


def save_resume(track: str, filename: str, body: bytes) -> str:
    """Put an uploaded PDF in resume/improved, named so that its track is found."""
    IMPROVED_DIR.mkdir(parents=True, exist_ok=True)
    backup = DATA_DIR / "backup" / "resumes"
    for old in IMPROVED_DIR.glob("*.pdf"):
        if re.search(rf"(^|[_ -]){track}([_ .-])", old.name, re.I):
            backup.mkdir(parents=True, exist_ok=True)
            old.replace(backup / f"{datetime.now():%Y%m%d_%H%M%S}_{old.name}")
    stem = SAFE_FILENAME_RE.sub("_", Path(filename).stem)
    stem = re.sub(r"(?i)(?<![a-z])(qa|ba|resume)(?![a-z])", "", stem)
    stem = re.sub(r"[_ .-]+", "_", stem).strip("_") or "My"
    name = f"{stem[:60]}_{track.upper()}_Resume.pdf"
    (IMPROVED_DIR / name).write_bytes(body)
    # Claude answers form questions from the CV text; make it if there is none yet.
    cv = CAREER_OPS_DIR / ("cv.md" if track == "qa" else "cv-ba.md")
    if not cv.exists():
        try:
            from pypdf import PdfReader
            text = "\n".join(p.extract_text() or "" for p in PdfReader(IMPROVED_DIR / name).pages).strip()
            if text:
                cv.write_text(text + "\n", encoding="utf-8")
        except Exception as error:  # the resume is saved either way
            print(f"Could not read the text of {name}: {error}")
    return name


def list_resumes() -> dict[str, Any]:
    originals = sorted(p.name for p in RESUME_DIR.glob("*.pdf")) if RESUME_DIR.exists() else []
    improved = sorted(p.name for p in IMPROVED_DIR.glob("*.pdf")) if IMPROVED_DIR.exists() else []
    cvs = {}
    for name in sorted(ALLOWED_CV_FILES):
        p = CAREER_OPS_DIR / name
        cvs[name] = p.read_text(encoding="utf-8", errors="replace") if p.exists() else ""
    return {"originals": originals, "improved": improved, "cvs": cvs}


def list_telegram_pdfs() -> list[dict[str, Any]]:
    if not TG_PDF_DIR.exists():
        return []
    state_file = TG_PDF_DIR / ".processed.json"
    processed = set()
    if state_file.exists():
        try:
            processed = set(json.loads(state_file.read_text(encoding="utf-8")).values())
        except Exception:
            pass
    out = []
    for p in sorted(TG_PDF_DIR.glob("*.pdf"), key=lambda x: x.stat().st_mtime, reverse=True):
        out.append({
            "name": p.name,
            "size_kb": round(p.stat().st_size / 1024, 1),
            "modified": datetime.fromtimestamp(p.stat().st_mtime).strftime("%Y-%m-%d %H:%M"),
            "processed": p.name in processed,
        })
    return out


def load_extension_profile() -> dict[str, Any]:
    """Combine career-ops/config/profile.yml with local custom Q&A bank (data/extension_profile.json)."""
    profile_yml = CAREER_OPS_DIR / "config" / "profile.yml"
    cand: dict[str, Any] = {}
    loc: dict[str, Any] = {}
    comp: dict[str, Any] = {}
    india: dict[str, Any] = {}
    if profile_yml.exists():
        raw = profile_yml.read_text(encoding="utf-8", errors="replace")
        try:
            import yaml  # type: ignore
            parsed = yaml.safe_load(raw) or {}
            cand = parsed.get("candidate") or {}
            loc = parsed.get("location") or {}
            comp = parsed.get("compensation") or {}
            india = parsed.get("india_form_defaults") or {}
        except Exception:
            pass

    custom: dict[str, Any] = {"extra_qa": [], "fields": {}}
    if EXTENSION_PROFILE_JSON.exists():
        try:
            custom = json.loads(EXTENSION_PROFILE_JSON.read_text(encoding="utf-8"))
        except Exception:
            pass

    full_name = str(cand.get("full_name") or "").strip()
    parts = full_name.split()
    first_name = parts[0] if parts else ""
    last_name = parts[-1] if len(parts) > 1 else ""

    base_fields = {
        "full_name": full_name,
        "first_name": first_name,
        "last_name": last_name,
        "email": str(cand.get("email") or ""),
        "phone": str(cand.get("phone") or ""),
        "location": str(cand.get("location") or ""),
        "city": str(loc.get("city") or ""),
        "country": str(loc.get("country") or "India"),
        "linkedin": str(cand.get("linkedin") or ""),
        "github": str(cand.get("github") or ""),
        "portfolio": str(cand.get("portfolio_url") or ""),
        "years_of_experience": str(cand.get("years_of_experience") or ""),
        "notice_period": str(cand.get("notice_period") or india.get("availability") or ""),
        "notice_period_days": str(india.get("notice_period_days") if india.get("notice_period_days") is not None else ""),
        "relocation": "Yes" if (cand.get("relocation") or india.get("open_to_relocation")) else "",
        "preferred_cities": ", ".join(loc.get("preferred_cities") or []),
        "authorized_in": ", ".join(loc.get("authorized_in") or []),
        "needs_sponsorship": "Yes" if loc.get("needs_sponsorship") else "No",
        "current_ctc": str(comp.get("current_ctc") or ""),
        "expected_ctc": str(comp.get("target_range") or ""),
    }
    # User overrides saved in the extension win
    for k, v in (custom.get("fields") or {}).items():
        if str(v).strip():
            base_fields[k] = str(v).strip()

    # Pull crisp summary snippets from cv.md / cv-ba.md if available
    def extract_summary(fname: str) -> str:
        p = CAREER_OPS_DIR / fname
        if not p.exists():
            return ""
        txt = p.read_text(encoding="utf-8", errors="replace")
        m = re.search(r"##\s+Professional Summary\s+([\s\S]+?)(?:\n---|\n##\s+)", txt, re.I)
        if not m:
            return ""
        return re.sub(r"\*\*|\*", "", m.group(1)).strip()

    return {
        "fields": base_fields,
        "extra_qa": custom.get("extra_qa") or [],
        "claude_answers": ai_fill.saved_answers(),
        "summaries": {
            "qa": extract_summary("cv.md"),
            "ba": extract_summary("cv-ba.md"),
        },
        "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
    }


def start_background_task(name: str, commands: list[list[str]]) -> tuple[bool, str]:
    with TASK_LOCK:
        if TASK_STATE["running"]:
            return False, f"Task already running: {TASK_STATE['name']}"
        TASK_STATE.update({
            "running": True,
            "name": name,
            "started_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "finished_at": "",
            "exit_code": None,
            "logs": [f"[{datetime.now().strftime('%H:%M:%S')}] Starting: {name}"],
        })

    def runner() -> None:
        code = 0
        try:
            for cmd in commands:
                with TASK_LOCK:
                    TASK_STATE["logs"].append(f"$ {' '.join(cmd)}")
                proc = subprocess.Popen(
                    cmd,
                    cwd=str(ROOT),
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                )
                assert proc.stdout is not None
                for line in proc.stdout:
                    with TASK_LOCK:
                        TASK_STATE["logs"].append(line.rstrip("\r\n"))
                        if len(TASK_STATE["logs"]) > 500:
                            TASK_STATE["logs"] = TASK_STATE["logs"][-500:]
                rc = proc.wait()
                if rc != 0:
                    code = rc
                    with TASK_LOCK:
                        TASK_STATE["logs"].append(f"[WARN] Command exited with code {rc}")
        except Exception as exc:
            code = 1
            with TASK_LOCK:
                TASK_STATE["logs"].append(f"[ERROR] {exc}")
        finally:
            with TASK_LOCK:
                TASK_STATE["running"] = False
                TASK_STATE["exit_code"] = code
                TASK_STATE["finished_at"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
                TASK_STATE["logs"].append(f"[{datetime.now().strftime('%H:%M:%S')}] Finished (exit {code}).")

    threading.Thread(target=runner, daemon=True).start()
    return True, "Started"


LOCAL_ORIGIN_RE = re.compile(r"^((chrome|moz)-extension://|http://(127\.0\.0\.1|localhost)(:\d+)?$)")


class PortalHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        pass  # Keep console clean

    def _cors_headers(self) -> None:
        origin = self.headers.get("Origin") or ""
        if LOCAL_ORIGIN_RE.match(origin):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._cors_headers()
        self.end_headers()

    def send_json(self, payload: Any, status: int = 200) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self._cors_headers()
        self.end_headers()
        self.wfile.write(raw)

    def read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length > 0 else b"{}"
        return json.loads(body.decode("utf-8"))

    def safe_serve_file(self, base: Path, rel_name: str, as_attachment: bool = False) -> None:
        clean = Path(unquote(rel_name)).name
        target = (base / clean).resolve()
        if base.resolve() not in target.parents or not target.is_file():
            self.send_json({"error": "File not found"}, 404)
            return
        mime, _ = mimetypes.guess_type(str(target))
        data = target.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", mime or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        if as_attachment:
            self.send_header("Content-Disposition", f'attachment; filename="{clean}"')
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        if path == "/" or path == "/index.html":
            index = PORTAL_DIR / "index.html"
            raw = index.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return

        if path == "/api/overview":
            jobs = read_ranked_jobs()
            counts = {"New": 0, "Saved": 0, "Preparing": 0, "Applied": 0, "Interview": 0, "Rejected": 0, "Skip": 0}
            for j in jobs:
                counts[j["status"]] = counts.get(j["status"], 0) + 1
            todo = [j for j in jobs if j["status"] not in ("Applied", "Interview", "Rejected", "Skip")]
            self.send_json({
                "total_ranked": len(todo),
                "top_matches": sum(1 for j in todo if j["score"] >= 4.0),
                "emails_sent": len(mailer.sent()),
                "telegram_pdfs": len(list_telegram_pdfs()),
                "status_counts": counts,
                "sources": sorted({j.get("source", "") for j in jobs if j.get("source")}),
                "task": TASK_STATE,
            })
            return

        if path == "/api/roles":
            self.send_json({"roles": roles.listing()})
            return

        if path == "/api/jobs":
            self.send_json({"jobs": read_ranked_jobs()})
            return

        if path == "/api/questions":
            self.send_json({"questions": ai_fill.list_questions()})
            return

        if path == "/api/logins":
            self.send_json(login_status())
            return

        if path == "/api/drafts":
            self.send_json({"drafts": list_drafts()})
            return

        if path == "/api/resumes":
            self.send_json(list_resumes())
            return

        # Resume as JSON: download managers (e.g. IDM) hijack plain PDF requests.
        if path == "/api/resume_data":
            track = (parse_qs(parsed.query).get("track") or ["qa"])[0].lower()
            if track in ("qa", "ba"):
                for name in list_resumes()["improved"]:
                    if re.search(rf"(^|[_ -]){track}([_ .-])", name, re.I):
                        data = (IMPROVED_DIR / name).read_bytes()
                        self.send_json({"name": name, "b64": base64.b64encode(data).decode("ascii")})
                        return
            self.send_json({"error": "No resume for this track"}, 404)
            return

        if path == "/api/telegram_pdfs":
            self.send_json({"pdfs": list_telegram_pdfs()})
            return

        if path == "/api/profile":
            self.send_json(load_extension_profile())
            return

        if path == "/api/ai_fill":
            job_id = (parse_qs(parsed.query).get("id") or [""])[0]
            self.send_json(ai_fill.JOBS.get(job_id, {"state": "error", "error": "Unknown job"}))
            return

        if path == "/api/apply_url":
            url = (parse_qs(parsed.query).get("url") or [""])[0]
            self.send_json({"url": apply_url(url) if url.startswith(("http://", "https://")) else ""})
            return

        if path == "/api/task/status":
            with TASK_LOCK:
                self.send_json(dict(TASK_STATE))
            return

        if path.startswith("/files/improved/"):
            self.safe_serve_file(IMPROVED_DIR, path[len("/files/improved/"):])
            return

        if path.startswith("/files/original/"):
            self.safe_serve_file(RESUME_DIR, path[len("/files/original/"):])
            return

        if path.startswith("/files/drafts/"):
            self.safe_serve_file(DRAFTS_DIR, path[len("/files/drafts/"):], as_attachment=True)
            return

        self.send_json({"error": "Not found"}, 404)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        # Other websites must not be able to drive this portal or its browser.
        origin = self.headers.get("Origin") or ""
        if origin and not LOCAL_ORIGIN_RE.match(origin):
            self.send_json({"error": "Forbidden origin"}, 403)
            return

        if path == "/api/ai_fill":
            self.send_json({"id": ai_fill.start(self.read_json(), load_extension_profile())})
            return

        if path == "/api/profile/save":
            data = self.read_json()
            custom = {
                "fields": data.get("fields") or {},
                "extra_qa": data.get("extra_qa") or [],
                "updated_at": datetime.now().strftime("%Y-%m-%d %H:%M"),
            }
            EXTENSION_PROFILE_JSON.parent.mkdir(parents=True, exist_ok=True)
            EXTENSION_PROFILE_JSON.write_text(json.dumps(custom, indent=2, ensure_ascii=False), encoding="utf-8")
            self.send_json({"ok": True, "profile": load_extension_profile()})
            return

        if path == "/api/questions/save":
            data = self.read_json()
            ok = ai_fill.save_answer(*(str(data.get(k) or "") for k in ("section", "question", "answer")))
            self.send_json({"ok": True} if ok else {"error": "Question not found. Reload the page."}, 200 if ok else 404)
            return

        if path == "/api/job/update":
            data = self.read_json()
            key = str(data.get("key") or "").strip().lower()
            if not key:
                self.send_json({"error": "Missing key"}, 400)
                return
            tracker = load_tracker()
            entry = tracker.get(key, {})
            if "status" in data:
                entry["status"] = str(data["status"])
            if "notes" in data:
                entry["notes"] = str(data["notes"])
            entry["updated_at"] = datetime.now().strftime("%Y-%m-%d %H:%M")
            tracker[key] = entry
            save_tracker(tracker)
            self.send_json({"ok": True, "entry": entry})
            return

        if path == "/api/roles":
            if not re.match(r"^http://(127\.0\.0\.1|localhost)(:\d+)?$", origin):
                self.send_json({"error": "Use the portal page for this"}, 403)
                return
            data = self.read_json()
            role, add = str(data.get("role") or ""), bool(data.get("add"))
            error = roles.change(role, str(data.get("track") or ""), add)
            self.send_json({"error": error} if error else {"roles": roles.listing(), "hidden_by": roles.hidden_by(role) if add else []},
                           400 if error else 200)
            return

        if path == "/api/draft/sent":
            # Only this portal's own page: not another website, a script or a browser extension.
            if not re.match(r"^http://(127\.0\.0\.1|localhost)(:\d+)?$", origin):
                self.send_json({"error": "Use the portal page for this"}, 403)
                return
            data = self.read_json()
            draft = next((d for d in list_drafts() if d["name"] == data.get("name")), None)
            if not draft:
                self.send_json({"error": "Draft not found"}, 404)
                return
            mailer.mark_sent(draft["name"], draft["to"], "gmail", bool(data.get("sent", True)))
            self.send_json({"ok": True, "url": draft["url"]})
            return

        if path == "/api/draft/create":
            data = self.read_json()
            to = str(data.get("to") or "").strip()
            company = str(data.get("company") or "Company").strip()
            role = str(data.get("role") or "Role").strip()
            track = str(data.get("track") or "qa").strip()
            url = str(data.get("url") or "").strip()
            if not to:
                self.send_json({"error": "Recruiter email (--to) is required"}, 400)
                return
            cmd = [
                sys.executable, str(ROOT / "scripts" / "draft_recruiter_email.py"),
                "--to", to, "--company", company, "--role", role,
                "--track", track if track in ("qa", "ba") else "qa",
            ]
            if url:
                cmd += ["--url", url]
            res = subprocess.run(cmd, cwd=str(ROOT), capture_output=True, text=True, timeout=30)
            if res.returncode != 0:
                self.send_json({"error": res.stderr or res.stdout}, 500)
                return
            self.send_json({"ok": True, "output": res.stdout})
            return

        if path == "/api/naukri/login_collect":
            # Collecting needs the separate Job Browser's own login; never open it unasked.
            if read_json_file(LOGINS_JSON).get("naukri"):
                ok, msg = send_to_browser("collect")
                if ok:
                    msg = "Collecting in the Job Browser."
            else:
                ok, msg = False, "Collect cannot read your Chrome login. Use Scrape for Naukri jobs without login."
            self.send_json({"ok": ok, "message": msg, "error": "" if ok else msg}, 200 if ok else 500)
            return

        if path == "/api/telegram/login_collect":
            ok, msg = send_to_browser("collect telegram")
            if ok:
                msg = "Opening Telegram in the Job Browser. Log in there if asked; collecting then starts by itself."
            self.send_json({"ok": ok, "message": msg, "error": "" if ok else msg}, 200 if ok else 500)
            return

        if path == "/api/browser/open":
            data = self.read_json()
            site = LOGIN_SITES.get(str(data.get("site") or ""))
            url = site[1] if site else str(data.get("url") or "").strip()
            if not re.match(r"^https?://\S+$", url):
                self.send_json({"error": "Valid http(s) URL required"}, 400)
                return
            ok, msg = send_to_browser(url) if site and data["site"] == "telegram" else open_in_user_browser(url)
            self.send_json({"ok": ok, "message": msg, "error": "" if ok else msg}, 200 if ok else 500)
            return

        if path == "/api/browser/confirm":
            data = self.read_json()
            key = str(data.get("site") or "")
            if key not in LOGIN_SITES:
                self.send_json({"error": "Unknown site"}, 400)
                return
            confirmed = read_json_file(LOGINS_CONFIRMED_JSON)
            confirmed[key] = bool(data.get("logged_in"))
            LOGINS_CONFIRMED_JSON.parent.mkdir(parents=True, exist_ok=True)
            LOGINS_CONFIRMED_JSON.write_text(json.dumps(confirmed), encoding="utf-8")
            self.send_json({"ok": True})
            return

        if path == "/api/cv/save":
            data = self.read_json()
            name = str(data.get("name") or "")
            content = str(data.get("content") or "")
            if name not in ALLOWED_CV_FILES:
                self.send_json({"error": "Invalid CV file"}, 400)
                return
            (CAREER_OPS_DIR / name).write_text(content, encoding="utf-8")
            self.send_json({"ok": True})
            return

        if path == "/api/cv/render":
            data = self.read_json()
            name = str(data.get("name") or "cv.md")
            if name not in ALLOWED_CV_FILES:
                self.send_json({"error": "Invalid CV file"}, 400)
                return
            out_name = "QA_Resume_ATS.pdf" if name == "cv.md" else "BA_Resume_ATS.pdf"
            existing = sorted(IMPROVED_DIR.glob("*QA*.pdf" if name == "cv.md" else "*BA*.pdf"))
            if existing:
                out_name = existing[0].name
            out_rel = f"resume/improved/{out_name}"
            ok, msg = start_background_task(
                f"Render {out_name}",
                [["node", str(ROOT / "scripts" / "render_cv_pdf.mjs"), "--in", f"career-ops/{name}", "--out", out_rel]],
            )
            self.send_json({"ok": ok, "message": msg}, 200 if ok else 409)
            return

        if path == "/api/resume/upload":
            if not re.match(r"^http://(127\.0\.0\.1|localhost)(:\d+)?$", origin):
                self.send_json({"error": "Use the portal page for this"}, 403)
                return
            qs = parse_qs(parsed.query)
            track = (qs.get("track") or [""])[0]
            length = int(self.headers.get("Content-Length") or 0)
            if track not in ("qa", "ba") or length <= 0 or length > 10 * 1024 * 1024:
                self.send_json({"error": "Choose a PDF smaller than 10 MB."}, 400)
                return
            body = self.rfile.read(length)
            if not body.startswith(b"%PDF"):
                self.send_json({"error": "That file is not a PDF."}, 400)
                return
            self.send_json({"ok": True, "name": save_resume(track, (qs.get("name") or ["My"])[0], body)})
            return

        if path == "/api/telegram_pdf/upload":
            qs = parse_qs(parsed.query)
            raw_name = (qs.get("name") or ["upload.pdf"])[0]
            clean_name = SAFE_FILENAME_RE.sub("_", Path(raw_name).name)
            if not clean_name.lower().endswith(".pdf"):
                clean_name += ".pdf"
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0 or length > 50 * 1024 * 1024:
                self.send_json({"error": "Invalid file size"}, 400)
                return
            body = self.rfile.read(length)
            dest = TG_PDF_DIR / clean_name
            dest.write_bytes(body)
            self.send_json({"ok": True, "name": clean_name, "size_kb": round(len(body) / 1024, 1)})
            return

        if path == "/api/task/start":
            data = self.read_json()
            action = str(data.get("action") or "")
            freehire = bool(data.get("include_freehire", False))
            hours_old = int(data.get("hours_old") or 72)
            py = sys.executable

            score_cmd = [py, str(ROOT / "scripts" / "score_and_merge.py")]
            if freehire:
                score_cmd.append("--include-freehire")

            actions = {
                "scrape_boards": ("Scrape All JobSpy Boards (Naukri, LinkedIn, Indeed, Glassdoor, Bayt)", [[py, str(ROOT / "scripts" / "scrape_jobs.py"), "--hours-old", str(hours_old)]]),
                "scrape_extra": ("Scrape freehire + career-ops Feeds", [[py, str(ROOT / "scripts" / "scrape_extra_sources.py")]]),
                "scrape_telegram": ("Scrape Public Telegram Channels", [[py, str(ROOT / "scripts" / "scrape_telegram_public.py"), "--days", "3"]]),
                "parse_pdfs": ("Parse Telegram PDFs", [[py, str(ROOT / "scripts" / "parse_telegram_pdf.py")]]),
                "rescore": ("Merge & Re-Score Jobs", [score_cmd]),
                "full_pipeline": (
                    "Full Daily Pipeline (All Sources)",
                    [
                        [py, str(ROOT / "scripts" / "scrape_jobs.py"), "--hours-old", str(hours_old)],
                        [py, str(ROOT / "scripts" / "scrape_extra_sources.py")],
                        [py, str(ROOT / "scripts" / "scrape_telegram_public.py"), "--days", "3"],
                        [py, str(ROOT / "scripts" / "parse_telegram_pdf.py")],
                        score_cmd,
                    ],
                ),
            }
            if action not in actions:
                self.send_json({"error": f"Unknown action: {action}"}, 400)
                return
            label, cmds = actions[action]
            ok, msg = start_background_task(label, cmds)
            self.send_json({"ok": ok, "message": msg}, 200 if ok else 409)
            return

        self.send_json({"error": "Not found"}, 404)


def main() -> int:
    parser = argparse.ArgumentParser(description="Start the local AI Job Search Portal")
    parser.add_argument("--port", type=int, default=8787)
    parser.add_argument("--no-open", action="store_true")
    args = parser.parse_args()

    ensure_dirs()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), PortalHandler)
    url = f"http://127.0.0.1:{args.port}"
    print(f"AI Job Search Local Portal running at {url}")
    print("Press Ctrl+C to stop. (Human-in-the-loop: NEVER auto-submits or auto-sends.)")
    if not args.no_open:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down portal.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

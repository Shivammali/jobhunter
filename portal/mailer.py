"""Send one recruiter email through the user's own Gmail, only when they press Send in the portal."""
from __future__ import annotations

import json
import smtplib
import threading
from datetime import datetime
from email import message_from_bytes, policy
from email.message import EmailMessage
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
SETTINGS = DATA / "mail_settings.json"  # private: holds the Gmail app password
SENT = DATA / "sent_emails.json"
LOCK = threading.Lock()  # one send at a time, so a double click cannot send twice


def _load(path: Path) -> dict:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def _save(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")


def address() -> str:
    """The Gmail address set up for sending, or '' . The password is never given out."""
    s = _load(SETTINGS)
    return s.get("address", "") if s.get("password") else ""


def save_settings(user: str, password: str) -> str:
    """Check the sign-in with Gmail before saving. Returns an error message, or ''."""
    user, password = user.strip(), password.replace(" ", "")
    if not user and not password:
        SETTINGS.unlink(missing_ok=True)
        return ""
    if "@" not in user or not password:
        return "Enter your Gmail address and the app password."
    try:
        with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=30) as smtp:
            smtp.login(user, password)
    except (smtplib.SMTPException, OSError, UnicodeError) as exc:
        return f"Gmail did not accept this sign-in ({type(exc).__name__}). Use an app password, not your normal password."
    _save(SETTINGS, {"address": user, "password": password})
    return ""


def sent() -> dict:
    return _load(SENT)


def mark_sent(name: str, to: str, how: str, on: bool = True) -> None:
    data = sent()
    if on:
        data[name] = {"to": to, "how": how, "at": datetime.now().strftime("%Y-%m-%d %H:%M")}
    else:
        data.pop(name, None)
    _save(SENT, data)


def send(eml: Path, name: str, subject: str, body: str) -> str:
    """Send this draft with the text shown on screen and its resume. Returns an error message, or ''."""
    with LOCK:
        if name in sent():
            return "This email was already sent."
        settings = _load(SETTINGS)
        if not address():
            return "Set up sending first."
        if not eml.exists():
            return "Draft file not found."
        draft = message_from_bytes(eml.read_bytes(), policy=policy.default)
        files = list(draft.iter_attachments())
        if not files:
            return "This draft has no resume attached. Put your PDF in resume/improved and draft it again."
        to = str(draft["To"] or "")
        if not to or not subject.strip() or not body.strip():
            return "The address, subject and message must not be empty."
        msg = EmailMessage()
        msg["From"], msg["To"], msg["Subject"] = settings["address"], to, " ".join(subject.split())
        msg.set_content(body)
        for f in files:
            msg.add_attachment(f.get_payload(decode=True), maintype="application", subtype="pdf", filename=f.get_filename())
        try:
            with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=60) as smtp:
                smtp.login(settings["address"], settings["password"])
                smtp.send_message(msg)
        except (smtplib.SMTPException, OSError, UnicodeError, ValueError) as exc:
            return f"Not sent: {str(exc)[:200]}"
        mark_sent(name, to, "portal")
        return ""

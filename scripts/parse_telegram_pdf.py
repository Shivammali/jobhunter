#!/usr/bin/env python3
"""
parse_telegram_pdf.py — Extract jobs, apply URLs, and recruiter emails from daily Telegram PDFs.

Reads PDFs from ./data/telegram_pdfs/ (or --pdf <file>), extracts:
  - Full page text (via pdfplumber / pypdf)
  - Embedded PDF hyperlink annotations (/URI) — crucial for "Apply Here" buttons
  - Plaintext URLs & recruiter email addresses (mailto: or regex)
Writes normalized JSONL to ./data/jobs_raw/telegram_jobs.jsonl and skips already-processed PDFs
(tracked by SHA-256 hash in ./data/telegram_pdfs/.processed.json).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import quote

try:
    from pypdf import PdfReader
except ImportError as exc:
    sys.exit(f"Missing pypdf ({exc}). Activate .venv and run: pip install pypdf pdfplumber")

try:
    import pdfplumber
except ImportError:
    pdfplumber = None

ROOT = Path(__file__).resolve().parent.parent
PDF_DIR = ROOT / "data" / "telegram_pdfs"
OUT_JSONL = ROOT / "data" / "jobs_raw" / "telegram_jobs.jsonl"
STATE_FILE = PDF_DIR / ".processed.json"

URL_RE = re.compile(r"https?://[^\s<>\"')\]]+", re.IGNORECASE)
EMAIL_RE = re.compile(r"\b[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}\b")
SKIP_URL_PARTS = ("t.me/", "telegram.me/", "instagram.com/", "youtube.com/", "twitter.com/", "x.com/", "facebook.com/", "chat.whatsapp.com/", "wa.link/", "wa.me/")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def extract_links_and_text(pdf_path: Path) -> list[dict[str, Any]]:
    pages: list[dict[str, Any]] = []
    reader = PdfReader(str(pdf_path))
    plumber_pdf = pdfplumber.open(str(pdf_path)) if pdfplumber else None
    try:
        for idx, page in enumerate(reader.pages):
            text = ""
            if plumber_pdf and idx < len(plumber_pdf.pages):
                text = plumber_pdf.pages[idx].extract_text() or ""
            if not text:
                text = page.extract_text() or ""

            uris: list[str] = []
            annots = page.get("/Annots") or []
            for annot_ref in annots:
                try:
                    annot = annot_ref.get_object()
                    action = annot.get("/A")
                    if action and "/URI" in action:
                        uri = str(action["/URI"]).strip()
                        if uri:
                            uris.append(uri)
                except Exception:
                    continue

            text_urls = URL_RE.findall(text)
            all_urls: list[str] = []
            seen: set[str] = set()
            for u in uris + text_urls:
                u_clean = u.rstrip(".,;:)")
                low = u_clean.lower()
                if u_clean in seen:
                    continue
                seen.add(u_clean)
                all_urls.append(u_clean)

            emails = sorted({e.lower() for e in EMAIL_RE.findall(text)})
            for u in all_urls:
                if u.lower().startswith("mailto:"):
                    emails.append(u[7:].split("?")[0].strip().lower())
            emails = sorted(set(emails))

            pages.append({
                "page": idx + 1,
                "text": text,
                "urls": [u for u in all_urls if not u.lower().startswith("mailto:")],
                "emails": emails,
            })
    finally:
        if plumber_pdf:
            plumber_pdf.close()
    return pages


def classify_url(url: str) -> str:
    low = url.lower()
    if "naukri.com" in low:
        return "naukri"
    if "linkedin.com" in low:
        return "linkedin"
    if "greenhouse.io" in low:
        return "greenhouse"
    if "lever.co" in low:
        return "lever"
    if "ashbyhq.com" in low:
        return "ashby"
    if "workday" in low or "myworkdayjobs" in low:
        return "workday"
    return "direct"


def is_social_noise(url: str) -> bool:
    low = url.lower()
    return any(part in low for part in SKIP_URL_PARTS)


def field(block: str, name: str) -> str:
    m = re.search(rf"(?im)^\s*{name}\s*:[ \t]*(.+)$", block)
    return m.group(1).strip(" .,") if m else ""


def posted_date(text: str) -> str:
    """The date printed on the list, e.g. 23-September-2026."""
    m = re.search(r"\b(\d{1,2})[- ]([A-Za-z]{3,9})[- ](20\d\d)\b", text)
    if m:
        try:
            return datetime.strptime(f"{m[1]} {m[2][:3]} {m[3]}", "%d %b %Y").strftime("%Y-%m-%d")
        except ValueError:
            pass
    return ""


def listed_jobs(pdf_path: Path, pages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Job lists written as "Company: / Location: / Job Title: ... resume at: email" blocks."""
    entries: list[dict[str, Any]] = []
    now = datetime.now(timezone.utc).isoformat()
    text = "\n".join(p["text"] for p in pages)
    posted = posted_date(text)
    for block in re.split(r"(?im)^(?=\s*Company\s*:)", text):
        company, title = field(block, "Company"), field(block, "(?:Job Title|Position|Role)")
        email = EMAIL_RE.search(block)
        if not (company and title and email):
            continue
        block = block[:email.end()].strip()  # the rest is page headers and adverts
        location = field(block, "Location")
        if location.lower() == "not mentioned":
            location = ""
        address = email.group(0).lower()
        link = f"mailto:{address}?subject={quote(f'{title} - {company}')}"
        entries.append({
            "source": "telegram_pdf:email",
            "pdf_file": pdf_path.name,
            "title": title,
            "company": company,
            "location": location,
            "is_remote": "remote" in location.lower(),
            "job_url": link,
            "job_url_direct": link,
            "emails": address,
            "description": block[:4000],
            "date_posted": posted,
            "scraped_at": now,
        })
    return entries


def build_entries(pdf_path: Path, pages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    listed = listed_jobs(pdf_path, pages)
    if listed:
        return listed

    entries: list[dict[str, Any]] = []
    seen_keys: set[str] = set()
    now = datetime.now(timezone.utc).isoformat()

    for p in pages:
        lines = [ln.strip() for ln in p["text"].splitlines() if ln.strip()]
        snippet = " | ".join(lines[:4])[:220]
        apply_urls = [u for u in p["urls"] if not is_social_noise(u)]

        for url in apply_urls:
            key = url.lower()
            if key in seen_keys:
                continue
            seen_keys.add(key)
            entries.append({
                "source": f"telegram_pdf:{classify_url(url)}",
                "pdf_file": pdf_path.name,
                "page": p["page"],
                "title": snippet,
                "company": "",
                "location": "",
                "is_remote": "remote" in p["text"].lower(),
                "job_url": url,
                "job_url_direct": url,
                "emails": ", ".join(p["emails"]),
                "description": p["text"][:4000],
                "scraped_at": now,
            })

        # Also capture email-only postings on a page with no external job links
        if not apply_urls and p["emails"]:
            for email in p["emails"]:
                key = f"mailto:{email}:p{p['page']}"
                if key in seen_keys:
                    continue
                seen_keys.add(key)
                entries.append({
                    "source": "telegram_pdf:email",
                    "pdf_file": pdf_path.name,
                    "page": p["page"],
                    "title": snippet,
                    "company": "",
                    "location": "",
                    "is_remote": "remote" in p["text"].lower(),
                    "job_url": f"mailto:{email}",
                    "job_url_direct": f"mailto:{email}",
                    "emails": email,
                    "description": p["text"][:4000],
                    "scraped_at": now,
                })

    return entries


def main() -> int:
    parser = argparse.ArgumentParser(description="Parse daily Telegram job PDFs")
    parser.add_argument("--pdf", type=Path, help="Parse a single specific PDF")
    parser.add_argument("--force", action="store_true", help="Re-parse PDFs even if already processed")
    args = parser.parse_args()

    PDF_DIR.mkdir(parents=True, exist_ok=True)
    OUT_JSONL.parent.mkdir(parents=True, exist_ok=True)

    state: dict[str, str] = {}
    if STATE_FILE.exists():
        state = json.loads(STATE_FILE.read_text(encoding="utf-8"))

    targets = [args.pdf] if args.pdf else sorted(PDF_DIR.glob("*.pdf"))
    if not targets:
        print(f"No PDFs found in {PDF_DIR}. Drop daily Telegram PDFs there and re-run.")
        return 0

    new_entries: list[dict[str, Any]] = []
    for pdf in targets:
        digest = sha256_file(pdf)
        if not args.force and digest in state:
            print(f"Skipping already processed: {pdf.name}")
            continue
        print(f"Parsing: {pdf.name}")
        pages = extract_links_and_text(pdf)
        entries = build_entries(pdf, pages)
        print(f"  -> {len(pages)} page(s), {len(entries)} job link/email entries extracted")
        new_entries.extend(entries)
        state[digest] = pdf.name

    if new_entries:
        with OUT_JSONL.open("a", encoding="utf-8") as f:
            for e in new_entries:
                f.write(json.dumps(e, ensure_ascii=False) + "\n")
        print(f"\nAppended {len(new_entries)} entries to {OUT_JSONL}")

    STATE_FILE.write_text(json.dumps(state, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

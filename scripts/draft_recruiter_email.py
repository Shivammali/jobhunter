#!/usr/bin/env python3
"""
draft_recruiter_email.py — Generate a tailored, DRAFT-ONLY recruiter email (.md + .eml)
from your local ./career-ops/config/profile.yml and chosen CV.

SAFETY RULE: This script NEVER sends any email. It writes drafts to ./data/email_drafts/
for human review & manual sending (or creating a Gmail draft via the Gmail plugin).
"""
from __future__ import annotations

import argparse
import re
import sys
from datetime import datetime
from email.message import EmailMessage
from pathlib import Path

try:
    import yaml
except ImportError:
    sys.exit("PyYAML is required. Install with: pip install pyyaml")

ROOT = Path(__file__).resolve().parent.parent
PROFILE_PATH = ROOT / "career-ops" / "config" / "profile.yml"
DRAFTS_DIR = ROOT / "data" / "email_drafts"
# Your own wording, kept out of git: qa.txt / ba.txt with {role} and {company}.
TEMPLATES_DIR = ROOT / "data" / "email_templates"


def from_template(track: str, role: str, company: str) -> str:
    path = TEMPLATES_DIR / f"{track}.txt"
    if not path.exists():
        return ""
    if company.strip().lower() in ("", "company"):
        company = "your organization"
    return path.read_text(encoding="utf-8-sig").replace("{role}", role).replace("{company}", company).strip() + "\n"


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:50] or "draft"


def main() -> int:
    parser = argparse.ArgumentParser(description="Draft a recruiter outreach email (never sends)")
    parser.add_argument("--to", required=True, help="Recruiter email address")
    parser.add_argument("--company", required=True, help="Company name")
    parser.add_argument("--role", required=True, help="Exact role title")
    parser.add_argument("--track", choices=["qa", "ba"], default="qa", help="Which resume angle to use")
    parser.add_argument("--url", default="", help="Job posting URL (optional)")
    parser.add_argument("--notes", default="", help="Optional specific hook from the JD")
    args = parser.parse_args()

    if not PROFILE_PATH.exists():
        sys.exit(f"Profile not found: {PROFILE_PATH}. Copy config/profile.example.yml and fill it in.")

    profile = yaml.safe_load(PROFILE_PATH.read_text(encoding="utf-8")) or {}
    cand = profile.get("candidate", {})
    name = cand.get("full_name", "[Your Name]")
    email = cand.get("email", "")
    phone = cand.get("phone", "")
    yoe = cand.get("years_of_experience", 3)
    location = cand.get("location", "")
    notice = cand.get("notice_period", "Immediate Joiner")
    linkedin = cand.get("linkedin", "")

    # Your own bullet points live in profile.yml (email_highlights), never in this file.
    points = (profile.get("email_highlights") or {}).get(args.track) or (profile.get("narrative") or {}).get("superpowers") or [
        f"{yoe} years of relevant experience (see the attached resume)"]
    highlights = "\n".join(f"- {p}" for p in points)
    cv_hint = f"your {args.track.upper()} PDF resume in ./resume/ (or tailored PDF from ./career-ops/output/)"

    extra = f"\n{args.notes.strip()}\n" if args.notes.strip() else ""
    ref = f"Posting link: {args.url}\n" if args.url else ""
    sig_links = f"\nLinkedIn: {linkedin}" if linkedin else ""

    subject = f"Application for {args.role} — {name} ({yoe} yrs | {notice})"
    body = f"""Hi Hiring Team at {args.company},

I am writing to express my interest in the {args.role} role at {args.company}.
{ref}
A quick snapshot of my background:
{highlights}
{extra}
I am currently based in {location}, available as an {notice}, and open to remote, hybrid, or relocation opportunities.

I have attached my updated resume for your review. I would welcome the opportunity to discuss how my experience can contribute to your team.

Best regards,
{name}
Phone: {phone}
Email: {email}{sig_links}
"""
    body = from_template(args.track, args.role, args.company) or body

    DRAFTS_DIR.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    base = DRAFTS_DIR / f"{stamp}_{slugify(args.company)}_{slugify(args.role)}"

    md_path = base.with_suffix(".md")
    md_path.write_text(
        f"# Recruiter Email Draft — REVIEW BEFORE SENDING\n\n"
        f"- **To:** `{args.to}`\n"
        f"- **Subject:** {subject}\n"
        f"- **Track:** `{args.track}`\n"
        f"- **Attach manually:** `{cv_hint}`\n{ref}\n"
        f"---\n\n{body}",
        encoding="utf-8",
    )

    msg = EmailMessage()
    msg["To"] = args.to
    if email:
        msg["From"] = email
    msg["Subject"] = subject
    msg.set_content(body)
    msg["X-Unsent"] = "1"  # mail apps open the .eml as an editable draft
    for pdf in sorted((ROOT / "resume" / "improved").glob("*.pdf")):
        if re.search(rf"(^|[_ -]){args.track}([_ .-])", pdf.name, re.I):
            msg.add_attachment(pdf.read_bytes(), maintype="application", subtype="pdf", filename=pdf.name)
            break
    eml_path = base.with_suffix(".eml")
    eml_path.write_bytes(msg.as_bytes())

    print(f"Draft created (NOT sent):\n  Markdown: {md_path}\n  EML file: {eml_path}\n  Attach  : {cv_hint}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

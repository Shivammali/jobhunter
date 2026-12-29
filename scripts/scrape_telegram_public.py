#!/usr/bin/env python3
"""
scrape_telegram_public.py — Scrape public Telegram broadcast channels via t.me/s/<channel>
(no login, no API key needed).

Specifically parses structured QA/tech job posts (Company / Position / Location /
Experience / Skills / Apply / Email) and falls back cleanly for unstructured posts.
For Telegram groups or private channels (e.g. groups without /s/ preview), drop daily
PDFs into ./data/telegram_pdfs/ and run scripts/parse_telegram_pdf.py.

Writes normalized JSONL to ./data/jobs_raw/telegram_public.jsonl
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

try:
    import requests
    import yaml
    from bs4 import BeautifulSoup
except ImportError as exc:
    sys.exit(f"Missing dependency ({exc}). Activate .venv and run: pip install requests beautifulsoup4 pyyaml")

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG = ROOT / "config" / "search.yml"
FALLBACK_CONFIG = ROOT / "config" / "search.example.yml"
OUT_JSONL = ROOT / "data" / "jobs_raw" / "telegram_public.jsonl"
# Posts read by telegram_group_collect.mjs from groups that need a login
GROUPS_RAW = ROOT / "data" / "jobs_raw" / "telegram_groups_raw.jsonl"
GROUPS_JSONL = ROOT / "data" / "jobs_raw" / "telegram_groups.jsonl"

EMAIL_RE = re.compile(r"\b[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}\b")
FIELD_RE = {
    "company": re.compile(r"^\s*(?:company|employer|organization)\s*[:\-]\s*(.+)$", re.I),
    "title": re.compile(r"^\s*(?:position|role|job\s*title|opening)\s*[:\-]\s*(.+)$", re.I),
    "location": re.compile(r"^\s*(?:location|city)\s*[:\-]\s*(.+)$", re.I),
    "experience": re.compile(r"^\s*(?:experience|exp)\s*[:\-]\s*(.+)$", re.I),
    "skills": re.compile(r"^\s*(?:skills?|tech\s*stack|requirements?)\s*[:\-]\s*(.+)$", re.I),
    "work_mode": re.compile(r"^\s*(?:work\s*mode|mode)\s*[:\-]\s*(.+)$", re.I),
    "notice": re.compile(r"^\s*(?:notice\s*period)\s*[:\-]\s*(.+)$", re.I),
}
SKIP_URL_PARTS = ("t.me/", "telegram.me/", "instagram.com/", "youtube.com/", "whatsapp.com/")


def load_channels(config_path: Path) -> list[str]:
    target = config_path if config_path.exists() else FALLBACK_CONFIG
    if not target.exists():
        return []
    cfg = yaml.safe_load(target.read_text(encoding="utf-8")) or {}
    return [c.lstrip("@").strip() for c in cfg.get("telegram_channels", []) if c]


def parse_post_block(wrap: Any, channel: str) -> dict[str, Any] | None:
    dp = wrap.select_one("[data-post]")
    post_ref = dp.get("data-post") if dp else ""
    permalink = f"https://t.me/{post_ref}" if post_ref else f"https://t.me/{channel}"

    dt_el = wrap.select_one("time")
    dt_str = dt_el.get("datetime") if dt_el else ""
    post_dt = None
    if dt_str:
        try:
            post_dt = datetime.fromisoformat(dt_str.replace("Z", "+00:00"))
        except ValueError:
            post_dt = None

    txt_el = wrap.select_one(".tgme_widget_message_text")
    if not txt_el:
        return None
    text = txt_el.get_text("\n", strip=True)
    if not text or len(text) < 20:
        return None
    hrefs = [(a.get("href") or "").strip() for a in txt_el.select("a")]
    return build_record(text, hrefs, permalink, channel, post_dt, dt_str)


def build_record(text: str, hrefs: list[str], permalink: str, channel: str, post_dt: datetime | None, dt_str: str) -> dict[str, Any] | None:
    post_ref = permalink.split("t.me/", 1)[-1]
    parsed: dict[str, str] = {}
    for line in text.splitlines():
        for key, rx in FIELD_RE.items():
            if key not in parsed:
                m = rx.match(line)
                if m:
                    parsed[key] = m.group(1).strip()

    # Collect apply links & emails
    links: list[str] = []
    for href in hrefs:
        if href.startswith("http") and not any(s in href.lower() for s in SKIP_URL_PARTS):
            if href not in links:
                links.append(href)
    emails = sorted({e.lower() for e in EMAIL_RE.findall(text)})

    # Skip pure promo/non-job messages with neither Apply URL nor email nor role field
    if not links and not emails and not parsed.get("title"):
        return None

    title = parsed.get("title") or text.splitlines()[0][:120]
    company = parsed.get("company") or ""
    location = parsed.get("location") or ""
    work_mode = parsed.get("work_mode") or ""
    is_remote = "remote" in f"{location} {work_mode}".lower()
    exp_str = parsed.get("experience") or ""

    apply_url = links[0] if links else (f"mailto:{emails[0]}" if emails else permalink)

    return {
        "source": f"telegram:{channel}",
        "post_url": permalink,
        "date_posted": post_dt.strftime("%Y-%m-%d") if post_dt else "",
        "posted_at": dt_str,
        "title": title,
        "company": company,
        "location": f"{location} ({work_mode})".strip(" ()") if work_mode and work_mode.lower() not in location.lower() else location,
        "experience": exp_str,
        "is_remote": is_remote,
        "job_url": apply_url,
        "job_url_direct": apply_url,
        "emails": ", ".join(emails),
        "description": text[:4000],
        "scraped_at": datetime.now(timezone.utc).isoformat(),
        "_post_id": int(post_ref.split("/")[-1]) if "/" in post_ref and post_ref.split("/")[-1].isdigit() else None,
        "_dt": post_dt,
    }


def scrape_channel(channel: str, days: int, max_pages: int, delay: float) -> list[dict[str, Any]]:
    cutoff = datetime.now(timezone.utc) - timedelta(days=days)
    headers = {"User-Agent": "Mozilla/5.0"}
    before: int | None = None
    results: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for page_idx in range(1, max_pages + 1):
        url = f"https://t.me/s/{channel}" + (f"?before={before}" if before else "")
        resp = requests.get(url, headers=headers, timeout=20)
        resp.raise_for_status()
        soup = BeautifulSoup(resp.text, "html.parser")
        wraps = soup.select(".tgme_widget_message_wrap")
        if not wraps:
            if page_idx == 1:
                print(f"  WARNING: @{channel} returned 0 messages (likely a group, private channel, or web preview disabled).")
                print(f"           For daily PDFs from @{channel}, save them into ./data/telegram_pdfs/ and run parse_telegram_pdf.py.")
            break

        page_ids: list[int] = []
        hit_cutoff = False
        added = 0
        for wrap in wraps:
            rec = parse_post_block(wrap, channel)
            if not rec:
                dp = wrap.select_one("[data-post]")
                if dp and "/" in (dp.get("data-post") or ""):
                    tail = dp.get("data-post").split("/")[-1]
                    if tail.isdigit():
                        page_ids.append(int(tail))
                continue
            pid = rec.pop("_post_id")
            pdt = rec.pop("_dt")
            if pid is not None:
                page_ids.append(pid)
            if rec["post_url"] in seen_ids:
                continue
            seen_ids.add(rec["post_url"])
            if pdt and pdt < cutoff:
                hit_cutoff = True
                continue
            results.append(rec)
            added += 1

        print(f"  [@{channel}] page {page_idx}: {len(wraps)} posts scanned, {added} kept")
        if hit_cutoff or not page_ids:
            break
        oldest = min(page_ids)
        if before is not None and oldest >= before:
            break
        before = oldest
        time.sleep(delay)

    return results


def convert_groups() -> int:
    """Turn the saved group messages into job records, with the same parser as the public channels."""
    if not GROUPS_RAW.exists():
        return 0
    jobs = []
    for line in GROUPS_RAW.read_text(encoding="utf-8").splitlines():
        r = json.loads(line)
        dt = datetime.fromtimestamp(r["ts"], timezone.utc)
        rec = build_record(r["text"], r["links"], f"https://t.me/{r['channel']}/{r['id']}", r["channel"], dt, dt.isoformat())
        if rec:
            jobs.append({k: v for k, v in rec.items() if not k.startswith("_")})
    GROUPS_JSONL.write_text("".join(json.dumps(j, ensure_ascii=False) + "\n" for j in jobs), encoding="utf-8")
    print(f"Telegram groups: {len(jobs)} job post(s) ready")
    return len(jobs)


def main() -> int:
    parser = argparse.ArgumentParser(description="Scrape public Telegram job channels (t.me/s/<channel>)")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    parser.add_argument("--channels", default="", help="Comma-separated channel usernames override")
    parser.add_argument("--days", type=int, default=3, help="How many days back to fetch")
    parser.add_argument("--max-pages", type=int, default=20, help="Safety limit per channel; pages can hold only 2 posts, --days is the real limit")
    parser.add_argument("--delay", type=float, default=1.0, help="Pause between pages (seconds)")
    parser.add_argument("--groups-only", action="store_true", help="Only convert messages saved from login groups")
    args = parser.parse_args()

    convert_groups()
    if args.groups_only:
        return 0

    channels = [c.lstrip("@").strip() for c in args.channels.split(",") if c.strip()] or load_channels(args.config)
    if not channels:
        print("No telegram_channels configured.")
        return 0

    all_jobs: list[dict[str, Any]] = []
    for ch in channels:
        print(f"Scraping public channel: @{ch} (last {args.days} days)")
        try:
            all_jobs.extend(scrape_channel(ch, args.days, args.max_pages, args.delay))
        except Exception as exc:
            print(f"  ERROR scraping @{ch}: {exc}")

    OUT_JSONL.parent.mkdir(parents=True, exist_ok=True)
    with OUT_JSONL.open("w", encoding="utf-8") as f:
        for row in all_jobs:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")

    print(f"\nSaved {len(all_jobs)} public Telegram job post(s) to {OUT_JSONL}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""
scrape_extra_sources.py — Pull jobs from freehire public API + career-ops public remote feeds:
  - freehire (https://freehire.me/api/v1/jobs)
  - RemoteOK (https://remoteok.com/api)
  - Remotive (https://remotive.com/api/remote-jobs)
  - Arbeitnow (https://www.arbeitnow.com/api/job-board-api)
  - Jobicy (https://jobicy.com/api/v2/remote-jobs)
  - Himalayas (https://himalayas.app/jobs/api)

Filters to roles matching configured QA / BA title keywords so results stay high-signal.
Writes normalized JSONL to ./data/jobs_raw/extra_sources.jsonl.
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    import requests
    import yaml
except ImportError as exc:
    sys.exit(f"Missing dependency ({exc}). Activate .venv and run: pip install requests pyyaml")

ROOT = Path(__file__).resolve().parent.parent
CFG_PATH = ROOT / "config" / "search.yml"
FALLBACK_CFG = ROOT / "config" / "search.example.yml"
OUT_JSONL = ROOT / "data" / "jobs_raw" / "extra_sources.jsonl"
HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; ai-job-search-local/1.0)"}


def load_cfg() -> dict[str, Any]:
    target = CFG_PATH if CFG_PATH.exists() else FALLBACK_CFG
    return yaml.safe_load(target.read_text(encoding="utf-8")) or {}


def matches_role(title: str, role_kws: list[str]) -> bool:
    low = title.lower()
    return any(re.search(rf"\b{re.escape(k)}\b", low) if len(k) <= 3 else k in low for k in role_kws)


def fetch_freehire(queries: list[str], role_kws: list[str], limit: int = 40) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    now = datetime.now(timezone.utc).isoformat()
    seen: set[str] = set()
    for q in queries:
        for extra_params in ({"countries": "IN"}, {"work_mode": "remote"}):
            try:
                params = {"q": q, "limit": limit, **extra_params}
                r = requests.get(
                    "https://freehire.me/api/v1/jobs/search",
                    params=params,
                    headers=HEADERS,
                    timeout=20,
                )
                if r.status_code != 200:
                    print(f"  [freehire] '{q}' {extra_params} HTTP {r.status_code}")
                    continue
                items = (r.json() or {}).get("data") or []
                kept = 0
                for it in items:
                    title = str(it.get("title") or "")
                    url = str(it.get("apply_url") or it.get("url") or "")
                    if not title or not url or url in seen or not matches_role(title, role_kws):
                        continue
                    seen.add(url)
                    countries = ", ".join(it.get("countries") or [])
                    cities = ", ".join(it.get("cities") or [])
                    loc = str(it.get("location") or ", ".join(x for x in [cities, countries] if x))
                    skills = ", ".join(it.get("skills") or [])
                    desc = re.sub(r"<[^>]+>", " ", str(it.get("description") or ""))
                    out.append({
                        "source": f"freehire:{it.get('source') or 'api'}",
                        "title": title,
                        "company": str(it.get("company") or ""),
                        "location": loc,
                        "is_remote": "remote" in f"{loc} {title} {it.get('work_mode','')}".lower(),
                        "job_url": url,
                        "job_url_direct": str(it.get("url") or url),
                        "emails": "",
                        "description": f"{desc[:3200]} | Skills: {skills}".strip(" |"),
                        "date_posted": str(it.get("posted_at") or "")[:10],
                        "scraped_at": now,
                    })
                    kept += 1
                tag = "IN" if "countries" in extra_params else "remote"
                print(f"  [freehire/{tag}] '{q}': {len(items)} fetched, {kept} new matched")
            except Exception as exc:
                print(f"  [freehire] '{q}' ERROR: {exc}")
    return out


def fetch_remoteok(role_kws: list[str]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    now = datetime.now(timezone.utc).isoformat()
    try:
        r = requests.get("https://remoteok.com/api", headers=HEADERS, timeout=20)
        if r.status_code != 200:
            print(f"  [remoteok] HTTP {r.status_code}")
            return out
        items = [x for x in r.json() if isinstance(x, dict) and x.get("position")]
        for it in items:
            title = str(it.get("position") or "")
            if not matches_role(title, role_kws):
                continue
            tags = ", ".join(it.get("tags") or [])
            desc = re.sub(r"<[^>]+>", " ", str(it.get("description") or ""))
            out.append({
                "source": "career-ops:remoteok",
                "title": title,
                "company": str(it.get("company") or ""),
                "location": str(it.get("location") or "Remote"),
                "is_remote": True,
                "job_url": str(it.get("apply_url") or it.get("url") or ""),
                "job_url_direct": str(it.get("url") or ""),
                "emails": "",
                "description": f"{desc[:3000]} | Skills: {tags}",
                "date_posted": str(it.get("date") or "")[:10],
                "scraped_at": now,
            })
        print(f"  [remoteok] {len(items)} fetched, {len(out)} role-matched")
    except Exception as exc:
        print(f"  [remoteok] ERROR: {exc}")
    return out


def fetch_remotive(role_kws: list[str]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    now = datetime.now(timezone.utc).isoformat()
    try:
        r = requests.get("https://remotive.com/api/remote-jobs", params={"category": "qa"}, headers=HEADERS, timeout=20)
        r2 = requests.get("https://remotive.com/api/remote-jobs", params={"search": "business analyst"}, headers=HEADERS, timeout=20)
        items = []
        for resp in (r, r2):
            if resp.status_code == 200:
                items.extend((resp.json() or {}).get("jobs") or [])
        seen: set[str] = set()
        for it in items:
            url = str(it.get("url") or "")
            title = str(it.get("title") or "")
            if not url or url in seen or not matches_role(title, role_kws):
                continue
            seen.add(url)
            desc = re.sub(r"<[^>]+>", " ", str(it.get("description") or ""))
            out.append({
                "source": "career-ops:remotive",
                "title": title,
                "company": str(it.get("company_name") or ""),
                "location": str(it.get("candidate_required_location") or "Remote"),
                "is_remote": True,
                "job_url": url,
                "job_url_direct": url,
                "emails": "",
                "description": desc[:3200],
                "date_posted": str(it.get("publication_date") or "")[:10],
                "scraped_at": now,
            })
        print(f"  [remotive] {len(items)} fetched, {len(out)} role-matched")
    except Exception as exc:
        print(f"  [remotive] ERROR: {exc}")
    return out


def fetch_arbeitnow(role_kws: list[str]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    now = datetime.now(timezone.utc).isoformat()
    try:
        items = []
        for page in (1, 2):
            r = requests.get("https://www.arbeitnow.com/api/job-board-api", params={"page": page}, headers=HEADERS, timeout=20)
            if r.status_code == 200:
                items.extend((r.json() or {}).get("data") or [])
        for it in items:
            title = str(it.get("title") or "")
            if not matches_role(title, role_kws):
                continue
            desc = re.sub(r"<[^>]+>", " ", str(it.get("description") or ""))
            tags = ", ".join(it.get("tags") or [])
            out.append({
                "source": "career-ops:arbeitnow",
                "title": title,
                "company": str(it.get("company_name") or ""),
                "location": str(it.get("location") or ("Remote" if it.get("remote") else "")),
                "is_remote": bool(it.get("remote")),
                "job_url": str(it.get("url") or ""),
                "job_url_direct": str(it.get("url") or ""),
                "emails": "",
                "description": f"{desc[:3000]} | Skills: {tags}",
                "date_posted": "",
                "scraped_at": now,
            })
        print(f"  [arbeitnow] {len(items)} fetched, {len(out)} role-matched")
    except Exception as exc:
        print(f"  [arbeitnow] ERROR: {exc}")
    return out


def fetch_jobicy(role_kws: list[str]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    now = datetime.now(timezone.utc).isoformat()
    try:
        r = requests.get("https://jobicy.com/api/v2/remote-jobs", params={"count": 50}, headers=HEADERS, timeout=20)
        if r.status_code != 200:
            print(f"  [jobicy] HTTP {r.status_code}")
            return out
        items = (r.json() or {}).get("jobs") or []
        for it in items:
            title = str(it.get("jobTitle") or "")
            if not matches_role(title, role_kws):
                continue
            desc = re.sub(r"<[^>]+>", " ", str(it.get("jobDescription") or ""))
            out.append({
                "source": "career-ops:jobicy",
                "title": title,
                "company": str(it.get("companyName") or ""),
                "location": str(it.get("jobGeo") or "Remote"),
                "is_remote": True,
                "job_url": str(it.get("url") or ""),
                "job_url_direct": str(it.get("url") or ""),
                "emails": "",
                "description": desc[:3200],
                "date_posted": str(it.get("pubDate") or "")[:10],
                "scraped_at": now,
            })
        print(f"  [jobicy] {len(items)} fetched, {len(out)} role-matched")
    except Exception as exc:
        print(f"  [jobicy] ERROR: {exc}")
    return out


def fetch_himalayas(role_kws: list[str]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    now = datetime.now(timezone.utc).isoformat()
    try:
        r = requests.get("https://himalayas.app/jobs/api", params={"limit": 50}, headers=HEADERS, timeout=20)
        if r.status_code != 200:
            print(f"  [himalayas] HTTP {r.status_code}")
            return out
        items = (r.json() or {}).get("jobs") or []
        for it in items:
            title = str(it.get("title") or "")
            if not matches_role(title, role_kws):
                continue
            desc = re.sub(r"<[^>]+>", " ", str(it.get("description") or it.get("excerpt") or ""))
            locs = ", ".join(it.get("locationRestrictions") or []) or "Remote"
            out.append({
                "source": "career-ops:himalayas",
                "title": title,
                "company": str(it.get("companyName") or ""),
                "location": locs,
                "is_remote": True,
                "job_url": str(it.get("applicationLink") or it.get("guid") or ""),
                "job_url_direct": str(it.get("applicationLink") or it.get("guid") or ""),
                "emails": "",
                "description": desc[:3200],
                "date_posted": "",
                "scraped_at": now,
            })
        print(f"  [himalayas] {len(items)} fetched, {len(out)} role-matched")
    except Exception as exc:
        print(f"  [himalayas] ERROR: {exc}")
    return out


def main() -> int:
    cfg = load_cfg()
    tracks = cfg.get("tracks", {})
    role_kws: list[str] = []
    for tcfg in tracks.values():
        role_kws.extend([k.lower() for k in tcfg.get("title_keywords", [])])
    role_kws = sorted(set(role_kws)) or ["qa", "quality analyst", "tester", "test engineer", "business analyst"]
    fh_queries = ["QA Engineer", "Quality Analyst", "Manual Tester", "Software Tester", "Business Analyst", "Functional Analyst"]

    for tcfg in tracks.values():  # roles added in the portal
        fh_queries.extend(q for q in tcfg.get("queries", []) if q not in fh_queries)

    print("Fetching freehire + career-ops public job sources...")
    all_rows: list[dict[str, Any]] = []
    all_rows.extend(fetch_freehire(fh_queries, role_kws))
    all_rows.extend(fetch_remoteok(role_kws))
    all_rows.extend(fetch_remotive(role_kws))
    all_rows.extend(fetch_arbeitnow(role_kws))
    all_rows.extend(fetch_jobicy(role_kws))
    all_rows.extend(fetch_himalayas(role_kws))

    OUT_JSONL.parent.mkdir(parents=True, exist_ok=True)
    with OUT_JSONL.open("w", encoding="utf-8") as f:
        for row in all_rows:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")

    print(f"\nSaved {len(all_rows)} matched jobs from freehire + career-ops feeds to:\n  {OUT_JSONL}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

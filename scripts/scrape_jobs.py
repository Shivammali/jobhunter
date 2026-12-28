#!/usr/bin/env python3
"""
scrape_jobs.py — Scrape Naukri & LinkedIn jobs via JobSpy into ./data/jobs_raw/

Portable & config-driven: reads role tracks and locations from ./config/search.yml
(or built-in defaults if missing). Never stores personal data or credentials.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

try:
    import pandas as pd
    from jobspy import scrape_jobs
except ImportError as exc:
    sys.exit(
        f"Missing dependency ({exc}). Activate .venv and run:\n"
        "  pip install -e ./JobSpy pypdf pdfplumber pyyaml"
    )

try:
    import yaml
except ImportError:
    yaml = None

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG = ROOT / "config" / "search.yml"
FALLBACK_CONFIG = ROOT / "config" / "search.example.yml"
RAW_DIR = ROOT / "data" / "jobs_raw"


def load_config(path: Path) -> dict[str, Any]:
    target = path if path.exists() else FALLBACK_CONFIG
    if not target.exists():
        raise FileNotFoundError(f"Config not found: {path} (or {FALLBACK_CONFIG})")
    if yaml is None:
        raise RuntimeError("PyYAML is required. Install with: pip install pyyaml")
    with target.open("r", encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def normalize_row(row: dict[str, Any], track: str, query: str, loc: str) -> dict[str, Any]:
    def clean(val: Any) -> Any:
        if val is None or (isinstance(val, float) and pd.isna(val)):
            return None
        return val if isinstance(val, (str, int, float, bool)) else str(val)

    return {
        "source": clean(row.get("site")) or "unknown",
        "track": track,
        "search_query": query,
        "search_location": loc,
        "title": clean(row.get("title")) or "",
        "company": clean(row.get("company")) or "",
        "location": clean(row.get("location")) or loc,
        "is_remote": bool(row.get("is_remote")) if clean(row.get("is_remote")) is not None else False,
        "job_type": clean(row.get("job_type")),
        "date_posted": clean(row.get("date_posted")),
        "min_amount": clean(row.get("min_amount")),
        "max_amount": clean(row.get("max_amount")),
        "currency": clean(row.get("currency")),
        "job_url": clean(row.get("job_url")) or "",
        "job_url_direct": clean(row.get("job_url_direct")) or "",
        "description": clean(row.get("description")) or "",
        "emails": clean(row.get("emails")) or "",
        "scraped_at": datetime.now(timezone.utc).isoformat(),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Scrape Naukri & LinkedIn via JobSpy")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    parser.add_argument("--sites", default="", help="Comma-separated override (e.g. naukri,linkedin)")
    parser.add_argument("--track", default="all", help="Track name from config or 'all'")
    parser.add_argument("--hours-old", type=int, default=0, help="Override hours_old window")
    parser.add_argument("--results", type=int, default=0, help="Override results_wanted per query")
    parser.add_argument("--fetch-description", action="store_true", help="Fetch full JD pages (slower)")
    args = parser.parse_args()

    cfg = load_config(args.config)
    sites = [s.strip() for s in args.sites.split(",") if s.strip()] or cfg.get("sites", ["naukri", "linkedin"])
    hours_old = args.hours_old or int(cfg.get("hours_old", 72))
    results_wanted = args.results or int(cfg.get("results_wanted", 20))
    delay_sec = float(cfg.get("delay_between_queries_sec", 3.0))
    locations = cfg.get("locations", ["Pune", "Mumbai", "Hyderabad", "Bengaluru"])
    tracks: dict[str, Any] = cfg.get("tracks", {})

    if not tracks:
        sys.exit("No 'tracks' found in search config.")

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    all_rows: list[dict[str, Any]] = []
    seen_urls: set[str] = set()

    selected_tracks = tracks.items() if args.track == "all" else [(args.track, tracks[args.track])]

    for track_name, track_cfg in selected_tracks:
        queries = track_cfg.get("queries", [])
        is_remote_queries = track_cfg.get("include_remote", True)
        for query in queries:
            target_locs = list(locations)
            if is_remote_queries and "Remote" not in target_locs:
                target_locs.append("Remote")
            for loc in target_locs:
                remote_flag = loc.lower() == "remote"
                search_loc = "India" if remote_flag else loc
                print(f"[{track_name}] {sites} | '{query}' | {loc} (remote={remote_flag})")
                try:
                    df = scrape_jobs(
                        site_name=sites,
                        search_term=query,
                        location=search_loc,
                        is_remote=remote_flag,
                        results_wanted=results_wanted,
                        hours_old=hours_old,
                        country_indeed="India",
                        fetch_description=args.fetch_description,
                        verbose=1,
                    )
                    if df is not None and len(df) > 0:
                        added = 0
                        for rec in df.to_dict(orient="records"):
                            norm = normalize_row(rec, track_name, query, loc)
                            key = (norm["job_url"] or f"{norm['company']}|{norm['title']}").lower()
                            if key not in seen_urls:
                                seen_urls.add(key)
                                all_rows.append(norm)
                                added += 1
                        print(f"  -> {len(df)} fetched, {added} new unique")
                    else:
                        print("  -> 0 results")
                except Exception as exc:
                    print(f"  -> WARNING: query failed ({exc})")
                time.sleep(delay_sec)

    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    jsonl_path = RAW_DIR / f"jobspy_{stamp}.jsonl"
    latest_path = RAW_DIR / "jobspy_latest.jsonl"
    csv_path = RAW_DIR / f"jobspy_{stamp}.csv"

    for out in (jsonl_path, latest_path):
        with out.open("w", encoding="utf-8") as f:
            for row in all_rows:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")

    if all_rows:
        pd.DataFrame(all_rows).to_csv(csv_path, index=False, encoding="utf-8")

    print(f"\nSaved {len(all_rows)} unique jobs to:\n  {jsonl_path}\n  {latest_path}")
    if all_rows:
        print(f"  {csv_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

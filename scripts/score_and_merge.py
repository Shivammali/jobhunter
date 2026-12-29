#!/usr/bin/env python3
"""
score_and_merge.py — Merge JobSpy + Telegram PDF (+ optional freehire API),
deduplicate, and score each job against BOTH role tracks (QA & BA).

Outputs:
  - ./data/jobs_scored/latest_ranked.csv
  - ./data/jobs_scored/latest_ranked.md  (human-readable digest with recommended CV)
"""
from __future__ import annotations

import argparse
import csv
import json
import re
import sys
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Any

try:
    import yaml
except ImportError:
    sys.exit("PyYAML is required. Install with: pip install pyyaml")

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG = ROOT / "config" / "search.yml"
FALLBACK_CONFIG = ROOT / "config" / "search.example.yml"
RAW_DIR = ROOT / "data" / "jobs_raw"
SCORED_DIR = ROOT / "data" / "jobs_scored"


def load_config(path: Path) -> dict[str, Any]:
    target = path if path.exists() else FALLBACK_CONFIG
    with target.open("r", encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    rows.append(json.loads(line))
                except json.JSONDecodeError:
                    continue
    return rows


def fetch_freehire_jobs(queries: list[str], limit: int = 20) -> list[dict[str, Any]]:
    """Query freehire's free public API (no key required for personal use)."""
    # Fix freehire schema key ('data') and filter to role-matched items
    fh_items = []
    for q in queries:
        params = urllib.parse.urlencode({"q": q, "limit": limit})
        url = f"https://freehire.me/api/v1/jobs/search?{params}&countries=IN"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "ai-job-search-local/1.0"})
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = json.loads(resp.read().decode("utf-8"))
            items = data.get("data") or data.get("items") or data.get("jobs") or []
            if isinstance(items, list):
                for item in items:
                    fh_items.append({
                        "source": "freehire",
                        "title": item.get("title") or "",
                        "company": item.get("company_name") or item.get("company") or "",
                        "location": item.get("location") or ", ".join(item.get("cities") or []),
                        "is_remote": "remote" in str(item.get("work_mode") or item.get("location") or "").lower(),
                        "job_url": item.get("apply_url") or item.get("url") or "",
                        "job_url_direct": item.get("url") or item.get("apply_url") or "",
                        "description": (item.get("description") or "")[:3000],
                        "emails": "",
                    })
        except Exception as exc:
            print(f"WARNING: freehire query '{q}' skipped ({exc})")
    return fh_items


def canonical_key(job: dict[str, Any]) -> str:
    url = (job.get("job_url") or job.get("job_url_direct") or "").strip().lower()
    if url and not url.startswith("mailto:"):
        parsed = urllib.parse.urlparse(url)
        # Preserve job-identifying query params (Indeed ?jk=..., Glassdoor ?jobListingId=..., Greenhouse ?gh_jid=...)
        qs = urllib.parse.parse_qs(parsed.query)
        id_parts = []
        for k in ("jk", "joblistingid", "jl", "gh_jid", "vjk", "jobid", "id"):
            if k in qs and qs[k]:
                id_parts.append(f"{k}={qs[k][0]}")
        clean = f"{parsed.netloc}{parsed.path}".rstrip("/")
        if id_parts:
            clean = f"{clean}?{'&'.join(id_parts)}"
        if clean:
            return clean
    comp = re.sub(r"\W+", "", (job.get("company") or "").lower())
    title = re.sub(r"\W+", "", (job.get("title") or "").lower())
    # Posts answered by email: the same role in another city is another job.
    cities = ",".join(sorted(cities_in(job.get("location") or ""))) if url.startswith("mailto:") else ""
    return f"{comp}|{title}|{cities}"


# ---- Cross-board de-duplication ------------------------------------------------

CITY_ALIASES = {
    "bangalore": "bengaluru", "gurgaon": "gurugram", "cochin": "kochi",
    "mysore": "mysuru", "trivandrum": "thiruvananthapuram", "madras": "chennai",
}
INDIA_CITIES = [
    "pune", "mumbai", "thane", "hyderabad", "secunderabad", "bengaluru", "bangalore",
    "chennai", "madras", "delhi", "noida", "gurugram", "gurgaon", "faridabad", "ghaziabad",
    "kolkata", "ahmedabad", "vadodara", "surat", "jaipur", "indore", "kochi", "cochin",
    "thiruvananthapuram", "trivandrum", "coimbatore", "mysore", "mysuru", "mangaluru",
    "chandigarh", "mohali", "zirakpur", "ludhiana", "lucknow", "dehradun", "kozhikode",
    "jammu", "udaipur", "dewas", "solapur", "bilari",
    "ajmer", "jodhpur", "nagpur", "nashik", "aurangabad", "kolhapur", "bhopal", "gwalior", "jabalpur",
    "raipur", "bhubaneswar", "patna", "ranchi", "guwahati", "visakhapatnam", "vizag", "vijayawada",
    "tirupati", "warangal", "madurai", "tiruchirappalli", "trichy", "hubli", "mangalore", "goa",
    "puducherry", "pondicherry", "amritsar", "jalandhar", "agra", "kanpur", "varanasi", "meerut",
    "rajkot", "gandhinagar",
]
INDIA_REGIONS = [
    "india", "maharashtra", "karnataka", "telangana", "tamil nadu", "kerala", "gujarat",
    "haryana", "uttar pradesh", "madhya pradesh", "andhra pradesh", "west bengal",
    "rajasthan", "punjab", "uttarakhand", "assam",
]


def norm(text: str) -> str:
    return re.sub(r"[\W_]+", "", (text or "").lower())


def norm_company(name: str) -> str:
    low = re.sub(r"\b(private|pvt|limited|ltd|llp|llc|inc)\b\.?", " ", (name or "").lower())
    return norm(low)


def cities_in(location: str) -> set[str]:
    low = (location or "").lower()
    return {CITY_ALIASES.get(c, c) for c in INDIA_CITIES if re.search(rf"\b{c}\b", low)}


def tracker_key(job: dict[str, Any]) -> str:
    """Same key portal/server.py uses for data/tracker.json."""
    return (job.get("job_url") or f"{job.get('company') or ''}|{job.get('title') or ''}").strip().lower()


def merge_group(jobs: list[dict[str, Any]], tracked: set[str]) -> dict[str, Any]:
    """Collapse copies of one posting, keeping the most useful value of each field."""
    def rank(j: dict[str, Any]) -> tuple:
        # A URL already in the tracker wins, so its saved status is not orphaned.
        return (
            tracker_key(j) in tracked,
            len(j.get("description") or ""),
            not str(j.get("source") or "").startswith("freehire"),
        )

    ordered = sorted(jobs, key=rank, reverse=True)
    merged = dict(ordered[0])
    for other in ordered[1:]:
        for field in ("location", "description", "emails", "date_posted", "job_url", "job_url_direct", "is_remote"):
            if not merged.get(field) and other.get(field):
                merged[field] = other[field]
    # Posted again later: show the newest date.
    dates = [str(j.get("date_posted") or "") for j in jobs]
    newest = max((d for d in dates if re.match(r"\d{4}-\d\d-\d\d", d)), default="")
    if newest:
        merged["date_posted"] = newest
    return merged


def dedupe(raw_jobs: list[dict[str, Any]], tracked: set[str]) -> list[dict[str, Any]]:
    """First by URL, then by company + title when the cities overlap."""
    by_url: dict[str, list[dict[str, Any]]] = {}
    for job in raw_jobs:
        key = canonical_key(job)
        if key and key != "|":
            by_url.setdefault(key, []).append(job)

    unique: list[dict[str, Any]] = []
    by_role: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for copies in by_url.values():
        job = merge_group(copies, tracked)
        key = (norm_company(job.get("company") or ""), norm(job.get("title") or ""))
        if all(key):
            by_role.setdefault(key, []).append(job)
        else:
            unique.append(job)  # no company name: not safe to merge on title alone

    for jobs in by_role.values():
        clusters: list[tuple[set[str], list[dict[str, Any]]]] = []
        for job in sorted(jobs, key=lambda j: len(cities_in(j.get("location") or "")), reverse=True):
            cities = cities_in(job.get("location") or "")
            for seen, members in clusters:
                if not cities or not seen or cities & seen:
                    seen |= cities
                    members.append(job)
                    break
            else:
                clusters.append((cities, [job]))
        unique.extend(merge_group(members, tracked) for _, members in clusters)
    return unique


# ---- Eligibility filters -------------------------------------------------------

def in_target_country(location: str) -> bool:
    """India, or remote/unspecified with no other place named."""
    low = (location or "").lower().strip()
    if re.search(r"\b(pakistan|bangladesh)\b", low):
        return False
    if re.search(r"\b(" + "|".join(INDIA_REGIONS + INDIA_CITIES) + r")\b", low) or re.search(r",\s*in\b", low):
        return True
    if low == "in":
        return True
    rest = re.sub(r"\b(any location|anywhere|worldwide|remote|worker|job|hybrid|asia|apac|n/a)\b", " ", low)
    return not re.search(r"\w", rest)


def exclusion_reason(job: dict[str, Any], filters: dict[str, Any]) -> str:
    title = (job.get("title") or "").lower()
    if filters.get("india_only", True) and not in_target_country(job.get("location") or ""):
        return "outside India"
    for word in filters.get("exclude_title_words", []):
        if re.search(rf"(?<!\w){re.escape(str(word).lower())}(?!\w)", title):
            return f"senior title ({word})"
    max_years = filters.get("max_required_years")
    years = re.search(r"(\d{1,2})\s*(?:\+|(?:-|–|to)\s*\d{1,2}\+?)?\s*(?:years?|yrs?)\b", title)
    if max_years is not None and years and int(years.group(1)) > max_years:
        return f"asks {years.group(1)}+ years"
    return ""


def load_tracked_urls() -> set[str]:
    try:
        return set(json.loads((ROOT / "data" / "tracker.json").read_text(encoding="utf-8")))
    except (OSError, ValueError):
        return set()


def score_track(text: str, title: str, loc: str, is_remote: bool, track_cfg: dict[str, Any], pref_locs: list[str]) -> tuple[float, list[str], list[str]]:
    low_text = f"{title} {text}".lower()
    low_title = title.lower()

    must_keywords: list[str] = [k.lower() for k in track_cfg.get("must_have_keywords", [])]
    nice_keywords: list[str] = [k.lower() for k in track_cfg.get("nice_to_have_keywords", [])]
    title_hits_cfg: list[str] = [k.lower() for k in track_cfg.get("title_keywords", [])]

    matched_title = [k for k in title_hits_cfg if k in low_title]
    matched_must = [k for k in must_keywords if re.search(rf"\b{re.escape(k)}\b", low_text)]
    matched_nice = [k for k in nice_keywords if re.search(rf"\b{re.escape(k)}\b", low_text)]
    missing_must = [k for k in must_keywords if k not in matched_must]

    score = 1.0  # base
    if matched_title:
        score += 1.5
    if must_keywords:
        score += 1.5 * (len(matched_must) / max(1, min(len(must_keywords), 6)))
    if nice_keywords:
        score += 0.6 * (len(matched_nice) / max(1, min(len(nice_keywords), 5)))

    # Location match
    low_loc = loc.lower()
    loc_hit = is_remote or "remote" in low_loc or "hybrid" in low_loc or any(p.lower() in low_loc for p in pref_locs)
    if loc_hit:
        score += 0.4

    return round(min(score, 5.0), 2), sorted(set(matched_title + matched_must + matched_nice)), missing_must[:6]


def main() -> int:
    parser = argparse.ArgumentParser(description="Merge, dedup & score jobs against QA + BA tracks")
    parser.add_argument("--config", type=Path, default=DEFAULT_CONFIG)
    parser.add_argument("--include-freehire", action="store_true", help="Also query freehire public API")
    parser.add_argument("--min-score", type=float, default=2.5)
    args = parser.parse_args()

    cfg = load_config(args.config)
    pref_locs = cfg.get("locations", ["Pune", "Mumbai", "Hyderabad", "Bengaluru"])
    tracks = cfg.get("tracks", {})

    raw_jobs: list[dict[str, Any]] = []
    raw_jobs.extend(read_jsonl(RAW_DIR / "jobspy_latest.jsonl"))
    raw_jobs.extend(read_jsonl(RAW_DIR / "naukri_logged_in.jsonl"))
    raw_jobs.extend(read_jsonl(RAW_DIR / "extra_sources.jsonl"))
    raw_jobs.extend(read_jsonl(RAW_DIR / "telegram_public.jsonl"))
    raw_jobs.extend(read_jsonl(RAW_DIR / "telegram_groups.jsonl"))
    raw_jobs.extend(read_jsonl(RAW_DIR / "telegram_jobs.jsonl"))

    if args.include_freehire:
        fh_queries = cfg.get("freehire_queries", ["QA Engineer India", "Business Analyst India"])
        raw_jobs.extend(fetch_freehire_jobs(fh_queries))

    if not raw_jobs:
        print("No raw jobs found yet in ./data/jobs_raw/. Run scrape_jobs.py or parse_telegram_pdf.py first.")
        return 0

    tracked = load_tracked_urls()
    deduped = dedupe(raw_jobs, tracked)
    filters = cfg.get("filters") or {}
    excluded: list[dict[str, Any]] = []

    scored: list[dict[str, Any]] = []
    for job in deduped:
        best_track = ""
        best_score = 0.0
        best_matched: list[str] = []
        best_missing: list[str] = []
        best_cv = ""

        for tname, tcfg in tracks.items():
            sc, matched, missing = score_track(
                job.get("description") or "",
                job.get("title") or "",
                job.get("location") or "",
                bool(job.get("is_remote")),
                tcfg,
                pref_locs,
            )
            if sc > best_score:
                best_score = sc
                best_track = tname
                best_matched = matched
                best_missing = missing
                best_cv = tcfg.get("cv_file", "cv.md")

        if best_score < args.min_score:
            continue

        # Never hide a job that is already being tracked.
        reason = "" if tracker_key(job) in tracked else exclusion_reason(job, filters)
        if reason:
            excluded.append({
                "reason": reason,
                "score": best_score,
                "title": (job.get("title") or "").replace("\n", " ").strip(),
                "company": (job.get("company") or "").strip(),
                "location": (job.get("location") or "").strip(),
                "job_url": job.get("job_url") or job.get("job_url_direct") or "",
            })
            continue

        scored.append({
            "score": best_score,
            "recommended_track": best_track,
            "recommended_cv": best_cv,
            "source": job.get("source") or "",
            "title": (job.get("title") or "").replace("\n", " ").strip()[:140],
            "company": (job.get("company") or "").strip(),
            "location": (job.get("location") or "").strip(),
            "is_remote": bool(job.get("is_remote")),
            "emails": (job.get("emails") or "").strip(),
            "matched_skills": ", ".join(best_matched),
            "missing_keywords": ", ".join(best_missing),
            "job_url": job.get("job_url") or job.get("job_url_direct") or "",
            "date_posted": job.get("date_posted") or "",
        })

    scored.sort(key=lambda r: r["score"], reverse=True)
    SCORED_DIR.mkdir(parents=True, exist_ok=True)
    csv_out = SCORED_DIR / "latest_ranked.csv"
    md_out = SCORED_DIR / "latest_ranked.md"

    if scored:
        with csv_out.open("w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=list(scored[0].keys()))
            writer.writeheader()
            writer.writerows(scored)

    # Kept for review, so a filter that is too strict can be spotted.
    with (SCORED_DIR / "latest_excluded.csv").open("w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=["reason", "score", "title", "company", "location", "job_url"])
        writer.writeheader()
        writer.writerows(excluded)

    lines = [
        "# Ranked Job Matches",
        "",
        f"> Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')} | Raw: {len(raw_jobs)} | Unique: {len(deduped)} | Shown (>= {args.min_score}): {len(scored)} | Filtered out: {len(excluded)}",
        "> Reminder: Review every job & form carefully. **Only you click Submit.**",
        "",
        "| Score | Track (CV) | Title | Company | Location | Source | Recruiter Email | Apply |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for r in scored[:100]:
        url = r["job_url"]
        link = f"[Open]({url})" if url else "—"
        title = r["title"].replace("|", "/")
        comp = r["company"].replace("|", "/") or "—"
        loc = r["location"].replace("|", "/") or ("Remote" if r["is_remote"] else "—")
        mail = r["emails"] or "—"
        lines.append(f"| **{r['score']}** | `{r['recommended_track']}` (`{r['recommended_cv']}`) | {title} | {comp} | {loc} | `{r['source']}` | {mail} | {link} |")

    md_out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"Scored {len(deduped)} unique jobs ({len(scored)} shown, {len(excluded)} filtered out).")
    print(f"  CSV: {csv_out}\n  MD : {md_out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

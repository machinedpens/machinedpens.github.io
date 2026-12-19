#!/usr/bin/env python3
"""Scan r/machinedpens for upcoming drops and queue review candidates.

Read-only pipeline for the Maker Map's "upcoming drops" feature. Reads public
posts and comments from the Arctic Shift archive (Reddit's own JSON/RSS are
blocked from here), matches them to makers in makers.json, extracts only what
the text supports, and writes candidates to data/drops-pending.json.

Hard rule: this program NEVER writes to Reddit -- no posting, commenting,
voting, DMing, following, or signing in. It only reads the public archive and
(may) fetch a maker's own shop page. No Reddit credentials anywhere.

Usage:
    python3 tools/drops-scan.py                # fetch, process, write pending
    python3 tools/drops-scan.py --dry-run      # fetch, process, print, write nothing
    python3 tools/drops-scan.py --no-official  # skip fetching maker shop pages

Exit codes:
    0  success (including "nothing new")
    1  Arctic Shift failure (non-200 / non-JSON / rate-limit) -- the job must fail
    2  usage error

Design notes (matching specs/upcoming-drops.md):
  * `id` is deterministic: "drop-" + first 10 lowercase hex of
    sha256((maker_slug or normalized_raw_maker) + "|" + normalized_product +
    "|" + drop_type). Never recomputed once assigned.
  * Dates are only ever stored when the source literally supplies a full
    instant. Vague wording ("Sunday night", "early 2027") goes in `date_text`
    with null datetimes. Time is never invented.
  * An official_url fetch that 403s/404s/429s/times-out logs a note and leaves
    `status` unchanged; it never fails the job. Only Arctic Shift failures do.
"""
import argparse
import datetime as _dt
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, ".."))
MAKERS_PATH = os.path.join(ROOT, "makers.json")
PENDING_PATH = os.path.join(ROOT, "data", "drops-pending.json")
APPROVED_PATH = os.path.join(ROOT, "data", "drops.json")

ARCTIC = "https://arctic-shift.photon-reddit.com/api"
UA = "Mozilla/5.0 (compatible; machinedpens-map-drops-scan/1.0; +https://machinedpens.github.io)"
WINDOW_DAYS = 14

# --- keyword lists -----------------------------------------------------------
# A candidate is any post/comment whose title, selftext, or body hits one of
# these (case-insensitive). A keyword hit is a candidate, not a fact.
DROP_KEYWORDS = [
    "drop", "dropping", "restock", "restocked", "preorder", "pre-order",
    "pre order", "kickstarter", "live now", "goes live", "going live",
    "on sale", "cart open", "cart is open", "release", "launch", "launching",
    "back in stock", "pre-sale", "presale",
]

# Mail-day / classified noise to skip outright.
NOISE_KEYWORDS = [
    "wtb", "wts", "wtt", "for sale", "selling my", "just received",
    "new pen day", "npd", "nphd", "mail call", "mail day", "sotc",
    "state of the collection", "grail", "my edc", "in the mail",
]

DROP_TYPE_RULES = [
    (("kickstarter",), "kickstarter"),
    (("preorder", "pre-order", "pre order", "pre-sale", "presale"), "preorder"),
    (("restock", "restocked", "back in stock"), "restock"),
]

# Common US timezone abbreviations -> IANA. Conservative: abbreviation alone
# never yields a numeric offset (DST ambiguity); it only fills `timezone`.
TZ_IANA = {
    "CT": "America/Chicago", "CST": "America/Chicago", "CDT": "America/Chicago",
    "ET": "America/New_York", "EST": "America/New_York", "EDT": "America/New_York",
    "PT": "America/Los_Angeles", "PST": "America/Los_Angeles", "PDT": "America/Los_Angeles",
    "MT": "America/Denver", "MST": "America/Denver", "MDT": "America/Denver",
    "UTC": "UTC", "GMT": "Etc/GMT", "BST": "Europe/London",
    "CET": "Europe/Warsaw", "CEST": "Europe/Warsaw",
}

# A full ISO-8601 instant with an explicit numeric offset is the ONLY thing we
# turn into starts_at/ends_at automatically. Anything else is date_text.
ISO_INSTANT = re.compile(
    r"\b(?P<y>\d{4})-(?P<mo>\d{2})-(?P<d>\d{2})[T ](?P<h>\d{1,2}):(?P<mi>\d{2})"
    r"(?::(?P<s>\d{2}))?\s*(?P<tz>Z|[+-]\d{2}:?\d{2})\b"
)

# Currency amounts: "$499", "399 USD", "€980", "£120", "499 CAD". Conservative.
PRICE_RE = re.compile(
    r"(?:(?P<sym>\$|€|£)\s*(?P<amt1>\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?))"
    r"|(?P<amt2>\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{1,2})?)\s*(?P<code>USD|CAD|EUR|GBP|AUD|PLN)\b",
    re.I,
)
CURRENCY_BY_SYM = {"$": "USD", "€": "EUR", "£": "GBP"}

# Product-ish name heuristics are intentionally light; Teja edits the pending row.
URL_RE = re.compile(r"https?://[^\s)\]]+")
TZ_ABBR_RE = re.compile(r"\b(CST|CDT|CEST|CET|EST|EDT|PST|PDT|MST|MDT|BST|UTC|GMT|CT|ET|PT|MT)\b")


def norm_name(s):
    """Lowercase, punctuation stripped (only a-z0-9 survive)."""
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def slugify(s):
    return re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-")


def drop_id(maker_slug, raw_maker, product_name, drop_type):
    maker = maker_slug if maker_slug else norm_name(raw_maker or "")
    return "drop-" + hashlib.sha256(
        (maker + "|" + norm_name(product_name) + "|" + drop_type).encode("utf-8")
    ).hexdigest()[:10]


def today():
    return _dt.date.today().isoformat()


def secondary_key(cand):
    """Dedupe fallback key: maker + type + normalized product."""
    return (cand.get("maker_slug"), cand.get("drop_type"), norm_name(cand.get("product_name") or ""))


def within_days(first_seen, days):
    if not first_seen:
        return False
    try:
        d = _dt.date.fromisoformat(str(first_seen))
    except ValueError:
        return False
    return (_dt.date.today() - d).days <= days


def http_get(url, timeout=25):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.status, r.read().decode("utf-8", "replace")


def arctic(path, params):
    """GET an Arctic Shift endpoint. Raises RuntimeError on any failure.

    Retries a few times with backoff on transient failures (HTTP 422/429/5xx,
    timeouts, connection errors).
    """
    qs = urllib.parse.urlencode(params)
    url = f"{ARCTIC}/{path}?{qs}"
    delays = [5, 15, 30]
    for attempt in range(len(delays) + 1):
        transient = False
        exc = None
        try:
            status, body = http_get(url)
        except urllib.error.HTTPError as e:
            if e.code in (422, 429) or e.code >= 500:
                transient = True
                exc = e
            else:
                raise RuntimeError(f"Arctic Shift request failed: {e}")
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            transient = True
            exc = e
        else:
            if status != 200:
                raise RuntimeError(f"Arctic Shift returned HTTP {status}")
            try:
                data = json.loads(body)
            except ValueError as e:
                raise RuntimeError(f"Arctic Shift returned non-JSON: {e}")
            if data.get("error"):
                raise RuntimeError(f"Arctic Shift error: {data['error']}")
            return data.get("data") or []
        if transient:
            if attempt < len(delays):
                reason = exc
                print(f"Arctic Shift transient failure ({reason}); retrying in {delays[attempt]}s", file=sys.stderr)
                time.sleep(delays[attempt])
                continue
            raise RuntimeError(f"Arctic Shift request failed: {exc}")


def fetch_items():
    """Fetch posts then comments over the window. Raises RuntimeError on failure."""
    rows = []
    for path, key in (("posts/search", "title"), ("comments/search", "body")):
        params = {"subreddit": "machinedpens", "limit": 100, "sort": "desc"}
        page = arctic(path, params)
        rows.extend(page)
        # Page backwards until the window is covered or there are no more rows.
        while page:
            oldest = min(
                (int(x.get("created_utc") or 0) for x in page if x.get("created_utc")),
                default=0,
            )
            if not oldest:
                break
            cutoff = int(_dt.datetime.now(_dt.timezone.utc).timestamp()) - WINDOW_DAYS * 86400
            if oldest < cutoff:
                break
            before = _dt.datetime.fromtimestamp(oldest, _dt.timezone.utc).strftime("%Y-%m-%d")
            page = arctic(path, {**params, "before": before})
            # Avoid a loop if the API keeps returning the same boundary row.
            if page and all(int(x.get("created_utc") or 0) >= oldest for x in page):
                rows.extend(page)
                break
            rows.extend(page)
    return rows


def text_of(item):
    return " ".join(
        str(item.get(k) or "") for k in ("title", "selftext", "body") if item.get(k)
    )


def has_drop_keyword(text):
    low = text.lower()
    if any(k in low for k in NOISE_KEYWORDS):
        return False
    return any(k in low for k in DROP_KEYWORDS)


def guess_drop_type(text):
    low = text.lower()
    for keys, typ in DROP_TYPE_RULES:
        if any(k in low for k in keys):
            return typ
    return "release"


def guess_product_name(item, maker):
    """Best-effort product name. Conservative: Teja edits the row anyway."""
    title = str(item.get("title") or "").strip()
    if title and title.lower() not in ("npd", "new pen day", "sotc", "mail call"):
        return title[:160]
    body = str(item.get("body") or "").strip()
    for line in body.splitlines():
        line = line.strip()
        if line and not line.startswith(("http", ">", "[", "!", "*", "-")):
            return line[:160]
    return ""


def permalink_of(item):
    lp = item.get("link_permalink") or item.get("permalink") or item.get("url") or ""
    if lp:
        return lp
    pid = item.get("link_id") or item.get("id") or ""
    if pid:
        return f"https://www.reddit.com/r/machinedpens/comments/{pid.lstrip('t3_')}/"
    return ""


def extract_dates(text):
    """Return (starts_at, ends_at, timezone, date_text). Conservative."""
    m = ISO_INSTANT.search(text)
    if m:
        tz = m.group("tz")
        iso = f"{m.group('y')}-{m.group('mo')}-{m.group('d')}T"
        iso += f"{int(m.group('h')):02d}:{m.group('mi')}"
        if m.group("s"):
            iso += f":{m.group('s')}"
        iso += "Z" if tz == "Z" else tz.replace(":", "")
        return iso, None, None, None
    tz_m = TZ_ABBR_RE.search(text)
    timezone = TZ_IANA.get(tz_m.group(1).upper()) if tz_m else None
    return None, None, timezone, _date_text(text)


def _date_text(text):
    """A short snippet around a date-ish phrase, else the first sentence."""
    date_keys = [
        "sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday",
        "january", "february", "march", "april", "may", "june", "july", "august",
        "september", "october", "november", "december", "20", "jan", "feb", "mar",
        "apr", "jun", "jul", "aug", "sep", "oct", "nov", "dec", "week", "tonight",
        "tomorrow", "soon", "this ", "next ",
    ]
    low = text.lower()
    for key in date_keys:
        i = low.find(key)
        if i >= 0:
            start = max(0, text.rfind(" ", 0, i) + 1) if text.rfind(" ", 0, i) >= 0 else 0
            seg = text[start: start + 160].strip()
            return seg
    first = re.split(r"[.\n]", text.strip())[0]
    return first[:160].strip()


def extract_prices(text):
    out = []
    for m in PRICE_RE.finditer(text):
        if m.group("amt1"):
            cur = CURRENCY_BY_SYM.get(m.group("sym"), "USD")
            out.append({"amount": _num(m.group("amt1")), "currency": cur, "label": None})
        elif m.group("amt2"):
            out.append({"amount": _num(m.group("amt2")), "currency": m.group("code").upper(), "label": None})
    return out


def _num(s):
    # Conservative: strip thousands commas, parse as float. Teja reviews rows
    # anyway, so a rare European-style decimal is corrected by a human.
    return float(str(s).replace(",", ""))


def extract_urls(text):
    return [u.rstrip(".,;:") for u in URL_RE.findall(text)]


def matches_maker(text, makers):
    """Return list of maker dicts whose name/slug appear in the text."""
    low = norm_name(text)
    hits = []
    for m in makers:
        if norm_name(m["name"]) and norm_name(m["name"]) in low:
            hits.append(m)
        elif m["slug"] in re.findall(r"[a-z0-9-]+", text.lower()):
            hits.append(m)
    return hits


def classify_candidate(item, makers, by_slug, by_name):
    text = text_of(item)
    maker = None
    raw_maker = None
    match_notes = None

    hits = matches_maker(text, makers)
    if len(hits) == 1:
        maker = hits[0]
    elif len(hits) > 1:
        match_notes = "ambiguous: " + ", ".join(sorted(h["slug"] for h in hits))
    else:
        match_notes = "no maker matched; raw name not confidently extracted"

    drop_type = guess_drop_type(text)
    product = guess_product_name(item, maker)
    starts_at, ends_at, timezone, date_text = extract_dates(text)
    prices = extract_prices(text)

    maker_slug = maker["slug"] if maker else None

    official_url = None
    if maker:
        for u in extract_urls(text):
            dom = urllib.parse.urlparse(u).netloc.lower()
            maker_dom = urllib.parse.urlparse(maker.get("website") or "").netloc.lower()
            if maker_dom and maker_dom in dom:
                official_url = u
                break

    return {
        "id": drop_id(maker_slug, raw_maker, product, drop_type),
        "maker_slug": maker_slug,
        "product_name": product or None,
        "drop_type": drop_type,
        "status": "unconfirmed",
        "lifecycle": "upcoming",
        "starts_at": starts_at,
        "ends_at": ends_at,
        "timezone": timezone,
        "date_text": date_text,
        "prices": prices,
        "price_note": None,
        "source_url": permalink_of(item),
        "official_url": official_url,
        "first_seen": today(),
        "last_checked": today(),
        # pending-only fields:
        "raw_maker": raw_maker,
        "match_notes": match_notes,
        "excerpt": (str(item.get("body") or item.get("selftext") or item.get("title") or "").strip())[:300],
    }


def confirm_from_official(candidate, no_official):
    """Fetch the official page and possibly upgrade to `confirmed`. Never fails."""
    url = candidate.get("official_url")
    if no_official or not url:
        return
    status_note = None
    try:
        status, body = http_get(url)
    except Exception as e:
        status_note = f"official_url fetch error: {e}"
        candidate["match_notes"] = (candidate.get("match_notes") or "") + f" | {status_note}".strip(" |")
        return
    if status not in (200,):
        candidate["match_notes"] = (candidate.get("match_notes") or "") + f" | official_url HTTP {status}"
        return
    # Confirm only if the page states the drop: product name + a date or cart signal.
    page_low = body.lower()
    prod = norm_name(candidate.get("product_name") or "")
    name_present = prod and prod in norm_name(page_low)
    cart_signal = any(k in page_low for k in (
        "add to cart", "sold out", "pre-order", "preorder", "back in stock",
        "notify me", "checkout", "cart", "kickstarter", "drop",
    ))
    date_signal = re.search(r"\b20\d{2}\b", page_low) or re.search(
        r"\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b", page_low
    )
    if name_present and (cart_signal or date_signal):
        candidate["status"] = "confirmed"
        candidate["match_notes"] = (candidate.get("match_notes") or "") + " | confirmed by official_url"
    else:
        candidate["match_notes"] = (candidate.get("match_notes") or "") + " | official_url did not confirm"


def load_existing(path):
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
    except (OSError, ValueError):
        return {}
    return data


def write_pr_body(path, new_candidates, merged):
    """Write a markdown PR body; lists unmatched makers under 'Not on the map'."""
    lines = [f"## Drops scan — {today()}", ""]
    lines.append(f"**{len(new_candidates)} new candidate(s)** queued for review; **{len(merged)} total** pending.")
    lines.append("")
    unmapped = [c for c in new_candidates if not c.get("maker_slug")]
    if unmapped:
        lines.append("### Not on the map")
        for c in unmapped:
            name = c.get("product_name") or c.get("raw_maker") or "unnamed"
            lines.append(f"- **{name}** — {c.get('match_notes') or 'no maker matched'}")
        lines.append("")
    if new_candidates:
        lines.append("### New candidates")
        for c in new_candidates:
            who = c.get("maker_slug") or c.get("raw_maker") or "unmatched"
            lines.append(f"- **{who}** — {c.get('product_name') or 'unnamed'} ({c.get('drop_type')}, {c.get('status')})")
        lines.append("")
    lines.append("Approve by moving a candidate from `data/drops-pending.json` into `data/drops.json`, then merge this PR.")
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--no-official", action="store_true")
    ap.add_argument("--out", default=PENDING_PATH)
    ap.add_argument("--pr-body", default=None, help="write a markdown PR body to this path")
    args = ap.parse_args()

    makers_data = json.load(open(MAKERS_PATH, encoding="utf-8"))
    makers = makers_data["makers"]
    by_slug = {m["slug"]: m for m in makers}
    by_name = {}
    for m in makers:
        n = norm_name(m["name"])
        by_name.setdefault(n, []).append(m["slug"])

    # Dedupe against what is already queued / approved.
    existing = load_existing(args.out)
    approved = load_existing(APPROVED_PATH)
    known_ids = set()
    known_sources = set()
    for r in (existing.get("candidates") or []) + (approved.get("drops") or []):
        if r.get("id"):
            known_ids.add(r["id"])
        if r.get("source_url"):
            known_sources.add(r["source_url"])

    try:
        items = fetch_items()
    except RuntimeError as e:
        print(f"drops-scan: FAILED: {e}", file=sys.stderr)
        return 1

    new_candidates = []
    for item in items:
        text = text_of(item)
        if not has_drop_keyword(text):
            continue
        cand = classify_candidate(item, makers, by_slug, by_name)
        # Primary dedupe: same source permalink or same deterministic id
        # (against both pending and approved rows).
        if cand["source_url"] in known_sources or cand["id"] in known_ids:
            continue
        confirm_from_official(cand, args.no_official)
        new_candidates.append(cand)

    # Merge with existing pending. Human-edited rows are never clobbered: a
    # duplicate only refreshes `last_checked` and fills null fields.
    merged = list(existing.get("candidates") or [])
    changed = False
    for cand in new_candidates:
        hit = None
        for row in merged:
            if row.get("source_url") == cand["source_url"] or row.get("id") == cand["id"]:
                hit = row
                break
            if secondary_key(row) == secondary_key(cand) and within_days(row.get("first_seen"), 30):
                hit = row
                break
        if hit:
            if hit.get("last_checked") != today():
                hit["last_checked"] = today()
                changed = True
            for k in ("product_name", "official_url", "date_text", "timezone", "starts_at", "ends_at"):
                if not hit.get(k) and cand.get(k):
                    hit[k] = cand[k]
                    changed = True
            if not hit.get("prices") and cand.get("prices"):
                hit["prices"] = cand["prices"]
                changed = True
            if hit.get("status") == "unconfirmed" and cand.get("status") == "confirmed":
                hit["status"] = "confirmed"
                changed = True
            continue
        merged.append(cand)
        changed = True

    out = {"updated": today(), "candidates": merged}

    if args.pr_body:
        write_pr_body(args.pr_body, new_candidates, merged)

    if args.dry_run:
        print(json.dumps(out, indent=2, ensure_ascii=False))
        print(f"drops-scan: dry-run: {len(new_candidates)} new candidate(s), {len(merged)} total", file=sys.stderr)
        return 0

    if not changed:
        print("drops-scan: nothing new; pending file unchanged")
        return 0

    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(f"drops-scan: wrote {os.path.relpath(args.out)} ({len(merged)} candidates, {len(new_candidates)} new)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

#!/usr/bin/env python3
"""
Fetch and classify bill lifecycle data from the congress.gov API.
Usage: python3 scripts/fetch_congress_data.py [congress_number]
Writes aggregated stage counts to data/congress_bill_flow.json
"""

import json
import os
import re
import sys
import time
from datetime import date
from pathlib import Path

import requests
from dotenv import load_dotenv

ROOT = Path(__file__).parent.parent
load_dotenv(ROOT / ".env")

API_KEY = os.environ.get("CONGRESS_API_KEY")
BASE_URL = "https://api.congress.gov/v3/bill"
PAGE_SIZE = 250

# Only bill types that can become law (excludes simple/concurrent resolutions,
# which follow a different, chamber-only process with no presidential step).
BILL_TYPES = ["hr", "s", "hjres", "sjres"]

STAGE_ORDER = [
    "became_law",
    "vetoed",
    "presented_to_president",
    "passed_both_chambers",
    "passed_one_chamber",
    "reported_by_committee",
    "referred_to_committee",
    "introduced",
]

# Sequential pipeline stages only, most-advanced first, for the cumulative
# funnel. "vetoed" is deliberately excluded here — it's a parallel terminal
# outcome alongside "became_law" (both only reachable after being presented),
# not a further stage of progress, so it would double-count if stacked into
# the same running total. Its bills are folded into the presented_to_president
# tier instead, and its own count is surfaced separately.
FUNNEL_STAGE_ORDER = [
    "became_law",
    "presented_to_president",
    "passed_both_chambers",
    "passed_one_chamber",
    "reported_by_committee",
    "referred_to_committee",
    "introduced",
]

STAGE_LABELS = {
    "introduced": "Introduced",
    "referred_to_committee": "Referred to committee",
    "reported_by_committee": "Advanced in committee",
    "passed_one_chamber": "Passed one chamber",
    "passed_both_chambers": "Passed both chambers",
    "presented_to_president": "Presented to President",
    "vetoed": "Vetoed",
    "became_law": "Became law",
}

# Short one-character codes for the per-bill timeline export, which ships
# one row per bill (~16k rows) — full stage-key strings would roughly
# double that file's size for no benefit, since the client already has
# STAGE_LABELS-equivalent constants to expand these with.
STAGE_CODE = {
    "introduced": "I",
    "referred_to_committee": "R",
    "reported_by_committee": "C",
    "passed_one_chamber": "1",
    "passed_both_chambers": "B",
    "presented_to_president": "P",
    "vetoed": "V",
    "became_law": "L",
}


def classify(text, origin_chamber):
    """Classify a bill's furthest-reached stage from its latest action text.

    Bills only move forward, so the latest action is a reasonable proxy for
    the furthest stage reached. House/Senate amendment ping-pong (a bill
    bouncing back to its origin chamber after the other chamber amends it)
    isn't fully modeled — such bills land in "passed both chambers" as soon
    as the second chamber passes it, even if it isn't in final form yet.
    A small number of bills (well under 1%) have a most-recent action that's
    purely administrative (e.g. a sponsorship reassignment), so they read as
    less advanced than they actually are, since only the latest action is
    available without an extra per-bill call.
    """
    t = text.lower()

    if "became public law" in t:
        return "became_law"
    if "signed by president" in t:
        return "became_law"
    if "veto" in t and "overridden" not in t:
        return "vetoed"
    if "presented to president" in t:
        return "presented_to_president"

    other_chamber = "senate" if origin_chamber == "House" else "house"
    own_chamber = origin_chamber.lower()

    # "Received in the {chamber}" only proves the bill crossed over — i.e.
    # the origin chamber passed it — not that the receiving chamber has
    # passed it too. Only an explicit "passed/agreed to in {chamber}" (or
    # the Senate's own "ordered measure printed as passed" phrasing) counts
    # as that chamber actually passing it.
    def chamber_passed(chamber):
        if f"passed/agreed to in {chamber}" in t:
            return True
        if chamber == "senate" and "ordered measure printed as passed" in t:
            return True
        return False

    other_passed = chamber_passed(other_chamber)
    own_passed = chamber_passed(own_chamber)
    received_by_other = f"received in the {other_chamber}" in t

    if other_passed:
        return "passed_both_chambers"
    if own_passed or received_by_other:
        return "passed_one_chamber"

    if (
        "reported" in t
        or ("placed on" in t and "calendar" in t)
        or "hearing" in t
        or "mark-up" in t
        or "markup" in t
        or "forwarded by subcommittee" in t
        or "laid on the table" in t
    ):
        return "reported_by_committee"
    if "referred to" in t or "sponsor introductory remarks" in t:
        return "referred_to_committee"

    return "introduced"


STATE_NAMES = {
    "AL": "Alabama", "AK": "Alaska", "AZ": "Arizona", "AR": "Arkansas",
    "CA": "California", "CO": "Colorado", "CT": "Connecticut", "DE": "Delaware",
    "FL": "Florida", "GA": "Georgia", "HI": "Hawaii", "ID": "Idaho",
    "IL": "Illinois", "IN": "Indiana", "IA": "Iowa", "KS": "Kansas",
    "KY": "Kentucky", "LA": "Louisiana", "ME": "Maine", "MD": "Maryland",
    "MA": "Massachusetts", "MI": "Michigan", "MN": "Minnesota", "MS": "Mississippi",
    "MO": "Missouri", "MT": "Montana", "NE": "Nebraska", "NV": "Nevada",
    "NH": "New Hampshire", "NJ": "New Jersey", "NM": "New Mexico", "NY": "New York",
    "NC": "North Carolina", "ND": "North Dakota", "OH": "Ohio", "OK": "Oklahoma",
    "OR": "Oregon", "PA": "Pennsylvania", "RI": "Rhode Island", "SC": "South Carolina",
    "SD": "South Dakota", "TN": "Tennessee", "TX": "Texas", "UT": "Utah",
    "VT": "Vermont", "VA": "Virginia", "WA": "Washington", "WV": "West Virginia",
    "WI": "Wisconsin", "WY": "Wyoming", "DC": "District of Columbia",
}

# Non-voting delegates (territories/DC) sponsor bills too, but aren't states
# on a states-only choropleth map — tracked separately rather than forced
# onto it.
TERRITORY_CODES = {"PR", "GU", "VI", "AS", "MP"}

# A deliberately conservative, title-pattern heuristic distinguishing
# ceremonial/commemorative legislation (facility and route namings,
# Congressional Gold Medals, commemorative coins and sites) from substantive
# policy change. This is not a judgment about whether a law was "good" —
# only about its type. Anything not clearly matching one of these patterns
# is counted as substantive by default, even when minor, so the ceremonial
# bucket doesn't overreach.
CEREMONIAL_TITLE_PATTERN = re.compile(
    r"\bdesignate\b.*\bas\b"
    r"|\bPost Office\b"
    r"|United States Postal Service"
    r"|\bto (rename|name)\b"
    r"|Congressional Gold Medal"
    r"|commemorat",
    re.I,
)


def is_ceremonial(title):
    return bool(CEREMONIAL_TITLE_PATTERN.search(title or ""))


# "Funded" here means "is an appropriations bill" — a category, not a dollar
# amount. congress.gov doesn't return a structured funding figure for most
# bills (see the experiment page notes), but whether a bill IS an
# appropriations act is reliably visible in its own title.
APPROPRIATIONS_TITLE_PATTERN = re.compile(r"appropriat", re.I)


def is_appropriations(title):
    return bool(APPROPRIATIONS_TITLE_PATTERN.search(title or ""))


# ── Full-attention cost estimate ─────────────────────────────────────────
#
# A deliberately rough, illustrative cost figure built entirely from public
# salary figures and data already on hand — not a real cost estimate, and
# NOT a minimum/floor despite that being the original framing: a member
# works many bills at once, so treating one bill as if it had a committee's
# full, undivided attention for its entire tracked lifespan is an upper
# bound, not a lower one. Read it as "what this would cost if it were the
# only thing this committee worked on," not "what Congress actually spent."
#
# congress.gov has no committee-membership data anywhere (no endpoint lists
# which members sit on a given committee), so there's no way to know who
# was actually on the committee a bill sat with — this substitutes an
# assumed average committee size instead of a real roster.
#
# Salary source: congress.gov's own CRS product "Congressional Salaries and
# Allowances: In Brief" (RL30064) — base Member pay has been $174,000/year
# since 2009, unchanged through 2026. No leadership premium is applied here
# (Speaker $223,500, majority/minority leaders $193,400) — modeling that
# would need per-sponsor leadership lookups this pass skips to keep the
# math simple, per the caveat this is illustrative, not a full accounting.
#
# Assumed committee size: congress.gov has no per-committee roster or size
# field, so this is a rough stand-in, not a researched per-committee figure.
# Anchored to four real, verified committee sizes for the 119th Congress
# (House Judiciary 44, House Appropriations 63, Senate Judiciary 20, Senate
# Appropriations 27) and rounded to a flat number per chamber — real
# committees range roughly 6 to 60+ members, so any single bill's actual
# committee could be far from this assumption in either direction.
BASE_ANNUAL_SALARY = 174_000
DAILY_RATE = BASE_ANNUAL_SALARY / 365
ASSUMED_COMMITTEE_SIZE = {"House": 40, "Senate": 22}


def estimate_cost(bill_type, duration_days):
    """An illustrative full-attention cost estimate for one bill: the
    sponsor's own time, plus an assumed committee's time, each valued at
    the flat base salary daily rate over the bill's tracked duration —
    effectively an upper bound (see the module note above), not a floor.
    Returns {sponsor_cost, committee_assumed, total}, all in dollars, or
    None if duration is unknown.
    """
    if duration_days is None:
        return None
    chamber = "Senate" if bill_type.upper() in ("S", "SJRES") else "House"
    sponsor_cost = DAILY_RATE * duration_days
    committee_assumed = DAILY_RATE * ASSUMED_COMMITTEE_SIZE[chamber] * duration_days
    return {
        "sponsor_cost": round(sponsor_cost, 2),
        "committee_assumed": round(committee_assumed, 2),
        "total": round(sponsor_cost + committee_assumed, 2),
    }


def get_with_retries(url, params, attempts=4):
    """congress.gov occasionally times out mid-response on an otherwise
    healthy connection — retry with backoff rather than aborting the whole
    (multi-minute) fetch over one flaky request."""
    for attempt in range(1, attempts + 1):
        try:
            resp = requests.get(url, params=params, timeout=30)
            resp.raise_for_status()
            return resp
        except (requests.exceptions.RequestException,) as e:
            if attempt == attempts:
                raise
            wait = 2 ** attempt
            print(f"  request failed ({e.__class__.__name__}), retrying in {wait}s...")
            time.sleep(wait)


def fetch_bill_detail(congress, bill_type, number):
    resp = get_with_retries(
        f"{BASE_URL}/{congress}/{bill_type.lower()}/{number}",
        {"api_key": API_KEY, "format": "json"},
    )
    return resp.json().get("bill", {})


def fetch_bill_summary(congress, bill_type, number):
    """The official CRS summary text, preferring the version written when
    the bill became law (the fullest, most final account of what it does)
    over earlier as-introduced/as-passed versions."""
    resp = get_with_retries(
        f"{BASE_URL}/{congress}/{bill_type.lower()}/{number}/summaries",
        {"api_key": API_KEY, "format": "json"},
    )
    summaries = resp.json().get("summaries", [])
    if not summaries:
        return None
    final = next((s for s in summaries if s.get("actionDesc") == "Public Law"), summaries[-1])
    return final.get("text", "")


HTML_TAG_PATTERN = re.compile(r"<[^>]+>")
DIVISION_HEADING_PATTERN = re.compile(r"DIVISION\s+([A-Z0-9]+)\s*--\s*([^<\n]+)", re.I)
SUMMARY_LEAD_IN_PATTERN = re.compile(r"^(this (act|bill|joint resolution|resolution))\b", re.I)


def parse_summary(html):
    """Split a CRS summary into a short "key goal" excerpt and, for
    omnibus-style bills, the distinct DIVISION headings the summary itself
    lays out. Divisions are a real, machine-readable structural fact;
    identifying "riders" within a single-subject bill is an editorial
    judgment this deliberately doesn't attempt.

    CRS summaries almost always open with a paragraph that's just the
    bill's own title restated in bold (e.g. "Social Security Fairness Act
    of 2023"), not a description — the actual "This act/bill does X"
    sentence is the paragraph after that. Using paragraph zero unconditionally
    was grabbing the title-echo instead; this picks the first paragraph that
    actually starts describing the bill, falling back to the first paragraph
    only if nothing matches that pattern.
    """
    if not html:
        return {"key_goal": None, "divisions": []}

    paragraphs = [p.strip() for p in re.split(r"</p>", html) if p.strip()]
    plain_paragraphs = []
    for p in paragraphs:
        text = HTML_TAG_PATTERN.sub("", p).replace("&nbsp;", " ").strip()
        text = re.sub(r"\s+", " ", text)
        if text:
            plain_paragraphs.append(text)

    first_para = next(
        (t for t in plain_paragraphs if SUMMARY_LEAD_IN_PATTERN.match(t)),
        plain_paragraphs[0] if plain_paragraphs else "",
    )
    if len(first_para) > 400:
        cutoff = first_para.rfind(". ", 0, 400)
        first_para = (first_para[:cutoff + 1] if cutoff > 150 else first_para[:400].rstrip() + "…")

    divisions = []
    seen = set()
    for match in DIVISION_HEADING_PATTERN.finditer(html):
        label = match.group(1).strip()
        name = HTML_TAG_PATTERN.sub("", match.group(2)).replace("&nbsp;", " ").strip().rstrip(".,;")
        if label in seen:
            continue
        seen.add(label)
        divisions.append({"label": label, "name": name})

    return {"key_goal": first_para or None, "divisions": divisions}


def fetch_enacted_law_impact(enacted_bills, duration_by_key=None):
    """Fetch policy area + sponsor state/party for each enacted bill.

    This is what actually drives the Impact view: which state's delegation
    sponsored each of the enacted laws, and what policy area it falls under.
    congress.gov has no field for a law's real-world geographic effect or a
    reliable structured dollar amount, so neither is attempted here — see
    the experiment page notes for why. `duration_by_key` (optional, keyed by
    "type-number") feeds the separate full-attention cost estimate, which is
    illustrative, not a real dollar figure either — see estimate_cost().
    """
    duration_by_key = duration_by_key or {}
    laws = []
    for i, bill in enumerate(enacted_bills):
        detail = fetch_bill_detail(bill["congress"], bill["type"], bill["number"])
        sponsors = detail.get("sponsors") or []
        sponsor = sponsors[0] if sponsors else {}
        title = detail.get("title", bill.get("title", ""))
        duration_days = duration_by_key.get(f"{bill['type']}-{bill['number']}")

        summary_html = fetch_bill_summary(bill["congress"], bill["type"], bill["number"])
        parsed_summary = parse_summary(summary_html)

        laws.append({
            "congress": bill["congress"],
            "type": bill["type"],
            "number": bill["number"],
            "title": title,
            "date": detail.get("latestAction", {}).get("actionDate"),
            "policy_area": (detail.get("policyArea") or {}).get("name") or "Unspecified",
            "sponsor_name": sponsor.get("fullName", ""),
            "sponsor_state": sponsor.get("state", ""),
            "sponsor_party": sponsor.get("party", ""),
            "is_ceremonial": is_ceremonial(title),
            "is_appropriations": is_appropriations(title),
            "duration_days": duration_days,
            "cost_estimate": estimate_cost(bill["type"], duration_days),
            "key_goal": parsed_summary["key_goal"],
            "divisions": parsed_summary["divisions"],
        })
        if (i + 1) % 50 == 0:
            print(f"  fetched detail for {i + 1}/{len(enacted_bills)} enacted laws...")
        time.sleep(0.05)
    return laws


def _new_bucket(**extra):
    return {"count": 0, "ceremonial": 0, "substantive": 0, "laws": [], **extra}


def _state_list(state_counts):
    """A states dict {usps: count} as a sorted, named list — used both for
    the top-N summary text and for map coloring, which needs every state
    with a nonzero count, not just the top few."""
    return [
        {"state": s, "name": STATE_NAMES.get(s, s), "count": c}
        for s, c in sorted(state_counts.items(), key=lambda kv: -kv[1])
    ]


def _bucket_cost_total(laws):
    known = [l["cost_estimate"]["total"] for l in laws if l.get("cost_estimate")]
    return {
        "total": round(sum(known), 2) if known else None,
        "laws_with_estimate": len(known),
        "laws_missing_duration": len(laws) - len(known),
    }


def build_impact(laws):
    by_state = {}
    by_territory = {}
    by_policy_area = {}
    by_party = {}

    for law in laws:
        ceremonial = law["is_ceremonial"]
        area = law["policy_area"]
        state = law["sponsor_state"]
        party = law["sponsor_party"] or "Unknown"
        is_state = state and state not in TERRITORY_CODES

        entry = {
            "title": law["title"], "type": law["type"], "number": law["number"],
            "date": law["date"], "policy_area": area, "is_ceremonial": ceremonial,
            "is_appropriations": law.get("is_appropriations", False),
            "sponsor_name": law.get("sponsor_name", ""), "sponsor_state": state,
            "sponsor_party": law.get("sponsor_party", ""),
            "duration_days": law.get("duration_days"),
            "cost_estimate": law.get("cost_estimate"),
            "key_goal": law.get("key_goal"),
            "divisions": law.get("divisions") or [],
        }

        area_bucket = by_policy_area.setdefault(area, _new_bucket(states={}))
        area_bucket["count"] += 1
        area_bucket["ceremonial" if ceremonial else "substantive"] += 1
        area_bucket["laws"].append(entry)
        if is_state:
            area_bucket["states"][state] = area_bucket["states"].get(state, 0) + 1

        party_bucket = by_party.setdefault(party, _new_bucket(states={}))
        party_bucket["count"] += 1
        party_bucket["ceremonial" if ceremonial else "substantive"] += 1
        party_bucket["laws"].append(entry)
        if is_state:
            party_bucket["states"][state] = party_bucket["states"].get(state, 0) + 1

        if state in TERRITORY_CODES:
            bucket = by_territory.setdefault(state, _new_bucket())
        elif state:
            bucket = by_state.setdefault(state, _new_bucket(name=STATE_NAMES.get(state, state)))
        else:
            continue
        bucket["count"] += 1
        bucket["ceremonial" if ceremonial else "substantive"] += 1
        bucket["laws"].append(entry)

    for bucket in list(by_state.values()) + list(by_territory.values()):
        bucket["cost_estimate"] = _bucket_cost_total(bucket["laws"])

    policy_area_list = []
    for name, bucket in by_policy_area.items():
        states = _state_list(bucket["states"])
        policy_area_list.append({
            "name": name,
            "count": bucket["count"],
            "ceremonial": bucket["ceremonial"],
            "substantive": bucket["substantive"],
            "states": states,
            "top_states": states[:5],
            "laws": bucket["laws"],
            "cost_estimate": _bucket_cost_total(bucket["laws"]),
        })
    policy_area_list.sort(key=lambda x: -x["count"])

    party_dict = {}
    for name, bucket in by_party.items():
        states = _state_list(bucket["states"])
        party_dict[name] = {
            "count": bucket["count"],
            "ceremonial": bucket["ceremonial"],
            "substantive": bucket["substantive"],
            "states": states,
            "laws": bucket["laws"],
            "cost_estimate": _bucket_cost_total(bucket["laws"]),
        }

    total_ceremonial = sum(1 for law in laws if law["is_ceremonial"])

    return {
        "total_laws": len(laws),
        "total_ceremonial": total_ceremonial,
        "total_substantive": len(laws) - total_ceremonial,
        "total_cost_estimate": _bucket_cost_total(laws),
        "by_state": by_state,
        "by_territory": by_territory,
        "by_policy_area": policy_area_list,
        "by_party": party_dict,
        "laws": laws,
    }


HISTOGRAM_BIN_DAYS = 30


def bill_duration_days(bill):
    """Days from introduction to the bill's latest recorded action.

    For a bill that "died" mid-pipeline, this is usually short — its latest
    action is often just the committee referral itself, recorded within
    days of introduction, not the end of the Congress. A bill with no
    further recorded action doesn't keep accumulating time; it simply stops
    being updated.
    """
    introduced = bill.get("introducedDate")
    latest = bill.get("latestAction", {}).get("actionDate")
    if not introduced or not latest:
        return None
    try:
        delta = (date.fromisoformat(latest) - date.fromisoformat(introduced)).days
    except ValueError:
        return None
    return delta if delta >= 0 else None


def build_duration_histogram(durations, bin_days=HISTOGRAM_BIN_DAYS):
    """A stacked histogram of days-to-resolution, bucketed by outcome.

    `durations` is a list of (days, stage) pairs, one per bill, where stage
    is whatever classify() returned for it (every stage here is a bill's
    final resting point in this completed Congress, whether that's dying
    partway through or reaching became_law/vetoed).
    """
    if not durations:
        return {"bin_days": bin_days, "bins": []}

    max_days = max(d for d, _ in durations)
    bin_count = (max_days // bin_days) + 1

    bins = []
    for i in range(bin_count):
        bins.append({
            "start": i * bin_days,
            "end": i * bin_days + bin_days,
            "counts": {s: 0 for s in STAGE_ORDER},
        })

    for days, stage in durations:
        idx = days // bin_days
        bins[idx]["counts"][stage] += 1

    # Drop trailing empty bins so the chart doesn't stretch out over a long
    # tail of nothing.
    while bins and sum(bins[-1]["counts"].values()) == 0:
        bins.pop()

    return {"bin_days": bin_days, "bins": bins}


def fetch_bills(bill_type, congress):
    bills = []
    offset = 0
    while True:
        resp = get_with_retries(
            f"{BASE_URL}/{congress}/{bill_type}",
            {
                "api_key": API_KEY,
                "format": "json",
                "limit": PAGE_SIZE,
                "offset": offset,
            },
        )
        data = resp.json()
        batch = data.get("bills", [])
        bills.extend(batch)
        if len(batch) < PAGE_SIZE:
            break
        offset += PAGE_SIZE
        time.sleep(0.1)
    return bills


def main():
    if not API_KEY:
        print("CONGRESS_API_KEY not set — check your .env file.", file=sys.stderr)
        sys.exit(1)

    congress = int(sys.argv[1]) if len(sys.argv) > 1 else 118

    all_bills = []
    for bill_type in BILL_TYPES:
        print(f"Fetching {bill_type.upper()} bills for the {congress}th Congress...")
        batch = fetch_bills(bill_type, congress)
        print(f"  {len(batch)} bills")
        all_bills.extend(batch)

    stage_counts = {stage: 0 for stage in STAGE_ORDER}
    by_chamber = {
        "House": {s: 0 for s in STAGE_ORDER},
        "Senate": {s: 0 for s in STAGE_ORDER},
    }
    enacted_bills = []
    durations = []
    timeline_rows = []  # (introducedDate, duration_days, stage, type, number, title) per bill

    for bill in all_bills:
        origin = bill.get("originChamber", "House")
        text = bill.get("latestAction", {}).get("text", "")
        stage = classify(text, origin)
        stage_counts[stage] += 1
        if origin in by_chamber:
            by_chamber[origin][stage] += 1
        if stage == "became_law":
            enacted_bills.append(bill)
        days = bill_duration_days(bill)
        if days is not None:
            durations.append((days, stage))
            introduced = bill.get("introducedDate")
            if introduced:
                timeline_rows.append((introduced, days, stage, bill["type"], bill["number"], bill.get("title", "")))

    # Cumulative "reached at least this stage" counts, over the sequential
    # pipeline only (see FUNNEL_STAGE_ORDER). Vetoed bills count toward the
    # presented_to_president tier and everything less advanced, but not
    # toward became_law.
    funnel_tier_counts = dict(stage_counts)
    funnel_tier_counts["presented_to_president"] += stage_counts["vetoed"]

    funnel = []
    running = 0
    for s in FUNNEL_STAGE_ORDER:
        running += funnel_tier_counts[s]
        funnel.append({"key": s, "label": STAGE_LABELS[s], "count": running})

    # Compact per-bill rows for the scatterplot: [days-since-first-introduction,
    # days-to-resolution, one-letter stage code, bill type, bill number, title].
    # Encoded as arrays rather than objects to keep a ~16k-row file leaner —
    # title is the only field that meaningfully bloats it, but it's what
    # lets the scatterplot's click-to-select popup identify a bill without
    # a per-bill API call.
    congress_start = min(row[0] for row in timeline_rows) if timeline_rows else None
    bill_timeline = []
    if congress_start:
        start_date = date.fromisoformat(congress_start)
        for introduced, duration, stage, btype, bnumber, title in timeline_rows:
            offset = (date.fromisoformat(introduced) - start_date).days
            bill_timeline.append([offset, duration, STAGE_CODE[stage], btype, bnumber, title])

    result = {
        "congress": congress,
        "source": "congress.gov API (api.congress.gov/v3)",
        "bill_types_included": BILL_TYPES,
        "total_bills": len(all_bills),
        "vetoed_count": stage_counts["vetoed"],
        "stages": [
            {"key": s, "label": STAGE_LABELS[s], "count": stage_counts[s]}
            for s in STAGE_ORDER
        ],
        "funnel": funnel,
        "by_chamber": by_chamber,
        "duration_histogram": build_duration_histogram(durations),
        "stage_codes": STAGE_CODE,
        "bill_timeline": bill_timeline,
    }

    # bill_timeline carries ~16k rows — compact encoding keeps the file from
    # ballooning with per-element indentation whitespace.
    compact = json.dumps(result, separators=(",", ":"))

    out_path = ROOT / "data" / "congress_bill_flow.json"
    out_path.write_text(compact)
    print(f"\nWrote {out_path}")

    # Also drop a copy where the interactive widget reads it from, matching
    # the data/ convention used by the florida-politics and where-now apps.
    widget_data_path = ROOT / "data" / "bill_flow.json"
    widget_data_path.parent.mkdir(parents=True, exist_ok=True)
    widget_data_path.write_text(compact)
    print(f"Wrote {widget_data_path}")

    print(json.dumps(result["stages"], indent=2))

    duration_by_key = {f"{row[3]}-{row[4]}": row[1] for row in timeline_rows}

    print(f"\nFetching detail for {len(enacted_bills)} enacted laws (policy area, sponsor)...")
    laws = fetch_enacted_law_impact(enacted_bills, duration_by_key)
    impact = build_impact(laws)
    impact["congress"] = congress
    impact["source"] = "congress.gov API (api.congress.gov/v3)"

    impact_path = ROOT / "data" / "congress_bill_impact.json"
    impact_path.write_text(json.dumps(impact, indent=2))
    print(f"Wrote {impact_path}")

    widget_impact_path = ROOT / "data" / "impact.json"
    widget_impact_path.write_text(json.dumps(impact, indent=2))
    print(f"Wrote {widget_impact_path}")


if __name__ == "__main__":
    main()

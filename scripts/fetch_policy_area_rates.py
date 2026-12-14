#!/usr/bin/env python3
"""
Fetch policy area AND sponsor party for every introduced bill (not just the
274 enacted ones) and compute an enactment rate per policy area and per
party: what share of bills introduced in that category actually became law.

This is a genuinely large fetch — neither policy area nor sponsor party is
in the bulk bill list, only on each bill's detail endpoint, so it's one API
call per bill (~16,500 calls for a full Congress). Both come from the same
call, so there's no extra cost to getting party alongside policy area. It's
checkpointed to data/.policy_area_cache.json so an interrupted run can
resume instead of starting over, and runs several requests concurrently to
keep total wall-clock time reasonable while still respecting congress.gov's
rate limit (the shared get_with_retries backoff handles 429s the same way
it handles any other transient failure).

Usage: python3 scripts/fetch_policy_area_rates.py [congress_number]
Reads data/congress_bill_flow.json (for the full bill list) and
data/congress_bill_impact.json (to merge results into), and rewrites the
latter plus its public/ copy.
"""

import json
import sys
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from fetch_congress_data import ROOT, fetch_bill_detail  # noqa: E402

MAX_WORKERS = 8
CHECKPOINT_EVERY = 100
CACHE_PATH = ROOT / "data" / ".policy_area_cache.json"


def bill_key(congress, btype, number):
    return f"{congress}-{btype}-{number}"


def load_cache():
    if CACHE_PATH.exists():
        return json.loads(CACHE_PATH.read_text())
    return {}


def save_cache(cache):
    CACHE_PATH.write_text(json.dumps(cache))


def main():
    congress = int(sys.argv[1]) if len(sys.argv) > 1 else 118

    flow_path = ROOT / "data" / "congress_bill_flow.json"
    impact_path = ROOT / "data" / "congress_bill_impact.json"
    if not flow_path.exists() or not impact_path.exists():
        print("Run scripts/fetch_congress_data.py first.", file=sys.stderr)
        sys.exit(1)

    flow = json.loads(flow_path.read_text())
    impact = json.loads(impact_path.read_text())

    # bill_timeline rows are [offset, duration, stage_code, type, number, title]
    bills = [(row[3], row[4]) for row in flow["bill_timeline"]]
    total = len(bills)

    cache = load_cache()
    print(f"{len(cache)}/{total} bills already cached from a previous run.")
    todo = [(t, n) for t, n in bills if bill_key(congress, t, n) not in cache]
    print(f"Fetching policy area + sponsor party for {len(todo)} remaining bills "
          f"with {MAX_WORKERS} concurrent workers...")

    def worker(btype, number):
        detail = fetch_bill_detail(congress, btype, number)
        area = (detail.get("policyArea") or {}).get("name") or "Unspecified"
        sponsors = detail.get("sponsors") or []
        party = sponsors[0].get("party") if sponsors else None
        return {"area": area, "party": party or "Unknown"}

    done = 0
    failed = 0
    with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        future_to_bill = {
            executor.submit(worker, t, n): (t, n) for t, n in todo
        }
        for future in as_completed(future_to_bill):
            t, n = future_to_bill[future]
            key = bill_key(congress, t, n)
            try:
                cache[key] = future.result()
            except Exception as e:
                failed += 1
                print(f"  failed for {key}: {e}")
            done += 1
            if done % CHECKPOINT_EVERY == 0:
                save_cache(cache)
                print(f"  {done}/{len(todo)} fetched this run "
                      f"({len(cache)}/{total} total cached, {failed} failed)")

    save_cache(cache)
    print(f"Done fetching. {len(cache)}/{total} bills have cached data "
          f"({failed} failed and will retry on the next run).")

    if len(cache) < total:
        print("Not all bills are cached yet — re-run this script to pick up the rest.")

    # Compute introduced counts per policy area / party from whatever is
    # cached so far — a partial run still produces a partial-coverage rate,
    # clearly marked as such via policy_area_rate_coverage.complete below.
    introduced_by_area = {}
    introduced_by_party = {}
    for t, n in bills:
        entry = cache.get(bill_key(congress, t, n))
        if entry is None:
            continue
        introduced_by_area[entry["area"]] = introduced_by_area.get(entry["area"], 0) + 1
        introduced_by_party[entry["party"]] = introduced_by_party.get(entry["party"], 0) + 1

    coverage = sum(introduced_by_area.values())

    for pa_entry in impact["by_policy_area"]:
        introduced = introduced_by_area.get(pa_entry["name"], 0)
        pa_entry["introduced_count"] = introduced
        pa_entry["enactment_rate"] = (pa_entry["count"] / introduced * 100) if introduced else None

    for party_code, party_entry in impact["by_party"].items():
        introduced = introduced_by_party.get(party_code, 0)
        party_entry["introduced_count"] = introduced
        party_entry["enactment_rate"] = (party_entry["count"] / introduced * 100) if introduced else None

    impact["policy_area_rate_coverage"] = {
        "bills_with_known_data": coverage,
        "total_bills": total,
        "complete": coverage >= total,
    }

    impact_path.write_text(json.dumps(impact, indent=2))
    widget_impact_path = ROOT / "data" / "impact.json"
    widget_impact_path.write_text(json.dumps(impact, indent=2))
    print(f"Wrote enactment rates into {impact_path} and {widget_impact_path} "
          f"({coverage}/{total} bills covered).")


if __name__ == "__main__":
    main()

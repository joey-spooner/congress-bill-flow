# Congress Bill Flow

Where the bills introduced in a Congress actually end up. An interactive Sankey diagram, plus a time to resolution view, built from the congress.gov API. The default data is the 118th Congress.

## Run it

It is a static page. From this folder:

    python3 -m http.server 8000

Then open http://localhost:8000. The page loads D3, d3-sankey and topojson from a CDN, and a US map file for one view, so it needs a network connection.

## How it was built

Plain HTML, CSS and JavaScript with D3. The page reads two JSON files in `data/`:

- `bill_flow.json` has the stage counts behind the diagram.
- `impact.json` has the enacted laws, with summaries and enactment rates by policy area and sponsor party.

Every number comes from the congress.gov API. Nothing is estimated or filled in by hand. The caveats about how bills are classified are on the page.

## Refreshing the data

The scripts in `scripts/` call the API.

1. Get a free key at https://api.congress.gov/sign-up/.
2. Put it in a `.env` file as `CONGRESS_API_KEY=your-key`. The file is ignored by git.
3. `pip install -r requirements.txt`
4. `python3 scripts/fetch_congress_data.py 118`, then `python3 scripts/fetch_policy_area_rates.py 118`.

The second script makes one API call per bill, so a full Congress takes a while. It saves progress and can resume.

## Source

From Spooner Labs, a small set of experiments. Data source: https://api.congress.gov

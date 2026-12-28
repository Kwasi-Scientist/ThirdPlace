# ThirdPlace

Freshness-verified third-place discovery app for **Brooklyn** and **Westchester County, NY**.

Unlike standard POI directories, ThirdPlace models ephemeral, high-churn attributes (`wifi`, `outlets`, `laptop_policy`, `noise_level`, `crowdedness`, `hours`) with tiered half-life confidence decay, cross-source entity resolution (OpenStreetMap Overpass, NYC Open Data, Westchester Open Data, and Overture), and 1-tap user micro-verifications to surface stale or contested data before users arrive at a closed or unusable spot.

## Key Features

- **Tiered Freshness & Decay Engine:** Exponential half-life decay (`slow`, `medium`, `fast` tiers) and source-weighted claim reconciliation.
- **Reverification Queue:** Automatically prioritizes contested and aging/stale attributes for quick 1-tap community checks.
- **Regional Adapters & Tiled Sync:** Bounding-box filtering and ingestion adapters for Brooklyn and Westchester (including tiled Overpass queries and Socrata/GeoJSON municipal feeds).
- **Zero-Build Web UI & REST API:** Built on Node.js v24 (`node:http`, `node:sqlite`, `node:test`) with an interactive spatial map, attribute/freshness filters, and duplicate-tap throttled micro-verification endpoints.

## Quick Start

```bash
npm ci
# Run the test suite
node --test

# Fetch named OpenStreetMap features inside five supported counties (requires curl and uv)
node src/download.js
node src/municipal.js
uv run --with duckdb python src/overture.py
node src/photos.js
node src/catalog.js
npm start
```

The default server uses data/catalog.db. Repeat the import sequence to refresh it. The old demo remains separate in data/thirdplace.db. The catalog importer expects complete snapshots and hides missing records pending review. Imported hours and Wi-Fi are map observations, not evidence that a location is currently open or allows laptop use. Data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL.
## Local review

Run `node src/cli.js serve --port 3015 --db data/review.db` for the separate review copy. Browser lists and notes are local to the origin. For a fresh checkout use the import commands above. The Overture release is pinned and may need updating when archived.

Run `node src/moderate.js data/review.db` to list pending suggestions. Append a numeric submission ID and published, duplicate or rejected to decide. Publishing a closure or duplicate report hides the target listing. Corrections require manual review. Initial answers stay in the review record.

Live reports expire after 45 minutes for seating, 90 for noise, 180 for connectivity and 720 for access. Anonymous cookies count browser identities, not verified people. Activity filters are estimates. Photos link to Wikimedia Commons credits and license terms. Foursquare data is sourced via Overture.

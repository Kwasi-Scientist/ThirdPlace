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

`npm start` serves `data/discovery-phase3.db` when that Phase 3 copy exists, otherwise `data/catalog.db`. The original populated catalog stays in `data/discovery.db` and is not opened for writes. Repeat the import sequence to refresh a pipeline catalog. The old demo remains separate in data/thirdplace.db. The catalog importer expects complete snapshots and hides missing records pending review. Imported hours and Wi-Fi are map observations, not evidence that a location is currently open or allows laptop use. Data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL.
## Local review

The populated local catalog is `data/discovery.db`. Phase 3 work uses a migrated copy so the original file stays untouched:

```bash
node src/cli.js serve --port 3016 --db data/discovery-phase3.db
```

Keep `data/discovery.db` and `data/backups/` out of Git. Schema changes run through `src/migrate.js` when the server opens a database. Roll back by serving the original file or a verified backup from `data/backups/`.

Run `node src/cli.js serve --port 3015 --db data/review.db` for the earlier review copy. Browser lists and notes are local to the origin. For a fresh checkout use the import commands above. The Overture release is pinned and may need updating when archived.

### Phase 3A

Home now has For You, Following, and Nearby feeds. Nearby uses a coarse browser location when available, otherwise the selected Explore region. Profiles are separate from account settings, with visibility controls, badges, and a private visit history. Check-ins are private by default. Reputation rewards useful contributions and never overrides contradictory place evidence.

### Phase 3B

Collections can be private, unlisted, or public, with collaborators, revocable share links, follows, saves, personal notes, and a map. Events have list and calendar discovery, RSVP, reminders, capacity, host updates, and private invitations. Gatherings can only be created at existing places. Location pages show photo galleries, community uploads, similar nearby places, and when details were last verified.

### Phase 3C

Moderators and administrators use an in-app dashboard for reports, location submissions, duplicate and closure reviews, event hiding, content restoration, warnings, suspensions, and an audit log. Roles are assigned only on the server:

```bash
node src/cli.js grant-role --db data/discovery-phase3.db --user HANDLE --role moderator
```

Users cannot grant themselves staff privileges. Notifications now cover follows, mentions, invitations, event changes, badges, approved submissions, and saved-place warnings, with preferences, grouping, dismiss, and in-app polling. Email and browser push are architected but stay disabled until a provider is configured. Local freshness jobs expire reports, send event reminders, flag stale claims, queue duplicate and suspected-closure reviews, and refuse to mark businesses permanently closed from an incomplete snapshot. Live OSM and municipal refresh is available with `node src/cli.js jobs --db data/discovery-phase3.db --live`. Full five-region catalog rebuilds and Overture refreshes stay on the documented import pipeline. Accounts can export or delete personal data from Settings.

Run `node src/moderate.js data/review.db` to list pending suggestions. Append a numeric submission ID and published, duplicate or rejected to decide. Publishing a closure or duplicate report hides the target listing. Corrections require manual review. Initial answers stay in the review record. Staff can also review the same queue from the moderation dashboard.

Live reports expire after 45 minutes for seating, 90 for noise, 180 for connectivity and 720 for access. Anonymous cookies count browser identities, not verified people. Activity filters are estimates. Photos link to Wikimedia Commons credits and license terms. Foursquare data is sourced via Overture.

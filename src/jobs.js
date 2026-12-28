import { mkdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { haversineMeters, ingestSnapshot, tokenJaccardSimilarity } from "./ingestion.js";
import { syncRegion, withRetry } from "./sync.js";
import { notifications } from "./notifications.js";
import { evaluateClaimFreshness } from "./freshness.js";

const ATTRIBUTION = {
  osm: "© OpenStreetMap contributors, ODbL",
  municipal: "NYC Open Data / Westchester County GIS",
  overture: "Overture Maps / Foursquare",
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function backupDatabase(dbPath, label = "job") {
  if (!dbPath || dbPath === ":memory:") return "";
  mkdirSync("data/backups", { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dest = `data/backups/${label}-${stamp}.db`;
  const src = new DatabaseSync(dbPath);
  try {
    src.exec(`VACUUM INTO '${dest.replaceAll("'", "''")}'`);
  } finally {
    src.close();
  }
  return dest;
}

export function jobs(store, options = {}) {
  const db = store.db;
  const dbPath = options.dbPath || "";
  const notify = notifications(db);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  function record(job, status, summary, error, started, attempt = 1) {
    run(
      `INSERT INTO job_runs(job,status,attempt,summary,error,started,finished)
       VALUES(?,?,?,?,?,?,?)`,
      job,
      status,
      attempt,
      JSON.stringify(summary || {}),
      error || "",
      started,
      Date.now(),
    );
  }

  function expireReports(now) {
    const before = one("SELECT count(*) n FROM observations WHERE expires<=?", now)?.n ?? 0;
    run("DELETE FROM observations WHERE expires<=?", now);
    return { expired: before };
  }

  function expireEvents(now) {
    const expired = all(
      "SELECT id FROM events WHERE canceled=0 AND starts<?",
      now - 6 * 3600000,
    );
    return { expiredEvents: expired.length };
  }

  function eventReminders(now) {
    const rows = all(
      `SELECT r.owner, e.id, e.title, e.starts
       FROM event_rsvps r JOIN events e ON e.id=r.event_id
       WHERE r.remind=1 AND e.canceled=0 AND coalesce(e.hidden,0)=0
         AND e.starts>? AND e.starts<?`,
      now,
      now + 24 * 3600000,
    );
    let sent = 0;
    for (const row of rows) {
      if (
        notify.emit({
          owner: row.owner,
          kind: "event-remind",
          targetType: "event",
          target: String(row.id),
          groupKey: `event-remind:${row.id}`,
          title: `Reminder: ${row.title} starts soon`,
          href: "event:" + row.id,
          now,
        })
      )
        sent += 1;
    }
    return { reminders: sent, due: rows.length };
  }

  function freshness(now) {
    const claims = all("SELECT * FROM attribute_claims");
    let stale = 0;
    let aging = 0;
    const iso = new Date(now).toISOString();
    for (const row of claims) {
      const evaluated = evaluateClaimFreshness(
        {
          attributeKey: row.attribute_key,
          confidence: row.confidence,
          lastVerifiedAt: row.last_verified_at,
          needsReverification: !!row.needs_reverification,
        },
        new Date(now),
      );
      if (evaluated.freshnessState === "stale") stale += 1;
      if (evaluated.freshnessState === "aging") aging += 1;
      if (evaluated.needsReverification && !row.needs_reverification)
        run(
          "UPDATE attribute_claims SET needs_reverification=1 WHERE place_id=? AND attribute_key=?",
          row.place_id,
          row.attribute_key,
        );
    }
    return { claims: claims.length, stale, aging };
  }

  function duplicates() {
    const places = all(
      "SELECT place_id, name, lat, lon, region FROM places WHERE status IN ('active','unverified')",
    );
    let found = 0;
    const buckets = new Map();
    const keyOf = (place, dLat = 0, dLon = 0) =>
      `${place.region || ""}|${(Math.round(place.lat * 1000) + dLat) / 1000}|${(Math.round(place.lon * 1000) + dLon) / 1000}`;
    for (const place of places) {
      const key = keyOf(place);
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(place);
    }
    const now = Date.now();
    const seen = new Set();
    for (const place of places) {
      const neighbors = [];
      for (const dLat of [-0.001, 0, 0.001])
        for (const dLon of [-0.001, 0, 0.001])
          neighbors.push(...(buckets.get(keyOf(place, dLat * 1000, dLon * 1000)) || []));
      for (const other of neighbors) {
        if (other.place_id <= place.place_id) continue;
        const pair = place.place_id + ":" + other.place_id;
        if (seen.has(pair)) continue;
        seen.add(pair);
        if (haversineMeters(place.lat, place.lon, other.lat, other.lon) > 80)
          continue;
        if (tokenJaccardSimilarity(place.name, other.name) < 0.8) continue;
        const [placeA, placeB] = [place.place_id, other.place_id].sort();
        if (
          run(
            `INSERT OR IGNORE INTO place_reviews(kind,place_a,place_b,detail,status,created)
             VALUES('duplicate',?,?,?,'pending',?)`,
            placeA,
            placeB,
            `${place.name} / ${other.name}`,
            now,
          ).changes
        )
          found += 1;
      }
    }
    return { scanned: places.length, queued: found };
  }

  function closures() {
    const rows = all(
      `SELECT place_id, name FROM places WHERE status='suspected_closed' LIMIT 200`,
    );
    const now = Date.now();
    let queued = 0;
    for (const row of rows) {
      if (
        run(
          `INSERT OR IGNORE INTO place_reviews(kind,place_a,place_b,detail,status,created)
           VALUES('closure',?,'',?,'pending',?)`,
          row.place_id,
          row.name,
          now,
        ).changes
      )
        queued += 1;
      const savers = all(
        "SELECT owner FROM saves WHERE place=?",
        row.place_id,
      );
      for (const saver of savers) {
        notify.emit({
          owner: saver.owner,
          kind: "place-change",
          targetType: "place",
          target: row.place_id,
          groupKey: `place-change:${row.place_id}:suspected_closed`,
          title: `${row.name} may be closed. Please verify before visiting.`,
          href: "place:" + row.place_id,
          now,
        });
      }
    }
    return { suspected: rows.length, queued };
  }

  function quality() {
    return {
      places: one("SELECT count(*) n FROM places")?.n ?? 0,
      active: one(
        "SELECT count(*) n FROM places WHERE status IN ('active','unverified')",
      )?.n ?? 0,
      suspectedClosed:
        one("SELECT count(*) n FROM places WHERE status='suspected_closed'")?.n ??
        0,
      closed: one("SELECT count(*) n FROM places WHERE status='closed'")?.n ?? 0,
      staleClaims:
        one(
          "SELECT count(*) n FROM attribute_claims WHERE needs_reverification=1",
        )?.n ?? 0,
      pendingSubmissions:
        one("SELECT count(*) n FROM submissions WHERE status='pending'")?.n ?? 0,
      pendingReviews:
        one("SELECT count(*) n FROM place_reviews WHERE status='pending'")?.n ??
        0,
    };
  }

  function completeEnough(previous, fetched) {
    if (!fetched) return false;
    if (!previous) return fetched >= 5;
    return fetched >= Math.max(5, Math.floor(previous * 0.6));
  }

  async function liveImport({ source, region, fetchImpl, now, retries = 2 }) {
    const started = Date.now();
    const previous =
      one(
        "SELECT fetched FROM import_runs WHERE source=? AND region=? AND complete=1 ORDER BY id DESC LIMIT 1",
        source,
        region,
      )?.fetched ?? 0;
    let attempt = 0;
    let lastError = "";
    while (attempt <= retries) {
      attempt += 1;
      try {
        if (dbPath) backupDatabase(dbPath, `import-${source}-${region}`);
        const result = await withRetry(
          () =>
            syncRegion(store, {
              region,
              source,
              observedAt: new Date(now),
              fetchImpl,
              retries: 0,
            }),
          { retries: 0 },
        );
        const complete = completeEnough(previous, result.fetchedCount);
        if (complete && source === "osm") {
          store.markMissingFromSnapshot("osm", new Date(now));
        }
        if (!complete) {
          record(
            "import",
            "incomplete",
            { source, region, fetched: result.fetchedCount, previous },
            "Incomplete download; missing listings were left unchanged",
            started,
            attempt,
          );
        }
        run(
          `INSERT INTO import_runs(source,region,complete,fetched,attribution,summary,created)
           VALUES(?,?,?,?,?,?,?)`,
          source,
          region,
          complete ? 1 : 0,
          result.fetchedCount,
          ATTRIBUTION[source === "nyc-open-data" || source === "westchester-open-data" ? "municipal" : source] ||
            ATTRIBUTION.osm,
          JSON.stringify(result),
          now,
        );
        record("import", complete ? "ok" : "incomplete", { source, region, ...result, complete }, "", started, attempt);
        return { ...result, complete };
      } catch (err) {
        lastError = err.message;
        if (attempt <= retries) await sleep(200 * 2 ** (attempt - 1));
      }
    }
    record("import", "error", { source, region }, lastError, started, attempt);
    return { error: lastError, complete: false };
  }

  function applyFixtureSnapshot({ records, sourceType, region, now, complete }) {
    const started = Date.now();
    const previous =
      one(
        "SELECT fetched FROM import_runs WHERE source=? AND region=? AND complete=1 ORDER BY id DESC LIMIT 1",
        sourceType,
        region,
      )?.fetched ?? 0;
    const healthy = complete && completeEnough(previous, records.length);
    const stats = ingestSnapshot(store, records, {
      sourceType,
      observedAt: new Date(now),
      allowedRegions: region ? [region] : null,
      markMissingAsSuspectedClosed: healthy,
    });
    if (!healthy) {
      stats.skippedClosures = true;
    }
    run(
      `INSERT INTO import_runs(source,region,complete,fetched,attribution,summary,created)
       VALUES(?,?,?,?,?,?,?)`,
      sourceType,
      region || "",
      healthy ? 1 : 0,
      records.length,
      ATTRIBUTION[sourceType] || sourceType,
      JSON.stringify(stats),
      now,
    );
    record(
      "fixture-import",
      healthy ? "ok" : "incomplete",
      { sourceType, region, ...stats, complete: healthy },
      healthy ? "" : "Incomplete snapshot; closures were not applied",
      started,
    );
    return { ...stats, complete: healthy };
  }

  async function runLocal(now = Date.now(), { scanDuplicates = true } = {}) {
    const started = Date.now();
    const summary = {
      reports: expireReports(now),
      events: expireEvents(now),
      reminders: eventReminders(now),
      freshness: freshness(now),
      duplicates: scanDuplicates ? duplicates() : { skipped: true },
      closures: closures(),
      quality: quality(),
    };
    record("local", "ok", summary, "", started);
    return summary;
  }

  function optionsScan(live) {
    return live || options.scanDuplicates !== false;
  }

  async function runAll({ live = false, fetchImpl, now = Date.now(), scanDuplicates } = {}) {
    const local = await runLocal(now, {
      scanDuplicates: scanDuplicates ?? (live || options.scanDuplicates !== false),
    });
    const imports = [];
    if (live) {
      for (const [source, region] of [
        ["osm", "brooklyn"],
        ["osm", "westchester"],
        ["nyc-open-data", "brooklyn"],
        ["westchester-open-data", "westchester"],
      ]) {
        imports.push(await liveImport({ source, region, fetchImpl, now }));
      }
      imports.push({
        source: "overture",
        skipped: true,
        reason:
          "Overture refresh stays on the documented uv/python pipeline until a complete snapshot is available.",
      });
      imports.push({
        source: "catalog",
        skipped: true,
        reason:
          "Full five-region catalog rebuild is not scheduled automatically because catalog.js first marks imported listings suspected closed.",
      });
    }
    return { local, imports, history: recent() };
  }

  function recent() {
    return {
      jobs: all("SELECT * FROM job_runs ORDER BY id DESC LIMIT 20"),
      imports: all("SELECT * FROM import_runs ORDER BY id DESC LIMIT 20"),
    };
  }

  async function runSafe(opts) {
    try {
      return await runAll(opts);
    } catch (err) {
      record("local", "error", {}, err.message, Date.now());
      return { error: err.message };
    }
  }

  return {
    runLocal,
    runAll,
    runSafe,
    liveImport,
    applyFixtureSnapshot,
    recent,
    quality,
    backupDatabase,
  };
}

import { readFileSync } from "node:fs";
import { FreshnessStore } from "./store.js";
import {
  haversineMeters,
  normalizeName,
  normalizeOsmRecord,
} from "./ingestion.js";

const groups = [];
const stats = { closed: 0, restricted: 0, duplicates: 0 };
const key = (name) =>
  normalizeName(name.normalize("NFKD").replace(/\p{M}/gu, ""))
    .replace(/\b(coffee shop|cafe|coffee)\b/g, "")
    .replaceAll(" ", "") || normalizeName(name);
for (const region of [
  "brooklyn",
  "westchester",
  "manhattan",
  "queens",
  "bronx",
]) {
  const snapshot = JSON.parse(readFileSync("data/" + region + "-stage.json"));
  if (snapshot.remark || snapshot.elements.length < 100)
    throw Error("Incomplete snapshot " + region);
  for (const e of snapshot.elements) {
    const t = e.tags;
    const { lat, lon } = e.center ?? e;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !t.name.trim())
      throw Error("Invalid record");
    const category =
      t.amenity === "library"
        ? "library"
        : t.amenity === "cafe"
          ? "cafe"
          : t.leisure === "park"
            ? "park"
            : t.shop === "books"
              ? "bookstore"
              : t.place === "square"
                ? "public_plaza"
                : t.office === "coworking" || t.amenity === "coworking_space"
                  ? "coworking_space"
                  : "community_space";
    const record = normalizeOsmRecord({ ...e, lat, lon });
    if (!["wlan", "no"].includes(t.internet_access))
      delete record.attributes.wifi;
    const closed =
      /^(off|closed)$/i.test(t.opening_hours?.trim()) ||
      [
        "closed",
        "disused",
        "abandoned",
        "construction",
        "demolished",
        "temporarily_closed",
      ].some(
        (k) =>
          t[k] === "yes" ||
          (t[k + ":amenity"] && t[k + ":amenity"] === t.amenity),
      ) ||
      (t.end_date && Date.parse(t.end_date) <= Date.now()) ||
      /\b(permanently closed|temporarily closed)\b/i.test(t.name);
    if (closed) stats.closed++;
    if (["private", "no", "members"].includes(t.access)) {
      stats.restricted++;
      continue;
    }
    const nameKey = key(t.name);
    const match = groups.find(
      (g) =>
        g.region === region &&
        g.nameKey === nameKey &&
        haversineMeters(lat, lon, g.lat, g.lon) <
          (category === "park" && g.category === "park" ? 250 : 75) &&
        (!record.attributes.address ||
          !g.attributes.address ||
          normalizeName(record.attributes.address) ===
            normalizeName(g.attributes.address)),
    );
    const ref = e.type + "/" + e.id;
    if (match) {
      stats.duplicates++;
      match.refs.push(ref);
      match.closed ||= closed;
      Object.assign(match.attributes, record.attributes);
    } else
      groups.push({
        profile: {
          phone: t.phone ?? t["contact:phone"],
          website: t.website ?? t["contact:website"],
          city: t["addr:city"],
          zip: t["addr:postcode"],
          neighborhood: t["addr:suburb"] ?? t["addr:neighbourhood"],
          accessibility: t.wheelchair,
          outdoor: t.outdoor_seating,
          indoor: t.indoor_seating,
          fee: t.fee,
          commons: t.wikimedia_commons,
        },
        ...record,
        region,
        category,
        nameKey,
        closed,
        refs: [ref],
      });
  }
}
import { enrich } from "./enrich.js";
enrich(groups);
const photos = JSON.parse(readFileSync("data/photos-stage.json")).query.pages;
for (const g of groups) {
  const info = Object.values(photos).find(
    (p) => p.title === g.profile.commons?.replaceAll("_", " "),
  )?.imageinfo?.[0];
  const meta = info?.extmetadata;
  if (
    meta &&
    /^(Public domain|CC0|CC BY(-SA)? [\d.]+)$/.test(meta.LicenseShortName.value)
  )
    g.profile.photo = {
      url: info.thumburl,
      source: info.descriptionurl,
      license: meta.LicenseShortName.value,
      terms: meta.LicenseUrl?.value,
      author: meta.Artist?.value.replace(/<[^>]*>/g, ""),
    };
}
const store = new FreshnessStore(process.argv[2] ?? "data/catalog.db");
const db = store.db;
db.exec("BEGIN IMMEDIATE");
try {
  db.exec(
    "UPDATE places SET status='suspected_closed' WHERE status IN ('active','unverified') AND place_id IN (SELECT place_id FROM place_source_refs WHERE source_type IN ('osm','overture') OR source_id LIKE 'nyc:%' OR source_id LIKE 'nys:%')",
  );
  const used = new Set();
  for (const g of groups) {
    const refs = [...g.refs.map((id) => ["osm", id]), ...(g.links ?? [])];
    const matches = refs
      .map((pair) => store.getPlaceBySourceRef(...pair))
      .filter(Boolean);
    const existing = matches.find((p) => !used.has(p.placeId));
    if (g.closed || matches.some((p) => p.status === "closed")) continue;
    let placeId = existing?.placeId;
    for (const [sourceType, sourceId] of refs) {
      ({ placeId } = store.upsertPlace({
        ...g,
        placeId,
        sourceType,
        sourceId,
        status: "unverified",
      }));
    }
    used.add(placeId);
    db.prepare("INSERT OR REPLACE INTO profiles VALUES (?,?)").run(
      placeId,
      JSON.stringify(g.profile),
    );
    const claims = store.getClaimsForPlace(placeId);
    for (const [attributeKey, value] of Object.entries(g.attributes)) {
      const prev = claims.find((c) => c.attributeKey === attributeKey);
      if (prev) continue;
      store.applySignal({
        placeId,
        attributeKey,
        value,
        sourceType: g.addressSource ?? refs[0][0],
      });
    }
  }
  db.exec("COMMIT");
  console.log(
    stats,
    db
      .prepare(
        "SELECT region,category,count(*) n FROM places WHERE status='unverified' GROUP BY region,category",
      )
      .all(),
  );
} catch (err) {
  db.exec("ROLLBACK");
  throw err;
} finally {
  db.close();
}

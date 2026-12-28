import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { FreshnessStore } from "./store.js";
import { regionAt, same } from "./enrich.js";
import { normalizeOsmRecord } from "./ingestion.js";

const file = "data/discovery-stage.json";
if (process.argv.includes("--download")) {
  const q = `[out:json][timeout:90];(nwr["tourism"="museum"]["name"](40.55,-74.06,41.38,-73.47);nwr["garden:type"="botanical"]["name"](40.55,-74.06,41.38,-73.47);nwr["amenity"="food_court"]["name"](40.55,-74.06,41.38,-73.47);nwr["amenity"~"^(cafe|bar|restaurant|pub)$"]["name"~"tea house|teahouse|tea room|lounge|food hall",i](40.55,-74.06,41.38,-73.47);nwr["leisure"="park"]["name"~"waterfront|riverfront|esplanade|pier [0-9]|promenade",i](40.55,-74.06,41.38,-73.47););out center;`;
  execFileSync(
    process.platform === "win32" ? "curl.exe" : "curl",
    [
      "-fsSL",
      "--max-time",
      "120",
      "-A",
      "ThirdPlace/1.0 local discovery",
      "https://overpass-api.de/api/interpreter?data=" + encodeURIComponent(q),
      "-o",
      "data/discovery-stage.json",
    ],
    { stdio: "inherit" },
  );
}
const read = (path) => JSON.parse(readFileSync(path));
const snapshot = read(file);
if (snapshot.remark || !snapshot.elements?.length)
  throw Error("Incomplete discovery feed");
const target = process.argv.slice(2).find(arg => !arg.startsWith("--"));
if (!target) throw Error("Specify the existing catalog database to enrich");
const store = new FreshnessStore(target);
const db = store.db;
const counts = {};
const places = store.listPlaces().map((p) => ({ ...p, attributes: {} }));
const profile = db.prepare("SELECT data FROM profiles WHERE place_id=?");
const save = db.prepare("INSERT OR REPLACE INTO profiles VALUES (?,?)");
function enrich(id, fields) {
  save.run(
    id,
    JSON.stringify({ ...JSON.parse(profile.get(id)?.data || "{}"), ...fields }),
  );
}
db.exec("BEGIN IMMEDIATE");
try {
  for (const region of [
    "brooklyn",
    "bronx",
    "queens",
    "manhattan",
    "westchester",
  ]) {
    for (const e of read("data/" + region + "-stage.json").elements) {
      const t = e.tags;
      const library =
        t.amenity === "library" &&
        /public library|westchester library system/i.test(t.operator || "");
      const outdoor =
        (t.leisure === "park" || t.place === "square") && t.access === "yes";
      if (
        !(library || outdoor) ||
        t.fee === "yes" ||
        /^(private|no|customers|members)$/.test(t.access)
      )
        continue;
      const p = store.getPlaceBySourceRef("osm", e.type + "/" + e.id);
      if (p)
        enrich(p.placeId, {
          publicAccess: library ? "Public library" : "Public outdoor space",
        });
    }
  }
  for (const e of snapshot.elements) {
    const t = e.tags,
      { lat, lon } = e.center ?? e;
    const region = regionAt(lat, lon);
    if (
      !region ||
      !t.name?.trim() ||
      /^(private|no|customers_only|members|permit)$/.test(t.access) ||
      /^(off|closed)$/i.test(t.opening_hours) ||
      Date.parse(t.end_date) <= Date.now() ||
      /closed|disused|abandoned/i.test(t.name) ||
      [
        "closed",
        "disused",
        "abandoned",
        "construction",
        "demolished",
        "temporarily_closed",
      ].some((k) => t[k] === "yes")
    )
      continue;
    const category =
      t.tourism === "museum"
        ? "museum"
        : t["garden:type"] === "botanical"
          ? "botanical_garden"
          : t.leisure === "park"
            ? "waterfront"
            : t.amenity === "food_court" || /food hall/i.test(t.name)
              ? "food_hall"
              : /lounge/i.test(t.name)
                ? "lounge"
                : "tea_house";
    const sourceId = e.type + "/" + e.id;
    const candidate = {
      ...normalizeOsmRecord({ ...e, lat, lon }),
      category,
      region,
      sourceId,
    };
    const existing =
      store.getPlaceBySourceRef("osm", sourceId) ||
      places.find((p) => same(p, candidate));
    if (existing && !["active", "unverified"].includes(existing.status))
      continue;
    if (existing) {
      db.prepare("UPDATE places SET category=? WHERE place_id=?").run(
        category,
        existing.placeId,
      );
      db.prepare("INSERT OR IGNORE INTO place_source_refs VALUES(?,?,?,?)").run(
        "osm",
        sourceId,
        existing.placeId,
        new Date().toISOString(),
      );
    } else {
      const p = store.upsertPlace({ ...candidate, status: "unverified" });
      places.push({ ...p, attributes: candidate.attributes });
      enrich(p.placeId, {
        city: t["addr:city"],
        zip: t["addr:postcode"],
        website: t.website || t["contact:website"],
        phone: t.phone,
        fee: t.fee,
        indoor: t.indoor_seating,
        outdoor: t.outdoor_seating,
        accessibility: t.wheelchair,
      });
      for (const [attributeKey, value] of Object.entries(candidate.attributes))
        if (attributeKey !== "wifi")
          store.applySignal({
            placeId: p.placeId,
            attributeKey,
            value,
            sourceType: "osm",
          });
      counts[category] = (counts[category] || 0) + 1;
    }
  }
  db.exec("COMMIT");
  console.log("New listings", counts);
} catch (err) {
  db.exec("ROLLBACK");
  throw err;
} finally {
  store.close();
}

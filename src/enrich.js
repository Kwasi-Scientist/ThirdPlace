import { readFileSync } from "node:fs";
import { normalizeName, haversineMeters } from "./ingestion.js";
export const counties = {
  36047: "brooklyn",
  36119: "westchester",
  36061: "manhattan",
  36081: "queens",
  36005: "bronx",
};
const read = (file) => JSON.parse(readFileSync("data/" + file + "-stage.json"));
const norm = (s) =>
  normalizeName(
    s?.normalize("NFKD").replace(/\p{M}/gu, "").replace(/['’]/g, ""),
  ).replace(
    /\b(street|avenue|road|boulevard|drive|lane|parkway|place|square)\b/g,
    (w) => w.slice(0, 2),
  );
const brand = (s) =>
  norm(s)
    .replace(
      /^(starbucks|dunkin|regus|serendipity labs|velocity flexible workspace)\b.*/,
      "$1",
    )
    .replace(/\b(the|coffee|cafe|shop|llc|inc)\b/g, "")
    .replaceAll(" ", "") || norm(s);
export function same(a, b) {
  if (a.region !== b.region || Math.abs(a.lat - b.lat) > 0.003) return false;
  const dist = haversineMeters(a.lat, a.lon, b.lat, b.lon);
  const x = brand(a.name),
    y = brand(b.name);
  const u = norm(a.attributes.address),
    v = norm(b.attributes.address);
  const address = u && v && u === v && dist < 200;
  if (
    dist > 35 &&
    u.match(/^\d+/) &&
    v.match(/^\d+/) &&
    u.match(/^\d+/)[0] !== v.match(/^\d+/)[0]
  )
    return false;
  if (x === y) return address || dist < 85;
  return (
    (address || dist < 28) &&
    Math.min(x.length, y.length) >= 4 &&
    (x.includes(y) || y.includes(x))
  );
}
function inside(ring, x, y) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = ring[i],
      [c, d] = ring[j];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) hit = !hit;
  }
  return hit;
}
let polygons;
export function regionAt(lat, lon) {
  polygons ??= read("counties").features.filter((f) => counties[f.id]);
  return counties[
    polygons.find(({ geometry: g }) =>
      (g.type === "Polygon" ? [g.coordinates] : g.coordinates).some(
        ([outer, ...holes]) =>
          inside(outer, lon, lat) && !holes.some((h) => inside(h, lon, lat)),
      ),
    )?.id
  ];
}
export function enrich(groups) {
  const bounds = read("counties").features.filter((f) => counties[f.id]);
  if (bounds.length !== 5) throw Error("Missing boundaries");
  const rows = [];
  function add(
    name,
    lat,
    lon,
    address,
    refs,
    closed,
    category = "cafe",
    matchOnly = false,
    profile = {},
  ) {
    if (!name || !address || !lat || !lon) return;
    const county = bounds.find(({ geometry: g }) =>
      (g.type === "Polygon" ? [g.coordinates] : g.coordinates).some(
        ([outer, ...holes]) =>
          inside(outer, lon, lat) && !holes.some((h) => inside(h, lon, lat)),
      ),
    );
    if (!county) return;
    const region = counties[county.id];
    if (
      refs[0][0] === "municipal" &&
      region !==
        (refs[0][1].startsWith("nyc:")
          ? profile.city?.toLowerCase()
          : "westchester")
    )
      return;
    rows.push({
      profile,
      name,
      lat,
      lon,
      attributes: { address },
      links: refs,
      closed,
      category,
      region,
      refs: [],
      matchOnly,
    });
  }
  const city = read("city"),
    county = read("county"),
    ov = read("overture");
  if (
    city.length < 100 ||
    county.length < 100 ||
    ov.length < 100 ||
    city.length >= 50000 ||
    county.length >= 50000
  )
    throw Error("Incomplete feeds");
  const latest = new Map();
  for (const r of city.sort((a, b) =>
    b.inspection_date.localeCompare(a.inspection_date),
  ))
    if (
      !latest.has(r.camis) ||
      (latest.get(r.camis).inspection_date === r.inspection_date &&
        /^Closed/i.test(r.action))
    )
      latest.set(r.camis, r);
  for (const r of latest.values()) {
    const closed = /^Closed|re-closed/i.test(r.action);
    if (closed || Date.now() - Date.parse(r.inspection_date) < 730 * 86400000)
      add(
        r.dba,
        +r.latitude,
        +r.longitude,
        r.building + " " + r.street,
        [["municipal", "nyc:" + r.camis]],
        closed,
        "cafe",
        false,
        { city: r.boro, zip: r.zipcode, phone: r.phone },
      );
  }
  for (const r of county)
    if (
      /\b(coffee|cafe|café|espresso|starbucks|dunkin|roasters)\b/i.test(
        r.facility,
      ) &&
      Date.parse(r.permit_expiration_date) >= Date.now()
    )
      add(
        r.facility,
        +r.location1?.latitude,
        +r.location1?.longitude,
        r.facility_address,
        [["municipal", "nys:" + r.nys_health_operation_id]],
        false,
        "cafe",
        false,
        { city: r.city, zip: r.zip_code },
      );
  for (const r of ov.sort((a, b) => b.confidence - a.confidence)) {
    const closed = /closed|hiatus/i.test(r.operating_status);
    if (!closed && (r.confidence < 0.75 || !r.confidence)) continue;
    const cowork =
      /cowork|co-work|regus\b|wework|industrious|serendipity labs|office suites|workspaces?\b|workplaces|speak easy 10562/i.test(
        r.name,
      );
    if (
      !cowork &&
      ![
        "coffee_shop",
        "cafe",
        "internet_cafe",
        "animal_cafe",
        "dog_cafe",
      ].includes(r.kind)
    )
      continue;
    const refs = [["overture", r.id]];
    for (const s of r.sources ?? [])
      if (s.provider === "foursquare" && s.record_id && !s.property)
        refs.push(["foursquare", s.record_id]);
    add(
      r.name,
      r.lat,
      r.lon,
      r.addr?.freeform,
      refs,
      closed,
      cowork ? "coworking_space" : "cafe",
      r.operating_status !== "open",
      {
        phone: r.phone,
        website: r.website,
        city: r.addr?.locality,
        zip: r.addr?.postcode,
      },
    );
  }
  let matched = 0,
    blocked = 0;
  const pool = groups.filter((g) =>
    ["cafe", "coworking_space"].includes(g.category),
  );
  const rank = (r) => (r.closed ? 2 : r.matchOnly ? 1 : 0);
  for (const row of rows.sort((a, b) => rank(a) - rank(b))) {
    const g = pool.find((p) => same(p, row));
    if (g) {
      matched++;
      if (!row.closed)
        for (const [k, v] of Object.entries(row.profile))
          if (v) g.profile[k] ??= v;
      (g.links ??= []).push(...row.links);
      if (!g.attributes.address && !row.closed) {
        g.attributes.address = row.attributes.address;
        g.addressSource = row.links[0][0];
      }
      if (row.closed && !g.closed) {
        g.closed = true;
        blocked++;
      }
    } else if (!row.closed && !row.matchOnly) {
      groups.push(row);
      pool.push(row);
    }
  }
  console.log({
    matched,
    blocked,
    closureRecords: rows.filter((r) => r.closed).length,
  });
}

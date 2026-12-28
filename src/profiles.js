import { processImage } from "./media.js";

const VIS_KEYS = [
  "bio",
  "city",
  "activities",
  "neighborhoods",
  "featured",
  "badges",
  "photos",
  "stats",
];

function parse(json, fallback) {
  try {
    return JSON.parse(json || "") ?? fallback;
  } catch {
    return fallback;
  }
}

export function profiles(db, reputationApi) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  function visibility(raw) {
    const vis = { ...parse(raw, {}) };
    for (const key of VIS_KEYS) vis[key] = vis[key] !== false;
    return vis;
  }

  function extras(handle, me, locked) {
    const row = one(
      `SELECT activities,neighborhoods,featured,visibility,cover IS NOT NULL AS cover, status FROM members WHERE handle=?`,
      handle,
    );
    if (!row) return {};
    const vis = visibility(row.visibility);
    const own = handle === me;
    const show = (key) => own || (!locked && vis[key]);
    const featured = parse(row.featured, [])
      .map((id) =>
        one(
          "SELECT place_id AS place, name FROM places WHERE place_id=? AND status IN ('active','unverified')",
          id,
        ),
      )
      .filter(Boolean);
    const followers =
      one(
        "SELECT count(*) n FROM edges WHERE target=? AND kind='follow'",
        handle,
      )?.n ?? 0;
    const following =
      one(
        "SELECT count(*) n FROM edges WHERE owner=? AND kind='follow'",
        handle,
      )?.n ?? 0;
    const posts =
      one("SELECT count(*) n FROM posts WHERE owner=?", handle)?.n ?? 0;
    return {
      cover: !!row.cover,
      activities: show("activities") ? parse(row.activities, []) : [],
      neighborhoods: show("neighborhoods") ? parse(row.neighborhoods, []) : [],
      featured: show("featured") ? featured : [],
      badges: show("badges") ? reputationApi.badges(handle) : [],
      stats: show("stats")
        ? { ...reputationApi.stats(handle), followers, following, posts }
        : { followers, following },
      visibility: own ? vis : undefined,
      shown: vis,
      status: own ? row.status : undefined,
    };
  }

  function edit(body, me) {
    const current = one(
      "SELECT name,bio,city,private,activities,neighborhoods,featured,visibility FROM members WHERE handle=?",
      me,
    );
    const clean = (x, n) => (typeof x === "string" ? x.trim().slice(0, n) : "");
    const list = (value, fallback, max) =>
      Array.isArray(value)
        ? [...new Set(value.map((x) => clean(x, 40)).filter(Boolean))].slice(0, max)
        : parse(fallback, []);
    const vis =
      body.visibility && typeof body.visibility === "object"
        ? visibility(JSON.stringify(body.visibility))
        : visibility(current.visibility);
    const featured = Array.isArray(body.featured)
      ? body.featured.filter((id) => typeof id === "string").slice(0, 6)
      : parse(current.featured, []);
    run(
      `UPDATE members SET name=?,bio=?,city=?,private=?,activities=?,neighborhoods=?,featured=?,visibility=? WHERE handle=?`,
      clean(body.name, 50) || current.name || me,
      body.bio === undefined ? current.bio : clean(body.bio, 300),
      body.city === undefined ? current.city : clean(body.city, 64),
      body.private === undefined ? current.private : Number(body.private !== false),
      JSON.stringify(list(body.activities, current.activities, 8)),
      JSON.stringify(list(body.neighborhoods, current.neighborhoods, 8)),
      JSON.stringify(featured),
      JSON.stringify(vis),
      me,
    );
  }

  async function saveCover(bytes, me) {
    const cover = await processImage(bytes, {
      width: 1600,
      height: 640,
      fit: "cover",
    });
    run("UPDATE members SET cover=? WHERE handle=?", cover, me);
  }

  function cover(handle) {
    return one("SELECT cover FROM members WHERE handle=?", handle)?.cover;
  }

  return { extras, edit, saveCover, cover, visibility };
}

import { haversineMeters } from "./ingestion.js";

const NEARBY_METERS = 12_000;

function coord(value, min, max) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

function distanceLabel(meters) {
  if (!Number.isFinite(meters)) return "";
  if (meters < 1000) return `${Math.max(1, Math.round(meters))} m away`;
  return `${(meters / 1609.34).toFixed(1)} mi away`;
}

export function feed(db, postsApi) {
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const one = (sql, ...args) => db.prepare(sql).get(...args);

  function neighborhood(placeId) {
    try {
      return JSON.parse(
        one("SELECT data FROM profiles WHERE place_id=?", placeId)?.data ?? "{}",
      ).neighborhood;
    } catch {
      return "";
    }
  }

  function saved(me, place) {
    if (!me) return false;
    const lists = one("SELECT lists FROM saves WHERE owner=? AND place=?", me, place);
    try {
      return JSON.parse(lists?.lists ?? "[]").includes("Favorites");
    } catch {
      return false;
    }
  }

  function decoratePost(post, me) {
    const author = one(
      "SELECT name, avatar IS NOT NULL AS avatar FROM members WHERE handle=?",
      post.owner,
    );
    return {
      kind: "post",
      ...post,
      authorName: author?.name || post.owner,
      avatar: !!author?.avatar,
      neighborhood: neighborhood(post.place) || "",
      saved: saved(me, post.place),
    };
  }

  function nearbyPlaces({ lat, lon, region }) {
    const clauses = ["status IN ('active','unverified')"];
    const args = [];
    if (region) {
      clauses.push("region=?");
      args.push(region);
    }
    if (lat != null && lon != null) {
      const dLat = NEARBY_METERS / 111_000;
      const dLon =
        NEARBY_METERS / (111_000 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
      clauses.push("lat BETWEEN ? AND ?", "lon BETWEEN ? AND ?");
      args.push(lat - dLat, lat + dLat, lon - dLon, lon + dLon);
    }
    return all(
      `SELECT place_id, name, category, region, lat, lon FROM places WHERE ${clauses.join(" AND ")}`,
      ...args,
    )
      .map((place) => ({
        ...place,
        meters:
          lat != null && lon != null
            ? haversineMeters(lat, lon, place.lat, place.lon)
            : null,
      }))
      .filter((place) => place.meters == null || place.meters <= NEARBY_METERS)
      .sort((a, b) =>
        a.meters != null && b.meters != null
          ? a.meters - b.meters
          : String(a.name).localeCompare(b.name),
      );
  }

  function home({ me, mode, region, lat, lon, before, now }) {
    const cursor = Number(before) || Number.MAX_SAFE_INTEGER;
    const limit = 12;
    const originLat = coord(lat, -90, 90);
    const originLon = coord(lon, -180, 180);
    const hasOrigin = originLat != null && originLon != null;
    if (mode === "following") {
      const page = postsApi.read(
        "posts",
        new URLSearchParams({ before: String(cursor) }),
        me,
      );
      const favorites =
        cursor === Number.MAX_SAFE_INTEGER
          ? all(
              `SELECT s.owner,s.place,p.name,s.updated,p.region FROM saves s
         JOIN edges e ON e.target=s.owner JOIN places p ON p.place_id=s.place
         WHERE e.owner=? AND e.kind='follow' AND s.shared=1 AND p.status IN ('active','unverified')
         ORDER BY s.updated DESC LIMIT ?`,
              me,
              6,
            ).map((row) => ({
              kind: "favorite",
              owner: row.owner,
              place: row.place,
              name: row.name,
              created: row.updated,
              neighborhood: neighborhood(row.place) || row.region,
              saved: saved(me, row.place),
            }))
          : [];
      const cards = [
        ...page.items.map((p) => decoratePost(p, me)),
        ...favorites,
      ];
      return {
        mode,
        cards,
        more: page.more,
        next: page.items.length ? page.items[page.items.length - 1].id : null,
      };
    }

    if (mode === "nearby" && !hasOrigin && !region) {
      return {
        mode,
        cards: [],
        more: false,
        next: null,
        coldStart: true,
        needsLocation: true,
      };
    }

    const preferred = JSON.parse(
      one("SELECT tags FROM preferences WHERE owner=?", me)?.tags ?? "[]",
    );
    const favoriteCategories = new Set(
      all(
        "SELECT p.category FROM saves s JOIN places p ON p.place_id=s.place WHERE s.owner=?",
        me,
      ).map((r) => r.category),
    );
    const page = postsApi.read(
      "posts",
      new URLSearchParams({ before: String(cursor), visible: "1" }),
      me,
    );
    let posts = page.items.map((p) => decoratePost(p, me));
    const nearby =
      mode === "nearby"
        ? nearbyPlaces({
            lat: hasOrigin ? originLat : null,
            lon: hasOrigin ? originLon : null,
            region,
          })
        : [];
    const nearbyIds = new Set(nearby.map((place) => place.place_id));
    if (mode === "nearby")
      posts = posts.filter((post) => nearbyIds.has(post.place));
    else if (region)
      posts = posts.filter((post) => {
        const place = one("SELECT region FROM places WHERE place_id=?", post.place);
        return place?.region === region;
      });

    const scored = posts
      .map((post) => {
        const place = one(
          "SELECT category, region FROM places WHERE place_id=?",
          post.place,
        );
        let score = Math.max(0, 20 - (now - post.created) / 3_600_000);
        if (region && place?.region === region) score += 8;
        if (favoriteCategories.has(place?.category)) score += 6;
        if (preferred.length) score += 2;
        if (mode === "nearby") score += 4;
        return { ...post, score };
      })
      .sort((a, b) =>
        mode === "nearby" ? b.created - a.created : b.score - a.score,
      );

    const recSource =
      mode === "nearby"
        ? nearby
        : all(
            `SELECT place_id, name, category, region FROM places
       WHERE status IN ('active','unverified') ${region ? "AND region=?" : ""}
       ORDER BY updated_at DESC LIMIT 8`,
            ...(region ? [region] : []),
          ).filter(
            (p) =>
              !favoriteCategories.size || favoriteCategories.has(p.category),
          );
    const recs = recSource.slice(0, 4).map((p) => ({
      kind: "place",
      place: p.place_id,
      name: p.name,
      category: p.category,
      neighborhood:
        [neighborhood(p.place_id) || p.region, distanceLabel(p.meters)]
          .filter(Boolean)
          .join(" · ") || p.region,
      created: now,
      saved: saved(me, p.place_id),
      reason:
        mode === "nearby"
          ? hasOrigin
            ? "Nearby right now"
            : "In this area"
          : favoriteCategories.has(p.category)
            ? "Because you save places like this"
            : "A good place to start",
    }));

    const cards = [...scored.slice(0, 8), ...recs].slice(0, limit);
    return {
      mode,
      cards,
      more: page.more,
      next: page.items.length ? page.items[page.items.length - 1].id : null,
      coldStart: !page.items.length,
    };
  }

  return { home, decoratePost };
}

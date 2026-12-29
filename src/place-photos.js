import { haversineMeters } from "./ingestion.js";
import { processImage } from "./media.js";

const CATEGORIES = new Set([
  "interior",
  "exterior",
  "seating",
  "food",
  "atmosphere",
  "outdoor",
]);

export function placePhotos(db, store) {
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const clean = (value, n) =>
    typeof value === "string" ? value.trim().slice(0, n) : "";

  function gallery(placeId) {
    const place = store.getPlace(placeId);
    if (!place || !["active", "unverified"].includes(place.status)) return null;
    const photos = all(
      `SELECT id,owner,category,caption,attribution,created FROM place_photos
       WHERE place=? AND status='published' ORDER BY created DESC`,
      placeId,
    );
    const posts = all(
      `SELECT p.id,p.owner,p.body,p.created,p.photo IS NOT NULL AS photo
       FROM posts p JOIN members m ON m.handle=p.owner
       WHERE p.place=? AND p.photo IS NOT NULL AND m.private=0 AND coalesce(p.hidden,0)=0
       ORDER BY p.id DESC LIMIT 12`,
      placeId,
    );
    return { photos, posts };
  }

  function photo(id) {
    return one(
      "SELECT photo FROM place_photos WHERE id=? AND status='published'",
      Number(id),
    )?.photo;
  }

  function similar(place) {
    return store
      .listPlaces({ region: place.region })
      .filter(
        (other) =>
          other.placeId !== place.placeId &&
          ["active", "unverified"].includes(other.status),
      )
      .map((other) => ({
        place: other.placeId,
        name: other.name,
        category: other.category,
        meters: haversineMeters(place.lat, place.lon, other.lat, other.lon),
        sameCategory: other.category === place.category,
      }))
      .filter((other) => other.meters <= 2500)
      .sort((a, b) => {
        if (a.sameCategory !== b.sameCategory) return a.sameCategory ? -1 : 1;
        return a.meters - b.meters;
      })
      .slice(0, 4)
      .map(({ sameCategory, ...item }) => item);
  }

  function page(placeId) {
    const place = store.getPlace(placeId);
    if (!place) return null;
    const claims = store.getClaimsForPlace(placeId, new Date()) || [];
    const lastVerified = claims.reduce(
      (latest, claim) =>
        !latest || claim.lastVerifiedAt > latest ? claim.lastVerifiedAt : latest,
      "",
    );
    const activities = {};
    try {
      const profile = JSON.parse(
        one("SELECT data FROM profiles WHERE place_id=?", placeId)?.data ?? "{}",
      );
      for (const tag of profile.activities || [])
        activities[tag] = (activities[tag] || 0) + 1;
    } catch {
      /* ignore malformed profile blobs */
    }
    return {
      ...gallery(placeId),
      similar: similar(place),
      lastVerified,
      sources: {
        imported: claims.filter((c) => c.sourceType !== "user_micro_verify")
          .length,
        visitor: claims.filter((c) => c.sourceType === "user_micro_verify")
          .length,
        inferred: true,
      },
      popularActivities: Object.keys(activities).slice(0, 6),
    };
  }

  async function create(body, me, now) {
    const place = clean(body.place, 80);
    if (
      !one(
        "SELECT 1 FROM places WHERE place_id=? AND status IN ('active','unverified')",
        place,
      )
    )
      return [400, { error: "Choose an available place" }];
    if (typeof body.photo !== "string" || body.photo.length > 6990508)
      return [400, { error: "Use an image up to 5 MB" }];
    let photo;
    try {
      photo = await processImage(Buffer.from(body.photo, "base64"), {
        width: 1600,
        height: 1600,
      });
    } catch {
      return [400, { error: "Use a still JPEG, PNG or WebP under 5 MB and 20 megapixels" }];
    }
    const category = CATEGORIES.has(body.category) ? body.category : "atmosphere";
    const id = run(
      `INSERT INTO place_photos(place,owner,category,caption,attribution,photo,status,created)
       VALUES(?,?,?,?,?,?,'published',?)`,
      place,
      me,
      category,
      clean(body.caption, 200),
      clean(body.attribution, 120) || me,
      photo,
      now,
    ).lastInsertRowid;
    return [201, { id }];
  }

  function report(id) {
    return run(
      "UPDATE place_photos SET status='reported' WHERE id=? AND status='published'",
      Number(id),
    ).changes;
  }

  return { gallery, photo, page, create, report };
}

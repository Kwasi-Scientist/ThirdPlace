import { vibes, gatherings } from "../public/discovery.js";
const day = 86400000;
export function discovery(db) {
  db.exec(`
 CREATE TABLE IF NOT EXISTS atmosphere(place TEXT, owner TEXT, tags TEXT, welcoming INTEGER, comfortable INTEGER, social INTEGER, spend TEXT, updated INTEGER, PRIMARY KEY(place,owner));
 CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY,place TEXT,owner TEXT,kind TEXT,title TEXT COLLATE NOCASE,starts INTEGER, UNIQUE(place,title,starts));
 CREATE INDEX IF NOT EXISTS event_dates ON events(place,starts);
 CREATE TABLE IF NOT EXISTS preferences(owner TEXT PRIMARY KEY,tags TEXT);`);
  const votes = db.prepare(
    "SELECT tags,welcoming,comfortable,social,spend FROM atmosphere WHERE place=? AND updated>?",
  );
  const upcoming = db.prepare(
    "SELECT id,kind,title,starts FROM events WHERE place=? AND starts>? ORDER BY starts",
  );
  const mine = db.prepare(
    "SELECT tags,welcoming,comfortable,social,spend FROM atmosphere WHERE place=? AND owner=?",
  );
  function decorate(p, now) {
    const rows = votes.all(p.placeId, +now - 180 * day);
    if (rows.length) {
      const avg = (k) =>
        +(rows.reduce((sum, r) => sum + r[k], 0) / rows.length).toFixed(1);
      const counts = new Map();
      for (const r of rows)
        for (const t of JSON.parse(r.tags))
          counts.set(t, (counts.get(t) || 0) + 1);
      p.atmosphere = {
        count: rows.length,
        ratings: ["welcoming", "comfortable", "social"].map(avg),
        tags: [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a)),
        free: rows.some((r) => r.spend === "free"),
        paid: rows.some((r) => r.spend === "paid"),
      };
    }
    const events = upcoming.all(p.placeId, +now);
    if (events.length) p.events = events;
    return p;
  }
  function submit(action, b, me, now) {
    if (b.owner !== me)
      return [409, { error: "Account changed. Refresh the page." }];
    const bad = (error) => [400, { error }];
    const ok = [200, { ok: true }];
    if (action === "preferences" || action === "rate") {
      if (
        !Array.isArray(b.tags) ||
        b.tags.length > vibes.length ||
        !b.tags.every((t) => vibes.includes(t))
      )
        return bad("Check the selected vibes");
      const tags = JSON.stringify([...new Set(b.tags)]);
      if (action === "preferences") {
        db.prepare("INSERT OR REPLACE INTO preferences VALUES(?,?)").run(
          me,
          tags,
        );
        return ok;
      }
      if (!valid(b.place)) return bad("Place unavailable");
      if (
        !Array.isArray(b.ratings) ||
        b.ratings.length !== 3 ||
        !b.ratings.every((n) => Number.isInteger(n) && n >= 1 && n <= 5) ||
        !["unknown", "free", "paid"].includes(b.spend)
      )
        return bad("Select all three ratings");
      db.prepare(
        "INSERT OR REPLACE INTO atmosphere VALUES(?,?,?,?,?,?,?,?)",
      ).run(b.place, me, tags, ...b.ratings, b.spend, now);
      return ok;
    }
    if (action === "cancel-event") {
      if (
        !Number.isSafeInteger(b.id) ||
        !db.prepare("DELETE FROM events WHERE id=? AND owner=?").run(b.id, me)
          .changes
      )
        return [404, { error: "Event unavailable" }];
      return ok;
    }
    if (
      !valid(b.place) ||
      !gatherings.includes(b.kind) ||
      typeof b.title !== "string" ||
      !b.title.trim() ||
      b.title.length > 80 ||
      !Number.isSafeInteger(b.starts) ||
      b.starts <= now ||
      b.starts > now + 366 * day
    )
      return bad("Choose an event within the next year");
    if (
      db
        .prepare("SELECT count(*) n FROM events WHERE owner=? AND starts>?")
        .get(me, now).n >= 20
    )
      return bad("Limit of 20 upcoming events");
    return db
      .prepare(
        "INSERT OR IGNORE INTO events(place,owner,kind,title,starts) VALUES(?,?,?,?,?)",
      )
      .run(b.place, me, b.kind, b.title.trim(), b.starts).changes
      ? ok
      : [409, { error: "Already listed" }];
  }
  function valid(id) {
    return (
      typeof id === "string" &&
      db
        .prepare(
          "SELECT 1 FROM places WHERE place_id=? AND status IN ('active','unverified')",
        )
        .get(id)
    );
  }
  return { decorate, submit, mine };
}

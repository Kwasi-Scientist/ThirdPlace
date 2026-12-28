import { discovery } from "./atmosphere.js";
import Hours from "opening_hours";
import { regionAt, same } from "./enrich.js";
import { ALLOWED_CATEGORIES } from "./contracts.js";
process.env.TZ = "America/New_York";
const parsed = new Map();
export function schedule(raw, now) {
  if (
    !raw ||
    typeof raw !== "string" ||
    raw.length > 400 ||
    /PH|SH|sunset|sunrise/.test(raw)
  )
    return "Hours unknown";
  try {
    if (!parsed.has(raw)) parsed.set(raw, new Hours(raw));
    const hours = parsed.get(raw);
    if (hours.getUnknown(now)) return "Hours unknown";
    if (!hours.getState(now)) return "Closed now";
    const next = hours.getNextChange(now, new Date(+now + 3600000));
    return next ? "Closing soon" : "Open now";
  } catch {
    return "Hours unknown";
  }
}
export const options = {
  crowd: ["Empty", "Some seats", "Packed"],
  noise: ["Quiet", "Moderate", "Loud"],
  internet: ["Working", "Offline"],
  access: ["Open", "Unexpected closure"],
};
const minutes = { crowd: 45, noise: 90, internet: 180, access: 720 };
export function community(store) {
  const db = store.db;
  const info = discovery(db);
  db.exec(`CREATE TABLE IF NOT EXISTS observations(place TEXT,actor TEXT,kind TEXT,value TEXT,at INTEGER,expires INTEGER,PRIMARY KEY(place,actor,kind));
 CREATE TABLE IF NOT EXISTS submissions(id INTEGER PRIMARY KEY,body TEXT,status TEXT DEFAULT 'pending',at INTEGER, actor TEXT);`);
  const profile = db.prepare("SELECT data FROM profiles WHERE place_id=?");
  const live = db.prepare(
    "SELECT kind,value,max(at) at,count(*) n,min(expires) expires FROM observations WHERE place=? AND expires>? GROUP BY kind,value ORDER BY n DESC,at DESC",
  );
  function decorate(p, now) {
    p.profile = JSON.parse(profile.get(p.placeId)?.data ?? "{}");
    p.live = live.all(p.placeId, +now);
    p.open = schedule(p.attributes.hours?.value, now);
    if (
      p.live.some((r) => r.value === "Unexpected closure") ||
      (p.attributes.temp_closure?.value === true &&
        p.attributes.temp_closure.freshnessState !== "stale")
    )
      p.open = "Reported closed";
    return info.decorate(p, now);
  }
  function submit(b, actor, now) {
    const error = (error, status = 400) => [status, { error }];
    if (!b || typeof b !== "object") return error("Invalid submission");
    const place = typeof b.placeId === "string" && store.getPlace(b.placeId);
    if (b.type === "live") {
      if (
        !place ||
        !Object.hasOwn(options, b.kind) ||
        !options[b.kind].includes(b.value)
      )
        return error("Invalid report");
      if (
        db
          .prepare(
            "SELECT 1 FROM observations WHERE place=? AND actor=? AND kind=? AND at>?",
          )
          .get(b.placeId, actor, b.kind, +now - 300000)
      )
        return error("Already reported. Try again in five minutes.", 429);
      db.prepare("DELETE FROM observations WHERE expires<=?").run(+now);
      db.prepare("INSERT OR REPLACE INTO observations VALUES(?,?,?,?,?,?)").run(
        b.placeId,
        actor,
        b.kind,
        b.value,
        +now,
        +now + minutes[b.kind] * 60000,
      );
      return [201, { ok: true }];
    }
    if (
      db
        .prepare("SELECT count(*) n FROM submissions WHERE actor=? AND at>?")
        .get(actor, +now - 3600000).n >= 10
    )
      return error("Hourly submission limit reached", 429);
    if (b.type === "place") {
      if (
        !Number.isFinite(b.lat) ||
        !Number.isFinite(b.lon) ||
        typeof b.name !== "string" ||
        !b.name.trim() ||
        b.name.length > 120 ||
        ![...ALLOWED_CATEGORIES, "bookstore"].includes(b.category)
      )
        return error("Check the place name, category and pin");
      b.region = regionAt(b.lat, b.lon);
      if (!b.region) return error("Pin must be in a supported area");
      const candidate = { ...b, attributes: {} };
      const match = store
        .listPlaces({ region: b.region })
        .concat(
          db
            .prepare("SELECT body FROM submissions WHERE status='pending'")
            .all()
            .map((r) => JSON.parse(r.body))
            .filter((r) => r.type === "place"),
        )
        .find((p) => same({ ...p, attributes: {} }, candidate));
      if (match)
        return [
          409,
          {
            error: "Already listed or pending: " + match.name,
            placeId: match.placeId,
          },
        ];
    } else if (
      !place ||
      !["duplicate", "closure", "correction"].includes(b.type)
    )
      return error("Invalid suggestion");
    if (JSON.stringify(b).length > 1500) return error("Suggestion too long");
    db.prepare("INSERT INTO submissions(body,at,actor) VALUES(?,?,?)").run(
      JSON.stringify(b),
      +now,
      actor,
    );
    return [201, { status: "pending" }];
  }
  return { decorate, submit };
}

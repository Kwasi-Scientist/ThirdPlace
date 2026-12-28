import { processImage } from "./media.js";

const CROWD = ["Empty", "Some seats", "Packed"];
const ATMOSPHERE = ["Quiet", "Moderate", "Lively"];
const SEATING = ["Plenty", "Limited", "None"];
const FIT = ["Great fit", "Okay", "Not a fit"];

export function checkins(db, reputationApi) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  function row(id, owner) {
    return one(
      `SELECT c.id,c.owner,c.place,c.visited_at,c.note,c.photo IS NOT NULL AS photo,c.rating,c.answers,c.shared,c.created,
              p.name,p.category,p.region,p.lat,p.lon
       FROM checkins c JOIN places p ON p.place_id=c.place
       WHERE c.id=? AND c.owner=?`,
      id,
      owner,
    );
  }

  function list(owner) {
    const items = all(
      `SELECT c.id,c.place,c.visited_at,c.note,c.photo IS NOT NULL AS photo,c.rating,c.answers,c.shared,c.created,
              p.name,p.category,p.region,p.lat,p.lon
       FROM checkins c JOIN places p ON p.place_id=c.place
       WHERE c.owner=? ORDER BY c.visited_at DESC LIMIT 200`,
      owner,
    ).map((item) => ({ ...item, answers: JSON.parse(item.answers || "{}") }));
    const counts = {};
    for (const item of items) counts[item.place] = (counts[item.place] || 0) + 1;
    return {
      items: items.map((item) => ({ ...item, visits: counts[item.place] })),
      recent: items.slice(0, 8),
      places: Object.entries(counts).map(([place, visits]) => {
        const sample = items.find((item) => item.place === place);
        return {
          place,
          visits,
          name: sample.name,
          lat: sample.lat,
          lon: sample.lon,
          region: sample.region,
        };
      }),
    };
  }

  async function create(body, me, now) {
    const bad = (error, status = 400) => [status, { error }];
    if (body.owner !== me) return bad("Account changed. Reload the page.", 409);
    if (
      typeof body.place !== "string" ||
      !one(
        "SELECT 1 FROM places WHERE place_id=? AND status IN ('active','unverified')",
        body.place,
      )
    )
      return bad("Select an available place");
    const visited = Number(body.visitedAt) || now;
    if (visited > now + 60_000 || visited < now - 366 * 86_400_000)
      return bad("Choose a visit date within the past year");
    const recent = one(
      "SELECT id FROM checkins WHERE owner=? AND place=? AND visited_at>?",
      me,
      body.place,
      now - 30 * 60_000,
    );
    if (recent) return bad("You already checked in here recently", 429);
    const answers = {};
    if (body.answers && typeof body.answers === "object") {
      if (CROWD.includes(body.answers.crowd)) answers.crowd = body.answers.crowd;
      if (ATMOSPHERE.includes(body.answers.atmosphere))
        answers.atmosphere = body.answers.atmosphere;
      if (SEATING.includes(body.answers.seating))
        answers.seating = body.answers.seating;
      if (FIT.includes(body.answers.fit)) answers.fit = body.answers.fit;
    }
    let photo = null;
    if (body.photo) {
      try {
        photo = await processImage(body.photo, { width: 1600, height: 1600 });
      } catch (err) {
        return bad(err.message);
      }
    }
    const rating =
      Number.isInteger(body.rating) && body.rating >= 1 && body.rating <= 5
        ? body.rating
        : null;
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
    const id = run(
      "INSERT INTO checkins(owner,place,visited_at,note,photo,rating,answers,shared,created) VALUES(?,?,?,?,?,?,?,?,?)",
      me,
      body.place,
      visited,
      note,
      photo,
      rating,
      JSON.stringify(answers),
      0,
      now,
    ).lastInsertRowid;
    reputationApi.record(me, "checkin", `${body.place}:${id}`, now);
    return [201, { id, shared: false }];
  }

  function share(body, me) {
    if (body.owner !== me) return [409, { error: "Account changed. Reload the page." }];
    if (!Number.isSafeInteger(body.id)) return [400, { error: "Invalid check-in" }];
    const current = row(body.id, me);
    if (!current) return [404, { error: "Check-in unavailable" }];
    run("UPDATE checkins SET shared=? WHERE id=? AND owner=?", body.shared ? 1 : 0, body.id, me);
    return [200, { ok: true, shared: !!body.shared }];
  }

  function photo(id, me) {
    return one("SELECT photo FROM checkins WHERE id=? AND owner=?", id, me)?.photo;
  }

  return { list, create, share, photo, row };
}

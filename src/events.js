import { gatherings } from "../public/discovery.js";
import { listEventSources } from "./event-sources.js";

export function events(db) {
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const clean = (value, n) =>
    typeof value === "string" ? value.trim().slice(0, n) : "";

  function counts(eventId) {
    return {
      interested:
        one(
          "SELECT count(*) n FROM event_rsvps WHERE event_id=? AND status='interested'",
          eventId,
        )?.n || 0,
      going:
        one(
          "SELECT count(*) n FROM event_rsvps WHERE event_id=? AND status='going'",
          eventId,
        )?.n || 0,
    };
  }

  function invited(eventId, me) {
    return !!(
      me &&
      one(
        "SELECT 1 FROM event_invites WHERE event_id=? AND handle=?",
        eventId,
        me,
      )
    );
  }

  const blocked = (a, b) =>
    !!(
      a &&
      b &&
      one(
        "SELECT 1 FROM edges WHERE kind='block' AND ((owner=? AND target=?) OR (owner=? AND target=?))",
        a,
        b,
        b,
        a,
      )
    );

  function canSee(row, me) {
    if (!row) return false;
    if (row.hidden && me !== row.owner) return false;
    if (me && blocked(me, row.owner)) return false;
    if (!row.invite_only) return true;
    return me === row.owner || invited(row.id, me);
  }

  function decorate(row, me, now) {
    if (!canSee(row, me)) return null;
    const place = one(
      "SELECT place_id,name,region,lat,lon,category FROM places WHERE place_id=?",
      row.place,
    );
    const mine = me
      ? one(
          "SELECT status,remind FROM event_rsvps WHERE event_id=? AND owner=?",
          row.id,
          me,
        )
      : null;
    const visibility = row.attendee_visibility || "counts";
    const showNames =
      visibility === "names" || me === row.owner || visibility !== "private";
    const attendees =
      visibility === "private" && me !== row.owner
        ? []
        : visibility === "counts" && me !== row.owner
          ? []
          : all(
              "SELECT owner,status FROM event_rsvps WHERE event_id=? ORDER BY created",
              row.id,
            );
    return {
      id: row.id,
      place: row.place,
      placeName: place?.name || "",
      region: place?.region || "",
      lat: place?.lat,
      lon: place?.lon,
      owner: row.owner,
      kind: row.kind,
      title: row.title,
      starts: row.starts,
      description: row.description || "",
      cost: row.cost || "unknown",
      capacity: row.capacity,
      attendeeVisibility: visibility,
      inviteOnly: !!row.invite_only,
      canceled: !!row.canceled,
      counts: visibility === "private" && me !== row.owner ? null : counts(row.id),
      attendees: showNames && (visibility === "names" || me === row.owner) ? attendees : [],
      mine: mine || null,
      updates: all(
        "SELECT id,owner,body,created FROM event_updates WHERE event_id=? ORDER BY id",
        row.id,
      ),
      upcoming: row.starts > now && !row.canceled,
    };
  }

  function list(params, me, now) {
    const region = clean(params.get("region"), 40);
    const kind = clean(params.get("kind"), 40);
    const cost = clean(params.get("cost"), 20);
    const from = Number(params.get("from")) || now;
    const to = Number(params.get("to")) || now + 366 * 86400000;
    const rows = all(
      `SELECT e.*, p.region FROM events e JOIN places p ON p.place_id=e.place
       WHERE e.starts>=? AND e.starts<=? AND e.canceled=0 AND p.status IN ('active','unverified')
       ORDER BY e.starts LIMIT 200`,
      from,
      to,
    );
    return {
      sources: listEventSources(),
      items: rows
        .filter((row) => canSee(row, me))
        .filter((row) => !region || row.region === region)
        .filter((row) => !kind || row.kind === kind)
        .filter((row) => !cost || row.cost === cost)
        .map((row) => decorate(row, me, now))
        .filter(Boolean),
    };
  }

  function read(id, me, now) {
    const row = one("SELECT * FROM events WHERE id=?", Number(id));
    return decorate(row, me, now);
  }

  function mine(me, now) {
    const hosting = all(
      "SELECT * FROM events WHERE owner=? ORDER BY starts",
      me,
    )
      .map((row) => decorate(row, me, now))
      .filter(Boolean);
    const going = all(
      `SELECT e.* FROM events e JOIN event_rsvps r ON r.event_id=e.id
       WHERE r.owner=? ORDER BY e.starts`,
      me,
    )
      .map((row) => decorate(row, me, now))
      .filter(Boolean);
    const reminders = all(
      `SELECT e.* FROM events e JOIN event_rsvps r ON r.event_id=e.id
       WHERE r.owner=? AND r.remind=1 AND e.canceled=0 AND e.starts>? AND e.starts<?
       ORDER BY e.starts`,
      me,
      now,
      now + 2 * 86400000,
    )
      .map((row) => decorate(row, me, now))
      .filter(Boolean);
    return { hosting, going, reminders };
  }

  function write(action, body, me, now) {
    const id = Number(body.id);
    const row = one("SELECT * FROM events WHERE id=?", id);
    if (action !== "event-invite" && action !== "event-rsvp" && action !== "event-update" && action !== "event-edit")
      return [404, { error: "Unavailable" }];
    if (!row || !canSee(row, me)) return [404, { error: "Event unavailable" }];

    if (action === "event-rsvp") {
      if (row.canceled) return [400, { error: "This event was canceled" }];
      if (row.starts <= now) return [400, { error: "This event already started" }];
      const status = ["interested", "going", "none"].includes(body.status)
        ? body.status
        : "";
      if (!status) return [400, { error: "Choose interested or going" }];
      if (status === "none") {
        run("DELETE FROM event_rsvps WHERE event_id=? AND owner=?", id, me);
        return [200, { ok: true }];
      }
      if (status === "going" && row.capacity) {
        const going = counts(id).going;
        const already =
          one(
            "SELECT status FROM event_rsvps WHERE event_id=? AND owner=?",
            id,
            me,
          )?.status === "going";
        if (!already && going >= row.capacity)
          return [409, { error: "This gathering is full" }];
      }
      run(
        `INSERT INTO event_rsvps(event_id,owner,status,remind,created) VALUES(?,?,?,?,?)
         ON CONFLICT(event_id,owner) DO UPDATE SET status=excluded.status, remind=excluded.remind`,
        id,
        me,
        status,
        body.remind ? 1 : 0,
        now,
      );
      return [200, { ok: true }];
    }
    if (action === "event-invite") {
      if (row.owner !== me) return [403, { error: "Only the host can invite people" }];
      const handle = clean(body.handle, 24).toLowerCase();
      if (!one("SELECT 1 FROM members WHERE handle=?", handle))
        return [400, { error: "Choose a member" }];
      if (blocked(me, handle)) return [403, { error: "Unavailable" }];
      run(
        "INSERT OR IGNORE INTO event_invites(event_id,handle) VALUES(?,?)",
        id,
        handle,
      );
      return [200, { ok: true }];
    }
    if (action === "event-update") {
      if (row.owner !== me) return [403, { error: "Only the host can post updates" }];
      const text = clean(body.body, 500);
      if (!text) return [400, { error: "Add an update" }];
      run(
        "INSERT INTO event_updates(event_id,owner,body,created) VALUES(?,?,?,?)",
        id,
        me,
        text,
        now,
      );
      run("UPDATE events SET updated=? WHERE id=?", now, id);
      return [200, { ok: true }];
    }
    if (action === "event-edit") {
      if (row.owner !== me) return [403, { error: "Only the host can edit this event" }];
      const title = clean(body.title, 80) || row.title;
      const description = clean(body.description, 500);
      const kind = gatherings.includes(body.kind) ? body.kind : row.kind;
      const cost = ["free", "paid", "unknown"].includes(body.cost)
        ? body.cost
        : row.cost;
      const visibility = ["private", "counts", "names"].includes(
        body.attendeeVisibility,
      )
        ? body.attendeeVisibility
        : row.attendee_visibility;
      const starts = Number.isSafeInteger(body.starts) ? body.starts : row.starts;
      if (starts <= now || starts > now + 366 * 86400000)
        return [400, { error: "Choose an event within the next year" }];
      run(
        `UPDATE events SET title=?, description=?, kind=?, cost=?, attendee_visibility=?, starts=?, updated=?
         WHERE id=?`,
        title,
        description,
        kind,
        cost,
        visibility,
        starts,
        now,
        id,
      );
      return [200, { ok: true }];
    }
    return [404, { error: "Unavailable" }];
  }

  return { list, read, mine, write };
}

import { moderate } from "./moderate.js";

const ROLES = new Set(["user", "moderator", "administrator"]);
const STAFF = new Set(["moderator", "administrator"]);

export function roleOf(db, handle) {
  if (!handle) return "";
  return db.prepare("SELECT role FROM members WHERE handle=?").get(handle)?.role || "";
}

export function statusOf(db, handle) {
  if (!handle) return "";
  return (
    db.prepare("SELECT status FROM members WHERE handle=?").get(handle)?.status ||
    ""
  );
}

export function isStaff(role) {
  return STAFF.has(role);
}

export function grantRole(db, handle, role) {
  if (!ROLES.has(role)) throw new Error("Use role user, moderator, or administrator");
  const clean = String(handle || "")
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9_]{3,24}$/.test(clean)) throw new Error("Invalid member");
  if (!db.prepare("SELECT 1 FROM members WHERE handle=?").get(clean))
    throw new Error("Member not found");
  db.prepare("UPDATE members SET role=? WHERE handle=?").run(role, clean);
  db.prepare(
    "INSERT INTO moderation_log(actor,action,target_type,target,detail,created) VALUES(?,?,?,?,?,?)",
  ).run("server", "grant-role", "account", clean, role, Date.now());
  return { handle: clean, role };
}

export function moderation(db, store) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  function log(actor, action, targetType, target, detail, now) {
    run(
      "INSERT INTO moderation_log(actor,action,target_type,target,detail,created) VALUES(?,?,?,?,?,?)",
      actor,
      action,
      targetType,
      String(target ?? ""),
      detail || "",
      now,
    );
  }

  function queue() {
    return {
      reports: [
        ...all(
          `SELECT owner, target_type AS type, target, category, reason, created, status
           FROM content_flags WHERE coalesce(status,'pending')='pending'
           ORDER BY created DESC LIMIT 100`,
        ),
        ...all(
          `SELECT owner, 'account' AS type, target, coalesce(category,'other') AS category,
                  reason, created, coalesce(status,'pending') AS status
           FROM flags WHERE coalesce(status,'pending')='pending'
           ORDER BY created DESC LIMIT 100`,
        ),
      ],
      submissions: all(
        "SELECT id, body, actor, at, status FROM submissions WHERE status='pending' ORDER BY id DESC LIMIT 100",
      ).map((row) => ({ ...row, body: JSON.parse(row.body) })),
      duplicates: all(
        "SELECT * FROM place_reviews WHERE status='pending' ORDER BY id DESC LIMIT 100",
      ),
      events: all(
        `SELECT e.id, e.title, e.owner, e.place, e.starts, e.canceled, e.hidden, p.name
         FROM events e JOIN places p ON p.place_id=e.place
         WHERE e.canceled=0 ORDER BY e.starts DESC LIMIT 50`,
      ),
      hidden: {
        posts: all(
          "SELECT id, owner, place, body, created FROM posts WHERE hidden=1 ORDER BY id DESC LIMIT 50",
        ),
        photos: all(
          "SELECT id, owner, place, caption, status FROM place_photos WHERE status IN ('reported','removed') ORDER BY id DESC LIMIT 50",
        ),
        replies: all(
          "SELECT id, post, actor, body, created FROM replies WHERE hidden=1 ORDER BY id DESC LIMIT 50",
        ),
      },
      accounts: all(
        "SELECT handle, name, status, role FROM members WHERE status IN ('warned','suspended') ORDER BY handle",
      ),
      history: all(
        "SELECT * FROM moderation_log ORDER BY id DESC LIMIT 80",
      ),
      actions: all(
        "SELECT * FROM account_actions ORDER BY id DESC LIMIT 80",
      ),
    };
  }

  function decide(actor, body, now) {
    const action = body.action;
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";
    if (action === "hide-post") {
      const id = Number(body.id);
      if (!run("UPDATE posts SET hidden=1 WHERE id=?", id).changes)
        return [404, { error: "Post unavailable" }];
      log(actor, action, "post", id, reason, now);
      return [200, { ok: true }];
    }
    if (action === "restore-post") {
      const id = Number(body.id);
      if (!run("UPDATE posts SET hidden=0 WHERE id=?", id).changes)
        return [404, { error: "Post unavailable" }];
      log(actor, action, "post", id, reason, now);
      return [200, { ok: true }];
    }
    if (action === "hide-reply") {
      const id = Number(body.id);
      if (!run("UPDATE replies SET hidden=1 WHERE id=?", id).changes)
        return [404, { error: "Reply unavailable" }];
      log(actor, action, "reply", id, reason, now);
      return [200, { ok: true }];
    }
    if (action === "restore-reply") {
      const id = Number(body.id);
      if (!run("UPDATE replies SET hidden=0 WHERE id=?", id).changes)
        return [404, { error: "Reply unavailable" }];
      log(actor, action, "reply", id, reason, now);
      return [200, { ok: true }];
    }
    if (action === "hide-photo") {
      const id = Number(body.id);
      if (
        !run(
          "UPDATE place_photos SET status='removed' WHERE id=?",
          id,
        ).changes
      )
        return [404, { error: "Photo unavailable" }];
      log(actor, action, "photo", id, reason, now);
      return [200, { ok: true }];
    }
    if (action === "restore-photo") {
      const id = Number(body.id);
      if (
        !run(
          "UPDATE place_photos SET status='published' WHERE id=?",
          id,
        ).changes
      )
        return [404, { error: "Photo unavailable" }];
      log(actor, action, "photo", id, reason, now);
      return [200, { ok: true }];
    }
    if (action === "hide-event" || action === "restore-event") {
      const id = Number(body.id);
      const hidden = action === "hide-event" ? 1 : 0;
      if (!run("UPDATE events SET hidden=? WHERE id=?", hidden, id).changes)
        return [404, { error: "Event unavailable" }];
      log(actor, action, "event", id, reason, now);
      return [200, { ok: true }];
    }
    if (action === "resolve-report") {
      const type = body.type;
      const target = String(body.target || "");
      const owner = String(body.owner || "");
      const status = ["resolved", "dismissed"].includes(body.status)
        ? body.status
        : "resolved";
      if (type === "account")
        run(
          "UPDATE flags SET status=? WHERE owner=? AND target=?",
          status,
          owner,
          target,
        );
      else
        run(
          "UPDATE content_flags SET status=? WHERE owner=? AND target_type=? AND target=?",
          status,
          owner,
          type,
          target,
        );
      log(actor, action, type || "report", target, status + (reason ? ": " + reason : ""), now);
      return [200, { ok: true }];
    }
    if (action === "review-submission") {
      const id = Number(body.id);
      const status = body.status;
      if (!["published", "duplicate", "rejected"].includes(status))
        return [400, { error: "Choose a submission decision" }];
      try {
        moderate(store, id, status);
      } catch (err) {
        return [400, { error: err.message }];
      }
      log(actor, action, "submission", id, status, now);
      const row = one("SELECT actor, body FROM submissions WHERE id=?", id);
      return [200, { ok: true, actor: row?.actor, status, body: row ? JSON.parse(row.body) : null }];
    }
    if (action === "review-duplicate") {
      const id = Number(body.id);
      const status = ["confirmed", "dismissed"].includes(body.status)
        ? body.status
        : "";
      if (!status) return [400, { error: "Choose a duplicate decision" }];
      const row = one("SELECT * FROM place_reviews WHERE id=?", id);
      if (!row) return [404, { error: "Review unavailable" }];
      if (status === "confirmed" && row.kind === "duplicate" && row.place_b)
        run("UPDATE places SET status='closed' WHERE place_id=?", row.place_b);
      if (status === "confirmed" && row.kind === "closure")
        run("UPDATE places SET status='closed' WHERE place_id=?", row.place_a);
      run("UPDATE place_reviews SET status=? WHERE id=?", status, id);
      log(actor, action, row.kind, row.place_a, status, now);
      return [200, { ok: true }];
    }
    if (["warn", "suspend", "unsuspend", "clear-warning"].includes(action)) {
      const handle = String(body.handle || "")
        .trim()
        .toLowerCase();
      const member = one("SELECT handle, role, status FROM members WHERE handle=?", handle);
      if (!member) return [404, { error: "Account unavailable" }];
      if (STAFF.has(member.role) && roleOf(db, actor) !== "administrator")
        return [403, { error: "Only an administrator can act on staff accounts" }];
      if (handle === actor) return [400, { error: "You cannot moderate your own account" }];
      let status = member.status;
      if (action === "warn") status = "warned";
      if (action === "suspend") status = "suspended";
      if (action === "unsuspend" || action === "clear-warning") status = "active";
      run("UPDATE members SET status=? WHERE handle=?", status, handle);
      if (action === "suspend")
        run("DELETE FROM sessions WHERE owner=?", handle);
      run(
        "INSERT INTO account_actions(handle,actor,kind,reason,created) VALUES(?,?,?,?,?)",
        handle,
        actor,
        action,
        reason,
        now,
      );
      log(actor, action, "account", handle, reason, now);
      return [200, { ok: true, status }];
    }
    return [400, { error: "Unknown moderation action" }];
  }

  return { queue, decide };
}

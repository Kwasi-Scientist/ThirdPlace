import { randomBytes } from "node:crypto";
import { processImage } from "./media.js";

const VISIBILITY = new Set(["private", "unlisted", "public"]);
const ROLES = new Set(["viewer", "editor"]);

export function collections(db) {
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const clean = (value, n) =>
    typeof value === "string" ? value.trim().slice(0, n) : "";
  const blocked = (a, b) =>
    !!one(
      "SELECT 1 FROM edges WHERE kind='block' AND ((owner=? AND target=?) OR (owner=? AND target=?))",
      a,
      b,
      b,
      a,
    );

  function member(collectionId, handle) {
    if (!handle) return null;
    return one(
      "SELECT role,status FROM collection_members WHERE collection_id=? AND handle=?",
      collectionId,
      handle,
    );
  }

  function access(row, me, token) {
    if (!row) return null;
    if (me && blocked(me, row.owner)) return null;
    if (me && row.owner === me) return "owner";
    const rel = member(row.id, me);
    if (rel?.status === "accepted") return rel.role;
    if (rel?.status === "pending") return "pending";
    if (row.visibility === "public") return "public";
    if (
      row.visibility === "unlisted" &&
      token &&
      row.share_token &&
      token === row.share_token
    )
      return "link";
    return null;
  }

  function canEdit(role) {
    return role === "owner" || role === "editor";
  }

  function decorate(row, me, role) {
    const places = all(
      `SELECT cp.place, cp.note, cp.added_by, cp.added_at, p.name, p.lat, p.lon, p.region, p.category
       FROM collection_places cp JOIN places p ON p.place_id=cp.place
       WHERE cp.collection_id=? AND p.status IN ('active','unverified')
       ORDER BY cp.added_at`,
      row.id,
    ).map((place) => ({
      ...place,
      personalNote:
        me
          ? one(
              "SELECT note FROM collection_notes WHERE owner=? AND collection_id=? AND place=?",
              me,
              row.id,
              place.place,
            )?.note || ""
          : "",
    }));
    return {
      id: row.id,
      owner: row.owner,
      title: row.title,
      description: row.description,
      visibility: row.visibility,
      cover: !!row.cover,
      created: row.created,
      updated: row.updated,
      role,
      shareToken: role === "owner" ? row.share_token : null,
      following: !!(
        me &&
        one(
          "SELECT 1 FROM collection_follows WHERE owner=? AND collection_id=?",
          me,
          row.id,
        )
      ),
      saved: !!(
        me &&
        one(
          "SELECT 1 FROM collection_saves WHERE owner=? AND collection_id=?",
          me,
          row.id,
        )
      ),
      members:
        role === "owner" || role === "editor" || role === "viewer"
          ? all(
              "SELECT handle,role,status FROM collection_members WHERE collection_id=?",
              row.id,
            )
          : [],
      places,
    };
  }

  function list(me) {
    const mine = all(
      "SELECT * FROM collections WHERE owner=? ORDER BY updated DESC",
      me,
    ).map((row) => decorate(row, me, "owner"));
    const collab = all(
      `SELECT c.* FROM collections c JOIN collection_members m ON m.collection_id=c.id
       WHERE m.handle=? AND m.status='accepted' ORDER BY c.updated DESC`,
      me,
    ).map((row) => decorate(row, me, member(row.id, me).role));
    const followed = all(
      `SELECT c.* FROM collections c JOIN collection_follows f ON f.collection_id=c.id
       WHERE f.owner=? AND c.visibility='public' ORDER BY c.updated DESC`,
      me,
    ).map((row) => decorate(row, me, access(row, me)));
    const saved = all(
      `SELECT c.* FROM collections c JOIN collection_saves s ON s.collection_id=c.id
       WHERE s.owner=? AND c.visibility='public' ORDER BY c.updated DESC`,
      me,
    ).map((row) => decorate(row, me, access(row, me)));
    const discover = all(
      "SELECT * FROM collections WHERE visibility='public' AND owner<>? ORDER BY updated DESC LIMIT 20",
      me,
    )
      .filter((row) => !blocked(me, row.owner))
      .map((row) => decorate(row, me, "public"));
    return { mine, collab, followed, saved, discover };
  }

  function read(params, me) {
    const token = clean(params.get("share"), 64);
    const id = Number(params.get("id"));
    const row = token
      ? one("SELECT * FROM collections WHERE share_token=?", token)
      : one("SELECT * FROM collections WHERE id=?", id);
    const role = access(row, me, token);
    if (!role) return null;
    return decorate(row, me, role);
  }

  function cover(params, me) {
    const data = read(params, me);
    if (!data) return null;
    return one("SELECT cover FROM collections WHERE id=?", data.id)?.cover;
  }

  async function create(body, me, now) {
    const title = clean(body.title, 80);
    if (!title) return [400, { error: "Name the collection" }];
    const visibility = VISIBILITY.has(body.visibility)
      ? body.visibility
      : "private";
    const description = clean(body.description, 500);
    const token =
      visibility === "private" ? null : randomBytes(16).toString("hex");
    const id = run(
      `INSERT INTO collections(owner,title,description,visibility,share_token,created,updated)
       VALUES(?,?,?,?,?,?,?)`,
      me,
      title,
      description,
      visibility,
      token,
      now,
      now,
    ).lastInsertRowid;
    return [201, { id, shareToken: token }];
  }

  function owned(id, me) {
    return one("SELECT * FROM collections WHERE id=? AND owner=?", id, me);
  }

  async function write(action, body, me, now) {
    const id = Number(body.id);
    if (action === "collection-create") return create(body, me, now);
    const row = one("SELECT * FROM collections WHERE id=?", id);
    const role = access(row, me, clean(body.share, 64));
    if (action === "collection-respond") {
      const rel = member(id, me);
      if (!rel || rel.status !== "pending")
        return [404, { error: "Invitation unavailable" }];
      if (body.accept)
        run(
          "UPDATE collection_members SET status='accepted' WHERE collection_id=? AND handle=?",
          id,
          me,
        );
      else
        run(
          "DELETE FROM collection_members WHERE collection_id=? AND handle=?",
          id,
          me,
        );
      return [200, { ok: true }];
    }
    if (!row || !role || role === "pending")
      return [404, { error: "Collection unavailable" }];

    if (action === "collection-edit") {
      if (role !== "owner") return [403, { error: "Only the owner can edit this collection" }];
      const title = clean(body.title, 80) || row.title;
      const description = clean(body.description, 500);
      const visibility = VISIBILITY.has(body.visibility)
        ? body.visibility
        : row.visibility;
      let token = row.share_token;
      if (visibility === "private") token = null;
      else if (!token) token = randomBytes(16).toString("hex");
      run(
        "UPDATE collections SET title=?, description=?, visibility=?, share_token=?, updated=? WHERE id=?",
        title,
        description,
        visibility,
        token,
        now,
        id,
      );
      return [200, { ok: true, shareToken: token }];
    }
    if (action === "collection-delete") {
      if (role !== "owner") return [403, { error: "Only the owner can delete this collection" }];
      run("DELETE FROM collections WHERE id=?", id);
      return [200, { ok: true }];
    }
    if (action === "collection-share") {
      if (role !== "owner") return [403, { error: "Only the owner can manage sharing" }];
      if (row.visibility === "private")
        return [400, { error: "Private collections do not use share links" }];
      const token = body.revoke ? null : randomBytes(16).toString("hex");
      run(
        "UPDATE collections SET share_token=?, updated=? WHERE id=?",
        token,
        now,
        id,
      );
      return [200, { shareToken: token }];
    }
    if (action === "collection-place") {
      if (!canEdit(role)) return [403, { error: "You can view this collection" }];
      const place = clean(body.place, 80);
      if (
        !one(
          "SELECT 1 FROM places WHERE place_id=? AND status IN ('active','unverified')",
          place,
        )
      )
        return [400, { error: "Choose an available place" }];
      if (body.remove) {
        run(
          "DELETE FROM collection_places WHERE collection_id=? AND place=?",
          id,
          place,
        );
      } else {
        run(
          `INSERT INTO collection_places(collection_id,place,note,added_by,added_at)
           VALUES(?,?,?,?,?)
           ON CONFLICT(collection_id,place) DO UPDATE SET note=excluded.note`,
          id,
          place,
          clean(body.note, 300),
          me,
          now,
        );
      }
      run("UPDATE collections SET updated=? WHERE id=?", now, id);
      return [200, { ok: true }];
    }
    if (action === "collection-note") {
      const place = clean(body.place, 80);
      if (!one("SELECT 1 FROM collection_places WHERE collection_id=? AND place=?", id, place))
        return [404, { error: "Place is not in this collection" }];
      run(
        `INSERT INTO collection_notes(owner,collection_id,place,note) VALUES(?,?,?,?)
         ON CONFLICT(owner,collection_id,place) DO UPDATE SET note=excluded.note`,
        me,
        id,
        place,
        clean(body.note, 300),
      );
      return [200, { ok: true }];
    }
    if (action === "collection-invite") {
      if (role !== "owner") return [403, { error: "Only the owner can invite collaborators" }];
      const handle = clean(body.handle, 24).toLowerCase();
      const nextRole = ROLES.has(body.role) ? body.role : "viewer";
      if (!one("SELECT 1 FROM members WHERE handle=?", handle) || handle === me)
        return [400, { error: "Choose another member" }];
      if (blocked(me, handle)) return [403, { error: "Unavailable" }];
      run(
        `INSERT INTO collection_members(collection_id,handle,role,status) VALUES(?,?,?,'pending')
         ON CONFLICT(collection_id,handle) DO UPDATE SET role=excluded.role`,
        id,
        handle,
        nextRole,
      );
      return [200, { ok: true }];
    }
    if (action === "collection-role") {
      if (role !== "owner") return [403, { error: "Only the owner can change roles" }];
      const handle = clean(body.handle, 24).toLowerCase();
      if (body.remove) {
        run(
          "DELETE FROM collection_members WHERE collection_id=? AND handle=?",
          id,
          handle,
        );
        return [200, { ok: true }];
      }
      if (!ROLES.has(body.role)) return [400, { error: "Choose viewer or editor" }];
      run(
        "UPDATE collection_members SET role=? WHERE collection_id=? AND handle=?",
        body.role,
        id,
        handle,
      );
      return [200, { ok: true }];
    }
    if (action === "collection-follow" || action === "collection-save") {
      if (row.visibility !== "public")
        return [403, { error: "Only public collections can be followed or saved" }];
      const table =
        action === "collection-follow" ? "collection_follows" : "collection_saves";
      if (body.on === false)
        run(`DELETE FROM ${table} WHERE owner=? AND collection_id=?`, me, id);
      else
        run(
          `INSERT OR IGNORE INTO ${table}(owner,collection_id,created) VALUES(?,?,?)`,
          me,
          id,
          now,
        );
      return [200, { ok: true }];
    }
    return [404, { error: "Unavailable" }];
  }

  async function saveCover(bytes, id, me) {
    if (!owned(id, me)) throw new Error("Collection unavailable");
    const cover = await processImage(bytes, { width: 1200, height: 600, fit: "cover" });
    run("UPDATE collections SET cover=?, updated=? WHERE id=?", cover, Date.now(), id);
  }

  function invites(me) {
    return all(
      `SELECT c.id,c.title,c.owner,m.role FROM collection_members m
       JOIN collections c ON c.id=m.collection_id
       WHERE m.handle=? AND m.status='pending'`,
      me,
    );
  }

  return { list, read, cover, write, saveCover, invites };
}

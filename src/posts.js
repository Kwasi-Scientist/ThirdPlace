import sharp from "sharp";

export function posts(db) {
  db.exec(`
 CREATE TABLE IF NOT EXISTS posts(
 id INTEGER PRIMARY KEY AUTOINCREMENT,owner TEXT NOT NULL REFERENCES members(handle),
 place TEXT NOT NULL REFERENCES places(place_id), body TEXT NOT NULL, created INTEGER NOT NULL,
 photo BLOB);
 CREATE INDEX IF NOT EXISTS place_posts ON posts(place,id);
 CREATE INDEX IF NOT EXISTS member_posts ON posts(owner,id);
 CREATE TABLE IF NOT EXISTS reactions(
 post INTEGER REFERENCES posts(id) ON DELETE CASCADE,actor TEXT REFERENCES members(handle),
 created INTEGER NOT NULL,seen INTEGER DEFAULT 0,PRIMARY KEY(post,actor));
 CREATE TABLE IF NOT EXISTS replies(
 id INTEGER PRIMARY KEY AUTOINCREMENT,post INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
 actor TEXT NOT NULL REFERENCES members(handle),body TEXT NOT NULL,created INTEGER NOT NULL,seen INTEGER DEFAULT 0);
 CREATE INDEX IF NOT EXISTS post_replies ON replies(post,id);`);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  // Access is evaluated on every read, including direct requests for photos.
  const base = ` FROM posts p JOIN places v ON v.place_id=p.place JOIN members m ON p.owner=m.handle
 LEFT JOIN edges f ON f.owner=? AND f.target=p.owner
 WHERE v.status IN ('active','unverified') AND coalesce(p.hidden,0)=0 AND (p.owner=? OR m.private=0 OR f.kind='follow')
 AND coalesce(f.kind,'')<>'block' AND NOT EXISTS(SELECT 1 FROM edges WHERE owner=p.owner AND target=? AND kind='block')`;
  const visibleActor = `NOT EXISTS(SELECT 1 FROM edges WHERE kind='block' AND ((owner=? AND target=i.actor) OR (target=? AND owner=i.actor)))`;
  const fields =
    "p.id,p.owner,p.place,p.body,p.created,p.photo IS NOT NULL AS photo,v.name,m.private";
  function details(p, me) {
    const counts = one(
      `SELECT count(*) AS likes,max(actor=?) AS liked FROM reactions i WHERE post=? AND ${visibleActor}`,
      me,
      p.id,
      me,
      me,
    );
    const replies = all(
      `SELECT id,actor,body,created FROM replies i WHERE post=? AND coalesce(i.hidden,0)=0 AND ${visibleActor} ORDER BY id`,
      p.id,
      me,
      me,
    );
    return { ...p, ...counts, liked: !!counts.liked, replies };
  }
  function read(action, params, me) {
    const args = [me, me, me];
    if (action === "post-photo")
      return one(
        "SELECT p.photo" + base + " AND p.id=?",
        ...args,
        params.get("id"),
      )?.photo;
    if (action === "notifications") {
      const query = ["reactions", "replies"]
        .map(
          (
            table,
            i,
          ) => `SELECT p.id,p.place,v.name,i.actor,i.created AS created,i.seen,'${i ? "reply" : "like"}' AS kind
    FROM posts p JOIN ${table} i ON i.post=p.id JOIN places v ON v.place_id=p.place
    WHERE p.owner=? AND i.actor<>? AND coalesce(p.hidden,0)=0 AND coalesce(i.dismissed,0)=0
    AND v.status IN ('active','unverified') AND ${visibleActor}
    AND (EXISTS(SELECT 1 FROM members WHERE handle=p.owner AND private=0) OR EXISTS(SELECT 1 FROM edges WHERE owner=i.actor AND target=p.owner AND kind='follow'))`,
        )
        .join(" UNION ALL ");
      const rows = all(
        query + " ORDER BY created DESC LIMIT 100",
        ...Array(8).fill(me),
      );
      return { items: rows, unread: rows.filter((x) => !x.seen).length };
    }
    const scope = params.has("id")
      ? "id"
      : params.has("place")
        ? "place"
        : params.has("owner")
          ? "owner"
          : null;
    const visible = params.get("visible") === "1";
    const where = scope
      ? " AND p." + scope + "=?"
      : visible
        ? ""
        : " AND (p.owner=? OR f.kind='follow')";
    const before = Number(params.get("before")) || Number.MAX_SAFE_INTEGER;
    const extra = scope ? [params.get(scope)] : visible ? [] : [me];
    const rows = all(
      "SELECT " +
        fields +
        base +
        where +
        " AND p.id<? ORDER BY p.id DESC LIMIT 16",
      ...args,
      ...extra,
      before,
    );
    return {
      items: rows.slice(0, 15).map((p) => details(p, me)),
      more: rows.length > 15,
    };
  }
  async function write(action, b, me, now, validSession) {
    const bad = (error) => [400, { error }],
      ok = [200, { ok: true }],
      missing = [404, { error: "Post unavailable" }];
    if (b.owner !== me)
      return [409, { error: "Account changed. Reload the page." }];
    if (action === "seen") {
      if (
        (b.id !== undefined && !Number.isSafeInteger(b.id)) ||
        !Number.isSafeInteger(b.through)
      )
        return bad("Invalid timestamp");
      for (const table of ["replies", "reactions"])
        run(
          "UPDATE " +
            table +
            " SET seen=1 WHERE created<=? AND post IN (SELECT id FROM posts WHERE owner=?) AND (? IS NULL OR post=?)",
          Math.min(b.through, now),
          me,
          b.id ?? null,
          b.id ?? null,
        );
      return ok;
    }
    const body = typeof b.body === "string" ? b.body.trim() : "";
    if (action === "post") {
      if (
        typeof b.place !== "string" ||
        !one(
          "SELECT 1 FROM places WHERE place_id=? AND status IN ('active','unverified')",
          b.place,
        )
      )
        return bad("Select an available place");
      if (body.length > 1500 || (!body && !b.photo))
        return bad("Add a photo or up to 1,500 characters");
      let photo = null;
      if (b.photo) {
        if (typeof b.photo !== "string" || b.photo.length > 6990508)
          return bad("Use an image up to 5 MB");
        try {
          const bytes = Buffer.from(b.photo, "base64");
          if (bytes.length > 5242880) throw Error();
          const image = sharp(bytes, { limitInputPixels: 20000000 });
          const meta = await image.metadata();
          if (!["jpeg", "png", "webp"].includes(meta.format) || meta.pages > 1)
            throw Error();
          photo = await image
            .rotate()
            .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
            .webp({ quality: 84 })
            .toBuffer();
        } catch {
          return bad(
            "Use a still JPEG, PNG or WebP under 5 MB and 20 megapixels",
          );
        }
        if (!validSession()) return [401, { error: "Sign in again" }];
      }
      const id = run(
        "INSERT INTO posts(owner,place,body,created,photo) VALUES(?,?,?,?,?)",
        me,
        b.place,
        body,
        now,
        photo,
      ).lastInsertRowid;
      return [201, { id }];
    }
    if (!Number.isSafeInteger(b.id)) return missing;
    if (action === "delete-post")
      return run("DELETE FROM posts WHERE id=? AND owner=?", b.id, me).changes
        ? ok
        : missing;
    if (action === "delete-reply")
      return run("DELETE FROM replies WHERE id=? AND actor=?", b.id, me).changes
        ? ok
        : missing;
    const p = one("SELECT p.id" + base + " AND p.id=?", me, me, me, b.id);
    if (!p) return missing;
    if (action === "like") {
      if (typeof b.liked !== "boolean") return bad("Choose like or unlike");
      if (b.liked)
        run(
          "INSERT OR IGNORE INTO reactions(post,actor,created) VALUES(?,?,?)",
          b.id,
          me,
          now,
        );
      else run("DELETE FROM reactions WHERE post=? AND actor=?", b.id, me);
      return ok;
    }
    if (action === "reply") {
      if (!body || body.length > 600)
        return bad("Enter a reply up to 600 characters");
      const id = run(
        "INSERT INTO replies(post,actor,body,created) VALUES(?,?,?,?)",
        b.id,
        me,
        body,
        now,
      ).lastInsertRowid;
      return [201, { id }];
    }
    return bad("Invalid action");
  }
  return { read, write };
}

import { posts } from "./posts.js";
import { discovery } from "./atmosphere.js";
import { migrate } from "./migrate.js";
import { reputation } from "./reputation.js";
import { checkins } from "./checkins.js";
import { feed } from "./feed.js";
import { profiles } from "./profiles.js";
import { collections } from "./collections.js";
import { events } from "./events.js";
import { placePhotos } from "./place-photos.js";
import { notifications, DELIVERY } from "./notifications.js";
import { moderation, isStaff, roleOf, statusOf } from "./moderation.js";
import { accounts } from "./accounts.js";
import { processImage } from "./media.js";
import argon from "argon2";
import sharp from "sharp";
import { randomBytes, createHash } from "node:crypto";
const digest = (x) => createHash("sha256").update(x).digest("hex");
const hash = (x) =>
  argon.hash(x, {
    type: argon.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
const dummy = hash(randomBytes(32));
const clean = (x, n) => (typeof x === "string" ? x.trim().slice(0, n) : "");
export function social(store) {
  const db = store.db;
  const info = discovery(db);
  db.exec(`
 CREATE TABLE IF NOT EXISTS members(handle TEXT PRIMARY KEY, password_hash TEXT NOT NULL, name TEXT,bio TEXT DEFAULT '',city TEXT DEFAULT '',private INTEGER DEFAULT 1,avatar BLOB);
 CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, owner TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS edges(owner TEXT,target TEXT,kind TEXT,PRIMARY KEY(owner,target));
 CREATE TABLE IF NOT EXISTS saves(owner TEXT,place TEXT,lists TEXT,note TEXT,shared INTEGER,updated INTEGER,PRIMARY KEY(owner,place));
 CREATE TABLE IF NOT EXISTS flags(owner TEXT,target TEXT,reason TEXT,created INTEGER,PRIMARY KEY(owner,target));
 `);
  const updates = posts(db);
  migrate(db);
  const run = (sql, ...args) => db.prepare(sql).run(...args),
    one = (sql, ...args) => db.prepare(sql).get(...args),
    all = (sql, ...args) => db.prepare(sql).all(...args);
  const reputationApi = reputation(db);
  const checkinApi = checkins(db, reputationApi);
  const profileApi = profiles(db, reputationApi);
  const feedApi = feed(db, updates);
  const collectionApi = collections(db);
  const eventApi = events(db);
  const photoApi = placePhotos(db, store);
  const notifyApi = notifications(db);
  const moderationApi = moderation(db, store);
  const accountApi = accounts(db);
  const limits = new Map();
  const noteBadges = (handle, now) => {
    for (const badge of reputationApi.takeEarned()) {
      if (badge === "Early Adopter") continue;
      notifyApi.emit({
        owner: handle,
        kind: "badge",
        targetType: "badge",
        target: badge,
        groupKey: "badge:" + badge,
        title: "You earned the " + badge + " badge",
        href: "profile:",
        now,
      });
    }
  };
  function limited(key, n, now) {
    for (const [k, v] of limits) if (v.end <= now) limits.delete(k);
    if (!limits.has(key)) limits.set(key, { count: 0, end: now + 900000 });
    return ++limits.get(key).count > n;
  }
  const edge = (a, b) =>
    one("SELECT kind FROM edges WHERE owner=? AND target=?", a, b)?.kind;
  const blocked = (a, b) => edge(a, b) === "block" || edge(b, a) === "block";
  return async function handle(req, res, url, read, send, now) {
    const action = url.pathname.slice("/api/social/".length);
    const fail = (code, msg) => send(res, code, { error: msg }),
      ok = (data = { ok: true }) => send(res, 200, data);
    const tls = !!req.socket.encrypted;
    const host = req.headers.host;
    if (!tls && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host))
      return fail(403, "HTTPS required");
    const cookie = "tp2_" + req.socket.localPort;
    const token = digest(
      req.headers.cookie
        ?.split("; ")
        .find((v) => v.startsWith(cookie + "="))
        ?.slice(cookie.length + 1) ?? "",
    );
    const setCookie = (value, age) =>
      res.setHeader(
        "Set-Cookie",
        cookie +
          "=" +
          value +
          "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" +
          age +
          (tls ? "; Secure" : ""),
      );
    const sessionOwner =
      one("SELECT owner FROM sessions WHERE token=? AND expires>?", token, now)
        ?.owner ?? "";
    const sessionStatus = sessionOwner ? statusOf(db, sessionOwner) : "";
    const me =
      sessionOwner && sessionStatus !== "suspended" && sessionStatus !== "deleted"
        ? sessionOwner
        : "";
    const profile = (h) => {
      const p = one(
        "SELECT handle,name,bio,city,private,avatar IS NOT NULL AS photo FROM members WHERE handle=?",
        h,
      );
      if (!p || blocked(me, h)) return null;
      const relation = edge(me, h);
      if (p.private && me !== h && relation !== "follow")
        return { handle: h, private: 1, locked: true, relation };
      const favorites = all(
        "SELECT place,name FROM saves JOIN places ON place=place_id WHERE owner=? AND shared=1 AND status IN ('active','unverified') ORDER BY updated DESC",
        h,
      );
      const extra = profileApi.extras(h, me, false);
      if (me !== h) {
        if (!extra.shown.bio) p.bio = "";
        if (!extra.shown.city) p.city = "";
        if (!extra.shown.photos) p.photo = 0;
      }
      delete extra.shown;
      return {
        ...p,
        relation,
        favorites,
        ...extra,
        role: me === h ? roleOf(db, h) : undefined,
        warning:
          me === h && statusOf(db, h) === "warned"
            ? "Your account has a moderator warning. Please follow community guidelines."
            : undefined,
      };
    };
    if (req.method === "GET") {
      const h = clean(url.searchParams.get("user"), 24);
      if (action === "me") {
        if (!me) return ok({ user: null });
        const entries = all(
          "SELECT s.*,p.category FROM saves s LEFT JOIN places p ON p.place_id=s.place WHERE s.owner=?",
          me,
        ).map((r) => [
          r.place,
          {
            category: r.category,
            lists: JSON.parse(r.lists),
            note: r.note,
            shared: !!r.shared,
          },
        ]);
        const links = all("SELECT target,kind FROM edges WHERE owner=?", me);
        const followers = all(
          "SELECT owner,kind FROM edges WHERE target=? AND kind IN ('follow','pending')",
          me,
        );
        return ok({
          user: profile(me),
          preferred: JSON.parse(
            one("SELECT tags FROM preferences WHERE owner=?", me)?.tags ?? "[]",
          ),
          myEvents: all(
            "SELECT id FROM events WHERE owner=? AND starts>? AND canceled=0",
            me,
            now,
          ).map((r) => r.id),
          library: Object.fromEntries(entries),
          links,
          followers,
          prefs: notifyApi.prefs(me),
        });
      }
      if (action === "collection") {
        const data = collectionApi.read(url.searchParams, me);
        return data ? ok(data) : fail(404, "Collection unavailable");
      }
      if (action === "collection-cover") {
        const cover = collectionApi.cover(url.searchParams, me);
        if (!cover) return fail(404, "Cover unavailable");
        res.writeHead(200, {
          "Content-Type": "image/webp",
          "Cross-Origin-Resource-Policy": "same-origin",
        });
        return res.end(cover);
      }
      if (action === "events")
        return ok(eventApi.list(url.searchParams, me, now));
      if (action === "event") {
        const data = eventApi.read(url.searchParams.get("id"), me, now);
        return data ? ok(data) : fail(404, "Event unavailable");
      }
      if (action === "place-page") {
        const data = photoApi.page(url.searchParams.get("id"));
        return data ? ok({ ...data, signedIn: !!me }) : fail(404, "Place unavailable");
      }
      if (action === "place-photo") {
        const photo = photoApi.photo(url.searchParams.get("id"));
        if (!photo) return fail(404, "Photo unavailable");
        res.writeHead(200, {
          "Content-Type": "image/webp",
          "Cross-Origin-Resource-Policy": "same-origin",
        });
        return res.end(photo);
      }
      if (!me) return fail(401, "Sign in first");
      if (action === "collections")
        return ok({ ...collectionApi.list(me), invites: collectionApi.invites(me) });
      if (action === "my-events") return ok(eventApi.mine(me, now));
      if (action === "notifications") {
        const data = updates.read("notifications", url.searchParams, me);
        return ok(notifyApi.merge(me, data.items));
      }
      if (action === "notification-prefs")
        return ok({ prefs: notifyApi.prefs(me), delivery: DELIVERY });
      if (action === "moderation") {
        if (!isStaff(roleOf(db, me))) return fail(403, "Moderator access required");
        return ok(moderationApi.queue());
      }
      if (action === "export") {
        const payload = accountApi.exportAccount(me);
        if (!payload) return fail(404, "Account unavailable");
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": 'attachment; filename="thirdplace-export.json"',
        });
        return res.end(JSON.stringify(payload));
      }
      if (["posts", "post-photo"].includes(action)) {
        const data = updates.read(action, url.searchParams, me);
        if (action !== "post-photo") return ok(data);
        if (!data) return fail(404, "Photo unavailable");
        res.writeHead(200, {
          "Content-Type": "image/webp",
          "Cross-Origin-Resource-Policy": "same-origin",
        });
        return res.end(data);
      }
      if (action === "rating") {
        const r = info.mine.get(url.searchParams.get("place") ?? "", me);
        return ok({ vote: r ? { ...r, tags: JSON.parse(r.tags) } : null });
      }
      if (action === "home") {
        const mode = ["foryou", "following", "nearby"].includes(
          url.searchParams.get("mode"),
        )
          ? url.searchParams.get("mode")
          : "foryou";
        return ok(
          feedApi.home({
            me,
            mode,
            region: url.searchParams.get("region") || "",
            lat: url.searchParams.get("lat"),
            lon: url.searchParams.get("lon"),
            before: url.searchParams.get("before"),
            now,
          }),
        );
      }
      if (action === "visits") return ok(checkinApi.list(me));
      if (action === "checkin-photo") {
        const photo = checkinApi.photo(url.searchParams.get("id"), me);
        if (!photo) return fail(404, "Photo unavailable");
        res.writeHead(200, {
          "Content-Type": "image/webp",
          "Cross-Origin-Resource-Policy": "same-origin",
        });
        return res.end(photo);
      }
      if (action === "cover") {
        const h = clean(url.searchParams.get("user") || me, 24);
        const p = profile(h);
        if (!p || p.locked) return fail(404, "Cover unavailable");
        const cover = profileApi.cover(h);
        if (!cover) return fail(404, "Cover unavailable");
        res.writeHead(200, {
          "Content-Type": "image/webp",
          "Cross-Origin-Resource-Policy": "same-origin",
        });
        return res.end(cover);
      }
      if (action === "people") {
        const users = all(
          "SELECT handle FROM members WHERE handle<>? AND instr(handle,?)>0 ORDER BY handle LIMIT 40",
          me,
          h.toLowerCase(),
        )
          .map((r) => profile(r.handle))
          .filter(Boolean);
        return ok({ users });
      }
      if (action === "feed")
        return ok({
          items: all(
            `SELECT s.owner,s.place,p.name,s.updated FROM saves s JOIN edges e ON e.target=s.owner JOIN places p ON p.place_id=s.place WHERE e.owner=? AND e.kind='follow' AND s.shared=1 AND p.status IN ('active','unverified') ORDER BY updated DESC LIMIT 50`,
            me,
          ),
        });
      const p = profile(h);
      if (!p) return fail(404, "Profile unavailable");
      if (action === "profile") return ok(p);
      if (action === "avatar" && p.photo && (me === h || profileApi.extras(h, me, false).shown?.photos !== false)) {
        res.writeHead(200, { "Content-Type": "image/webp" });
        return res.end(
          one("SELECT avatar FROM members WHERE handle=?", h).avatar,
        );
      }
      return fail(404, "Unavailable");
    }
    if (
      req.method !== "POST" ||
      req.headers["x-thirdplace"] !== "social" ||
      req.headers.origin !== (tls ? "https://" : "http://") + host ||
      req.headers["sec-fetch-site"] === "cross-site"
    )
      return fail(403, "Invalid origin");
    const ip = req.socket.remoteAddress;
    if (limited("all:" + ip, 300, now))
      return fail(429, "Please try again later");
    if (action === "avatar" && me) {
      if (
        !["image/jpeg", "image/png", "image/webp"].includes(
          req.headers["content-type"],
        )
      )
        return fail(415, "Use JPEG, PNG or WebP");
      if (limited("photos:" + me, 12, now))
        return fail(429, "Please try again later");
      try {
        const data = await read(req, 5 * 1024 * 1024, true);
        const image = sharp(data, { limitInputPixels: 20000000 });
        if (!["png", "jpeg", "webp"].includes((await image.metadata()).format))
          throw Error();
        const avatar = await image
          .rotate()
          .resize(400, 400)
          .webp({ quality: 84 })
          .toBuffer();
        run("UPDATE members SET avatar=? WHERE handle=?", avatar, me);
        return ok();
      } catch {
        return fail(400, "Use a valid image under 5 MB and 20 megapixels");
      }
    }
    if (action === "collection-cover" && me) {
      if (
        !["image/jpeg", "image/png", "image/webp"].includes(
          req.headers["content-type"],
        )
      )
        return fail(415, "Use JPEG, PNG or WebP");
      if (limited("photos:" + me, 12, now))
        return fail(429, "Please try again later");
      try {
        const data = await read(req, 5 * 1024 * 1024, true);
        await collectionApi.saveCover(data, Number(url.searchParams.get("id")), me);
        return ok();
      } catch {
        return fail(400, "Use a valid image under 5 MB and 20 megapixels");
      }
    }
    if (action === "cover" && me) {
      if (
        !["image/jpeg", "image/png", "image/webp"].includes(
          req.headers["content-type"],
        )
      )
        return fail(415, "Use JPEG, PNG or WebP");
      if (limited("photos:" + me, 12, now))
        return fail(429, "Please try again later");
      try {
        const data = await read(req, 5 * 1024 * 1024, true);
        await profileApi.saveCover(data, me);
        return ok();
      } catch {
        return fail(400, "Use a valid image under 5 MB and 20 megapixels");
      }
    }
    if (action === "post") {
      if (!me) return fail(401, "Sign in first");
      if (limited("posts:" + me, 20, now))
        return fail(429, "Please wait before posting again");
    }
    let b;
    try {
      b = await read(
        req,
        action === "post" || action === "place-photo" ? 7100000 : 65536,
      );
      if (!b || Array.isArray(b) || typeof b !== "object") throw Error();
    } catch {
      return fail(400, "Invalid request");
    }
    const h = clean(b.handle, 25).toLowerCase();
    if (action === "register" || action === "login" || action === "password") {
      if (
        limited("auth:" + ip, 30, now) ||
        limited("user:" + (me || h), 8, now)
      )
        return fail(429, "Try again in 15 minutes");
      const change = action === "password";
      if (change && !me) return fail(401, "Sign in first");
      if (!change && !/^[a-z0-9_]{3,24}$/.test(h))
        return fail(400, "Use 3–24 letters, numbers or underscores");
      if (
        typeof b.password !== "string" ||
        b.password.length > 128 ||
        b.password.trim().length < 15
      )
        return fail(400, "Use a passphrase of 15–128 characters");
      const user = change ? me : h;
      if (action === "register") {
        const encoded = await hash(b.password);
        if (
          !run(
            "INSERT OR IGNORE INTO members(handle,password_hash,name) VALUES(?,?,?)",
            h,
            encoded,
            h,
          ).changes
        )
          return fail(409, "Username unavailable");
      } else {
        const record = one(
          "SELECT password_hash FROM members WHERE handle=?",
          user,
        );
        const secret = change ? b.current : b.password;
        if (
          typeof secret !== "string" ||
          secret.length > 128 ||
          !(await argon.verify(
            record?.password_hash ?? (await dummy),
            secret,
          )) ||
          !record
        )
          return fail(401, "Invalid username or passphrase");
        if (
          !change &&
          ["suspended", "deleted"].includes(statusOf(db, user))
        )
          return fail(403, "This account is unavailable");
        if (change) {
          const replacement = await hash(b.password);
          if (
            !run(
              "UPDATE members SET password_hash=? WHERE handle=? AND password_hash=?",
              replacement,
              user,
              record.password_hash,
            ).changes
          )
            return fail(409, "Sign in again");
          run("DELETE FROM sessions WHERE owner=?", user);
        } else if (
          one("SELECT password_hash FROM members WHERE handle=?", user)
            .password_hash !== record.password_hash
        )
          return fail(401, "Sign in again");
      }
      const fresh = randomBytes(32).toString("hex");
      run("DELETE FROM sessions WHERE token=? OR expires<=?", token, now);
      run(
        "INSERT INTO sessions VALUES(?,?,?)",
        digest(fresh),
        user,
        now + 7 * 86400000,
      );
      setCookie(fresh, 604800);
      if (action === "register") reputationApi.award(h, now);
      else noteBadges(user, now);
      return ok();
    }
    if (!me) return fail(401, "Sign in first");
    if (["rate", "event", "cancel-event", "preferences"].includes(action)) {
      const result = info.submit(action, b, me, now);
      if (result[0] === 200 && action === "rate") {
        reputationApi.record(me, "rating", b.place, now);
        noteBadges(me, now);
      }
      if (result[0] === 200 && action === "event" && Array.isArray(b.invites)) {
        const created = one(
          "SELECT id FROM events WHERE place=? AND title=? AND starts=?",
          b.place,
          String(b.title || "").trim(),
          b.starts,
        );
        if (created)
          for (const handle of b.invites.slice(0, 40)) {
            const invited = clean(handle, 24).toLowerCase();
            if (
              invited !== me &&
              one("SELECT 1 FROM members WHERE handle=?", invited) &&
              !blocked(me, invited)
            ) {
              run(
                "INSERT OR IGNORE INTO event_invites(event_id,handle) VALUES(?,?)",
                created.id,
                invited,
              );
              notifyApi.emit({
                owner: invited,
                kind: "event-invite",
                actor: me,
                targetType: "event",
                target: String(created.id),
                groupKey: "event-invite:" + created.id,
                title: `@${me} invited you to ${String(b.title || "a gathering").trim()}`,
                href: "event:" + created.id,
                now,
              });
            }
          }
      }
      if (result[0] === 200 && action === "cancel-event") {
        const guests = all(
          "SELECT owner FROM event_rsvps WHERE event_id=?",
          b.id,
        );
        const title =
          one("SELECT title FROM events WHERE id=?", b.id)?.title || "A gathering";
        for (const guest of guests)
          notifyApi.emit({
            owner: guest.owner,
            kind: "event-cancel",
            actor: me,
            targetType: "event",
            target: String(b.id),
            groupKey: "event-cancel:" + b.id,
            title: `${title} was canceled`,
            href: "event:" + b.id,
            now,
          });
      }
      return send(res, ...result);
    }
    if (action.startsWith("collection-")) {
      const result = await collectionApi.write(action, b, me, now);
      if (result[0] < 300 && action === "collection-invite") {
        const handle = clean(b.handle, 24).toLowerCase();
        const title =
          one("SELECT title FROM collections WHERE id=?", b.id)?.title ||
          "a collection";
        notifyApi.emit({
          owner: handle,
          kind: "collection-invite",
          actor: me,
          targetType: "collection",
          target: String(b.id),
          groupKey: "collection-invite:" + b.id,
          title: `@${me} invited you to ${title}`,
          href: "collection:" + b.id,
          now,
        });
      }
      return send(res, ...result);
    }
    if (action.startsWith("event-")) {
      const result = eventApi.write(action, b, me, now);
      if (result[0] < 300 && action === "event-invite") {
        const handle = clean(b.handle, 24).toLowerCase();
        const title =
          one("SELECT title FROM events WHERE id=?", b.id)?.title || "a gathering";
        notifyApi.emit({
          owner: handle,
          kind: "event-invite",
          actor: me,
          targetType: "event",
          target: String(b.id),
          groupKey: "event-invite:" + b.id,
          title: `@${me} invited you to ${title}`,
          href: "event:" + b.id,
          now,
        });
      }
      if (result[0] < 300 && action === "event-update") {
        const event = one("SELECT title FROM events WHERE id=?", b.id);
        const guests = all(
          "SELECT owner FROM event_rsvps WHERE event_id=? AND owner<>?",
          b.id,
          me,
        );
        for (const guest of guests)
          notifyApi.emit({
            owner: guest.owner,
            kind: "event-update",
            actor: me,
            targetType: "event",
            target: String(b.id),
            groupKey: `event-update:${b.id}:${now}`,
            title: `${event?.title || "A gathering"} has an update`,
            href: "event:" + b.id,
            now,
          });
      }
      return send(res, ...result);
    }
    if (action === "moderation-act") {
      if (!isStaff(roleOf(db, me))) return fail(403, "Moderator access required");
      const result = moderationApi.decide(me, b, now);
      if (result[0] === 200 && b.action === "review-submission" && result[1].status === "published") {
        const actor = result[1].actor;
        if (actor && one("SELECT 1 FROM members WHERE handle=?", actor)) {
          reputationApi.record(actor, "place_published", String(b.id), now);
          noteBadges(actor, now);
          notifyApi.emit({
            owner: actor,
            kind: "submission",
            targetType: "submission",
            target: String(b.id),
            groupKey: "submission:" + b.id,
            title: "Your location submission was approved",
            href: result[1].body?.placeId
              ? "place:" + result[1].body.placeId
              : "explore:",
            now,
          });
        }
      }
      return send(res, result[0], result[1]);
    }
    if (action === "notification-prefs")
      return ok({ prefs: notifyApi.savePrefs(me, b) });
    if (action === "dismiss-notification") {
      notifyApi.dismiss(me, b);
      return ok();
    }
    if (action === "delete-account") {
      if (typeof b.password !== "string" || b.password.length > 128)
        return fail(400, "Confirm your passphrase");
      const record = one(
        "SELECT password_hash FROM members WHERE handle=?",
        me,
      );
      if (!(await argon.verify(record?.password_hash ?? (await dummy), b.password)))
        return fail(401, "Invalid username or passphrase");
      accountApi.deleteAccount(me, now);
      run("DELETE FROM sessions WHERE token=?", token);
      setCookie("", 0);
      return ok();
    }
    if (action === "place-photo") {
      const result = await photoApi.create(b, me, now);
      if (result[0] === 201) {
        reputationApi.record(me, "photo", "place-" + result[1].id, now);
        noteBadges(me, now);
      }
      return send(res, ...result);
    }
    if (
      ["post", "reply", "like", "delete-post", "delete-reply", "seen"].includes(
        action,
      )
    ) {
      const valid = () =>
        !!one(
          "SELECT 1 FROM sessions WHERE token=? AND owner=? AND expires>?",
          token,
          me,
          now,
        );
      if (!valid()) return fail(401, "Sign in first");
      const [status, data] = await updates.write(action, b, me, now, valid);
      if (status === 201 && action === "post") {
        reputationApi.record(me, "post", String(data.id), now);
        if (b.photo) reputationApi.record(me, "photo", String(data.id), now);
        noteBadges(me, now);
        const placeName =
          one("SELECT name FROM places WHERE place_id=?", b.place)?.name || "";
        notifyApi.notifyMentions({
          actor: me,
          text: b.body,
          postId: data.id,
          placeName,
          now,
        });
      }
      if (status === 201 && action === "reply") {
        const post = one(
          "SELECT p.id, p.place, v.name FROM posts p JOIN places v ON v.place_id=p.place WHERE p.id=?",
          b.id,
        );
        notifyApi.notifyMentions({
          actor: me,
          text: b.body,
          postId: b.id,
          placeName: post?.name,
          now,
        });
      }
      if (status === 200 && action === "seen")
        notifyApi.markStored(me, Math.min(b.through, now), b.id ?? null);
      return send(res, status, data);
    }
    if (action === "checkin") {
      const result = await checkinApi.create(b, me, now);
      if (result[0] < 300) noteBadges(me, now);
      return send(res, ...result);
    }
    if (action === "share-checkin")
      return send(res, ...checkinApi.share(b, me));
    if (action === "report-content") {
      const type = ["post", "photo", "account", "reply", "event"].includes(b.type)
        ? b.type
        : "";
      const target = typeof b.target === "string" ? b.target.slice(0, 80) : "";
      const category = [
        "spam",
        "harassment",
        "inappropriate",
        "inaccurate",
        "other",
      ].includes(b.category)
        ? b.category
        : "other";
      if (!type || !target) return fail(400, "Choose what to report");
      if (limited("reports:" + me, 20, now))
        return fail(429, "Please wait before sending more reports");
      if (type === "photo") photoApi.report(target);
      run(
        `INSERT INTO content_flags(owner,target_type,target,category,reason,created,status)
         VALUES(?,?,?,?,?,?,'pending')
         ON CONFLICT(owner,target_type,target) DO UPDATE SET
           category=excluded.category, reason=excluded.reason, created=excluded.created, status='pending'`,
        me,
        type,
        target,
        category,
        clean(b.reason, 500),
        now,
      );
      return ok();
    }
    if (action === "logout") {
      run("DELETE FROM sessions WHERE token=?", token);
      setCookie("", 0);
      return ok();
    }
    if (action === "edit") {
      profileApi.edit(b, me);
      return ok();
    }
    if (action === "save") {
      if (b.owner !== me)
        return fail(409, "Account changed. Reload before saving.");
      if (
        typeof b.place !== "string" ||
        !store.getPlace(b.place) ||
        !Array.isArray(b.lists) ||
        b.lists.length > 40
      )
        return fail(400, "Invalid place or lists");
      const lists = [
        ...new Set(b.lists.map((x) => clean(x, 60)).filter(Boolean)),
      ];
      const shared = Number(b.shared === true && lists.includes("Favorites"));
      const note = typeof b.note === "string" ? b.note.slice(0, 500) : "";
      if (!lists.length && !note)
        run("DELETE FROM saves WHERE owner=? AND place=?", me, b.place);
      else
        run(
          "INSERT INTO saves VALUES(?,?,?,?,?,?) ON CONFLICT(owner,place) DO UPDATE SET lists=excluded.lists,note=excluded.note,shared=excluded.shared,updated=CASE WHEN saves.shared=excluded.shared THEN saves.updated ELSE excluded.updated END",
          me,
          b.place,
          JSON.stringify(lists),
          note,
          shared,
          now,
        );
      return ok();
    }
    if (!h || h === me || !one("SELECT handle FROM members WHERE handle=?", h))
      return fail(400, "Invalid member");
    if (action === "block") {
      run(
        "DELETE FROM edges WHERE owner=? AND target=? AND kind<>?",
        h,
        me,
        "block",
      );
      run("INSERT OR REPLACE INTO edges VALUES(?,?,'block')", me, h);
    } else if (action === "unblock")
      run(
        "DELETE FROM edges WHERE owner=? AND target=? AND kind='block'",
        me,
        h,
      );
    else if (blocked(me, h)) return fail(403, "Unavailable");
    else if (action === "follow") {
      const pending = !!profile(h).private;
      run(
        "INSERT OR IGNORE INTO edges VALUES(?,?,?)",
        me,
        h,
        pending ? "pending" : "follow",
      );
      notifyApi.emit({
        owner: h,
        kind: pending ? "follow-request" : "follow",
        actor: me,
        targetType: "account",
        target: me,
        groupKey: (pending ? "follow-request:" : "follow:") + me,
        title: pending
          ? `@${me} requested to follow you`
          : `@${me} started following you`,
        href: "profile:" + me,
        now,
      });
    } else if (action === "unfollow")
      run("DELETE FROM edges WHERE owner=? AND target=?", me, h);
    else if (action === "accept") {
      run(
        "UPDATE edges SET kind='follow' WHERE owner=? AND target=? AND kind='pending'",
        h,
        me,
      );
      notifyApi.emit({
        owner: h,
        kind: "follow-approved",
        actor: me,
        targetType: "account",
        target: me,
        groupKey: "follow-approved:" + me,
        title: `@${me} approved your follow request`,
        href: "profile:" + me,
        now,
      });
    } else if (action === "remove")
      run("DELETE FROM edges WHERE owner=? AND target=?", h, me);
    else if (action === "report" && clean(b.reason, 500))
      run(
        `INSERT INTO flags(owner,target,reason,created,status,category)
         VALUES(?,?,?,?,'pending','other')
         ON CONFLICT(owner,target) DO UPDATE SET
           reason=excluded.reason, created=excluded.created, status='pending'`,
        me,
        h,
        clean(b.reason, 500),
        now,
      );
    else return fail(400, "Invalid action");
    return ok();
  };
}

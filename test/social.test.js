import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { FreshnessStore } from "../src/store.js";
import { createAppServer } from "../src/server.js";
test("social account boundaries", async (t) => {
  const store = new FreshnessStore();
  let now = Date.now();
  const server = createAppServer({ store, nowFn: () => new Date(now) });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    store.close();
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const password = randomBytes(20).toString("hex");
  const client = () => {
    let cookie = "";
    return async (path, body, status = 200, source = origin) => {
      const r = await fetch(origin + "/api/social/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          cookie,
          origin: source,
          "X-ThirdPlace": "social",
          "Content-Type": Buffer.isBuffer(body)
            ? "image/png"
            : "application/json",
        },
        body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
      });
      assert.equal(r.status, status, path);
      if (r.headers.has("set-cookie")) {
        const set = r.headers.get("set-cookie");
        assert.match(set, /HttpOnly; SameSite=Strict/);
        cookie = set.split(";")[0];
      }
      return r.headers.get("content-type").includes("image")
        ? Buffer.from(await r.arrayBuffer())
        : r.json();
    };
  };
  const a = client(),
    b = client(),
    c = client(),
    x = { handle: "alice" },
    y = { handle: "bob" },
    credentials = { ...x, password };
  await a("register", { ...x, password: "short" }, 400);
  await a("register", credentials, 403, "https://example.org");
  await a("register", credentials);
  const record = store.db.prepare("SELECT password_hash FROM members").get();
  assert.match(record.password_hash, /^\$argon2id\$/);
  assert.ok(!record.password_hash.includes(password));
  await b("register", credentials, 409);
  await b("register", { ...y, password });
  await c("edit", { name: "bad" }, 401);
  await c("login", { ...x, password: password + "x" }, 401);
  await c("login", credentials);
  await a("edit", { name: "Alice", bio: "hidden", private: true });
  const place = store.listPlaces()[0].placeId;
  await client()("rate", { place }, 401);
  await a("preferences", { owner: "alice", tags: ["Cozy"] });
  assert.deepEqual((await a("me")).preferred, ["Cozy"]);
  assert.deepEqual((await b("me")).preferred, []);
  const review = {
    place,
    owner: "alice",
    tags: ["Social"],
    ratings: [3, 5, 4],
    spend: "free",
  };
  await b("rate", review, 409);
  await a("rate", review);
  assert.equal((await a("rating?place=" + place)).vote.social, 4);
  assert.equal((await b("rating?place=" + place)).vote, null);
  await a("event", {
    place,
    owner: "alice",
    title: "Quiz",
    kind: "Trivia",
    starts: now + 300000,
  });
  const eventId = (await a("me")).myEvents[0];
  await b("cancel-event", { owner: "bob", id: eventId }, 404);
  await a("cancel-event", { owner: "alice", id: eventId });
  await a("save", { owner: "bob", place, lists: [] }, 409);
  await a("save", {
    owner: "alice",
    place,
    lists: ["Favorites"],
    note: "secret",
    shared: true,
  });
  assert.equal((await a("me")).library[place].note, "secret");
  assert.deepEqual((await b("me")).library, {});
  await a("avatar", Buffer.from("bad"), 400);
  await a(
    "avatar",
    await sharp({
      create: { width: 16, height: 16, channels: 3, background: "red" },
    })
      .png()
      .toBuffer(),
  );
  await b("follow", x);
  assert.equal((await b("profile?user=alice")).bio, undefined);
  await b("avatar?user=alice", undefined, 404);
  assert.equal((await b("feed")).items.length, 0);
  await a("accept", y);
  assert.equal((await b("profile?user=alice")).bio, "hidden");
  assert.equal(
    (await sharp(await b("avatar?user=alice")).metadata()).format,
    "webp",
  );
  const feed = await b("feed");
  assert.equal(feed.items.length, 1);
  assert.ok(!JSON.stringify(feed).includes("secret"));
  await b("report", { ...x, reason: "spam" });
  await a("block", y);
  await b("profile?user=alice", undefined, 404);
  await b("follow", x, 403);
  assert.equal((await b("feed")).items.length, 0);
  await a("unblock", y);
  await a("edit", { private: false });
  await b("follow", x);
  assert.equal((await b("feed")).items.length, 1);
  await b("unfollow", x);
  assert.equal((await b("feed")).items.length, 0);
  await a("password", { current: password, password: password + "2" });
  assert.equal((await c("me")).user, null);
  await a("logout", {});
  assert.equal((await a("me")).user, null);
  now += 8 * 86400000;
  assert.equal((await b("me")).user, null);
  for (let i = 0; i < 8; i++)
    await c("login", { handle: "test", password: "short" }, 400);
  await c("login", { handle: "test", password: "short" }, 429);
});

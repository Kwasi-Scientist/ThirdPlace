import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import sharp from "sharp";
import { FreshnessStore } from "../src/store.js";
import { createAppServer } from "../src/server.js";
async function fixture(t) {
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

  const alice = client(),
    bob = client(),
    guest = client();
  await alice("register", { handle: "alice", password });
  await bob("register", { handle: "bob", password });
  const place = store.listPlaces()[0].placeId;
  return { alice, bob, guest, place, now, store };
}
test("photos and posts respect approval, revocation, blocking and logout", async (t) => {
  const { alice, bob, guest, place } = await fixture(t);
  const photo = (
    await sharp({
      create: { width: 1900, height: 950, channels: 3, background: "red" },
    })
      .withMetadata()
      .jpeg()
      .toBuffer()
  ).toString("base64");
  const data = { owner: "alice", place, body: "Sunny tables", photo };
  await guest("post", data, 401);
  await guest("posts", undefined, 401);
  await bob("post", data, 409);
  await alice("post", data, 403, "https://example.org");
  const { id } = await alice("post", data, 201);
  const image = "post-photo?id=" + id;
  await guest(image, undefined, 401);
  await bob("follow", { handle: "alice" });
  for (const path of [
    "posts",
    "posts?place=" + place,
    "posts?owner=alice",
    "posts?id=" + id,
  ])
    assert.deepEqual((await bob(path)).items, []);
  await bob(image, undefined, 404);
  await bob("reply", { owner: "bob", id, body: "test" }, 404);
  await bob("like", { owner: "bob", id, liked: true }, 404);
  await alice("accept", { handle: "bob" });
  const feed = await bob("posts");
  assert.equal(feed.items[0].body, data.body);
  assert.equal(feed.items[0].photo, 1);
  const meta = await sharp(await bob(image)).metadata();
  assert.equal(meta.width, 1600);
  assert.equal(meta.height, 800);
  assert.equal(meta.format, "webp");
  assert.equal(meta.exif, undefined);
  await alice("remove", { handle: "bob" });
  await bob(image, undefined, 404);
  await alice("edit", { private: false });
  assert.equal((await bob("posts?place=" + place)).items.length, 1);
  assert.equal((await bob("posts")).items.length, 0);
  await bob("like", { owner: "bob", id, liked: true });
  await bob("block", { handle: "alice" });
  await bob(image, undefined, 404);
  assert.equal((await alice("notifications")).unread, 0);
  assert.equal((await alice("posts")).items[0].likes, 0);
  await alice("logout", {});
  await alice(image, undefined, 401);
});
test("likes, replies, read receipts, deletion and cascading cleanup", async (t) => {
  const { alice, bob, place, now, store } = await fixture(t);
  await alice("edit", { private: false });
  const { id } = await alice(
    "post",
    { owner: "alice", body: "Great spot", place },
    201,
  );
  const like = { owner: "bob", id, liked: true };
  await bob("like", like);
  await bob("like", like);
  assert.equal((await alice("notifications")).unread, 1);
  await bob("like", { ...like, liked: false });
  assert.equal((await alice("notifications")).items.length, 0);
  await bob("like", like);
  const reply = await bob("reply", { owner: "bob", id, body: "When?" }, 201);
  await alice("reply", { owner: "alice", id, body: "Monday" }, 201);
  const post = (await bob("posts?id=" + id)).items[0];
  assert.equal(post.likes, 1);
  assert.equal(post.liked, true);
  assert.deepEqual(
    post.replies.map((r) => r.body),
    ["When?", "Monday"],
  );
  assert.equal((await alice("notifications")).unread, 2);
  assert.equal((await bob("notifications")).unread, 0);
  await bob("seen", { owner: "alice", through: now }, 409);
  await alice("seen", { owner: "alice", id: id + 1, through: now });
  assert.equal((await alice("notifications")).unread, 2);
  await alice("seen", { owner: "alice", through: now });
  assert.equal((await alice("notifications")).unread, 0);
  await alice("delete-reply", { owner: "alice", id: reply.id }, 404);
  await bob("delete-reply", { owner: "bob", id: reply.id });
  assert.equal((await alice("notifications")).items.length, 1);
  await bob("delete-post", { owner: "bob", id }, 404);
  await alice("delete-post", { owner: "alice", id });
  assert.equal((await alice("notifications")).items.length, 0);
  assert.equal((await alice("posts")).items.length, 0);
  for (const table of ["replies", "reactions"])
    assert.equal(
      store.db.prepare("SELECT count(*) n FROM " + table).get().n,
      0,
    );
});
test("validation, photo-only posts, pagination and throttling", async (t) => {
  const { alice, place } = await fixture(t);
  const data = { place, owner: "alice", body: "test" };
  for (const invalid of [
    { body: " " },
    { body: "a".repeat(1501) },
    { place: "not-a-place" },
    { photo: "not an image" },
  ])
    await alice("post", { ...data, ...invalid }, 400);
  const photo = (
    await sharp({
      create: { width: 50, height: 50, channels: 3, background: "blue" },
    })
      .png()
      .toBuffer()
  ).toString("base64");
  const { id } = await alice("post", { place, owner: "alice", photo }, 201);
  await alice("reply", { owner: "alice", id, body: " " }, 400);
  await alice("reply", { owner: "alice", id, body: "x".repeat(601) }, 400);
  for (let i = 0; i < 15; i++) await alice("post", data, 201);
  await alice("post", data, 429);
  const page = await alice("posts");
  assert.equal(page.items.length, 15);
  assert.ok(page.more);
  const next = await alice("posts?before=" + page.items.at(-1).id);
  assert.equal(next.items.length, 1);
  assert.equal(next.items[0].id, id);
  await alice("delete-post", { owner: "alice", id });
  await alice("post-photo?id=" + id, undefined, 404);
});

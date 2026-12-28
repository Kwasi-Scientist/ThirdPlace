import test from "node:test";
import assert from "node:assert/strict";
import { FreshnessStore } from "../src/store.js";
import { createAppServer } from "../src/server.js";
import { appliedMigrations, migrate } from "../src/migrate.js";
import { grantRole } from "../src/moderation.js";
import { jobs } from "../src/jobs.js";
import { community } from "../src/community.js";
import { social } from "../src/social.js";

async function fixture(t) {
  const store = new FreshnessStore();
  const server = createAppServer({ store, seedOnEmpty: true });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.close();
    store.close();
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  const password = "phase-three-passphrase";
  const client = () => {
    let cookie = "";
    return async (path, body, status = 200) => {
      const r = await fetch(origin + "/api/social/" + path, {
        method: body ? "POST" : "GET",
        headers: {
          cookie,
          origin,
          "X-ThirdPlace": "social",
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (r.headers.has("set-cookie"))
        cookie = r.headers.get("set-cookie").split(";")[0];
      const data = r.headers.get("content-type")?.includes("json")
        ? await r.json()
        : Buffer.from(await r.arrayBuffer());
      assert.equal(r.status, status, path + " " + JSON.stringify(data));
      return data;
    };
  };
  return { store, origin, password, client };
}

test("phase 3C migration is additive", () => {
  const store = new FreshnessStore();
  store.db.exec(
    "CREATE TABLE members(handle TEXT PRIMARY KEY, password_hash TEXT NOT NULL, name TEXT,bio TEXT DEFAULT '',city TEXT DEFAULT '',private INTEGER DEFAULT 1,avatar BLOB)",
  );
  store.db.exec(
    "CREATE TABLE posts(id INTEGER PRIMARY KEY, owner TEXT, place TEXT, body TEXT, created INTEGER, photo BLOB)",
  );
  store.db.exec(
    "CREATE TABLE replies(id INTEGER PRIMARY KEY, post INTEGER, actor TEXT, body TEXT, created INTEGER, seen INTEGER DEFAULT 0)",
  );
  store.db.exec(
    "CREATE TABLE reactions(post INTEGER, actor TEXT, created INTEGER, seen INTEGER DEFAULT 0, PRIMARY KEY(post,actor))",
  );
  const applied = appliedMigrations(store.db);
  assert.equal(applied.at(-1).name, "phase3c_trust");
  const tables = store.db
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all()
    .map((row) => row.name);
  for (const name of [
    "notifications",
    "notification_prefs",
    "moderation_log",
    "account_actions",
    "job_runs",
    "import_runs",
    "place_reviews",
  ])
    assert.ok(tables.includes(name), name);
  migrate(store.db);
  assert.equal(appliedMigrations(store.db).length, 3);
  store.close();
});

test("users cannot self-grant roles and moderators can hide content", async (t) => {
  const { store, password, client } = await fixture(t);
  const alice = client(),
    bob = client();
  await alice("register", { handle: "alice", password });
  await bob("register", { handle: "bob", password });
  await alice("moderation", undefined, 403);
  await alice("moderation-act", { action: "hide-post", id: 1 }, 403);
  grantRole(store.db, "alice", "moderator");
  const place = store.listPlaces()[0].placeId;
  await bob("edit", { private: false });
  const { id } = await bob("post", { owner: "bob", body: "Hello", place }, 201);
  await bob("report-content", {
    type: "post",
    target: String(id),
    category: "spam",
    reason: "Ads",
  });
  const queue = await alice("moderation");
  assert.ok(queue.reports.some((row) => row.target === String(id)));
  await alice("moderation-act", { action: "hide-post", id });
  assert.equal((await bob("posts?id=" + id)).items.length, 0);
  await alice("moderation-act", { action: "restore-post", id });
  assert.equal((await bob("posts?id=" + id)).items.length, 1);
  await alice("moderation-act", {
    action: "suspend",
    handle: "bob",
    reason: "Spam",
  });
  await bob("login", { handle: "bob", password }, 403);
});

test("notifications dedupe follows and honor blocks, prefs, and dismiss", async (t) => {
  const { password, client } = await fixture(t);
  const alice = client(),
    bob = client();
  await alice("register", { handle: "alice", password });
  await bob("register", { handle: "bob", password });
  await alice("edit", { private: false });
  await bob("follow", { handle: "alice" });
  await bob("follow", { handle: "alice" });
  const inbox = await alice("notifications");
  assert.equal(inbox.items.filter((item) => item.kind === "follow").length, 1);
  assert.equal(inbox.delivery.email.enabled, false);
  assert.equal(inbox.delivery.push.enabled, false);
  const follow = inbox.items.find((item) => item.kind === "follow");
  await alice("dismiss-notification", { storedId: follow.storedId });
  assert.equal(
    (await alice("notifications")).items.filter((item) => item.kind === "follow")
      .length,
    0,
  );
  await alice("notification-prefs", { follows: false });
  await bob("unfollow", { handle: "alice" });
  await bob("follow", { handle: "alice" });
  assert.equal(
    (await alice("notifications")).items.filter((item) => item.kind === "follow")
      .length,
    0,
  );
  await alice("block", { handle: "bob" });
  await alice("notification-prefs", { follows: true, likes: true });
});

test("account export and deletion require the signed-in owner", async (t) => {
  const { password, client } = await fixture(t);
  const alice = client();
  await alice("register", { handle: "alice", password });
  const exported = await alice("export");
  assert.equal(exported.profile.handle, "alice");
  assert.equal(exported.profile.password_hash, undefined);
  await alice("delete-account", { password: "wrong-passphrase-value" }, 401);
  await alice("delete-account", { password });
  await alice("login", { handle: "alice", password }, 403);
});

test("scheduled imports stay idempotent and skip closures on incomplete snapshots", () => {
  const store = new FreshnessStore();
  community(store);
  social(store);
  migrate(store.db);
  const api = jobs(store);
  const now = Date.now();
  const records = [
    {
      sourceType: "osm",
      sourceId: "node/1",
      name: "Library One",
      category: "library",
      lat: 40.67,
      lon: -73.97,
      region: "brooklyn",
      attributes: { hours: "09:00-17:00" },
    },
    {
      sourceType: "osm",
      sourceId: "node/2",
      name: "Cafe Two",
      category: "cafe",
      lat: 40.68,
      lon: -73.96,
      region: "brooklyn",
      attributes: {},
    },
  ];
  const first = api.applyFixtureSnapshot({
    records,
    sourceType: "osm",
    region: "brooklyn",
    now,
    complete: true,
  });
  assert.equal(first.created, 2);
  const ids = store.listPlaces().map((place) => place.placeId);
  const second = api.applyFixtureSnapshot({
    records,
    sourceType: "osm",
    region: "brooklyn",
    now: now + 1000,
    complete: true,
  });
  assert.equal(second.created, 0);
  assert.deepEqual(
    store.listPlaces().map((place) => place.placeId).sort(),
    ids.sort(),
  );
  const incomplete = api.applyFixtureSnapshot({
    records: records.slice(0, 1),
    sourceType: "osm",
    region: "brooklyn",
    now: now + 2000,
    complete: false,
  });
  assert.equal(incomplete.complete, false);
  assert.equal(
    store.listPlaces().every((place) => place.status !== "closed"),
    true,
  );
  assert.equal(
    store.getPlaceBySourceRef("osm", "node/2").status === "closed",
    false,
  );
  store.close();
});

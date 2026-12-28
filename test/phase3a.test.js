import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { FreshnessStore } from "../src/store.js";
import { createAppServer } from "../src/server.js";
import { migrate, appliedMigrations } from "../src/migrate.js";
import { diminishing, trustBonus } from "../src/reputation-config.js";
import { reputation } from "../src/reputation.js";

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
      if (r.headers.has("set-cookie")) cookie = r.headers.get("set-cookie").split(";")[0];
      const data = r.headers.get("content-type")?.includes("json")
        ? await r.json()
        : Buffer.from(await r.arrayBuffer());
      assert.equal(r.status, status, path + " " + JSON.stringify(data));
      return data;
    };
  };
  return { store, origin, password, client };
}

test("migrations are versioned and additive", () => {
  const store = new FreshnessStore();
  store.db.exec(
    "CREATE TABLE members(handle TEXT PRIMARY KEY, password_hash TEXT NOT NULL, name TEXT,bio TEXT DEFAULT '',city TEXT DEFAULT '',private INTEGER DEFAULT 1,avatar BLOB)",
  );
  store.db.exec(
    "CREATE TABLE posts(id INTEGER PRIMARY KEY, owner TEXT, place TEXT, body TEXT, created INTEGER, photo BLOB)",
  );
  migrate(store.db);
  const applied = appliedMigrations(store.db);
  assert.equal(applied[0].name, "phase3a_social");
  const columns = store.db.prepare("PRAGMA table_info(members)").all().map((c) => c.name);
  assert.ok(columns.includes("role"));
  assert.ok(columns.includes("visibility"));
  migrate(store.db);
  assert.equal(appliedMigrations(store.db).length, 3);
  assert.equal(appliedMigrations(store.db)[1].name, "phase3b_community");
  assert.equal(appliedMigrations(store.db)[2].name, "phase3c_trust");
  store.close();
});

test("for you, following and nearby feeds paginate without leaking private posts", async (t) => {
  const { store, password, client } = await fixture(t);
  const alice = client(),
    bob = client(),
    cara = client();
  await alice("register", { handle: "alice", password });
  await bob("register", { handle: "bob", password });
  await cara("register", { handle: "cara", password });
  const place = store.listPlaces()[0].placeId;
  await alice("edit", { name: "Alice", private: true });
  await bob("edit", { name: "Bob", private: false });
  const secret = await alice("post", { owner: "alice", place, body: "secret table" }, 201);
  await bob("post", { owner: "bob", place, body: "public window seat" }, 201);
  const guestFeed = await cara("home?mode=foryou");
  assert.equal(
    guestFeed.cards.some((card) => card.body === "secret table"),
    false,
  );
  assert.equal(
    guestFeed.cards.some((card) => card.body === "public window seat"),
    true,
  );
  const followingEmpty = await cara("home?mode=following");
  assert.equal(
    followingEmpty.cards.some((card) => card.kind === "post"),
    false,
  );
  await cara("follow", { handle: "bob" });
  const following = await cara("home?mode=following");
  assert.equal(following.cards.some((card) => card.body === "public window seat"), true);
  const nearby = await cara("home?mode=nearby&region=brooklyn");
  assert.ok(nearby.cards.length >= 1);
  await cara("home?mode=foryou&before=1");
  await cara("posts?id=" + secret.id, undefined, 200);
  assert.deepEqual((await cara("posts?id=" + secret.id)).items, []);
});

test("nearby feed uses coordinates or a region and does not mix distant places", async (t) => {
  const { store, password, client } = await fixture(t);
  const cara = client();
  await cara("register", { handle: "cara", password });
  const unbounded = await cara("home?mode=nearby");
  assert.equal(unbounded.needsLocation, true);
  assert.deepEqual(unbounded.cards, []);
  const brooklyn = store.listPlaces({ region: "brooklyn" })[0];
  const nearby = await cara(
    `home?mode=nearby&lat=${brooklyn.lat}&lon=${brooklyn.lon}`,
  );
  assert.equal(nearby.needsLocation, undefined);
  assert.ok(nearby.cards.length >= 1);
  assert.equal(
    nearby.cards.every((card) => {
      const place = store.getPlace(card.place);
      return place?.region === "brooklyn";
    }),
    true,
  );
  assert.equal(
    nearby.cards.some((card) => /away$/.test(card.neighborhood || "")),
    true,
  );
  const westchester = await cara("home?mode=nearby&region=westchester");
  assert.ok(westchester.cards.length >= 1);
  assert.equal(
    westchester.cards.every((card) => store.getPlace(card.place)?.region === "westchester"),
    true,
  );
  assert.equal(
    westchester.cards.every((card) => card.reason === "In this area" || card.kind === "post"),
    true,
  );
});

test("profiles hide private fields and never publish visit history", async (t) => {
  const { store, password, client } = await fixture(t);
  const alice = client(),
    bob = client();
  await alice("register", { handle: "alice", password });
  await bob("register", { handle: "bob", password });
  await alice("edit", {
    name: "Alice",
    bio: "Hidden bio",
    city: "Brooklyn",
    private: false,
    activities: ["Reading"],
    neighborhoods: ["Fort Greene"],
    visibility: { bio: false, city: true, activities: true, neighborhoods: false, featured: true, badges: true, photos: true, stats: false },
  });
  const place = store.listPlaces()[0].placeId;
  await alice("checkin", { owner: "alice", place, note: "window seat", rating: 5 }, 201);
  const seen = await bob("profile?user=alice");
  assert.equal(seen.bio, "");
  assert.equal(seen.city, "Brooklyn");
  const ownProfile = await alice("profile?user=alice");
  assert.equal(ownProfile.bio, "Hidden bio");
  assert.deepEqual(seen.neighborhoods, []);
  assert.equal(seen.stats.score, undefined);
  assert.equal(JSON.stringify(seen).includes("window seat"), false);
  const visits = await bob("visits");
  assert.equal(visits.items.length, 0);
  const own = await alice("visits");
  assert.equal(own.items[0].note, "window seat");
  assert.equal(own.items[0].shared, 0);
});

test("check-ins stay private and reject other accounts", async (t) => {
  const { store, password, client } = await fixture(t);
  const alice = client(),
    bob = client();
  await alice("register", { handle: "alice", password });
  await bob("register", { handle: "bob", password });
  const place = store.listPlaces()[0].placeId;
  const created = await alice(
    "checkin",
    {
      owner: "alice",
      place,
      note: "quiet corner",
      answers: { crowd: "Empty", atmosphere: "Quiet", seating: "Plenty", fit: "Great fit" },
    },
    201,
  );
  await bob("checkin-photo?id=" + created.id, undefined, 404);
  await bob("share-checkin", { owner: "alice", id: created.id, shared: true }, 409);
  const own = await alice("visits");
  assert.equal(own.items[0].answers.crowd, "Empty");
  assert.equal(own.places[0].visits, 1);
});

test("reputation awards badges and stays separate from popularity", async (t) => {
  const { store, password, client } = await fixture(t);
  const alice = client();
  await alice("register", { handle: "alice", password });
  migrate(store.db);
  const api = reputation(store.db);
  const first = api.record("alice", "rating", "place-a", Date.now());
  const again = api.record("alice", "rating", "place-a", Date.now());
  assert.equal(first, again);
  assert.ok(diminishing(8, 3) < 8);
  assert.ok(trustBonus(10_000) <= 0.04);
  api.record("alice", "checkin", "one", Date.now());
  const me = await alice("me");
  assert.ok(me.user.badges.some((b) => b.badge === "Early Adopter"));
  assert.equal(me.user.stats.followers, 0);
});

test("serve refuses to open the original discovery catalog", () => {
  const result = spawnSync(
    process.execPath,
    ["src/cli.js", "serve", "--port", "3999", "--db", "data/discovery.db"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Refusing to serve data\/discovery\.db/);
});

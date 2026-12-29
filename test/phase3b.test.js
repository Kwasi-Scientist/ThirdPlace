import test from "node:test";
import assert from "node:assert/strict";
import { FreshnessStore } from "../src/store.js";
import { createAppServer } from "../src/server.js";
import { appliedMigrations } from "../src/migrate.js";
import { ingestExternalEvents, listEventSources } from "../src/event-sources.js";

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

test("phase 3B migration is additive", () => {
  const store = new FreshnessStore();
  store.db.exec(
    "CREATE TABLE members(handle TEXT PRIMARY KEY, password_hash TEXT NOT NULL, name TEXT,bio TEXT DEFAULT '',city TEXT DEFAULT '',private INTEGER DEFAULT 1,avatar BLOB)",
  );
  store.db.exec(
    "CREATE TABLE posts(id INTEGER PRIMARY KEY, owner TEXT, place TEXT, body TEXT, created INTEGER, photo BLOB)",
  );
  const applied = appliedMigrations(store.db);
  assert.equal(applied.at(-1).name, "phase3c_trust");
  assert.equal(applied[1].name, "phase3b_community");
  store.close();
});

test("collections enforce visibility, collaborators, notes and revoked links", async (t) => {
  const { store, password, client } = await fixture(t);
  const alice = client(),
    bob = client(),
    cara = client();
  await alice("register", { handle: "alice", password });
  await bob("register", { handle: "bob", password });
  await cara("register", { handle: "cara", password });
  const place = store.listPlaces()[0].placeId;
  const created = await alice("collection-create", {
    title: "Quiet cafes",
    description: "For reading",
    visibility: "unlisted",
  }, 201);
  await alice("collection-place", { id: created.id, place, note: "Window seat" });
  await bob("collection?id=" + created.id, undefined, 404);
  const shared = await bob("collection?share=" + created.shareToken);
  assert.equal(shared.title, "Quiet cafes");
  await alice("collection-invite", {
    id: created.id,
    handle: "cara",
    role: "editor",
  });
  await cara("collection-respond", { id: created.id, accept: true });
  await cara("collection-place", {
    id: created.id,
    place: store.listPlaces()[1].placeId,
  });
  await bob("collection-place", { id: created.id, place }, 404);
  await cara("collection-note", {
    id: created.id,
    place,
    note: "Bring a book",
  });
  const caraView = await cara("collection?id=" + created.id);
  assert.equal(
    caraView.places.find((row) => row.place === place).personalNote,
    "Bring a book",
  );
  await alice("collection-share", { id: created.id, revoke: true });
  await bob("collection?share=" + created.shareToken, undefined, 404);
  const pub = await alice("collection-create", {
    title: "Public list",
    visibility: "public",
  }, 201);
  await bob("collection-follow", { id: pub.id, on: true });
  await bob("collection-save", { id: pub.id, on: true });
  const listed = await bob("collections");
  assert.equal(listed.followed.some((row) => row.id === pub.id), true);
  assert.equal(listed.saved.some((row) => row.id === pub.id), true);
});

test("events support RSVP, capacity, privacy, cancel and discovery filters", async (t) => {
  const { store, password, client } = await fixture(t);
  const alice = client(),
    bob = client();
  await alice("register", { handle: "alice", password });
  await bob("register", { handle: "bob", password });
  const place = store.listPlaces({ region: "brooklyn" })[0];
  const starts = Date.now() + 3600000;
  await alice("event", {
    owner: "alice",
    place: place.placeId,
    title: "Sunday reading",
    kind: "Book club",
    starts,
    cost: "free",
    capacity: 1,
    attendeeVisibility: "counts",
  });
  const listed = await bob("events?region=brooklyn&kind=Book club&cost=free");
  const event = listed.items.find((row) => row.title === "Sunday reading");
  assert.ok(event);
  await bob("event-rsvp", { id: event.id, status: "going", remind: true });
  await alice("event-rsvp", { id: event.id, status: "going" }, 409);
  const detail = await bob("event?id=" + event.id);
  assert.equal(detail.counts.going, 1);
  assert.deepEqual(detail.attendees, []);
  const mine = await bob("my-events");
  assert.equal(mine.going.some((row) => row.id === event.id), true);
  await alice("cancel-event", { owner: "alice", id: event.id });
  const after = await bob("events?kind=Book club");
  assert.equal(
    after.items.find((row) => row.id === event.id),
    undefined,
  );
  const canceled = await bob("event?id=" + event.id);
  assert.equal(canceled.canceled, true);
});

test("place pages expose galleries, similar places and photo reports", async (t) => {
  const { store, origin, password, client } = await fixture(t);
  const alice = client();
  await alice("register", { handle: "alice", password });
  const place = store.listPlaces()[0];
  const page = await alice("place-page?id=" + place.placeId);
  assert.ok(Array.isArray(page.similar));
  assert.ok(page.sources);
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ).toString("base64");
  const created = await alice(
    "place-photo",
    {
      place: place.placeId,
      photo: png,
      category: "seating",
      caption: "Quiet corner",
      attribution: "alice",
    },
    201,
  );
  const photo = await fetch(
    origin + "/api/social/place-photo?id=" + created.id,
  );
  assert.equal(photo.status, 200);
  await alice("report-content", {
    type: "photo",
    target: String(created.id),
    category: "inaccurate",
    reason: "Wrong place",
  });
  const hidden = await fetch(
    origin + "/api/social/place-photo?id=" + created.id,
  );
  assert.equal(hidden.status, 404);
});

test("similar nearby places rank the same category first, then distance", async (t) => {
  const { store, client } = await fixture(t);
  const add = (placeId, category, offset) =>
    store.upsertPlace({
      placeId,
      name: placeId,
      category,
      lat: 41.2 + offset,
      lon: -73.8,
      region: "westchester-test",
    });
  add("origin", "library", 0);
  add("near-cafe", "cafe", 0.001);
  add("mid-park", "park", 0.002);
  add("far-library", "library", 0.01);
  add("mid-library", "library", 0.005);
  add("outside-library", "library", 0.1);
  const { similar } = await client()("place-page?id=origin");
  assert.deepEqual(
    similar.map((row) => row.place),
    ["mid-library", "far-library", "near-cafe", "mid-park"],
  );
  assert.deepEqual(Object.keys(similar[0]).sort(), ["category", "meters", "name", "place"]);
});

test("external event sources stay disconnected until licensing is confirmed", async () => {
  assert.equal(listEventSources()[0].id, "thirdplace-hosts");
  const result = await ingestExternalEvents();
  assert.equal(result.imported, 0);
});

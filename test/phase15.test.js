import test from "node:test";
import assert from "node:assert/strict";
import { community, schedule } from "../src/community.js";
import { FreshnessStore } from "../src/store.js";
test("NY overnight and unknown hours", () => {
  const now = new Date("2026-06-02T05:30:00Z");
  assert.equal(schedule("Mo 19:00-02:00", now), "Closing soon");
  assert.equal(schedule("24/7", now), "Open now");
  assert.equal(schedule("Tu 10:00-18:00", now), "Closed now");
  assert.equal(schedule(undefined, now), "Hours unknown");
});
test("viewport and live feedback isolation, expiry and throttling", () => {
  const s = new FreshnessStore(),
    { submit, decorate } = community(s),
    now = new Date();
  const p = s.upsertPlace({
    name: "Test",
    category: "library",
    region: "queens",
    lat: 40.73,
    lon: -73.85,
  });
  assert.equal(s.queryPlacesWithClaims({ bbox: [-74, 40, -73, 41] }).length, 1);
  assert.equal(s.queryPlacesWithClaims({ bbox: [-74, 41, -73, 42] }).length, 0);
  const b = {
    placeId: p.placeId,
    type: "live",
    kind: "crowd",
    value: "Packed",
  };
  assert.equal(submit(b, "a", now)[0], 201);
  assert.equal(submit(b, "a", now)[0], 429);
  submit(b, "b", now);
  const [place] = s.queryPlacesWithClaims();
  assert.equal(decorate(place, now).live[0].n, 2);
  assert.equal(decorate(place, new Date(+now + 2700000)).live.length, 0);
  assert.equal(place.claims.length, 0);
  assert.equal(submit({ ...b, value: "bad" }, "a", now)[0], 400);
  assert.equal(
    submit({ type: "closure", placeId: p.placeId }, "a", now)[0],
    201,
  );
  assert.equal(s.getPlace(p.placeId).status, "active");
  s.close();
});
import { moderate } from "../src/moderate.js";
import { existsSync } from "node:fs";
test(
  "moderation and duplicate screening",
  { skip: !existsSync("data/counties-stage.json") },
  () => {
    const s = new FreshnessStore(),
      { submit } = community(s);
    const b = {
      type: "place",
      name: "Example Cafe",
      category: "cafe",
      lat: 40.75,
      lon: -73.99,
      address: "123 Test St",
    };
    assert.equal(submit(b, "a", new Date())[0], 201);
    assert.equal(submit(b, "b", new Date())[0], 409);
    assert.equal(s.listPlaces().length, 0);
    moderate(s, 1, "published");
    assert.equal(s.listPlaces()[0].region, "manhattan");
    assert.equal(submit(b, "c", new Date())[0], 409);
    assert.throws(() => moderate(s, 1, "published"));
    s.close();
  },
);

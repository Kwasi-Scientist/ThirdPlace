import test from "node:test";
import assert from "node:assert/strict";
import {
  activities,
  groups,
  matches,
  traits,
  preferenceScore,
  extraTypes,
} from "../public/discovery.js";
import { hangout } from "../public/app.js";
import { FreshnessStore } from "../src/store.js";
import { community } from "../src/community.js";
import { discovery } from "../src/atmosphere.js";
const cafe = {
  category: "cafe",
  profile: { fee: "no" },
  attributes: {},
  live: [],
};
test("entry fee alone cannot establish no-spend access", () => {
  assert.equal(matches(cafe, { free: true }), false);
  assert.ok(
    matches(
      { ...cafe, profile: { publicAccess: "Public library" } },
      { free: true },
    ),
  );
  assert.ok(matches({ ...cafe, atmosphere: { free: true } }, { free: true }));
  assert.equal(
    matches(
      { ...cafe, atmosphere: { free: true, paid: true } },
      { free: true },
    ),
    false,
  );
});
test("all activities, group choices and new place types participate in discovery", () => {
  for (const [activity, types] of Object.entries(activities))
    assert.ok(matches({ ...cafe, category: types[0] }, { activity }));
  for (const [group, types] of Object.entries(groups))
    assert.ok(matches({ ...cafe, category: types[0] }, { group }));
  for (const category of Object.keys(extraTypes))
    assert.ok(hangout({ ...cafe, category }));
  assert.ok(!matches(cafe, { activity: "Picnics" }));
  assert.ok(!matches(cafe, { group: "Large gathering" }));
  assert.ok(!matches(cafe, { event: "any" }));
});
test("visitor tags replace inferred suggestions and preferences favor related venues", () => {
  const place = { ...cafe, atmosphere: { tags: ["Scenic"] } };
  assert.ok(traits(place).reported);
  assert.ok(!matches(place, { tag: "Cozy" }));
  assert.ok(matches(place, { tag: "Scenic" }));
  assert.ok(
    preferenceScore(place, new Set(["cafe"]), ["Scenic"]) >
      preferenceScore(cafe, new Set(["cafe"]), ["Scenic"]),
  );
  assert.equal(preferenceScore(place, new Set(), []), 0);
});
test("one vote per member, multiple ratings, event validation and ownership", (t) => {
  const store = new FreshnessStore();
  t.after(() => store.close());
  const p = store.upsertPlace({
    name: "Test",
    lat: 40.7,
    lon: -73.96,
    category: "park",
  });
  const now = Date.now();
  const { submit } = discovery(store.db);
  const { decorate } = community(store);
  function view(time = now) {
    return decorate({ ...p, attributes: {} }, new Date(time));
  }
  const send = (action, b, owner = "a") =>
    submit(action, { place: p.placeId, owner, ...b }, owner, now)[0];
  const vote = { tags: ["Social"], ratings: [2, 4, 3], spend: "free" };
  assert.equal(send("rate", { ...vote, ratings: [0, 2, 3] }), 400);
  assert.equal(send("rate", { ...vote, tags: ["bad"] }), 400);
  assert.equal(send("rate", vote), 200);
  assert.equal(send("rate", { ...vote, ratings: [4, 4, 5] }), 200);
  assert.equal(send("rate", vote, "b"), 200);
  assert.equal(view().atmosphere.count, 2);
  assert.deepEqual(view().atmosphere.ratings, [3, 4, 4]);
  assert.equal(view(now + 181 * 86400000).atmosphere, undefined);
  const event = { kind: "Trivia", title: "Friday quiz", starts: now + 10000 };
  assert.equal(send("event", { ...event, starts: now - 1 }), 400);
  assert.equal(send("event", event), 200);
  assert.equal(send("event", event), 409);
  assert.ok(matches(view(), { event: "Trivia" }));
  assert.equal(view(event.starts).events, undefined);
  const { id } = view().events[0];
  assert.equal(send("cancel-event", { id }, "b"), 404);
  assert.equal(send("cancel-event", { id }), 200);
  assert.equal(view().events, undefined);
});

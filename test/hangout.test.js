import test from "node:test";
import assert from "node:assert/strict";
import { hangout } from "../public/app.js";

const cafe = { category: "cafe", profile: {}, attributes: {}, live: [] };
const noise = value => ({ ...cafe, live: [{ kind: "noise", value }] });

test("hangouts include unchecked spots without assuming amenities", () => {
  assert.deepEqual(hangout(cafe).labels, []);
  assert.equal(hangout({ ...cafe, category: "coworking_space" }), null);
  assert.equal(hangout({ ...cafe, open: "Reported closed" }), null);
  assert.equal(hangout({ ...cafe, category: "library" }, "chat"), null);
});

test("outdoor matches require evidence and distinguish seating from entry fees", () => {
  assert.equal(hangout(cafe, "outdoors"), null);
  for (const category of ["park", "public_plaza"])
    assert.deepEqual(hangout({ ...cafe, category }, "outdoors").labels, ["Outdoors"]);
  const terrace = { ...cafe, profile: { outdoor: "yes", fee: "no" } };
  assert.deepEqual(hangout(terrace, "outdoors").labels, ["Outdoor seating", "No entry fee"]);
});

test("live sound and crowd affect suitability by activity", () => {
  const quiet = noise("Quiet"), chat = noise("Moderate");
  assert.ok(hangout(quiet, "quiet").fit > hangout(chat, "quiet").fit);
  assert.ok(hangout(chat, "chat").fit > hangout(quiet, "chat").fit);
  const packed = { ...cafe, live: [{ kind: "crowd", value: "Packed" }] };
  assert.ok(hangout(packed).fit < hangout(cafe).fit);
  assert.deepEqual(hangout({ ...quiet, attributes: { noise_level: { value: "loud" } } }).labels, ["Quiet now"]);
});

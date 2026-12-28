import { FreshnessStore } from "./store.js";
import { community } from "./community.js";
import { same } from "./enrich.js";
export function moderate(store, id, status) {
  const db = store.db;
  db.exec("BEGIN IMMEDIATE");
  try {
    const row = db
      .prepare("SELECT body FROM submissions WHERE id=? AND status='pending'")
      .get(id);
    if (!row || !["published", "duplicate", "rejected"].includes(status))
      throw Error("Invalid decision or submission");
    const b = JSON.parse(row.body);
    if (status === "published") {
      if (b.type === "place") {
        if (
          store
            .listPlaces({ region: b.region })
            .some((p) =>
              same({ ...p, attributes: {} }, { ...b, attributes: {} }),
            )
        )
          throw Error("Duplicate listing");
        const { placeId } = store.upsertPlace({
          name: b.name.trim(),
          category: b.category,
          region: b.region,
          lat: b.lat,
          lon: b.lon,
          status: "unverified",
          sourceType: "community",
          sourceId: String(id),
        });
        if (typeof b.address === "string" && b.address.trim())
          store.applySignal({
            placeId,
            attributeKey: "address",
            value: b.address.trim(),
            sourceType: "user_micro_verify",
          });
      } else if (b.type === "closure" || b.type === "duplicate") {
        db.prepare("UPDATE places SET status='closed' WHERE place_id=?").run(
          b.placeId,
        );
      } else
        throw Error(
          "Review correction manually before rejecting or marking duplicate",
        );
    }
    db.prepare("UPDATE submissions SET status=? WHERE id=?").run(status, id);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
if (import.meta.main) {
  const [, , file, id, status] = process.argv;
  const store = new FreshnessStore(file ?? "data/catalog.db");
  community(store);
  if (id) moderate(store, Number(id), status);
  console.table(
    store.db
      .prepare("SELECT id,body FROM submissions WHERE status='pending'")
      .all(),
  );
  store.close();
}

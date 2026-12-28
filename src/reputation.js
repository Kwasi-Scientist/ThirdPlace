import { REPUTATION, diminishing, trustBonus } from "./reputation-config.js";

export function reputation(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  let lastEarned = [];

  function scoreOf(owner) {
    return one("SELECT score FROM reputation_scores WHERE owner=?", owner)?.score ?? 0;
  }

  function record(owner, kind, target, now, basePoints) {
    if (!owner || (REPUTATION.weights[kind] == null && basePoints == null))
      return scoreOf(owner);
    const pointsBase = basePoints ?? REPUTATION.weights[kind] ?? 0;
    if (!pointsBase) return scoreOf(owner);
    const key = String(target ?? "");
    if (
      one(
        "SELECT 1 FROM reputation_events WHERE owner=? AND kind=? AND target=?",
        owner,
        kind,
        key,
      )
    )
      return scoreOf(owner);
    const dayAgo = now - 86_400_000;
    const earnedToday =
      one(
        "SELECT coalesce(sum(points),0) n FROM reputation_events WHERE owner=? AND created>?",
        owner,
        dayAgo,
      )?.n ?? 0;
    if (earnedToday >= REPUTATION.dailyCap) return scoreOf(owner);
    const prior =
      one(
        "SELECT count(*) n FROM reputation_events WHERE owner=? AND kind=? AND created>?",
        owner,
        kind,
        now - REPUTATION.windowMs,
      )?.n ?? 0;
    const points = Math.min(
      REPUTATION.dailyCap - earnedToday,
      diminishing(pointsBase, prior),
    );
    run(
      "INSERT OR IGNORE INTO reputation_events(owner,kind,target,points,created) VALUES(?,?,?,?,?)",
      owner,
      kind,
      key,
      points,
      now,
    );
    const score =
      one(
        "SELECT coalesce(sum(points),0) n FROM reputation_events WHERE owner=?",
        owner,
      )?.n ?? 0;
    run(
      "INSERT INTO reputation_scores(owner,score,updated) VALUES(?,?,?) ON CONFLICT(owner) DO UPDATE SET score=excluded.score, updated=excluded.updated",
      owner,
      score,
      now,
    );
    award(owner, now);
    return score;
  }

  function stats(owner) {
    const checkins = all(
      "SELECT c.place, p.category, p.region, json_extract(pr.data,'$.neighborhood') neighborhood FROM checkins c JOIN places p ON p.place_id=c.place LEFT JOIN profiles pr ON pr.place_id=p.place_id WHERE c.owner=?",
      owner,
    );
    const uniquePlaces = new Set(checkins.map((r) => r.place));
    const cafeVisits = checkins.filter((r) => r.category === "cafe").length;
    const posts = one("SELECT count(*) n FROM posts WHERE owner=?", owner)?.n ?? 0;
    const photos =
      one("SELECT count(*) n FROM posts WHERE owner=? AND photo IS NOT NULL", owner)
        ?.n ?? 0;
    const ratings =
      one("SELECT count(*) n FROM atmosphere WHERE owner=?", owner)?.n ?? 0;
    const confirmed =
      one(
        "SELECT count(*) n FROM reputation_events WHERE owner=? AND kind='verify_confirmed'",
        owner,
      )?.n ?? 0;
    const quietPlaces = [...uniquePlaces].filter((place) => {
      const n = one("SELECT count(*) n FROM posts WHERE place=?", place)?.n ?? 0;
      return n <= 1;
    }).length;
    return {
      checkins: checkins.length,
      places: uniquePlaces.size,
      cafeVisits,
      posts,
      photos,
      ratings,
      confirmed,
      quietPlaces,
      score: scoreOf(owner),
    };
  }

  function award(owner, now) {
    const s = stats(owner);
    const earned = [];
    const grant = (badge, ok) => {
      if (
        ok &&
        run(
          "INSERT OR IGNORE INTO badges(owner,badge,earned_at) VALUES(?,?,?)",
          owner,
          badge,
          now,
        ).changes
      )
        earned.push(badge);
    };
    grant("Neighborhood Explorer", s.places >= REPUTATION.badges["Neighborhood Explorer"].places);
    grant(
      "Local Guide",
      s.confirmed >= REPUTATION.badges["Local Guide"].confirmed &&
        s.ratings >= REPUTATION.badges["Local Guide"].ratings,
    );
    grant(
      "Community Builder",
      s.posts >= REPUTATION.badges["Community Builder"].posts &&
        s.ratings >= REPUTATION.badges["Community Builder"].ratings,
    );
    grant("Cafe Connoisseur", s.cafeVisits >= REPUTATION.badges["Cafe Connoisseur"].cafeVisits);
    grant(
      "Hidden Gem Hunter",
      s.quietPlaces >= REPUTATION.badges["Hidden Gem Hunter"].quietPlaces,
    );
    grant(
      "Trusted Contributor",
      s.score >= REPUTATION.badges["Trusted Contributor"].score &&
        s.confirmed >= REPUTATION.badges["Trusted Contributor"].confirmed,
    );
    grant("ThirdPlace Regular", s.checkins >= REPUTATION.badges["ThirdPlace Regular"].checkins);
    grant("Early Adopter", true);
    lastEarned = earned;
    return earned;
  }

  function confirmVerify(owner, placeId, attributeKey, value, now) {
    const prior = all(
      `SELECT actor_id FROM verification_events
       WHERE place_id=? AND attribute_key=? AND observed_value_json=? AND actor_id IS NOT NULL AND actor_id<>? AND timestamp>=?`,
      placeId,
      attributeKey,
      JSON.stringify(value),
      owner,
      new Date(now - REPUTATION.confirmationWindowMs).toISOString(),
    );
    for (const row of prior) {
      if (row.actor_id && row.actor_id !== owner)
        record(row.actor_id, "verify_confirmed", `${placeId}:${attributeKey}:${owner}`, now);
    }
  }

  function nudgeAgreement(placeId, attributeKey, owner) {
    const bonus = Math.min(REPUTATION.maxAgreementNudge, trustBonus(scoreOf(owner)));
    if (!bonus) return;
    const row = one(
      "SELECT confidence, dispute_count FROM attribute_claims WHERE place_id=? AND attribute_key=?",
      placeId,
      attributeKey,
    );
    if (!row || row.dispute_count) return;
    run(
      "UPDATE attribute_claims SET confidence=? WHERE place_id=? AND attribute_key=?",
      Math.min(1, row.confidence + bonus),
      placeId,
      attributeKey,
    );
  }

  return {
    record,
    scoreOf,
    stats,
    award,
    confirmVerify,
    nudgeAgreement,
    takeEarned() {
      const earned = lastEarned;
      lastEarned = [];
      return earned;
    },
    badges: (owner) =>
      all("SELECT badge, earned_at FROM badges WHERE owner=? ORDER BY earned_at", owner),
  };
}

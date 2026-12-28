const DEFAULT_PREFS = {
  follows: true,
  likes: true,
  replies: true,
  mentions: true,
  collections: true,
  events: true,
  badges: true,
  places: true,
  grouping: true,
};

export const DELIVERY = Object.freeze({
  inApp: { enabled: true },
  email: {
    enabled: false,
    adapter: "none",
    reason: "Email delivery is prepared but no provider is configured.",
  },
  push: {
    enabled: false,
    adapter: "none",
    reason: "Browser push is prepared but no provider is configured.",
  },
});

const KIND_PREF = {
  follow: "follows",
  "follow-request": "follows",
  "follow-approved": "follows",
  like: "likes",
  reply: "replies",
  mention: "mentions",
  "collection-invite": "collections",
  "event-invite": "events",
  "event-remind": "events",
  "event-update": "events",
  "event-cancel": "events",
  badge: "badges",
  submission: "places",
  "place-change": "places",
};

export function notifications(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  function blocked(a, b) {
    if (!a || !b) return false;
    return !!one(
      "SELECT 1 FROM edges WHERE kind='block' AND ((owner=? AND target=?) OR (owner=? AND target=?))",
      a,
      b,
      b,
      a,
    );
  }

  function prefs(owner) {
    try {
      return {
        ...DEFAULT_PREFS,
        ...JSON.parse(
          one("SELECT prefs FROM notification_prefs WHERE owner=?", owner)
            ?.prefs ?? "{}",
        ),
      };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  function savePrefs(owner, next) {
    const merged = { ...prefs(owner) };
    for (const key of Object.keys(DEFAULT_PREFS)) {
      if (typeof next?.[key] === "boolean") merged[key] = next[key];
    }
    run(
      `INSERT INTO notification_prefs(owner,prefs) VALUES(?,?)
       ON CONFLICT(owner) DO UPDATE SET prefs=excluded.prefs`,
      owner,
      JSON.stringify(merged),
    );
    return merged;
  }

  function allowed(owner, kind) {
    const key = KIND_PREF[kind];
    return !key || prefs(owner)[key] !== false;
  }

  function emit({
    owner,
    kind,
    actor = "",
    targetType = "",
    target = "",
    groupKey,
    title = "",
    href = "",
    now,
  }) {
    if (!owner || owner === actor) return false;
    if (!allowed(owner, kind)) return false;
    if (actor && blocked(owner, actor)) return false;
    const status = one("SELECT status FROM members WHERE handle=?", owner)?.status;
    if (status && status !== "active" && status !== "warned") return false;
    return !!run(
      `INSERT OR IGNORE INTO notifications
        (owner,kind,actor,target_type,target,group_key,title,href,created)
       VALUES(?,?,?,?,?,?,?,?,?)`,
      owner,
      kind,
      actor,
      targetType,
      String(target ?? ""),
      groupKey || `${kind}:${target}:${actor}`,
      title,
      href,
      now,
    ).changes;
  }

  function mentionHandles(text) {
    return [
      ...new Set(
        String(text || "")
          .match(/@([a-z0-9_]{3,24})/gi)
          ?.map((token) => token.slice(1).toLowerCase()) ?? [],
      ),
    ];
  }

  function notifyMentions({ actor, text, postId, placeName, now }) {
    for (const handle of mentionHandles(text)) {
      if (!one("SELECT 1 FROM members WHERE handle=?", handle)) continue;
      emit({
        owner: handle,
        kind: "mention",
        actor,
        targetType: "post",
        target: String(postId),
        groupKey: `mention:${postId}:${actor}`,
        title: `@${actor} mentioned you at ${placeName || "a place"}`,
        href: "thread:" + postId,
        now,
      });
    }
  }

  function stored(me) {
    return all(
      `SELECT id,kind,actor,target_type,target,group_key,title,href,created,seen
       FROM notifications
       WHERE owner=? AND dismissed=0
       ORDER BY created DESC LIMIT 100`,
      me,
    ).filter((row) => !row.actor || !blocked(me, row.actor));
  }

  function merge(me, postItems) {
    const current = prefs(me);
    const likes = (postItems || []).filter((item) => {
      if (item.kind === "like" && current.likes === false) return false;
      if (item.kind === "reply" && current.replies === false) return false;
      return true;
    });
    const extra = stored(me).map((row) => ({
      id: row.target_type === "post" ? Number(row.target) || row.id : row.id,
      storedId: row.id,
      actor: row.actor,
      kind: row.kind,
      name: row.title,
      created: row.created,
      seen: row.seen,
      href: row.href,
      target: row.target,
      targetType: row.target_type,
      source: "stored",
    }));
    const items = [...likes.map((item) => ({ ...item, source: "post" })), ...extra]
      .sort((a, b) => b.created - a.created)
      .slice(0, 100);
    const groups = [];
    if (current.grouping !== false) {
      const buckets = new Map();
      for (const item of items) {
        const key =
          item.source === "post"
            ? `post:${item.id}:${item.kind}`
            : item.group_key || `${item.kind}:${item.storedId}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(item);
      }
      for (const group of buckets.values()) {
        const first = group[0];
        groups.push({
          ...first,
          count: group.length,
          actors: [...new Set(group.map((row) => row.actor).filter(Boolean))],
          items: group,
        });
      }
    }
    return {
      items,
      groups: groups.length ? groups : items.map((item) => ({ ...item, count: 1, actors: item.actor ? [item.actor] : [], items: [item] })),
      unread: items.filter((item) => !item.seen).length,
      prefs: current,
      delivery: DELIVERY,
    };
  }

  function markStored(me, through, id) {
    run(
      "UPDATE notifications SET seen=1 WHERE owner=? AND created<=? AND (? IS NULL OR id=?)",
      me,
      through,
      id ?? null,
      id ?? null,
    );
  }

  function dismiss(me, body) {
    if (Number.isSafeInteger(body.storedId)) {
      return run(
        "UPDATE notifications SET dismissed=1, seen=1 WHERE id=? AND owner=?",
        body.storedId,
        me,
      ).changes;
    }
    if (body.source === "post" && Number.isSafeInteger(body.id)) {
      const table = body.kind === "reply" ? "replies" : "reactions";
      return run(
        `UPDATE ${table} SET dismissed=1, seen=1 WHERE post=? AND actor=? AND created=?`,
        body.id,
        body.actor,
        body.created,
      ).changes;
    }
    return 0;
  }

  return {
    prefs,
    savePrefs,
    emit,
    notifyMentions,
    merge,
    markStored,
    dismiss,
    mentionHandles,
  };
}

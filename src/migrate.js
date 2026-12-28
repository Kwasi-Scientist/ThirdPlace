const MIGRATIONS = [
  {
    id: 1,
    name: "phase3a_social",
    apply(db) {
      const columns = (table) =>
        db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
      const add = (table, column, spec) => {
        if (!columns(table).includes(column))
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${spec}`);
      };
      add("members", "role", "TEXT NOT NULL DEFAULT 'user'");
      add("members", "cover", "BLOB");
      add("members", "activities", "TEXT NOT NULL DEFAULT '[]'");
      add("members", "neighborhoods", "TEXT NOT NULL DEFAULT '[]'");
      add("members", "featured", "TEXT NOT NULL DEFAULT '[]'");
      add(
        "members",
        "visibility",
        `TEXT NOT NULL DEFAULT '{"bio":true,"city":true,"activities":true,"neighborhoods":true,"featured":true,"badges":true,"photos":true,"stats":true}'`,
      );
      add("members", "status", "TEXT NOT NULL DEFAULT 'active'");
      db.exec(`CREATE TABLE IF NOT EXISTS profiles(place_id TEXT PRIMARY KEY, data TEXT);`);
      db.exec(`
        CREATE TABLE IF NOT EXISTS checkins(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          owner TEXT NOT NULL REFERENCES members(handle),
          place TEXT NOT NULL REFERENCES places(place_id),
          visited_at INTEGER NOT NULL,
          note TEXT NOT NULL DEFAULT '',
          photo BLOB,
          rating INTEGER,
          answers TEXT NOT NULL DEFAULT '{}',
          shared INTEGER NOT NULL DEFAULT 0,
          created INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS checkins_owner_time ON checkins(owner, visited_at DESC);
        CREATE INDEX IF NOT EXISTS checkins_place_owner ON checkins(place, owner);
        CREATE TABLE IF NOT EXISTS reputation_events(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          owner TEXT NOT NULL REFERENCES members(handle),
          kind TEXT NOT NULL,
          target TEXT NOT NULL DEFAULT '',
          points INTEGER NOT NULL,
          created INTEGER NOT NULL,
          UNIQUE(owner, kind, target)
        );
        CREATE INDEX IF NOT EXISTS reputation_owner_time ON reputation_events(owner, created DESC);
        CREATE TABLE IF NOT EXISTS reputation_scores(
          owner TEXT PRIMARY KEY REFERENCES members(handle),
          score INTEGER NOT NULL DEFAULT 0,
          updated INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS badges(
          owner TEXT NOT NULL REFERENCES members(handle),
          badge TEXT NOT NULL,
          earned_at INTEGER NOT NULL,
          PRIMARY KEY(owner, badge)
        );
        CREATE TABLE IF NOT EXISTS content_flags(
          owner TEXT NOT NULL,
          target_type TEXT NOT NULL,
          target TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'other',
          reason TEXT NOT NULL DEFAULT '',
          created INTEGER NOT NULL,
          PRIMARY KEY(owner, target_type, target)
        );
        CREATE INDEX IF NOT EXISTS posts_created ON posts(created DESC);
      `);
      const now = Date.now();
      for (const row of db.prepare("SELECT handle FROM members").all()) {
        db.prepare(
          "INSERT OR IGNORE INTO badges(owner,badge,earned_at) VALUES(?,?,?)",
        ).run(row.handle, "Early Adopter", now);
        db.prepare(
          "INSERT OR IGNORE INTO reputation_scores(owner,score,updated) VALUES(?,?,?)",
        ).run(row.handle, 0, now);
      }
    },
  },
  {
    id: 2,
    name: "phase3b_community",
    apply(db) {
      const columns = (table) =>
        db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
      const add = (table, column, spec) => {
        if (!columns(table).includes(column))
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${spec}`);
      };
      db.exec(`
        CREATE TABLE IF NOT EXISTS collections(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          owner TEXT NOT NULL REFERENCES members(handle),
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          visibility TEXT NOT NULL DEFAULT 'private',
          share_token TEXT,
          cover BLOB,
          created INTEGER NOT NULL,
          updated INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS collections_owner ON collections(owner, updated DESC);
        CREATE INDEX IF NOT EXISTS collections_visibility ON collections(visibility, updated DESC);
        CREATE TABLE IF NOT EXISTS collection_places(
          collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
          place TEXT NOT NULL REFERENCES places(place_id),
          note TEXT NOT NULL DEFAULT '',
          added_by TEXT NOT NULL,
          added_at INTEGER NOT NULL,
          PRIMARY KEY(collection_id, place)
        );
        CREATE TABLE IF NOT EXISTS collection_members(
          collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
          handle TEXT NOT NULL REFERENCES members(handle),
          role TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          PRIMARY KEY(collection_id, handle)
        );
        CREATE TABLE IF NOT EXISTS collection_follows(
          owner TEXT NOT NULL REFERENCES members(handle),
          collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
          created INTEGER NOT NULL,
          PRIMARY KEY(owner, collection_id)
        );
        CREATE TABLE IF NOT EXISTS collection_saves(
          owner TEXT NOT NULL REFERENCES members(handle),
          collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
          created INTEGER NOT NULL,
          PRIMARY KEY(owner, collection_id)
        );
        CREATE TABLE IF NOT EXISTS collection_notes(
          owner TEXT NOT NULL REFERENCES members(handle),
          collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
          place TEXT NOT NULL,
          note TEXT NOT NULL DEFAULT '',
          PRIMARY KEY(owner, collection_id, place)
        );
        CREATE TABLE IF NOT EXISTS event_rsvps(
          event_id INTEGER NOT NULL,
          owner TEXT NOT NULL REFERENCES members(handle),
          status TEXT NOT NULL,
          remind INTEGER NOT NULL DEFAULT 0,
          created INTEGER NOT NULL,
          PRIMARY KEY(event_id, owner)
        );
        CREATE TABLE IF NOT EXISTS event_invites(
          event_id INTEGER NOT NULL,
          handle TEXT NOT NULL REFERENCES members(handle),
          PRIMARY KEY(event_id, handle)
        );
        CREATE TABLE IF NOT EXISTS event_updates(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          event_id INTEGER NOT NULL,
          owner TEXT NOT NULL,
          body TEXT NOT NULL,
          created INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS place_photos(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          place TEXT NOT NULL REFERENCES places(place_id),
          owner TEXT NOT NULL REFERENCES members(handle),
          category TEXT NOT NULL DEFAULT 'atmosphere',
          caption TEXT NOT NULL DEFAULT '',
          attribution TEXT NOT NULL DEFAULT '',
          photo BLOB NOT NULL,
          status TEXT NOT NULL DEFAULT 'published',
          created INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS place_photos_place ON place_photos(place, created DESC);
        CREATE INDEX IF NOT EXISTS event_rsvps_owner ON event_rsvps(owner, status);
      `);
      if (columns("events").length) {
        add("events", "description", "TEXT NOT NULL DEFAULT ''");
        add("events", "cost", "TEXT NOT NULL DEFAULT 'unknown'");
        add("events", "capacity", "INTEGER");
        add("events", "attendee_visibility", "TEXT NOT NULL DEFAULT 'counts'");
        add("events", "canceled", "INTEGER NOT NULL DEFAULT 0");
        add("events", "invite_only", "INTEGER NOT NULL DEFAULT 0");
        add("events", "updated", "INTEGER");
      }
    },
  },
  {
    id: 3,
    name: "phase3c_trust",
    apply(db) {
      const columns = (table) =>
        db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
      const add = (table, column, spec) => {
        if (columns(table).length && !columns(table).includes(column))
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${spec}`);
      };
      add("posts", "hidden", "INTEGER NOT NULL DEFAULT 0");
      add("replies", "hidden", "INTEGER NOT NULL DEFAULT 0");
      add("replies", "dismissed", "INTEGER NOT NULL DEFAULT 0");
      add("reactions", "dismissed", "INTEGER NOT NULL DEFAULT 0");
      add("events", "hidden", "INTEGER NOT NULL DEFAULT 0");
      add("content_flags", "status", "TEXT NOT NULL DEFAULT 'pending'");
      add("flags", "status", "TEXT NOT NULL DEFAULT 'pending'");
      add("flags", "category", "TEXT NOT NULL DEFAULT 'other'");
      db.exec(`
        CREATE TABLE IF NOT EXISTS notifications(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          owner TEXT NOT NULL REFERENCES members(handle),
          kind TEXT NOT NULL,
          actor TEXT NOT NULL DEFAULT '',
          target_type TEXT NOT NULL DEFAULT '',
          target TEXT NOT NULL DEFAULT '',
          group_key TEXT NOT NULL,
          title TEXT NOT NULL DEFAULT '',
          href TEXT NOT NULL DEFAULT '',
          created INTEGER NOT NULL,
          seen INTEGER NOT NULL DEFAULT 0,
          dismissed INTEGER NOT NULL DEFAULT 0,
          UNIQUE(owner, kind, group_key)
        );
        CREATE INDEX IF NOT EXISTS notifications_owner_time
          ON notifications(owner, dismissed, created DESC);
        CREATE INDEX IF NOT EXISTS notifications_unread
          ON notifications(owner, seen, dismissed);
        CREATE TABLE IF NOT EXISTS notification_prefs(
          owner TEXT PRIMARY KEY REFERENCES members(handle),
          prefs TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS moderation_log(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          actor TEXT NOT NULL,
          action TEXT NOT NULL,
          target_type TEXT NOT NULL,
          target TEXT NOT NULL,
          detail TEXT NOT NULL DEFAULT '',
          created INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS moderation_log_time
          ON moderation_log(created DESC);
        CREATE TABLE IF NOT EXISTS account_actions(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          handle TEXT NOT NULL,
          actor TEXT NOT NULL,
          kind TEXT NOT NULL,
          reason TEXT NOT NULL DEFAULT '',
          created INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS account_actions_handle
          ON account_actions(handle, created DESC);
        CREATE TABLE IF NOT EXISTS place_reviews(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          kind TEXT NOT NULL,
          place_a TEXT NOT NULL,
          place_b TEXT NOT NULL DEFAULT '',
          detail TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'pending',
          created INTEGER NOT NULL,
          UNIQUE(kind, place_a, place_b)
        );
        CREATE TABLE IF NOT EXISTS job_runs(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          job TEXT NOT NULL,
          status TEXT NOT NULL,
          attempt INTEGER NOT NULL DEFAULT 1,
          summary TEXT NOT NULL DEFAULT '{}',
          error TEXT NOT NULL DEFAULT '',
          started INTEGER NOT NULL,
          finished INTEGER
        );
        CREATE INDEX IF NOT EXISTS job_runs_job_time ON job_runs(job, started DESC);
        CREATE TABLE IF NOT EXISTS import_runs(
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source TEXT NOT NULL,
          region TEXT NOT NULL DEFAULT '',
          complete INTEGER NOT NULL DEFAULT 0,
          fetched INTEGER NOT NULL DEFAULT 0,
          attribution TEXT NOT NULL DEFAULT '',
          summary TEXT NOT NULL DEFAULT '{}',
          created INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS import_runs_source_time
          ON import_runs(source, created DESC);
        CREATE INDEX IF NOT EXISTS content_flags_status
          ON content_flags(status, created DESC);
      `);
      if (columns("events").length)
        db.exec("CREATE INDEX IF NOT EXISTS events_starts ON events(starts)");
      if (columns("saves").length)
        db.exec("CREATE INDEX IF NOT EXISTS saves_place ON saves(place)");
    },
  },
];

export function migrate(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations(
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at INTEGER NOT NULL
  );`);
  const applied = new Set(
    db.prepare("SELECT id FROM schema_migrations").all().map((r) => r.id),
  );
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.id)) continue;
    db.exec("BEGIN IMMEDIATE");
    try {
      migration.apply(db);
      db.prepare(
        "INSERT INTO schema_migrations(id,name,applied_at) VALUES(?,?,?)",
      ).run(migration.id, migration.name, Date.now());
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
}

export function appliedMigrations(db) {
  migrate(db);
  return db
    .prepare("SELECT id,name,applied_at FROM schema_migrations ORDER BY id")
    .all();
}

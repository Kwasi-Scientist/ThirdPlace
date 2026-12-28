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

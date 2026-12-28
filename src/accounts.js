export function accounts(db) {
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);

  function exportAccount(handle) {
    const member = one(
      `SELECT handle,name,bio,city,private,activities,neighborhoods,featured,visibility,status,role
       FROM members WHERE handle=?`,
      handle,
    );
    if (!member) return null;
    return {
      exportedAt: new Date().toISOString(),
      profile: member,
      saves: all(
        "SELECT place, lists, note, shared, updated FROM saves WHERE owner=?",
        handle,
      ),
      posts: all(
        "SELECT id, place, body, created FROM posts WHERE owner=?",
        handle,
      ),
      replies: all(
        "SELECT id, post, body, created FROM replies WHERE actor=?",
        handle,
      ),
      checkins: all(
        "SELECT id, place, visited_at, note, rating, answers, shared, created FROM checkins WHERE owner=?",
        handle,
      ),
      collections: all(
        "SELECT id, title, description, visibility, created, updated FROM collections WHERE owner=?",
        handle,
      ),
      events: all(
        "SELECT id, place, title, starts, canceled FROM events WHERE owner=?",
        handle,
      ),
      notificationPrefs: one(
        "SELECT prefs FROM notification_prefs WHERE owner=?",
        handle,
      )?.prefs,
    };
  }

  function deleteAccount(handle, now) {
    db.exec("BEGIN IMMEDIATE");
    try {
      run("DELETE FROM sessions WHERE owner=?", handle);
      run("DELETE FROM saves WHERE owner=?", handle);
      run("DELETE FROM checkins WHERE owner=?", handle);
      run("DELETE FROM notification_prefs WHERE owner=?", handle);
      run("UPDATE notifications SET dismissed=1 WHERE owner=?", handle);
      run("DELETE FROM collection_notes WHERE owner=?", handle);
      run("DELETE FROM collection_follows WHERE owner=?", handle);
      run("DELETE FROM collection_saves WHERE owner=?", handle);
      run("UPDATE posts SET hidden=1, body='', photo=NULL WHERE owner=?", handle);
      run("UPDATE replies SET hidden=1, body='' WHERE actor=?", handle);
      run(
        "UPDATE place_photos SET status='removed', caption='', attribution='' WHERE owner=?",
        handle,
      );
      run(
        `UPDATE members SET name='Deleted member', bio='', city='', private=1,
         avatar=NULL, cover=NULL, activities='[]', neighborhoods='[]', featured='[]',
         status='deleted' WHERE handle=?`,
        handle,
      );
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    return true;
  }

  return { exportAccount, deleteAccount };
}

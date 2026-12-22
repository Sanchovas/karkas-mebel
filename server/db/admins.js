export function adminRepository(db) {
  const findByEmail = db.prepare('SELECT id, email, password_hash AS passwordHash FROM admins WHERE email = ?');
  const count = db.prepare('SELECT count(*) AS total FROM admins');
  const insertAdmin = db.prepare(`
    INSERT INTO admins (id, email, password_hash, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  const updatePassword = db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?');
  const insertSession = db.prepare(`
    INSERT INTO admin_sessions (token_hash, admin_id, csrf_token, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  const findSession = db.prepare(`
    SELECT s.token_hash AS tokenHash, s.admin_id AS adminId, s.csrf_token AS csrfToken,
      s.created_at AS createdAt, s.expires_at AS expiresAt, a.email AS email
    FROM admin_sessions s
    JOIN admins a ON a.id = s.admin_id
    WHERE s.token_hash = ?
  `);
  const deleteSession = db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?');
  const deleteExpired = db.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?');

  return {
    findByEmail(email) {
      return findByEmail.get(email) ?? null;
    },
    count() {
      return count.get().total;
    },
    createFirstAdmin({ id, email, passwordHash, createdAt }) {
      db.exec('BEGIN IMMEDIATE');
      try {
        if (count.get().total > 0) throw new Error('ADMIN_EXISTS');
        insertAdmin.run(id, email, passwordHash, createdAt, createdAt);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    updatePassword(id, passwordHash) {
      updatePassword.run(passwordHash, id);
    },
    insertSession({ tokenHash, adminId, csrfToken, createdAt, expiresAt }) {
      insertSession.run(tokenHash, adminId, csrfToken, createdAt, expiresAt);
    },
    findSession(tokenHash) {
      return findSession.get(tokenHash) ?? null;
    },
    deleteSession(tokenHash) {
      deleteSession.run(tokenHash);
    },
    deleteExpired(nowIso) {
      deleteExpired.run(nowIso);
    },
  };
}

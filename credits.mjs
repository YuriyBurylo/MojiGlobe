export function setupCredits(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS credit_ledger(
    uid TEXT NOT NULL, kind TEXT NOT NULL, reference TEXT NOT NULL, delta INTEGER NOT NULL,
    balance INTEGER NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(uid,kind,reference)
  ); CREATE INDEX IF NOT EXISTS credit_ledger_history ON credit_ledger(uid,created);
  CREATE TABLE IF NOT EXISTS credit_sequence(uid TEXT PRIMARY KEY, position INTEGER NOT NULL);`);
  if (!db.prepare('PRAGMA table_info(credit_ledger)').all().some(col=>col.name==='position')) {
    db.exec('ALTER TABLE credit_ledger ADD COLUMN position INTEGER NOT NULL DEFAULT 0');
  }
}

export function recordCredits(db, uid, kind, reference, delta, balance) {
  const {position}=db.prepare('INSERT INTO credit_sequence VALUES(?,1) ON CONFLICT(uid) DO UPDATE SET position=credit_sequence.position+1 RETURNING position').get(uid);
  db.prepare('INSERT INTO credit_ledger(uid,kind,reference,delta,balance,created,position) VALUES(?,?,?,?,?,?,?)').run(uid,kind,reference,delta,balance,Date.now(),position);
}

// Call within the same transaction as the operation that earns or spends credits.
export function changeCredits(db, uid, delta, kind, reference) {
  const user = db.prepare('SELECT credits FROM users WHERE id=?').get(uid);
  if (!user || user.credits + delta < 0) return false;
  if (!delta) return true;
  if (!db.prepare('SELECT 1 FROM credit_ledger WHERE uid=? LIMIT 1').get(uid)) {
    recordCredits(db, uid, 'opening', uid, user.credits, user.credits);
  }
  const balance = user.credits + delta;
  recordCredits(db, uid, kind, reference, delta, balance);
  db.prepare('UPDATE users SET credits=? WHERE id=?').run(balance, uid);
  return true;
}

export function creditHistory(db, uid) {
  return db.prepare('SELECT kind,delta,balance,created FROM credit_ledger WHERE uid=? ORDER BY position DESC,created DESC LIMIT 100').all(uid);
}

import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { changeCredits } from './credits.mjs';

export function setupReliability(db) {
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS request_limits(key TEXT PRIMARY KEY, expires INTEGER NOT NULL, hits INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS request_limits_expiry ON request_limits(expires);
    CREATE TABLE IF NOT EXISTS job_files(job TEXT NOT NULL, id TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS removed_images(id TEXT PRIMARY KEY);`);
  if (!db.prepare('PRAGMA table_info(jobs)').all().some(column => column.name === 'lease')) {
    db.exec('ALTER TABLE jobs ADD COLUMN lease INTEGER NOT NULL DEFAULT 0');
  }
}

export function requestAllowed(db, name, max, duration) {
  const now = Date.now();
  const key = createHash('sha256').update(name).digest('hex');
  const result = db.prepare(`INSERT INTO request_limits VALUES(?,?,1) ON CONFLICT(key) DO UPDATE SET
    hits=CASE WHEN request_limits.expires<=? THEN 1 ELSE CASE WHEN request_limits.hits<? THEN request_limits.hits+1 ELSE request_limits.hits END END,
    expires=CASE WHEN request_limits.expires<=? THEN excluded.expires ELSE request_limits.expires END RETURNING hits`)
    .get(key, now + duration, now, max + 2, now);
  if (result.hits===max+1) securityEvent('rate-limit',{area:name.split(':',1)[0]});
  return result.hits <= max;
}

export function failJob(db, job, status) {
  const record = db.prepare("UPDATE jobs SET status=? WHERE id=? AND status='pending' RETURNING uid,credits").get(status, job);
  if (!record) return false;
  changeCredits(db, record.uid, record.credits, 'generation-refund', job);
  db.prepare('INSERT INTO removed_images SELECT id FROM job_files WHERE job=? ON CONFLICT DO NOTHING').run(job);
  db.prepare('DELETE FROM job_files WHERE job=?').run(job);
  return true;
}

export function cleanRemovedImages(db, directory) {
  for (const { id } of db.prepare('SELECT id FROM removed_images LIMIT 500').all()) {
    try {
      unlinkSync(join(directory, id + '.png'));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        securityEvent('image-cleanup-failed', { code: error.code });
        continue;
      }
    }
    db.prepare('DELETE FROM removed_images WHERE id=?').run(id);
  }
}

export function securityEvent(event, detail = {}) {
  console.warn(JSON.stringify({ event, ...detail, at: new Date().toISOString() }));
}

import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { exportError } from './messenger.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const validTelegramId = value => Number.isSafeInteger(value) && value > 0;

export function telegramAccounts(db, env, messenger) {
  db.exec(`CREATE TABLE IF NOT EXISTS telegram_links(uid TEXT PRIMARY KEY, telegram_id TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS telegram_challenges(
      uid TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, telegram_id TEXT, code TEXT, expires INTEGER NOT NULL
    );`);
  const username = env.TELEGRAM_BOT_USERNAME?.trim();
  const secret = env.TELEGRAM_WEBHOOK_SECRET?.trim();
  const enabled = messenger.botConfigured && /^[\w]{5,32}$/.test(username ?? '') &&
    /^[A-Za-z0-9_-]{32,256}$/.test(secret ?? '');

  function requireEnabled() {
    if (!enabled) throw exportError('Telegram account linking is unavailable', 503);
  }

  function start(uid) {
    requireEnabled();
    const token = randomBytes(24).toString('base64url');
    db.prepare('DELETE FROM telegram_challenges WHERE expires<=?').run(Date.now());
    db.prepare(`INSERT INTO telegram_challenges(uid,token,expires) VALUES(?,?,?)
      ON CONFLICT(uid) DO UPDATE SET token=excluded.token,expires=excluded.expires,telegram_id=NULL,code=NULL`)
      .run(uid, hash(token), Date.now() + 10 * 60_000);
    return { botUrl: `https://t.me/${username}?start=moji_${token}` };
  }

  async function webhook({ message }) {
    const token = message?.text?.match?.(/^\/start moji_([\w-]{32})$/)?.[1];
    const telegramId = message?.from?.id;
    if (!token || message.chat?.type !== 'private' || message.chat.id !== telegramId || !validTelegramId(telegramId)) return;
    const tokenHash = hash(token);
    const challenge = db.prepare('SELECT uid FROM telegram_challenges WHERE token=? AND expires>? AND telegram_id IS NULL')
      .get(tokenHash, Date.now());
    if (!challenge) return;
    const code = String(randomInt(0, 1_000_000)).padStart(6,'0');
    db.prepare('UPDATE telegram_challenges SET telegram_id=?,code=? WHERE token=?').run(String(telegramId), hash(tokenHash + code), tokenHash);
    try {
      await messenger.sendTelegramCode(telegramId, code);
    } catch (error) {
      db.prepare('UPDATE telegram_challenges SET telegram_id=NULL,code=NULL WHERE token=? AND code=?').run(tokenHash, hash(tokenHash + code));
      throw error;
    }
  }

  function confirm(uid, code) {
    requireEnabled();
    const challenge = db.prepare('SELECT * FROM telegram_challenges WHERE uid=? AND expires>?').get(uid, Date.now());
    if (!challenge?.code || typeof code !== 'string' || !/^\d{6}$/.test(code) ||
        challenge.code !== hash(challenge.token + code)) throw exportError('Invalid or expired Telegram code', 400);
    const owner = db.prepare('SELECT uid FROM telegram_links WHERE telegram_id=?').get(challenge.telegram_id);
    if (owner && owner.uid !== uid) throw exportError('This Telegram account is already linked', 409);
    db.prepare(`INSERT INTO telegram_links VALUES(?,?) ON CONFLICT(uid) DO UPDATE SET telegram_id=excluded.telegram_id`)
      .run(uid, challenge.telegram_id);
    db.prepare('DELETE FROM telegram_challenges WHERE uid=?').run(uid);
    return { linked: true };
  }

  function unlink(uid) {
    db.prepare('DELETE FROM telegram_links WHERE uid=?').run(uid);
    db.prepare('DELETE FROM telegram_challenges WHERE uid=?').run(uid);
  }

  function authorizes(header) {
    return enabled && typeof header === 'string' && timingSafeEqual(Buffer.from(hash(secret)), Buffer.from(hash(header)));
  }

  return { enabled, start, confirm, unlink, webhook, authorizes,
    owner: uid => db.prepare('SELECT telegram_id FROM telegram_links WHERE uid=?').get(uid)?.telegram_id };
}

import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import nodemailer from 'nodemailer';
import { securityEvent } from './reliability.mjs';

const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
const digest = value => createHash('sha256').update(value).digest('hex');
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const validToken = token => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);
export const validPassword = value => typeof value === 'string' && value.length >= 8 && value.length <= 128;

function base32(bytes) {
  const bits = [...bytes].map(byte => byte.toString(2).padStart(8,'0')).join('');
  return bits.match(/.{1,5}/g).map(group => alphabet[parseInt(group.padEnd(5,'0'),2)]).join('');
}

function authenticatorCode(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1',secret).update(counter).digest();
  const value = mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff;
  return Buffer.from(String(value % 1_000_000).padStart(6,'0'));
}

export function accountSecurity(db, env, origin, { hashPassword, transport: providedTransport } = {}) {
  if (!db.prepare('PRAGMA table_info(users)').all().some(col => col.name === 'email_verified')) {
    db.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER');
  }
  if (!db.prepare('PRAGMA table_info(sessions)').all().some(col => col.name === 'mfa')) {
    db.exec('ALTER TABLE sessions ADD COLUMN mfa INTEGER NOT NULL DEFAULT 0');
  }
  db.exec(`CREATE TABLE IF NOT EXISTS email_tokens(
    token TEXT PRIMARY KEY, uid TEXT NOT NULL, purpose TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS email_tokens_owner ON email_tokens(uid,purpose);
    CREATE TABLE IF NOT EXISTS account_mfa(uid TEXT PRIMARY KEY, secret TEXT NOT NULL, last_step INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS mfa_setup(uid TEXT PRIMARY KEY, secret TEXT NOT NULL, expires INTEGER NOT NULL);`);

  let delivery = providedTransport;
  const from = env.MAIL_FROM;
  if (!delivery && env.SMTP_URL) {
    const smtp = new URL(env.SMTP_URL);
    if (!['smtp:','smtps:'].includes(smtp.protocol) || smtp.search || smtp.hash) throw Error('Invalid SMTP_URL');
    delivery = nodemailer.createTransport({
      host:smtp.hostname, port:Number(smtp.port || (smtp.protocol==='smtps:' ? 465 : 587)),
      secure:smtp.protocol==='smtps:', requireTLS:true,
      auth:smtp.username ? {user:decodeURIComponent(smtp.username),pass:decodeURIComponent(smtp.password)} : undefined,
      connectionTimeout:8000,greetingTimeout:8000,socketTimeout:12000
    });
  }
  const mailEnabled = !!(delivery && origin && from);
  const emailRequired = env.REQUIRE_VERIFIED_EMAIL==='1';
  const mfaRequired = env.REQUIRE_ADMIN_MFA==='1';
  const mfaKey = /^[a-fA-F0-9]{64}$/.test(env.MFA_ENCRYPTION_KEY ?? '') ? Buffer.from(env.MFA_ENCRYPTION_KEY,'hex') : null;
  if (emailRequired && !mailEnabled) throw Error('REQUIRE_VERIFIED_EMAIL requires SMTP_URL, MAIL_FROM and an HTTPS PUBLIC_BASE_URL');
  if ((mfaRequired || db.prepare('SELECT 1 FROM account_mfa LIMIT 1').get()) && !mfaKey) {
    throw Error('Configure a stable 32-byte hex MFA_ENCRYPTION_KEY');
  }

  async function sendEmail(user, purpose) {
    if (!mailEnabled || !user || (purpose==='verify' && user.email_verified)) return;
    const token = randomBytes(32).toString('hex');
    const value = digest(token);
    db.prepare('DELETE FROM email_tokens WHERE expires<=?').run(Date.now());
    db.prepare('INSERT INTO email_tokens VALUES(?,?,?,?)').run(value,user.id,purpose,Date.now()+(purpose==='verify'?86400000:30*60_000));
    const action = purpose==='verify' ? 'Verify your email' : 'Reset your password';
    try {
      await delivery.sendMail({ from, to:user.email, subject:`MojiGlobe · ${action}`,
        text:`${action} on MojiGlobe.\n\n${origin}/#${purpose}=${token}\n\nIf you did not request this, you can ignore this email.` });
    } catch {
      db.prepare('DELETE FROM email_tokens WHERE token=?').run(value);
      securityEvent('mail-delivery-failed',{purpose});
    }
  }

  function consumeEmail(token, purpose, password) {
    if (!validToken(token)) fail('Invalid or expired email link');
    if (purpose==='reset' && !validPassword(password)) fail('Use a password of 8–128 characters');
    const entry = db.prepare('SELECT uid FROM email_tokens WHERE token=? AND purpose=? AND expires>?').get(digest(token),purpose,Date.now());
    if (!entry) fail('Invalid or expired email link');
    if (purpose==='verify') db.prepare('UPDATE users SET email_verified=? WHERE id=?').run(Date.now(),entry.uid);
    else {
      db.prepare('UPDATE users SET password=? WHERE id=?').run(hashPassword(password),entry.uid);
      db.prepare('DELETE FROM sessions WHERE uid=?').run(entry.uid);
    }
    db.prepare('DELETE FROM email_tokens WHERE uid=? AND purpose=?').run(entry.uid,purpose);
    return {ok:true};
  }

  function seal(uid, secret) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm',mfaKey,iv);
    cipher.setAAD(Buffer.from(uid));
    const encrypted = Buffer.concat([cipher.update(secret),cipher.final()]);
    return Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('hex');
  }

  function unseal(uid, value) {
    const bytes = Buffer.from(value,'hex');
    const decipher = createDecipheriv('aes-256-gcm',mfaKey,bytes.subarray(0,12));
    decipher.setAAD(Buffer.from(uid));
    decipher.setAuthTag(bytes.subarray(12,28));
    return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]);
  }

  function validateCode(uid, encrypted, code, previous = -1) {
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) fail('Enter the authenticator code',401);
    const secret = unseal(uid,encrypted);
    const step = Math.floor(Date.now()/30000);
    for (const window of [step,step-1,step+1]) {
      if (window > previous && timingSafeEqual(authenticatorCode(secret,window),Buffer.from(code))) return window;
    }
    fail('Invalid or previously used authenticator code',401);
  }

  function startMfa(user) {
    if (!mfaKey) fail('Authenticator setup is unavailable',503);
    if (hasMfa(user.id)) fail('Authenticator already enabled',409);
    const raw = randomBytes(20), secret = base32(raw);
    db.prepare('INSERT INTO mfa_setup VALUES(?,?,?) ON CONFLICT(uid) DO UPDATE SET secret=excluded.secret,expires=excluded.expires').run(user.id,seal(user.id,raw),Date.now()+10*60_000);
    return { secret, setupUrl:`otpauth://totp/MojiGlobe:${encodeURIComponent(user.email)}?secret=${secret}&issuer=MojiGlobe` };
  }

  function enableMfa(user, code) {
    const row = db.prepare('SELECT * FROM mfa_setup WHERE uid=? AND expires>?').get(user.id,Date.now());
    if (!row || hasMfa(user.id)) fail('Authenticator setup expired');
    const step = validateCode(user.id,row.secret,code);
    db.prepare('INSERT INTO account_mfa VALUES(?,?,?)').run(user.id,row.secret,step);
    db.prepare('DELETE FROM mfa_setup WHERE uid=?').run(user.id);
    db.prepare('DELETE FROM sessions WHERE uid=?').run(user.id);
    return {ok:true};
  }

  function hasMfa(uid) { return !!db.prepare('SELECT 1 FROM account_mfa WHERE uid=?').get(uid); }
  function checkMfa(uid, code) {
    const row = db.prepare('SELECT * FROM account_mfa WHERE uid=?').get(uid);
    if (!row) return false;
    if (!code) throw Object.assign(Error('Enter the authenticator code'), { status: 401, code: 'mfa_required' });
    const step = validateCode(uid,row.secret,code,row.last_step);
    db.prepare('UPDATE account_mfa SET last_step=? WHERE uid=?').run(step,uid);
    return true;
  }

  return { mailEnabled, emailRequired, mfaRequired, mfaAvailable:!!mfaKey, sendEmail, consumeEmail, startMfa, enableMfa, hasMfa, checkMfa };
}

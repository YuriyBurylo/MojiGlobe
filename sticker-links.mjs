import { createHash, randomBytes } from 'node:crypto';
import { convertSticker, exportError } from './messenger.mjs';
import { normalizeArtwork } from './art-images.mjs';

const hash = key => createHash('sha256').update(key).digest('hex');

export function stickerLinks(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS sticker_links(
    token TEXT PRIMARY KEY, uid TEXT NOT NULL, purpose TEXT NOT NULL, item TEXT NOT NULL,
    options TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS sticker_links_owner ON sticker_links(uid,purpose,item);`);

  function issue(uid,purpose,item,options,lifetime) {
    const key = randomBytes(24).toString('base64url');
    db.prepare('DELETE FROM sticker_links WHERE expires<=? OR (uid=? AND purpose=? AND item=?)')
      .run(Date.now(),uid,purpose,item);
    db.prepare('INSERT INTO sticker_links VALUES(?,?,?,?,?,?)').run(hash(key),uid,purpose,item,JSON.stringify(options),Date.now()+lifetime);
    return key;
  }

  function read(key,purpose) {
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(key)) throw exportError('Invalid or expired sticker link',404);
    const row = db.prepare(`SELECT l.*,u.email_verified,u.premium_until,u.id FROM sticker_links l
      JOIN users u ON u.id=l.uid LEFT JOIN blocked_users b ON b.uid=l.uid
      WHERE l.token=? AND l.purpose=? AND l.expires>? AND b.uid IS NULL`).get(hash(key),purpose,Date.now());
    if (!row) throw exportError('Invalid or expired sticker link',404);
    return row;
  }

  return {issue,read,
    revoke: (uid,purpose,item) => db.prepare('DELETE FROM sticker_links WHERE uid=? AND purpose=? AND item=?').run(uid,purpose,item)};
}

export async function whatsappPack(items,label,identifier) {
  if (items.length < 3 || items.length > 30) throw exportError('WhatsApp needs 3–30 stickers',400);
  const tray = await normalizeArtwork(items[0].bytes,{size:96});
  if (tray.length>50000) throw exportError('Tray icon exceeds 50 KB');
  const stickers = [];
  for (const [index,item] of items.entries()) {
    const [{bytes}] = await convertSticker(item.bytes,'whatsapp');
    stickers.push({ file:`sticker-${index+1}.webp`, webp:bytes.toString('base64'), emojis:['🙂'] });
  }
  return { identifier, name:label.slice(0,100), publisher:'MojiGlobe', tray:tray.toString('base64'), stickers };
}

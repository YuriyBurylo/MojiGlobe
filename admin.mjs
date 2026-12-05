import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {decodeArtwork, resizeArtwork} from './art-images.mjs';
import {products} from './payments.mjs';
import {prepareStickerImport, stickerFingerprint} from './sticker-import.mjs';
import {changeCredits} from './credits.mjs';
const fail=(message,status=400)=>{throw Object.assign(Error(message),{status})};
const str=(v,max=100)=>{if(typeof v!=='string'||!v.trim()||v.trim().length>max)fail('Invalid text');return v.trim()};
const int=(v,min,max)=>{if(!Number.isInteger(v)||v<min||v>max)fail('Invalid number');return v};
const flag=v=>{if(typeof v!=='boolean')fail('Invalid boolean');return +v};
export function setupAdmin(db){db.exec(`CREATE TABLE IF NOT EXISTS admins(uid TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS blocked_users(uid TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS catalog_edits(id TEXT PRIMARY KEY,metadata TEXT NOT NULL,hidden INTEGER NOT NULL DEFAULT 0,png BLOB); CREATE TABLE IF NOT EXISTS import_batches(id TEXT PRIMARY KEY,uid TEXT NOT NULL,category TEXT NOT NULL,created INTEGER NOT NULL,reverted INTEGER,result TEXT NOT NULL); CREATE TABLE IF NOT EXISTS sticker_fingerprints(id TEXT PRIMARY KEY,fingerprint TEXT NOT NULL); CREATE TABLE IF NOT EXISTS collection_edits(id TEXT PRIMARY KEY,metadata TEXT NOT NULL); CREATE TABLE IF NOT EXISTS product_prices(sku TEXT PRIMARY KEY,uah INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS audit(id TEXT PRIMARY KEY,uid TEXT NOT NULL,action TEXT NOT NULL,target TEXT NOT NULL,detail TEXT NOT NULL,created INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS reports(id TEXT PRIMARY KEY,uid TEXT NOT NULL,item TEXT NOT NULL,reason TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',created INTEGER NOT NULL,UNIQUE(uid,item));`);
 if(!db.prepare('PRAGMA table_info(sticker_fingerprints)').all().some(column=>column.name==='appearance'))db.exec('ALTER TABLE sticker_fingerprints ADD COLUMN appearance TEXT');
 if(!db.prepare('PRAGMA table_info(catalog_edits)').all().some(column=>column.name==='withdrawn'))db.exec('ALTER TABLE catalog_edits ADD COLUMN withdrawn INTEGER NOT NULL DEFAULT 0');
}
export const isAdmin=(db,u)=>!!u&&!!db.prepare('SELECT 1 FROM admins WHERE uid=?').get(u.id);
export const blocked=(db,uid)=>!!db.prepare('SELECT 1 FROM blocked_users WHERE uid=?').get(uid);
export function mergedCatalog(db,base,all=false){const collections=new Map(base.collections.map(c=>[c.id,c]));for(const r of db.prepare('SELECT * FROM collection_edits').all())collections.set(r.id,JSON.parse(r.metadata));const items=new Map(base.items.map(i=>[i.id,i]));for(const r of db.prepare('SELECT id,metadata,hidden,withdrawn FROM catalog_edits').all()){if(r.withdrawn||(r.hidden&&!all))items.delete(r.id);else items.set(r.id,{...JSON.parse(r.metadata),...(all?{hidden:!!r.hidden}:{})})}return {collections:[...collections.values()],items:[...items.values()]}}
export function assetBytes(db,root,id){const r=db.prepare('SELECT png FROM catalog_edits WHERE id=?').get(id);return r?.png?Buffer.from(r.png):readFileSync(join(root,'assets',id+'.png'))}
export function audit(db,u,action,target,detail){db.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?)').run(randomUUID(),u.id,action,target,JSON.stringify(detail),Date.now())}
function transact(db,fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}

export function selectStickers(catalog, ids, max) {
  if (!Array.isArray(ids) || !ids.length || ids.length > max ||
      ids.some(id => typeof id !== 'string') || new Set(ids).size !== ids.length) {
    fail(`Select 1–${max} distinct stickers`);
  }
  const byId = new Map(catalog.items.map(item => [item.id, item]));
  const items = ids.map(id => byId.get(id));
  if (items.includes(undefined)) fail('A selected sticker was not found', 404);
  return items;
}

const drafts = new Map();
const draftLifetime = 30 * 60_000;

function requireAdmin(db, u) {
  if (!isAdmin(db, u) || blocked(db, u.id)) fail('Administrator access required', 403);
}

function catalogFingerprints(db, catalog) {
  const known = new Map(db.prepare('SELECT id,fingerprint,appearance FROM sticker_fingerprints').all().map(row => [row.id, row]));
  return catalog.items.filter(item => known.has(item.id)).map(item => ({ ...item, ...known.get(item.id) }));
}

async function fillFingerprints(db, root, base) {
  const known = new Set(db.prepare('SELECT id FROM sticker_fingerprints WHERE appearance IS NOT NULL').all().map(row => row.id));
  const artwork = db.prepare('SELECT png FROM catalog_edits WHERE id=?');
  const write = db.prepare('INSERT INTO sticker_fingerprints(id,fingerprint,appearance) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET appearance=excluded.appearance');
  for (const { id } of mergedCatalog(db, base, true).items) {
    if (known.has(id)) continue;
    const original = artwork.get(id)?.png;
    const preset = original ? undefined : base.fingerprints?.[id];
    const hash = preset ?? await stickerFingerprint(assetBytes(db, root, id), !original);
    const current = artwork.get(id)?.png;
    if ((!original && !current) || (original && current && Buffer.from(original).equals(current))) {
      write.run(id, hash.fingerprint, hash.appearance);
    }
  }
}

function nearest(candidate, options) {
  let match, closest = 4.5;
  const signature = Buffer.from(candidate.appearance, 'hex');
  for (const item of options) {
    if (!item.appearance) continue;
    const other = Buffer.from(item.appearance, 'hex');
    const distance = signature.reduce((sum, value, i) => sum + Math.abs(value - other[i]), 0) / signature.length;
    if (distance < closest) { match = item; closest = distance; }
  }
  return match?.name;
}

export async function importStickers(db, base, root, u, body) {
  requireAdmin(db, u);
  const premium = !!flag(body.premium);
  if (!mergedCatalog(db, base, true).collections.some(collection => collection.id === body.category)) fail('Unknown collection');
  const { candidates, skipped } = await prepareStickerImport(body);
  if (candidates.length) await fillFingerprints(db, root, base);
  requireAdmin(db, u);
  const now = Date.now();
  for (const [id, draft] of drafts) {
    if (draft.expires < now || draft.uid === u.id) drafts.delete(id);
  }
  if (drafts.size >= 4) fail('Too many open imports. Try again shortly.', 429);
  const known = catalogFingerprints(db, mergedCatalog(db, base, true));
  const byHash = new Map(known.map(item => [item.fingerprint, item]));
  const prepared = [], duplicates = [];
  for (const [id, candidate] of candidates.entries()) {
    const existing = byHash.get(candidate.fingerprint);
    if (existing) {
      duplicates.push({ name: candidate.name, existingId: existing.id, existingName: existing.name });
      continue;
    }
    const similarTo = nearest(candidate, known);
    prepared.push({ ...candidate, id, similarTo });
    const entry = { id, name: candidate.name, fingerprint: candidate.fingerprint, appearance: candidate.appearance };
    byHash.set(entry.fingerprint, entry);
    known.push(entry);
  }
  const draftId = randomUUID();
  if (prepared.length) drafts.set(draftId, { uid: u.id, category: body.category, expires: now + draftLifetime, prepared });
  return { draftId, skipped, duplicates, candidates: prepared.map(({ id, name, preview, similarTo }) => ({ id, name, preview, similarTo, premium })) };
}

export async function publishImport(db, base, root, u, { draftId, items }) {
  requireAdmin(db, u);
  if (typeof draftId!=='string') fail('Import preview expired',404);
  const draft = drafts.get(draftId);
  const completed = db.prepare('SELECT uid,result FROM import_batches WHERE id=?').get(draftId ?? '');
  if (completed?.uid === u.id) return JSON.parse(completed.result);
  if (!draft || draft.uid !== u.id || draft.expires < Date.now()) fail('Import preview expired', 404);
  if (!Array.isArray(items) || !items.length || items.length > draft.prepared.length ||
      new Set(items.map(item => item?.id)).size !== items.length) fail('Select stickers from this preview');
  const selected = items.map(item => {
    const candidate = draft.prepared.find(entry => entry.id === item?.id);
    if (!candidate) fail('Sticker not found in preview');
    return { candidate, name: str(item.name), premium: !!flag(item.premium), hidden: flag(item.hidden ?? false) };
  });
  await fillFingerprints(db, root, base);
  requireAdmin(db, u);
  const result = transact(db, () => {
    const already = db.prepare('SELECT result FROM import_batches WHERE id=?').get(draftId);
    if (already) return JSON.parse(already.result);
    const byHash = new Map(catalogFingerprints(db, mergedCatalog(db, base, true)).map(item => [item.fingerprint, item]));
    const insert = db.prepare('INSERT INTO catalog_edits(id,metadata,hidden,png) VALUES(?,?,?,?)');
    const writeHash = db.prepare('INSERT INTO sticker_fingerprints(id,fingerprint,appearance) VALUES(?,?,?)');
    const imported = [], duplicates = [];
    for (const { candidate, name, premium, hidden } of selected) {
      const match = byHash.get(candidate.fingerprint);
      if (match) {
        duplicates.push({ name, existingId: match.id, existingName: match.name });
        continue;
      }
      const id = 'custom-' + randomUUID();
      const metadata = { id, name, category: draft.category, premium, preview: candidate.preview, source: 'Administrator upload' };
      insert.run(id, JSON.stringify(metadata), hidden, candidate.png);
      writeHash.run(id, candidate.fingerprint, candidate.appearance);
      imported.push({ id, name });
    }
    const output = { id: draftId, imported, duplicates };
    db.prepare('INSERT INTO import_batches(id,uid,category,created,result) VALUES(?,?,?,?,?)')
      .run(draftId, u.id, draft.category, Date.now(), JSON.stringify(output));
    audit(db, u, 'sticker-import', draftId, { category: draft.category, imported: imported.length, duplicates: duplicates.length });
    return output;
  });
  drafts.delete(draftId);
  return result;
}

export function importHistory(db, u) {
  requireAdmin(db, u);
  return { batches: db.prepare('SELECT id,category,created,reverted,result FROM import_batches ORDER BY created DESC LIMIT 100').all()
    .map(({ result, ...batch }) => ({ ...batch, count: JSON.parse(result).imported.length })) };
}

export function revertImport(db, u, id) {
  requireAdmin(db, u);
  return transact(db, () => {
    const batch = db.prepare('SELECT * FROM import_batches WHERE id=?').get(typeof id === 'string' ? id : '');
    if (!batch) fail('Import batch not found', 404);
    if (batch.reverted) return { updated: 0 };
    const { imported } = JSON.parse(batch.result);
    const hide = db.prepare('UPDATE catalog_edits SET hidden=1, withdrawn=1 WHERE id=?');
    for (const item of imported) hide.run(item.id);
    db.prepare('UPDATE import_batches SET reverted=? WHERE id=?').run(Date.now(), id);
    audit(db, u, 'sticker-import-reverted', id, { count: imported.length });
    return { updated: imported.length };
  });
}

export function setStickerAccess(db, base, u, { ids, premium, category, hidden, names }) {
  requireAdmin(db, u);
  const paid = premium === undefined ? undefined : !!flag(premium);
  const visibility = hidden === undefined ? undefined : flag(hidden);
  if (names !== undefined && (!names || typeof names !== 'object' || Array.isArray(names))) fail('Invalid names');
  return transact(db, () => {
    const catalog = mergedCatalog(db, base, true);
    if (category !== undefined && !catalog.collections.some(collection => collection.id === category)) fail('Unknown collection');
    const items = selectStickers(catalog, ids, 500);
    const update = db.prepare(`INSERT INTO catalog_edits(id,metadata,hidden) VALUES(?,?,?)
      ON CONFLICT(id) DO UPDATE SET metadata=excluded.metadata,hidden=excluded.hidden`);
    for (const { hidden: previous, ...item } of items) {
      const name = names && Object.hasOwn(names, item.id) ? str(names[item.id]) : item.name;
      update.run(item.id, JSON.stringify({ ...item, name, names: name===item.name?item.names:undefined, category: category ?? item.category, premium: paid ?? item.premium }), visibility ?? +!!previous);
    }
    audit(db, u, 'sticker-access', 'catalog', { ids, premium: paid, category, hidden, names });
    return { updated: items.length };
  });
}

export function report(db,u,b,catalog){if(!catalog.items.some(i=>i.id===b.item))fail('Sticker not found',404);const reason=str(b.reason,500);db.prepare('INSERT INTO reports(id,uid,item,reason,created) VALUES(?,?,?,?,?) ON CONFLICT(uid,item) DO NOTHING').run(randomUUID(),u.id,b.item,reason,Date.now());return {ok:true}}
export async function adminRoute(db,base,u,p,m,b={}){if(!isAdmin(db,u))fail('Administrator access required',403);if(m==='GET'&&p==='/api/admin/overview'){const count=table=>db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;const c=mergedCatalog(db,base);return {users:count('users'),images:count('images'),collections:c.collections.length,stickers:c.items.length,payments:db.prepare('SELECT mode,status,currency,COUNT(*) count,COALESCE(SUM(amount_minor),0) amount_minor FROM payments GROUP BY mode,status,currency').all(),reports:db.prepare("SELECT COUNT(*) n FROM reports WHERE status='open'").get().n}}
if(m==='GET'&&p==='/api/admin/catalog')return mergedCatalog(db,base,true);
if(m==='GET'&&p==='/api/admin/users')return {users:db.prepare(`SELECT u.id,u.email,u.credits,u.premium_until,EXISTS(SELECT 1 FROM admins a WHERE a.uid=u.id) admin,EXISTS(SELECT 1 FROM blocked_users b WHERE b.uid=u.id) blocked FROM users u ORDER BY email LIMIT 500`).all()};
if(m==='GET'&&p==='/api/admin/payments')return {payments:db.prepare('SELECT p.id,p.sku,p.amount_minor,p.currency,p.mode,p.status,p.created,p.paid,COALESCE(u.email,\'Deleted account\') email FROM payments p LEFT JOIN users u ON u.id=p.uid ORDER BY p.created DESC LIMIT 250').all()};
if(m==='GET'&&p==='/api/admin/reports')return {reports:db.prepare('SELECT id,item,reason,status,created FROM reports ORDER BY created DESC LIMIT 250').all()};
if(m==='GET'&&p==='/api/admin/audit')return {audit:db.prepare('SELECT action,target,detail,created FROM audit ORDER BY created DESC LIMIT 250').all()};
if(m!=='POST')fail('Not found',404);
let png=null, preview;
if(p==='/api/admin/sticker'&&b.png){
 if(typeof b.png!=='string'||b.png.length>5600000||!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(b.png))fail('Valid PNG required');
 try {
  const raw=await decodeArtwork(Buffer.from(b.png.split(',')[1],'base64'));
  png=await resizeArtwork(raw,{requireAlpha:true});
  preview='data:image/png;base64,'+(await resizeArtwork(raw,{size:128})).toString('base64');
 } catch {fail('Invalid or opaque PNG; transparent PNG required')}
 requireAdmin(db,u);
}
return transact(db,()=>{const c=mergedCatalog(db,base,true);if(p==='/api/admin/collection'){const id=str(b.id,48);if(!/^[a-z0-9-]+$/.test(id))fail('Invalid collection ID');const meta={id,name:str(b.name,80),icon:str(b.icon,20),description:str(b.description,250)};db.prepare('INSERT INTO collection_edits VALUES(?,?) ON CONFLICT(id) DO UPDATE SET metadata=excluded.metadata').run(id,JSON.stringify(meta));audit(db,u,'collection',id,meta);return {ok:true}}
if(p==='/api/admin/sticker'){const existing=b.id?c.items.find(i=>i.id===b.id):null;if(b.id&&!existing)fail('Sticker not found',404);if(!c.collections.some(x=>x.id===b.category))fail('Unknown collection');const id=existing?.id||'custom-'+randomUUID();const meta={id,name:str(b.name,100),category:b.category,premium:!!flag(b.premium),source:existing?.source||'Administrator upload',preview:preview??existing?.preview};if(!png&&!existing)fail('Image required');const hidden=flag(b.hidden??false);db.prepare('INSERT INTO catalog_edits(id,metadata,hidden,png) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET metadata=excluded.metadata,hidden=excluded.hidden,png=COALESCE(excluded.png,catalog_edits.png)').run(id,JSON.stringify(meta),hidden,png);if(png)db.prepare('DELETE FROM sticker_fingerprints WHERE id=?').run(id);audit(db,u,'sticker',id,{name:meta.name,category:meta.category,premium:meta.premium,hidden,replaced:!!png});return {ok:true,id}}
if(p==='/api/admin/user'){const target=db.prepare('SELECT * FROM users WHERE id=?').get(b.id);if(!target)fail('User not found',404);if(isAdmin(db,target))fail('Administrator accounts cannot be changed here',403);const reason=str(b.reason,250);if(b.delta!==undefined){const delta=int(b.delta,-10000,10000);if(!changeCredits(db,b.id,delta,'admin-adjustment',randomUUID()))fail('Insufficient credits');}if(b.blocked!==undefined){if(flag(b.blocked)){db.prepare('INSERT INTO blocked_users VALUES(?) ON CONFLICT DO NOTHING').run(b.id);db.prepare('DELETE FROM sessions WHERE uid=?').run(b.id)}else db.prepare('DELETE FROM blocked_users WHERE uid=?').run(b.id)}if(b.days!==undefined){const days=int(b.days,0,365);db.prepare('UPDATE users SET premium_until=? WHERE id=?').run(days?Date.now()+days*86400000:0,b.id)}audit(db,u,'user',b.id,{reason,delta:b.delta,blocked:b.blocked,days:b.days});return {ok:true}}
if(p==='/api/admin/price'){if(!Object.hasOwn(products,b.sku))fail('Unknown product');const price=int(b.uah,1,100000);db.prepare('INSERT INTO product_prices VALUES(?,?) ON CONFLICT(sku) DO UPDATE SET uah=excluded.uah').run(b.sku,price);audit(db,u,'price',b.sku,{uah:price});return {ok:true}}
if(p==='/api/admin/report'){if(!['resolved','dismissed'].includes(b.status))fail('Invalid status');if(!db.prepare('UPDATE reports SET status=? WHERE id=?').run(b.status,b.id).changes)fail('Report not found',404);audit(db,u,'report',b.id,{status:b.status});return {ok:true}}
fail('Not found',404)})}

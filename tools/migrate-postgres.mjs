import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../database.mjs';
import { paymentEnvironment } from '../payments.mjs';

const root = fileURLToPath(new URL('../',import.meta.url));
const data = process.env.DATA_DIR || join(root,'data');
const file = join(data,'app.sqlite');
const url = process.env.DATABASE_URL;
if (!url || !existsSync(file)) throw Error('Set DATABASE_URL and DATA_DIR to the existing stopped SQLite installation');
const old = new DatabaseSync(file,{readOnly:true});
const excluded = new Set(['sessions','email_tokens','mfa_setup','telegram_challenges','sticker_links','request_limits','sqlite_sequence']);
const safeName = name => {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw Error('Unexpected SQL identifier');
  return name;
};
let target;
try {
  old.exec('BEGIN');
  const tables = old.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(row=>safeName(row.name));
  if (!tables.includes('users')) throw Error('SQLite source has no MojiGlobe users table');
  if (tables.includes('jobs') && old.prepare("SELECT 1 FROM jobs WHERE status='pending' LIMIT 1").get()) {
    throw Error('Wait for pending generation jobs to finish or recover before migrating');
  }
  const mode = tables.includes('payment_meta') ? old.prepare("SELECT value FROM payment_meta WHERE key='environment'").get()?.value : undefined;
  const expected = paymentEnvironment(process.env.PAYMENT_MODE,process.env.DEMO_MODE!=='0');
  if (mode && mode!==expected) throw Error('Source and destination payment environments differ');
  if (!mode && expected!=='demo') throw Error('The SQLite source has no verified payment environment marker');
  for (const {id} of old.prepare('SELECT id FROM images').iterate()) {
    if (!/^[a-f0-9-]{36}$/.test(id) || !existsSync(join(data,id+'.png'))) throw Error('Source image file is missing or invalid: '+id);
  }
  const init = spawnSync(process.execPath,[join(root,'server.mjs'),'--init-db'],{env:process.env,stdio:'inherit',windowsHide:true});
  if (init.status!==0) throw Error('Could not initialize the PostgreSQL schema');
  target=openDatabase(null,{url});
  target.exec('BEGIN IMMEDIATE');
  try {
    const destinations = target.prepare("SELECT table_name AS name FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE'").all();
    for (const {name} of destinations) {
      if (name!=='payment_meta' && target.prepare(`SELECT 1 FROM ${safeName(name)} LIMIT 1`).get()) {
        throw Error('The PostgreSQL destination must be empty');
      }
    }
    for (const table of tables) {
      if (excluded.has(table)) continue;
      if (!destinations.some(row=>row.name===table)) throw Error('Unsupported SQLite table: '+table);
      const fields = old.prepare(`PRAGMA table_info(${table})`).all().map(row=>safeName(row.name));
      const fieldList = fields.join(',');
      const insert = target.prepare(`INSERT INTO ${table}(${fieldList}) VALUES(${fields.map(()=>'?').join(',')})${table==='payment_meta'?' ON CONFLICT DO NOTHING':''}`);
      for (const row of old.prepare(`SELECT ${fieldList} FROM ${table}`).iterate()) {
        insert.run(...fields.map(field=>row[field]));
      }
    }
    target.exec('COMMIT');
  } catch (error) { target.exec('ROLLBACK'); throw error; }
  console.log('SQLite records copied to PostgreSQL. Generated images continue to use DATA_DIR.');
} finally {
  target?.close();
  old.close();
}

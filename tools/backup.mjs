import { copyFileSync, mkdirSync, renameSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync, backup } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { openDatabase } from '../database.mjs';

const project = dirname(dirname(fileURLToPath(import.meta.url)));
const data = realpathSync(process.env.DATA_DIR || join(project,'data'));
if (!process.env.BACKUP_DIR) throw Error('Set BACKUP_DIR to a protected backup destination');
const destination = resolve(process.env.BACKUP_DIR);
mkdirSync(destination,{recursive:true,mode:0o700});
const inside = relative(data,realpathSync(destination));
if (!inside || (!isAbsolute(inside) && !inside.startsWith('..'))) throw Error('BACKUP_DIR must be outside DATA_DIR');
const name = new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8);
const partial = join(destination,'.partial-'+name);
mkdirSync(partial,{mode:0o700});
const dbPath = join(data,'app.sqlite');
const url=process.env.DATABASE_URL;
const lock = openDatabase(dbPath,{url});
const source = openDatabase(dbPath,{url,readOnly:true});
try {
  lock.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
  const images = source.prepare('SELECT id FROM images').all();
  if(url){
    const connection=new URL(url);
    const env={...process.env,PGHOST:connection.hostname,PGPORT:connection.port||'5432',
      PGDATABASE:decodeURIComponent(connection.pathname.slice(1)),PGUSER:decodeURIComponent(connection.username),
      PGPASSWORD:decodeURIComponent(connection.password),PGSSLMODE:connection.searchParams.get('sslmode')||'verify-full',PGCONNECT_TIMEOUT:'10'};
    delete env.DATABASE_URL;
    const dump=spawnSync(process.env.PG_DUMP_PATH||'pg_dump',['--format=custom','--file',join(partial,'app.dump')],{env,stdio:'inherit',windowsHide:true});
    if(dump.status!==0)throw Error('PostgreSQL backup failed');
  }else await backup(source,join(partial,'app.sqlite'));
  for (const { id } of images) {
    if (!/^[a-f0-9-]{36}$/.test(id) || basename(id) !== id) throw Error('Invalid image ID in backup');
    copyFileSync(join(data,id+'.png'),join(partial,id+'.png'));
  }
  if (!url) {
    const snapshot = new DatabaseSync(join(partial,'app.sqlite'));
    try {
      if (snapshot.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw Error('Backup integrity check failed');
    } finally { snapshot.close(); }
  }
  renameSync(partial,join(destination,name));
  console.log('Backup completed: '+name);
} finally {
  source.close();
  lock.close();
}

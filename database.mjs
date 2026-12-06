import { DatabaseSync } from 'node:sqlite';
import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads';

function postgresSQL(sql) {
  sql = sql.trimStart();
  if (/^PRAGMA (journal_mode|busy_timeout)/i.test(sql)) {
    sql = sql.replace(/^PRAGMA (?:journal_mode|busy_timeout)[^;]*;?\s*/i,'');
  }
  const columns = sql.match(/^PRAGMA table_info\(([a-z_]+)\)$/i);
  if (columns) return `SELECT column_name AS name, data_type AS postgres_type FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='${columns[1]}'`;
  if (sql.includes('sqlite_master')) {
    sql = 'SELECT 1 FROM information_schema.tables WHERE table_schema=current_schema() AND table_name=' + sql.split(/\bname\s*=\s*/i).at(-1);
  }
  if (sql === 'BEGIN IMMEDIATE') return "BEGIN; SET LOCAL lock_timeout='6s'; SELECT pg_advisory_xact_lock(hashtext(current_schema()),207026)";
  if (/^(?:CREATE|ALTER) TABLE/i.test(sql)) {
    sql = sql.replace(/\bINTEGER\b/g,'BIGINT').replace(/\bBLOB\b/g,'BYTEA')
      .replace(/ADD COLUMN /g,'ADD COLUMN IF NOT EXISTS ');
  }
  let parameter = 0;
  return sql.replace(/'(?:''|[^'])*'|\?/g, token => token === '?' ? '$' + (++parameter) : token);
}

export function openDatabase(path, { url = process.env.DATABASE_URL, readOnly = false } = {}) {
  if (!url) return new DatabaseSync(path,{readOnly,timeout:5000});
  const { port1, port2 } = new MessageChannel();
  const signal = new Int32Array(new SharedArrayBuffer(4));
  const worker = new Worker(new URL('./postgres-worker.mjs',import.meta.url),{
    workerData:{url,readOnly,port:port2,signal},transferList:[port2]
  });
  worker.on('error',()=>{});
  let closed = false;
  function invoke(action, sql, args) {
    if (closed) throw Error('PostgreSQL connection closed');
    port1.postMessage({action,sql,args});
    const state = Atomics.wait(signal,0,0,12_000);
    if (state === 'timed-out') {
      closed = true;
      port1.close();
      void worker.terminate();
      throw Object.assign(Error('PostgreSQL request timed out'),{code:'PG_WORKER_TIMEOUT'});
    }
    Atomics.store(signal,0,0);
    const result = receiveMessageOnPort(port1)?.message;
    if (!result?.ok) throw Object.assign(Error(result?.message || 'PostgreSQL operation failed'),{code:result?.code});
    return result.value;
  }
  try { invoke('connect'); }
  catch (error) {
    closed = true;
    port1.close();
    void worker.terminate();
    throw error;
  }
  worker.unref();
  port1.unref();
  return {
    prepare(sql) {
      const translated = postgresSQL(sql);
      const query = args => invoke('query',translated,args);
      return {
        get: (...args) => query(args).rows[0],
        all: (...args) => query(args).rows,
        run: (...args) => ({changes:query(args).rowCount})
      };
    },
    exec(sql) {
      const translated = postgresSQL(sql);
      if (translated.trim()) invoke('query',translated,[]);
    },
    close() {
      if (closed) return;
      try { invoke('close'); } finally { closed=true; port1.close(); void worker.terminate(); }
    }
  };
}

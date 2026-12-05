import { workerData } from 'node:worker_threads';
import pg from 'pg';

const { url,readOnly,port,signal } = workerData;
const number = value => {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw Error('Database value is outside the safe integer range');
  return parsed;
};
pg.types.setTypeParser(20,number);
pg.types.setTypeParser(1700,number);
let client, disconnected=true, inTransaction=false;

async function connect() {
  const next = new pg.Client({
    connectionString:url,application_name:'mojiglobe',connectionTimeoutMillis:6000,
    statement_timeout:8000,query_timeout:9000,keepAlive:true
  });
  client = next;
  const disconnect = () => { if (client===next) disconnected=true; };
  next.on('error',disconnect);
  next.on('end',disconnect);
  await next.connect();
  if (readOnly) await next.query('SET default_transaction_read_only=on');
  disconnected=false;
}

port.on('message',async ({action,sql,args})=>{
  try {
    let value;
    if (action==='connect') {
      await connect();
    } else if (action==='close') {
      await client.end();
    } else {
      const begins = sql.startsWith('BEGIN;');
      const finishes = sql==='COMMIT'||sql==='ROLLBACK';
      try {
        if (disconnected && inTransaction) {
          if (sql!=='ROLLBACK') throw Object.assign(Error('PostgreSQL transaction was interrupted'),{code:'PG_TRANSACTION_DISCONNECTED'});
        } else {
          if (disconnected) await connect();
          const result = await client.query(sql,args);
          value = Array.isArray(result) ? {rows:[],rowCount:0} : { rows:result.rows,rowCount:result.rowCount };
          if (begins) inTransaction=true;
        }
      } catch (error) {
        if (begins && !disconnected) await client.query('ROLLBACK').catch(()=>{});
        throw error;
      } finally {
        if (finishes) inTransaction=false;
      }
    }
    port.postMessage({ok:true,value});
  } catch (error) {
    port.postMessage({ok:false,code:error.code,message:action==='connect'?'PostgreSQL connection failed':error.message});
  } finally {
    Atomics.store(signal,0,1);
    Atomics.notify(signal,0);
  }
});

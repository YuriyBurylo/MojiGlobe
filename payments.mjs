import {setupCredits, changeCredits} from './credits.mjs';
import {promoQuote,rewardReferral,event} from './growth.mjs';
import {randomUUID} from 'node:crypto';
import {wayForPayConfig, wayForPayCheckout, verifyWayForPayNotification, wayForPayAcknowledgement, readWayForPayStatus} from './wayforpay.mjs';
export const DAY=86400000;
export const products=Object.freeze({
 premium:{name:'Premium · 30 days',usd:2.99,uah:129,credits:0,days:30},
 annual:{name:'Premium · 365 days',usd:19.99,uah:849,credits:0,days:365},
 mini:{name:'Mini credits',usd:2.99,uah:129,credits:10,days:0},
 starter:{name:'Starter credits',usd:5.99,uah:259,credits:25,days:0},
 standard:{name:'Standard credits',usd:9.99,uah:429,credits:50,days:0},
 advanced:{name:'Advanced credits',usd:17.99,uah:769,credits:100,days:0},
 power:{name:'Power credits',usd:39.99,uah:1699,credits:250,days:0},
 plus:{name:'AI Plus · 30 days',usd:9.99,uah:429,credits:50,days:30},
 creator:{name:'Creator Pro · 30 days',usd:24.99,uah:1069,credits:150,days:30},
});
const err=(message,status=400)=>Object.assign(Error(message),{status});
const isWayForPay = mode => mode === 'wayforpay' || mode === 'wayforpay-sandbox';
export function paymentEnvironment(mode, demo) {
  if (demo) return 'demo';
  if (mode === 'wayforpay-sandbox') return 'wayforpay-sandbox';
  if (mode === 'liqpay-sandbox') return 'sandbox';
  return 'live';
}
export const validOrderId = id => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
export function paymentConfig(env, demo) {
  const mode = env.PAYMENT_MODE || (demo ? 'demo' : 'disabled');
  if (!['demo', 'disabled'].includes(mode) && !isWayForPay(mode)) throw Error('Invalid PAYMENT_MODE');
  if ((mode === 'demo' && !demo) || (isWayForPay(mode) && demo)) {
    throw Error('WayForPay requires DEMO_MODE=0; simulated checkout requires DEMO_MODE=1');
  }
  return isWayForPay(mode) ? wayForPayConfig(env, mode) : { mode };
}

export function setupPayments(db, mode, demo) {
  setupCredits(db);
  db.exec('CREATE TABLE IF NOT EXISTS payment_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
  transaction(db, () => {
    const prior = db.prepare("SELECT value FROM payment_meta WHERE key='environment'").get();
    const environment = paymentEnvironment(mode,demo);
    if (prior && prior.value !== environment) throw Error('Use separate databases for demo, sandbox and live');
    if (!prior && !demo && db.prepare('SELECT COUNT(*) AS n FROM users').get().n) {
      throw Error('Legacy data may contain simulated purchases. Start with a fresh payment database.');
    }
    if (!db.prepare('PRAGMA table_info(users)').all().some(column => column.name === 'premium_until')) {
      db.exec('ALTER TABLE users ADD COLUMN premium_until INTEGER NOT NULL DEFAULT 0');
      if (demo) db.prepare('UPDATE users SET premium_until=? WHERE premium=1').run(Date.now()+30*DAY);
    }
    db.exec(`
      CREATE TABLE IF NOT EXISTS payments(
        id TEXT PRIMARY KEY, uid TEXT NOT NULL, sku TEXT NOT NULL, amount_minor INTEGER NOT NULL,
        currency TEXT NOT NULL, credits INTEGER NOT NULL, days INTEGER NOT NULL, mode TEXT NOT NULL,
        status TEXT NOT NULL, created INTEGER NOT NULL, paid INTEGER, provider_status TEXT,
        provider_id TEXT, request_id TEXT, UNIQUE(uid,request_id)
      );
      CREATE INDEX IF NOT EXISTS payments_uid ON payments(uid,created);
      CREATE UNIQUE INDEX IF NOT EXISTS payments_provider_id ON payments(provider_id) WHERE provider_id IS NOT NULL;
    `);
    const columns = db.prepare('PRAGMA table_info(payments)').all();
    const legacyTimestamps = ['created','paid'].filter(name =>
      columns.some(column => column.name === name && column.postgres_type === 'integer'));
    if (legacyTimestamps.length) {
      const changes = legacyTimestamps.map(name => `ALTER COLUMN ${name} TYPE BIGINT`);
      db.exec(`ALTER TABLE payments ${changes.join(', ')}`);
    }
    db.prepare('INSERT INTO payment_meta VALUES(?,?) ON CONFLICT DO NOTHING').run('environment',environment);
  });
}
export const isPremium=u=>!!u&&u.premium_until>Date.now();
export const listProducts=(db)=>Object.entries(products).map(([sku,p])=>({sku,...p,uah:db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='product_prices'").get()?db.prepare('SELECT uah FROM product_prices WHERE sku=?').get(sku)?.uah??p.uah:p.uah}));
function transaction(db,fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}
function grant(db, order, providerId = null, status = 'success') {
  const now = Date.now();
  const updated = db.prepare(`
    UPDATE payments SET status='paid',paid=?,provider_status=?,provider_id=?
    WHERE id=? AND status IN ('pending','failed')
  `).run(now,status,providerId,order.id);
  if (!updated.changes) return false;
  db.prepare(`
    UPDATE users SET premium_until=CASE WHEN ?>0
      THEN (CASE WHEN premium_until>? THEN premium_until ELSE ? END)+?
      ELSE premium_until END WHERE id=?
  `).run(order.days,now,now,order.days*DAY,order.uid);
  changeCredits(db,order.uid,order.credits,'purchase',order.id);
  rewardReferral(db,order.uid,order.mode);
  event(db,'payment_paid');
  return true;
}

export function checkout(db, config, uid, sku, requestId, promo, expectedMinor, language) {
  if (config.mode === 'disabled') throw err('Payments are disabled',503);
  if (!Object.hasOwn(products,sku)) throw err('Unknown product');
  if (requestId !== undefined && (typeof requestId !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(requestId))) {
    throw err('Invalid checkout request ID');
  }
  const product = listProducts(db).find(entry => entry.sku === sku);
  const order = transaction(db, () => {
    const existing = requestId ? db.prepare('SELECT * FROM payments WHERE uid=? AND request_id=?').get(uid,requestId) : null;
    if (existing) {
      if (existing.sku !== sku || existing.mode !== config.mode) throw err('Request ID already used',409);
      return existing;
    }
    const discount = promoQuote(db,uid,promo,product.uah*100);
    if (expectedMinor !== undefined && expectedMinor !== discount.minor) throw err('Price changed; confirm the updated amount',409);
    const id = randomUUID();
    db.prepare(`
      INSERT INTO payments(id,uid,sku,amount_minor,currency,credits,days,mode,status,created,request_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)
    `).run(id,uid,sku,discount.minor,'UAH',product.credits,product.days,config.mode,'pending',Date.now(),requestId||null);
    if (discount.code) db.prepare('INSERT INTO redemptions VALUES(?,?,?)').run(id,discount.code,uid);
    event(db,'checkout_created');
    if (config.mode === 'demo') grant(db,db.prepare('SELECT * FROM payments WHERE id=?').get(id));
    return db.prepare('SELECT * FROM payments WHERE id=?').get(id);
  });
  const result = {orderId:order.id,status:order.status,demo:config.mode==='demo'};
  if (!isWayForPay(config.mode) || order.status !== 'pending') return result;
  return {...result,checkout:wayForPayCheckout(config,order,product,language)};
}

function cents(value) {
  if (!['string','number'].includes(typeof value) || !/^\d{1,10}(?:\.\d{1,2})?$/.test(String(value))) return NaN;
  const [whole, fraction = ''] = String(value).split('.');
  return Number(whole)*100+Number(fraction.padEnd(2,'0'));
}

function applyWayForPayStatus(db, config, payment, statusLookup = false) {
  const status = payment.transactionStatus;
  if (typeof status !== 'string' || !/^[a-z]{1,32}$/i.test(status)) throw err('Invalid WayForPay status');
  const normalized = status.toLowerCase();
  const reversed = ['refunded','voided','refundinprocessing'].includes(normalized);
  // The optional refund total is trusted only on the direct provider API response.
  const refundReported = statusLookup && cents(payment.refundAmount) > 0;
  return transaction(db, () => {
    const order = db.prepare('SELECT * FROM payments WHERE id=? AND mode=?').get(payment.orderReference,config.mode);
    if (!order) throw err('Unknown order',404);
    const amount = cents(payment.amount);
    const partialRefund = reversed && amount > 0 && amount < order.amount_minor;
    if (payment.currency !== order.currency || (amount !== order.amount_minor && !partialRefund)) {
      throw err('Amount or currency mismatch',409);
    }
    const providerId = 'wayforpay:' + order.id;
    if (reversed || refundReported) {
      db.prepare("UPDATE payments SET status='review',provider_status=?,provider_id=? WHERE id=?")
        .run(refundReported && !reversed ? 'Partial refund' : status,providerId,order.id);
      return;
    }
    if (normalized === 'approved') {
      if (String(payment.reasonCode) !== '1100') throw err('Invalid success result',409);
      grant(db,order,providerId,status);
      return;
    }
    const next = ['declined','expired'].includes(normalized) ? 'failed' : 'pending';
    db.prepare("UPDATE payments SET status=?,provider_status=? WHERE id=? AND status IN ('pending','failed')")
      .run(next,status,order.id);
  });
}

export async function callback(db, config, payment, request = fetch) {
  if (!isWayForPay(config.mode)) throw err('WayForPay disabled',404);
  verifyWayForPayNotification(config,payment);
  const id = payment.orderReference;
  if (!validOrderId(id)) throw err('Unknown order',404);
  if (config.mode === 'wayforpay-sandbox') {
    // The demo signing key is public. Confirm notifications against the provider API.
    if (!db.prepare('SELECT id FROM payments WHERE id=? AND mode=?').get(id,config.mode)) throw err('Unknown order',404);
    const confirmed = await readWayForPayStatus(config,id,request);
    if (!confirmed) throw err('WayForPay could not confirm this order',502);
    applyWayForPayStatus(db,config,confirmed,true);
  } else {
    applyWayForPayStatus(db,config,payment);
  }
  return wayForPayAcknowledgement(config,id);
}

export async function checkPayment(db, config, id, {uid, request = fetch} = {}) {
  if (!isWayForPay(config.mode)) throw err('WayForPay disabled',404);
  const order = db.prepare('SELECT uid FROM payments WHERE id=? AND mode=?').get(id,config.mode);
  if (!order || (uid !== undefined && uid !== order.uid)) throw err('Unknown order',404);
  const payment = await readWayForPayStatus(config,id,request);
  if (payment) applyWayForPayStatus(db,config,payment,true);
  return db.prepare('SELECT id,status,provider_status FROM payments WHERE id=?').get(id);
}
export function history(db,uid){return db.prepare('SELECT id,sku,amount_minor,currency,credits,days,mode,status,created,paid,provider_status FROM payments WHERE uid=? ORDER BY created DESC LIMIT 100').all(uid)}

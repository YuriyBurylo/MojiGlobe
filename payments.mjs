import {setupCredits, changeCredits} from './credits.mjs';
import {promoQuote,rewardReferral,event} from './growth.mjs';
import {createHash,timingSafeEqual,randomUUID} from 'node:crypto';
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
const liqPayVersion = 7;
const liqPayCheckoutUrl = 'https://www.liqpay.ua/api/3/checkout';
const liqPayApiUrl = 'https://www.liqpay.ua/api/request';
export const isLiqPay = mode => mode === 'liqpay' || mode === 'liqpay-sandbox';
export const paymentEnvironment = (mode, demo) => demo ? 'demo' : mode === 'liqpay-sandbox' ? 'sandbox' : 'live';
export const validOrderId = id => typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
export const sign=(data,key)=>createHash('sha3-256').update(key+data+key).digest('base64');
export function encode(payload,key){const data=Buffer.from(JSON.stringify(payload)).toString('base64');return {data,signature:sign(data,key)}}
export function decode(data,signature,key){if(typeof data!=='string'||typeof signature!=='string'||data.length>32000)throw err('Invalid callback');const expected=Buffer.from(sign(data,key));const got=Buffer.from(signature);if(got.length!==expected.length||!timingSafeEqual(expected,got))throw err('Invalid signature',403);try{return JSON.parse(Buffer.from(data,'base64').toString('utf8'))}catch{throw err('Invalid callback data')}}
export function paymentConfig(env, demo) {
  const mode = env.PAYMENT_MODE || (demo ? 'demo' : 'disabled');
  if (!['demo', 'disabled'].includes(mode) && !isLiqPay(mode)) throw Error('Invalid PAYMENT_MODE');
  if ((mode === 'demo' && !demo) || (isLiqPay(mode) && demo)) {
    throw Error('LiqPay requires DEMO_MODE=0; simulated checkout requires DEMO_MODE=1');
  }
  const config = {
    mode,
    publicKey: env.LIQPAY_PUBLIC_KEY?.trim(),
    privateKey: env.LIQPAY_PRIVATE_KEY?.trim(),
    origin: env.PUBLIC_BASE_URL,
  };
  if (!isLiqPay(mode)) return config;
  if (!config.publicKey || !config.privateKey || !config.origin || env.SECURE_COOKIE !== '1') {
    throw Error('LiqPay requires merchant keys, PUBLIC_BASE_URL and SECURE_COOKIE=1');
  }
  const url = new URL(config.origin);
  if (url.protocol !== 'https:' || url.origin !== config.origin) {
    throw Error('PUBLIC_BASE_URL must be an HTTPS origin, without a path or trailing slash');
  }
  const sandbox = mode === 'liqpay-sandbox';
  if ([config.publicKey, config.privateKey].some(key => /^sandbox_/i.test(key) !== sandbox)) {
    throw Error(sandbox ? 'LiqPay sandbox requires two sandbox_ keys' : 'LiqPay production requires live merchant keys');
  }
  return config;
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
      if (existing.sku !== sku) throw err('Request ID already used',409);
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
  if (!isLiqPay(config.mode) || order.status !== 'pending') return result;
  const payload = {
    version: liqPayVersion,
    public_key: config.publicKey,
    action: 'pay',
    amount: (order.amount_minor/100).toFixed(2),
    currency: order.currency,
    description: 'MojiGlobe '+product.name,
    order_id: order.id,
    language: language === 'uk' ? 'uk' : 'en',
    server_url: config.origin+'/api/payments/liqpay/callback',
    result_url: config.origin+'/payment-return?order='+order.id,
  };
  return {...result,checkout:{url:liqPayCheckoutUrl,...encode(payload,config.privateKey)}};
}

function cents(value) {
  if (!['string','number'].includes(typeof value) || !/^\d{1,10}(?:\.\d{1,2})?$/.test(String(value))) return NaN;
  const [whole, fraction = ''] = String(value).split('.');
  return Number(whole)*100+Number(fraction.padEnd(2,'0'));
}

function applyLiqPayStatus(db, config, payment) {
  if (!payment || payment.public_key !== config.publicKey || !validOrderId(payment.order_id)) {
    throw err('Merchant or order mismatch',403);
  }
  const status = payment.status;
  if (typeof status !== 'string' || !/^[a-z0-9_]{1,80}$/.test(status)) throw err('Invalid LiqPay status');
  if (status === 'sandbox' && config.mode !== 'liqpay-sandbox') throw err('Unexpected sandbox status',409);
  const succeeded = status === 'success' || status === 'sandbox';
  const reversed = ['reversed','refund','refunded','chargeback'].includes(status);
  return transaction(db, () => {
    const order = db.prepare('SELECT * FROM payments WHERE id=? AND mode=?').get(payment.order_id,config.mode);
    if (!order) throw err('Unknown order',404);
    if (payment.currency !== order.currency || cents(payment.amount) !== order.amount_minor) {
      throw err('Amount or currency mismatch',409);
    }
    if (succeeded || reversed) {
      const paymentId = payment.payment_id;
      const numericId = Number.isSafeInteger(paymentId) && paymentId > 0;
      if ((typeof paymentId !== 'string' && !numericId) || !/^[a-zA-Z0-9_-]{1,128}$/.test(paymentId)) {
        throw err('Missing or invalid payment ID');
      }
      const providerId = String(paymentId);
      if (order.provider_id && order.provider_id !== providerId) throw err('Payment ID mismatch',409);
      if (db.prepare('SELECT id FROM payments WHERE provider_id=? AND id<>?').get(providerId,order.id)) {
        throw err('Payment ID already applied',409);
      }
      if (reversed) {
        db.prepare("UPDATE payments SET status='review',provider_status=?,provider_id=? WHERE id=?").run(status,providerId,order.id);
        return {ok:true,review:true};
      }
      if ((payment.result !== undefined && payment.result !== 'ok') ||
          (payment.action !== undefined && payment.action !== 'pay')) {
        throw err('Invalid success result',409);
      }
      if (order.status === 'review') return {ok:true,review:true};
      return {ok:true,granted:grant(db,order,providerId,status)};
    }
    if (!['paid','review'].includes(order.status)) {
      const next = ['failure','error','try_again'].includes(status) ? 'failed' : 'pending';
      db.prepare('UPDATE payments SET status=?,provider_status=? WHERE id=?').run(next,status,order.id);
    }
    return {ok:true,granted:false};
  });
}

export function callback(db, config, fields) {
  if (!isLiqPay(config.mode)) throw err('LiqPay disabled',404);
  return applyLiqPayStatus(db,config,decode(fields.data,fields.signature,config.privateKey));
}

export async function checkPayment(db, config, id, {uid, request = fetch} = {}) {
  if (!isLiqPay(config.mode)) throw err('LiqPay disabled',404);
  const order = db.prepare('SELECT uid FROM payments WHERE id=? AND mode=?').get(id,config.mode);
  if (!order || (uid !== undefined && uid !== order.uid)) throw err('Unknown order',404);
  const fields = encode({
    version: liqPayVersion,
    public_key: config.publicKey,
    action: 'status',
    order_id: id,
  },config.privateKey);
  let payment;
  try {
    const response = await request(liqPayApiUrl,{
      method:'POST',
      body:new URLSearchParams(fields),
      signal:AbortSignal.timeout(8000),
      redirect:'error',
    });
    if (!response.ok) throw Error('LiqPay HTTP error');
    payment = await response.json();
  } catch {
    throw err('Could not check payment with LiqPay. Try again shortly.',502);
  }
  if (!(payment?.result === 'error' && payment.err_code === 'payment_not_found')) {
    if (payment?.result !== 'ok' || payment.order_id !== id) throw err('LiqPay could not confirm this order',502);
    applyLiqPayStatus(db,config,payment);
  }
  return db.prepare('SELECT id,status,provider_status FROM payments WHERE id=?').get(id);
}
export function history(db,uid){return db.prepare('SELECT id,sku,amount_minor,currency,credits,days,mode,status,created,paid,provider_status FROM payments WHERE uid=? ORDER BY created DESC LIMIT 100').all(uid)}

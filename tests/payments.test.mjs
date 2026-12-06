import {test} from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {checkout,callback,encode,setupPayments,isPremium,paymentConfig,DAY,sign} from '../payments.mjs';
const config={mode:'liqpay',publicKey:'merchant-test',privateKey:'test-private',origin:'https://example.com'};
function dbNew(mode='liqpay'){const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE users(id TEXT PRIMARY KEY,credits INTEGER DEFAULT 2,premium INTEGER DEFAULT 0)');setupPayments(db,mode,false);db.exec("INSERT INTO users(id) VALUES('u'),('other')");return db}
const usr=db=>db.prepare("SELECT * FROM users WHERE id='u'").get();
const fields=(order,patch={})=>encode({public_key:config.publicKey,order_id:order.orderId,status:'success',amount:'429.00',currency:'UAH',payment_id:'transaction-1',...patch},config.privateKey);
test('signed checkout, amount frozen, duplicate and forged callback protection, refund review',()=>{const db=dbNew();try{const o=checkout(db,config,'u','plus','idempotent-123456');assert.equal(o.status,'pending');assert.equal(usr(db).credits,2);const data=JSON.parse(Buffer.from(o.checkout.data,'base64'));assert.equal(data.version,7);assert.equal(data.amount,'429.00');assert.equal(data.server_url,'https://example.com/api/payments/liqpay/callback');assert.equal(o.checkout.signature,sign(o.checkout.data,config.privateKey));assert.equal(checkout(db,config,'u','plus','idempotent-123456').orderId,o.orderId);assert.throws(()=>checkout(db,config,'u','mini','idempotent-123456'));assert.throws(()=>callback(db,config,{...fields(o),signature:'wrong'}));assert.throws(()=>callback(db,config,fields(o,{amount:'1.00'})));assert.throws(()=>callback(db,config,fields(o,{currency:'USD'})));assert.throws(()=>callback(db,config,fields(o,{public_key:'different'})));assert.equal(callback(db,config,fields(o,{status:'processing'})).granted,false);assert.equal(usr(db).credits,2);assert.equal(callback(db,config,fields(o)).granted,true);assert.equal(usr(db).credits,52);assert.ok(isPremium(usr(db)));const until=usr(db).premium_until;assert.equal(callback(db,config,fields(o)).granted,false);assert.equal(usr(db).premium_until,until);assert.equal(usr(db).credits,52);const o2=checkout(db,config,'u','plus','idempotent-123457');assert.throws(()=>callback(db,config,fields(o2)));callback(db,config,fields(o2,{payment_id:'transaction-2'}));assert.equal(usr(db).premium_until,until+30*DAY);callback(db,config,fields(o,{status:'reversed'}));assert.equal(db.prepare('SELECT status FROM payments WHERE id=?').get(o.orderId).status,'review');assert.equal(callback(db,config,fields(o)).review,true);db.prepare("UPDATE users SET premium_until=? WHERE id='u'").run(Date.now()-100);assert.equal(isPremium(usr(db)),false);}finally{db.close()}});
test('annual pass, disabled mode, demo/live isolation and configuration',()=>{const db=dbNew();try{const o=checkout(db,config,'u','annual','annual-123456789');callback(db,config,fields(o,{amount:'849.00'}));assert.ok(usr(db).premium_until>Date.now()+364*DAY);assert.throws(()=>checkout(db,{mode:'disabled'},'u','mini'));assert.throws(()=>setupPayments(db,'demo',true));assert.throws(()=>paymentConfig({PAYMENT_MODE:'liqpay'},true));assert.throws(()=>paymentConfig({PAYMENT_MODE:'liqpay'},false));assert.throws(()=>paymentConfig({PAYMENT_MODE:'demo'},false));}finally{db.close()}});

test('LiqPay sandbox uses test credentials and an isolated database',()=>{
  const env={
    PAYMENT_MODE:'liqpay-sandbox',
    LIQPAY_PUBLIC_KEY:'sandbox_test_public',
    LIQPAY_PRIVATE_KEY:'sandbox_test_private',
    SECURE_COOKIE:'1',
    PUBLIC_BASE_URL:'https://sandbox.example.test',
  };
  const sandbox=paymentConfig(env,false);
  assert.throws(()=>paymentConfig({...env,LIQPAY_PRIVATE_KEY:'live-key'},false),/sandbox_ keys/);
  assert.throws(()=>paymentConfig({...env,PAYMENT_MODE:'liqpay'},false),/live merchant keys/);
  assert.throws(()=>paymentConfig(env,true),/DEMO_MODE=0/);
  const db=dbNew(sandbox.mode);
  const live=dbNew();
  try {
    assert.throws(()=>setupPayments(db,'liqpay',false),/separate databases/);
    assert.throws(()=>setupPayments(live,sandbox.mode,false),/separate databases/);
    const sandboxOrder=checkout(db,sandbox,'u','plus','sandbox-test-001',undefined,undefined,'uk');
    const payload=JSON.parse(Buffer.from(sandboxOrder.checkout.data,'base64'));
    assert.equal(payload.public_key,env.LIQPAY_PUBLIC_KEY);
    assert.equal(payload.language,'uk');
    assert.equal(payload.result_url,env.PUBLIC_BASE_URL+'/payment-return?order='+sandboxOrder.orderId);
    const notification=encode({
      public_key:sandbox.publicKey,order_id:sandboxOrder.orderId,status:'sandbox',
      amount:'429.00',currency:'UAH',payment_id:123456,
    },sandbox.privateKey);
    assert.equal(callback(db,sandbox,notification).granted,true);
    assert.equal(callback(db,sandbox,notification).granted,false);
    assert.equal(usr(db).credits,52);
    const liveOrder=checkout(live,config,'u','plus');
    assert.throws(()=>callback(live,config,fields(liveOrder,{status:'sandbox'})),/Unexpected sandbox status/);
    assert.equal(usr(live).credits,2);
  } finally {
    db.close();
    live.close();
  }
});

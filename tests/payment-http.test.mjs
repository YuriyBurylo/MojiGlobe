import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';

const mockWayForPay = `
  import assert from 'node:assert/strict';
  import { createHmac } from 'node:crypto';
  import { readFileSync } from 'node:fs';
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.wayforpay.com/api');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers['Content-Type'], 'application/json');
    const query = JSON.parse(options.body);
    const key = process.env.WAYFORPAY_MERCHANT_SECRET_KEY;
    assert.equal(query.merchantSignature, createHmac('md5', key)
      .update(query.merchantAccount+';'+query.orderReference).digest('hex'));
    assert.equal(query.merchantAccount, process.env.WAYFORPAY_MERCHANT_ACCOUNT);
    assert.equal(query.transactionType, 'CHECK_STATUS');
    assert.equal(query.apiVersion, 1);
    const state = JSON.parse(readFileSync(process.env.TEST_WAYFORPAY_STATE, 'utf8'));
    const payment = state[query.orderReference];
    return Response.json(payment || {reasonCode:1127});
  };
`;

test('WayForPay HTTP checkout, signed callbacks and authenticated status reconciliation', async () => {
  const data = mkdtempSync(join(tmpdir(), 'mojiglobe-payment-'));
  const providerState = join(data, 'wayforpay.json');
  const responses = {};
  const env = {
    ...process.env, DATABASE_URL:'', HOST:'127.0.0.1', PORT:'0', DATA_DIR:data,
    DEMO_MODE:'0', PAYMENT_MODE:'wayforpay', SECURE_COOKIE:'1', PUBLIC_BASE_URL:'https://example.test',
    WAYFORPAY_MERCHANT_ACCOUNT:'fake-merchant', WAYFORPAY_MERCHANT_SECRET_KEY:'fake-private',
    TEST_WAYFORPAY_STATE:providerState,
    REQUIRE_VERIFIED_EMAIL:'0', REQUIRE_ADMIN_MFA:'0',
  };
  const sign = fields => createHmac('md5', env.WAYFORPAY_MERCHANT_SECRET_KEY).update(fields.join(';')).digest('hex');
  const notification = (id, transactionStatus = 'Approved', patch = {}) => {
    const payment = {
      merchantAccount:env.WAYFORPAY_MERCHANT_ACCOUNT, orderReference:id, transactionStatus,
      amount:'429.00', currency:'UAH', authCode:'123456', cardPan:'44****1212', reasonCode:1100, ...patch,
    };
    payment.merchantSignature = sign([
      payment.merchantAccount, payment.orderReference, payment.amount, payment.currency,
      payment.authCode, payment.cardPan, payment.transactionStatus, payment.reasonCode,
    ]);
    return payment;
  };
  const updateProvider = (id, status, patch) => {
    responses[id] = notification(id,status,patch);
    writeFileSync(providerState, JSON.stringify(responses));
  };
  writeFileSync(providerState, '{}');
  const preload = 'data:text/javascript,'+encodeURIComponent(mockWayForPay);
  const child = spawn(process.execPath, ['--import', preload, 'server.mjs'], {env, stdio:['ignore','pipe','pipe']});
  const exited = once(child, 'exit');
  try {
    const base = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Server startup timed out')), 10000);
      child.once('error', reject);
      exited.then(() => { clearTimeout(timeout); reject(Error('Server stopped')); }, reject);
      child.stdout.on('data', chunk => {
        const match = String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) {
          clearTimeout(timeout);
          resolve(match[0]);
        }
      });
    });
    const req = (path, body, cookie) => fetch(base+path, {
      headers:{...(cookie ? {Cookie:cookie} : {}), ...(body ? {'Content-Type':'application/json'} : {})},
      ...(body ? {method:'POST', body:JSON.stringify(body)} : {}),
    });
    const password = 'test-password';
    async function register(email) {
      const response = await req('/api/register',{email,password});
      assert.equal(response.status,200);
      return response.headers.get('set-cookie').split(';')[0];
    }
    const customer = await register('buyer@example.test');
    const other = await register('other@example.test');
    const currentUser = async () => (await (await req('/api/me',undefined,customer)).json()).user;
    const buy = async requestId => (await (await req('/api/checkout',{sku:'plus',requestId},customer)).json());
    const postCallback = (fields, contentType = 'application/json') => fetch(base+'/api/payments/wayforpay/callback', {
      method:'POST', headers:{Origin:'https://secure.wayforpay.com','Content-Type':contentType}, body:JSON.stringify(fields),
    });

    const first = await buy('test-order-1234567');
    assert.equal(first.status,'pending');
    assert.equal(first.user.credits,2);
    assert.equal(first.checkout.fields.orderReference,first.orderId);
    const returnUrl = '/payment-return?order='+first.orderId;
    const redirect = await fetch(base+returnUrl,{method:'POST',redirect:'manual'});
    assert.equal(redirect.status,303);
    assert.equal(redirect.headers.get('location'),'/?payment='+first.orderId+'#orders');
    assert.equal((await currentUser()).premium,false);
    const signed = notification(first.orderId);
    assert.equal((await postCallback({...signed,merchantSignature:'wrong'})).status,403);
    const acknowledgement = await postCallback(signed,'application/x-www-form-urlencoded');
    assert.equal(acknowledgement.status,200);
    const ack = await acknowledgement.json();
    assert.equal(ack.signature,sign([first.orderId,'accept',ack.time]));
    assert.equal((await postCallback(signed)).status,200);
    assert.equal((await currentUser()).credits,52);
    assert.equal((await req('/api/download/african-05',undefined,customer)).status,200);
    assert.equal((await req('/api/download/african-05',undefined,other)).status,403);

    const second = await buy('test-order-2345678');
    const check = '/api/orders/'+second.orderId+'/check';
    assert.equal((await req(check,{})).status,401);
    assert.equal((await req(check,{},other)).status,404);
    assert.equal((await (await req(check,{},customer)).json()).order.status,'pending');
    assert.equal((await currentUser()).credits,52);
    updateProvider(second.orderId,'Declined',{reasonCode:1101});
    assert.equal((await (await req(check,{},customer)).json()).order.status,'failed');
    assert.equal((await currentUser()).credits,52);
    updateProvider(second.orderId,'Approved',{orderReference:first.orderId});
    assert.equal((await req(check,{},customer)).status,502);
    updateProvider(second.orderId,'Approved',{amount:'430.00'});
    assert.equal((await req(check,{},customer)).status,409);
    assert.equal((await currentUser()).credits,52);
    updateProvider(second.orderId,'Approved');
    const [checked, callback] = await Promise.all([req(check,{},customer),postCallback(notification(second.orderId))]);
    assert.equal(checked.status,200);
    assert.equal((await checked.json()).order.status,'paid');
    assert.equal(callback.status,200);
    assert.equal((await currentUser()).credits,102);
    updateProvider(second.orderId,'InProcessing',{reasonCode:1131});
    assert.equal((await (await req(check,{},customer)).json()).order.status,'paid');

    const adminCheck = '/api/admin/payments/'+second.orderId+'/check';
    assert.equal((await req(adminCheck,{},other)).status,403);
    const operatorEmail = 'operator@example.test';
    await register(operatorEmail);
    execFileSync(process.execPath,['tools/admin.mjs','grant',operatorEmail],{env});
    const login = await req('/api/login',{email:operatorEmail,password});
    const operator = login.headers.get('set-cookie').split(';')[0];
    updateProvider(second.orderId,'Refunded');
    assert.equal((await (await req(adminCheck,{},operator)).json()).order.status,'review');
    assert.equal((await postCallback(notification(second.orderId))).status,200);
    assert.equal((await currentUser()).credits,102);
    const {orders} = await (await req('/api/orders',undefined,customer)).json();
    assert.deepEqual(orders.map(order => order.status),['review','paid']);
    assert.equal((await (await req('/api/orders',undefined,other)).json()).orders.length,0);
  } finally {
    child.kill();
    await exited;
    rmSync(data,{recursive:true,force:true});
  }
});

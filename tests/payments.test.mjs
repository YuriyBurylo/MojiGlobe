import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { callback, checkout, DAY, isPremium, paymentConfig, setupPayments } from '../payments.mjs';

const env = {
  PAYMENT_MODE: 'wayforpay',
  WAYFORPAY_MERCHANT_ACCOUNT: 'mojiglobe-checkout',
  WAYFORPAY_MERCHANT_SECRET_KEY: 'local-fixture-key',
  PUBLIC_BASE_URL: 'https://example.com',
  SECURE_COOKIE: '1',
};
const config = paymentConfig(env, false);
const testEnv = {
  ...env,
  PAYMENT_MODE: 'wayforpay-sandbox',
  WAYFORPAY_MERCHANT_ACCOUNT: 'test_merch_n1',
  WAYFORPAY_MERCHANT_SECRET_KEY: 'flk3409refn54t54t*FNJRET',
};
const signature = (secret, parts) => createHmac('md5', secret).update(parts.join(';')).digest('hex');

function database(mode = config.mode) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE users(id TEXT PRIMARY KEY,credits INTEGER DEFAULT 2,premium INTEGER DEFAULT 0)');
  setupPayments(db, mode, false);
  db.exec("INSERT INTO users(id) VALUES('customer')");
  return db;
}

const customer = db => db.prepare("SELECT * FROM users WHERE id='customer'").get();
const status = (db, id) => db.prepare('SELECT status FROM payments WHERE id=?').get(id).status;

function notice(config, order, overrides = {}) {
  const data = {
    merchantAccount: config.merchant,
    orderReference: order.orderId,
    amount: '429.00',
    currency: 'UAH',
    authCode: '123456',
    cardPan: '44****1212',
    transactionStatus: 'Approved',
    reasonCode: '1100',
    ...overrides,
  };
  data.merchantSignature = signature(config.secret, [
    data.merchantAccount, data.orderReference, data.amount, data.currency,
    data.authCode, data.cardPan, data.transactionStatus, data.reasonCode,
  ]);
  return data;
}

test('signed checkout, stored price, callback validation and exactly-once entitlements', async () => {
  const db = database();
  try {
    const order = checkout(db, config, 'customer', 'plus', 'idempotent-123456', undefined, undefined, 'uk');
    const { url, fields } = order.checkout;
    assert.equal(url, 'https://secure.wayforpay.com/pay');
    assert.equal(fields.language, 'UA');
    assert.equal(fields.merchantDomainName, 'example.com');
    assert.equal(fields.amount, '429');
    assert.equal(fields['productPrice[]'], fields.amount);
    assert.equal(fields.serviceUrl, 'https://example.com/api/payments/wayforpay/callback');
    assert.equal(fields.returnUrl, 'https://example.com/payment-return?order=' + order.orderId);
    assert.equal(fields.merchantSignature, signature(config.secret, [
      config.merchant, config.domain, order.orderId, fields.orderDate, '429', 'UAH',
      'MojiGlobe AI Plus · 30 days', 1, '429',
    ]));
    const retry = checkout(db, config, 'customer', 'plus', 'idempotent-123456');
    assert.equal(retry.orderId, order.orderId);
    assert.equal(retry.checkout.fields.orderDate, fields.orderDate);
    assert.throws(() => checkout(db, config, 'customer', 'mini', 'idempotent-123456'), /already used/);
    await assert.rejects(callback(db, config, { ...notice(config, order), merchantSignature: 'invalid' }), /Invalid signature/);
    await assert.rejects(callback(db, config, notice(config, order, { merchantAccount: 'other' })), /mismatch/);
    await assert.rejects(callback(db, config, notice(config, order, { amount: '1.00' })), /mismatch/);
    await assert.rejects(callback(db, config, notice(config, order, { currency: 'USD' })), /mismatch/);
    await assert.rejects(callback(db, config, notice(config, order, { reasonCode: '1101' })), /Invalid success/);
    await callback(db, config, notice(config, order, { transactionStatus: 'WaitingAuthComplete' }));
    assert.equal(customer(db).credits, 2);

    const ack = await callback(db, config, notice(config, order));
    assert.equal(ack.status, 'accept');
    assert.equal(ack.orderReference, order.orderId);
    assert.equal(ack.signature, signature(config.secret, [order.orderId, 'accept', ack.time]));
    assert.equal(status(db, order.orderId), 'paid');
    assert.ok(isPremium(customer(db)));
    const until = customer(db).premium_until;
    await callback(db, config, notice(config, order));
    assert.equal(customer(db).credits, 52);
    assert.equal(customer(db).premium_until, until);

    await callback(db, config, notice(config, order, { transactionStatus: 'Refunded', amount: 100 }));
    await callback(db, config, notice(config, order));
    assert.equal(status(db, order.orderId), 'review');
    assert.equal(customer(db).credits, 52);
  } finally {
    db.close();
  }
});

test('annual pass, disabled checkout and separate payment databases', async () => {
  const live = database('disabled');
  try {
    setupPayments(live, 'wayforpay', false);
    const order = checkout(live, config, 'customer', 'annual');
    await callback(live, config, notice(config, order, { amount: '849' }));
    assert.ok(customer(live).premium_until > Date.now() + 364 * DAY);
    assert.throws(() => checkout(live, { mode: 'disabled' }, 'customer', 'mini'), /disabled/);
    assert.throws(() => setupPayments(live, 'demo', true), /separate databases/);
    assert.throws(() => setupPayments(live, 'wayforpay-sandbox', false), /separate databases/);
    assert.throws(() => setupPayments(live, 'liqpay-sandbox', false), /separate databases/);
    assert.throws(() => paymentConfig(env, true), /DEMO_MODE=0/);
    assert.throws(() => paymentConfig({ ...env, WAYFORPAY_MERCHANT_SECRET_KEY: '' }, false), /merchant credentials/);
    assert.throws(() => paymentConfig({ ...env, PAYMENT_MODE: 'liqpay' }, false), /Invalid PAYMENT_MODE/);
  } finally {
    live.close();
  }
});

test('public sandbox credentials cannot authorize live payments or unconfirmed callbacks', async () => {
  const sandbox = paymentConfig(testEnv, false);
  assert.throws(() => paymentConfig({ ...env, PAYMENT_MODE: sandbox.mode }, false), /test merchant credentials/);
  assert.throws(() => paymentConfig({ ...testEnv, PAYMENT_MODE: 'wayforpay' }, false), /live merchant credentials/);
  assert.throws(() => paymentConfig({ ...env, WAYFORPAY_MERCHANT_SECRET_KEY: sandbox.secret }, false), /live merchant credentials/);
  const db = database(sandbox.mode);
  try {
    assert.throws(() => setupPayments(db, 'wayforpay', false), /separate databases/);
    const order = checkout(db, sandbox, 'customer', 'plus');
    const signed = notice(sandbox, order);
    await assert.rejects(callback(db, sandbox, signed, async () => Response.json({ reasonCode: 1127 })), /could not confirm/);
    assert.equal(customer(db).credits, 2);
    await callback(db, sandbox, signed, async () => Response.json(signed));
    assert.equal(customer(db).credits, 52);
  } finally {
    db.close();
  }
});

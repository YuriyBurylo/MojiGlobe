import { createHmac, timingSafeEqual } from 'node:crypto';

const checkoutUrl = 'https://secure.wayforpay.com/pay';
const statusUrl = 'https://api.wayforpay.com/api';
const testMerchant = 'test_merch_n1';
// Public test credential documented by WayForPay. It must never authorize live orders.
const publicTestKey = 'flk3409refn54t54t*FNJRET';

const error = (message, status) => Object.assign(new Error(message), { status });
const sign = (key, fields) => createHmac('md5', key).update(fields.join(';'), 'utf8').digest('hex');

export function wayForPayConfig(env, mode) {
  const merchant = env.WAYFORPAY_MERCHANT_ACCOUNT?.trim();
  const secret = env.WAYFORPAY_MERCHANT_SECRET_KEY?.trim();
  const origin = env.PUBLIC_BASE_URL;
  if (!merchant || !/^[a-zA-Z0-9_.-]{1,128}$/.test(merchant) || !secret || !origin || env.SECURE_COOKIE !== '1') {
    throw new Error('WayForPay requires merchant credentials, PUBLIC_BASE_URL and SECURE_COOKIE=1');
  }
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin) {
    throw new Error('PUBLIC_BASE_URL must be an HTTPS origin, without a path or trailing slash');
  }
  if (mode === 'wayforpay-sandbox' && (merchant !== testMerchant || secret !== publicTestKey)) {
    throw new Error('WayForPay sandbox requires the published test merchant credentials');
  }
  if (mode === 'wayforpay' && (/^(test|sandbox)_/i.test(merchant) || secret === publicTestKey)) {
    throw new Error('WayForPay live mode requires approved live merchant credentials');
  }
  return { mode, merchant, secret, origin, domain: url.hostname };
}

export function wayForPayCheckout(config, order, product, language) {
  const amount = String(order.amount_minor / 100);
  const orderDate = Math.floor(order.created / 1000);
  const label = 'MojiGlobe ' + product.name;
  const fields = {
    merchantAccount: config.merchant,
    merchantAuthType: 'SimpleSignature',
    merchantDomainName: config.domain,
    merchantTransactionType: 'SALE',
    merchantTransactionSecureType: 'AUTO',
    apiVersion: 1,
    orderReference: order.id,
    orderDate,
    amount,
    currency: order.currency,
    'productName[]': label,
    'productCount[]': 1,
    'productPrice[]': amount,
    language: language === 'uk' ? 'UA' : 'EN',
    serviceUrl: config.origin + '/api/payments/wayforpay/callback',
    returnUrl: config.origin + '/payment-return?order=' + order.id,
  };
  fields.merchantSignature = sign(config.secret, [
    config.merchant, config.domain, order.id, orderDate, amount, order.currency, label, 1, amount,
  ]);
  return { url: checkoutUrl, fields };
}

export function verifyWayForPayNotification(config, payment) {
  if (payment?.merchantAccount !== config.merchant || typeof payment.orderReference !== 'string') {
    throw error('Merchant or order mismatch', 403);
  }
  const fields = [
    payment.merchantAccount, payment.orderReference, payment.amount, payment.currency,
    payment.authCode ?? '', payment.cardPan ?? '', payment.transactionStatus, payment.reasonCode,
  ];
  if (fields.some(value => !['string', 'number'].includes(typeof value) || String(value).includes(';')) ||
      typeof payment.merchantSignature !== 'string' || !/^[a-f0-9]{32}$/i.test(payment.merchantSignature)) {
    throw error('Invalid signature', 403);
  }
  const expected = Buffer.from(sign(config.secret, fields), 'hex');
  if (!timingSafeEqual(expected, Buffer.from(payment.merchantSignature, 'hex'))) {
    throw error('Invalid signature', 403);
  }
}

export function wayForPayAcknowledgement(config, orderReference) {
  const status = 'accept';
  const time = Math.floor(Date.now() / 1000);
  return { orderReference, status, time, signature: sign(config.secret, [orderReference, status, time]) };
}

export async function readWayForPayStatus(config, orderReference, request = fetch) {
  let payment;
  try {
    const response = await request(statusUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transactionType: 'CHECK_STATUS',
        merchantAccount: config.merchant,
        orderReference,
        merchantSignature: sign(config.secret, [config.merchant, orderReference]),
        apiVersion: 1,
      }),
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    });
    if (!response.ok) throw new Error('WayForPay HTTP error');
    payment = await response.json();
  } catch {
    throw error('Could not check payment with WayForPay. Try again shortly.', 502);
  }
  if (String(payment?.reasonCode) === '1127' && !payment.transactionStatus) return null;
  if (payment?.orderReference !== orderReference) throw error('WayForPay could not confirm this order', 502);
  verifyWayForPayNotification(config, payment);
  return payment;
}

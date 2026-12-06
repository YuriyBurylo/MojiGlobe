import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, createHmac, randomBytes, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { createServer as httpsServer } from 'node:https';
import { request as httpRequest } from 'node:http';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { chromium, devices } from 'playwright-core';
import pg from 'pg';
import selfsigned from 'selfsigned';
import smtp from 'smtp-server';
import sharp from 'sharp';

const database = process.env.ACCEPTANCE_DATABASE_URL || '';
if (database) {
  const connection = new URL(database);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(connection.hostname), 'The acceptance database must be local');
  assert.match(connection.pathname, /^\/mojiglobe_acceptance_[a-z0-9_]+$/, 'Use an empty database named mojiglobe_acceptance_*');
  const client = new pg.Client({ connectionString: database, connectionTimeoutMillis: 5000 });
  await client.connect();
  try {
    const { rowCount } = await client.query("SELECT 1 FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE'");
    assert.equal(rowCount, 0, 'The acceptance database must be empty');
  } finally {
    await client.end();
  }
}

const testRoot = await mkdtemp(join(tmpdir(), 'mojiglobe-browser-'));
const host = '127.0.0.1';
const { cert, private: key } = await selfsigned.generate([{ name: 'commonName', value: 'localhost' }], {
  notAfterDate: new Date(Date.now() + 86_400_000),
  extensions: [
    { name: 'basicConstraints', cA: true },
    { name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: host }] }
  ]
});
const caFile = join(testRoot, 'local-ca.pem');
await writeFile(caFile, cert);

const inbox = [];
const mail = new smtp.SMTPServer({
  secure: true, key, cert, authOptional: true,
  onData(stream, session, callback) {
    if (session.envelope.rcptTo.some(recipient => !recipient.address.endsWith('@example.test'))) {
      stream.resume();
      return callback(new Error('The test mail server only accepts example.test'));
    }
    const chunks = [];
    stream.on('data', chunk => chunks.push(chunk));
    stream.on('end', () => {
      inbox.push({ recipients: session.envelope.rcptTo.map(recipient => recipient.address), raw: Buffer.concat(chunks).toString('utf8') });
      callback();
    });
    stream.on('error', callback);
  }
});
await new Promise((resolve, reject) => {
  mail.once('error', reject);
  mail.listen(0, host, resolve);
});

let backendPort;
const proxy = httpsServer({ key, cert }, (req, res) => {
  const upstream = httpRequest({
    hostname: host, port: backendPort, method: req.method, path: req.url, headers: req.headers
  }, response => {
    res.writeHead(response.statusCode, response.headers);
    response.pipe(res);
  });
  upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  req.pipe(upstream);
});
proxy.listen(0, host);
await once(proxy, 'listening');
const origin = `https://${host}:${proxy.address().port}`;

const environment = {
  ...process.env,
  DATA_DIR: join(testRoot, 'data'), HOST: host, PORT: '0', DEMO_MODE: '1', PAYMENT_MODE: 'demo',
  PUBLIC_BASE_URL: origin, SECURE_COOKIE: '1', SEO_INDEXING: '0',
  DATABASE_URL: database, BACKUP_DIR: '',
  SMTP_URL: `smtps://localhost:${mail.server.address().port}`, MAIL_FROM: 'acceptance@example.test',
  NODE_EXTRA_CA_CERTS: caFile, REQUIRE_VERIFIED_EMAIL: '1',
  MFA_ENCRYPTION_KEY: randomBytes(32).toString('hex'), REQUIRE_ADMIN_MFA: '1',
  OPENAI_API_KEY: '', TELEGRAM_BOT_TOKEN: '', WHATSAPP_ACCESS_TOKEN: '', DISCORD_BOT_TOKEN: ''
};

function until(probe, description) {
  return (async () => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const match = await probe();
      if (match) return match;
      await pause(100);
    }
    throw Error('Waited for ' + description);
  })();
}

function browserAddress(email, action) {
  return until(() => {
    for (const entry of inbox.filter(message => message.recipients.includes(email))) {
      const body = entry.raw.replace(/=\r?\n/g, '').replace(/=3D/g, '=');
      const token = body.match(new RegExp(`#${action}=([a-f0-9]{64})`))?.[1];
      if (token) return origin + '/#' + action + '=' + token;
    }
  }, `${action} email for ${email}`);
}

function totp(base32, step = Math.floor(Date.now() / 30_000)) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...base32].map(letter => alphabet.indexOf(letter).toString(2).padStart(5, '0')).join('');
  const secret = Buffer.from(bits.match(/.{8}/g).map(byte => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  return String((mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

const app = spawn(process.execPath, ['server.mjs'], { env: environment, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
const exited = once(app, 'exit');
let output = '';
app.stderr.setEncoding('utf8');
app.stderr.on('data', chunk => { output += chunk; });
app.stdout.setEncoding('utf8');
app.stdout.on('data', chunk => { backendPort ||= Number(chunk.match(/127\.0\.0\.1:(\d+)/)?.[1]); });

let browser;
const pageErrors = [];
async function visit(context) {
  const page = await context.newPage();
  page.on('pageerror', error => pageErrors.push(error.message));
  page.setDefaultTimeout(15_000);
  const response = await page.goto(origin + '/?lang=en');
  assert.equal(response.status(), 200);
  assert.match(response.headers()['x-robots-tag'], /noindex/);
  await page.locator('#items .item').first().waitFor();
  return page;
}

async function api(page, pathname) {
  return page.evaluate(async url => {
    const response = await fetch(url);
    if (!response.ok) throw Error(url + ' returned ' + response.status);
    return response.json();
  }, pathname);
}

async function post(page, pathname, button, status = 200) {
  const [response] = await Promise.all([
    page.waitForResponse(item => new URL(item.url()).pathname === pathname && item.request().method() === 'POST'),
    button.click()
  ]);
  assert.equal(response.status(), status, `${pathname}: ${await response.text()}`);
  return response.json();
}

async function authenticate(page, email, password, options = {}) {
  const dialog = page.locator('#authdialog');
  if (!(await dialog.isVisible())) await page.locator('#account').getByRole('button', { name: 'Sign in' }).click();
  if (options.register) await dialog.locator('#toggleauth').click();
  for (const [selector, value] of [['#email', email], ['#password', password]]) {
    const input = dialog.locator(selector);
    if (await input.inputValue() !== value) await input.fill(value);
  }
  if (options.code) await dialog.locator('#authcode').fill(options.code);
  else await dialog.locator('#authcode').waitFor({ state: 'hidden' });
  return post(page, options.register ? '/api/register' : '/api/login', dialog.locator('#authsubmit'), options.status);
}

async function verifyEmail(page, email) {
  await page.goto(await browserAddress(email, 'verify'));
  await post(page, '/api/account/verify', page.locator('#linksubmit'));
  await page.locator('#linkdialog').waitFor({ state: 'hidden' });
  assert.equal((await api(page, '/api/me')).user.emailVerified, true);
}

try {
  await Promise.race([until(() => backendPort, 'app startup'), exited.then(() => { throw Error('App stopped before startup'); })]);
  const spki = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
  browser = await chromium.launch({
    ...(process.env.ACCEPTANCE_BROWSER_PATH ? { executablePath: process.env.ACCEPTANCE_BROWSER_PATH } : { channel: 'chrome' }),
    args: ['--ignore-certificate-errors-spki-list=' + createHash('sha256').update(spki).digest('base64')]
  });
  const context = await browser.newContext();
  const page = await visit(context);
  const catalog = await api(page, '/api/catalog');
  assert.equal(catalog.collections.length, 24);
  assert.equal(catalog.items.length, 1036);
  for (const [collection, firstSticker] of [
    ['Animals', 'Curious Cat'],
    ['Cars', 'City Hatchback'],
    ['Food & Drinks', 'Pizza Slice'],
  ]) {
    await page.locator('#collectionsgrid').getByRole('button', { name: new RegExp(collection) }).click();
    await page.locator('#items').getByRole('heading', { name: firstSticker, exact: true }).waitFor();
    assert.equal(await page.locator('#items .item').count(), 12);
    await page.locator('#items').getByRole('img', { name: firstSticker, exact: true }).evaluate(image => image.decode());
  }
  const mobile = await browser.newContext({ ...devices['Pixel 7'] });
  await mobile.addInitScript(() => {
    let text;
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText: async value => { text = value; },
      readText: async () => text
    } });
  });
  const phone = await visit(mobile);
  await phone.locator('#language').selectOption('uk');
  await phone.waitForURL(url => url.searchParams.get('lang') === 'uk');
  await phone.locator('#items .item').first().waitFor();
  assert.equal(await phone.locator('html').getAttribute('lang'), 'uk');
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, 'catalog overflows the mobile viewport');
  console.log('Desktop and mobile catalog, localization, HTTPS and noindex passed.');

  const email = 'customer@example.test', password = 'local-test-password-924';
  await authenticate(page, email, password, { register: true });
  const session = (await context.cookies()).find(cookie => cookie.name === 'el_session');
  assert.ok(session?.secure && session.httpOnly && session.sameSite === 'Strict');
  await page.locator('#prompt').fill('A cheerful mascot waving hello');
  await post(page, '/api/generate', page.locator('#genbutton'), 403);
  await verifyEmail(page, email);
  await page.locator('#prompt').fill('A cheerful mascot waving hello');
  await page.locator('#genkind').selectOption('pack');
  await post(page, '/api/generate-pack', page.locator('#genbutton'), 402);
  assert.equal((await api(page, '/api/credits')).balance, 2);
  await post(page, '/api/checkout', page.locator('#plan-mini button'));
  await until(async () => (await api(page, '/api/credits')).balance === 12, 'the credit balance after a demo checkout');
  await page.locator('#prompt').fill('A cheerful mascot waving hello');
  await page.locator('#genkind').selectOption('single');
  const generated = await post(page, '/api/generate', page.locator('#genbutton'));
  assert.equal(generated.user.credits, 11);
  await page.locator('#myimages img').first().waitFor();
  await until(() => page.locator('#myimages img').first().evaluate(image => image.complete && image.naturalWidth > 0), 'the generated image');
  await page.locator('#myimages').getByRole('button', { name: 'Messenger export' }).first().click();
  await page.locator('#exportformat').selectOption('telegram');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#exportgo').click()]);
  assert.match(download.suggestedFilename(), /telegram.*\.zip$/i);
  await page.locator('#exportdialog .close').click();
  const ledger = await api(page, '/api/credits');
  assert.deepEqual(ledger.transactions.map(entry => entry.kind).slice(0,3), ['generation', 'purchase', 'registration']);
  await page.locator('#genkind').selectOption('pack');
  const pack = await post(page, '/api/generate-pack', page.locator('#genbutton'));
  assert.equal(pack.images.length, 4);
  assert.equal(pack.user.credits, 7);
  await phone.goto(origin + '/?lang=en');
  await authenticate(phone, email, password);
  await phone.locator('#mypacks a[href^="/api/pack/"]').first().waitFor();
  await phone.locator('#mypacks').getByRole('button', { name: 'Messenger export' }).first().click();
  await phone.locator('#exportformat').selectOption('whatsapp');
  const [mobileZip] = await Promise.all([phone.waitForEvent('download'), phone.locator('#exportgo').click()]);
  assert.match(mobileZip.suggestedFilename(), /whatsapp.*\.zip$/i);
  const transfer = await post(phone, '/api/whatsapp/transfer', phone.locator('#whatsapptransfer'));
  assert.equal(await phone.evaluate(() => navigator.clipboard.readText()), transfer.url);
  const token = new URLSearchParams(new URL(transfer.url).hash.slice(1)).get('whatsapp');
  assert.ok(token);
  const assets = await phone.evaluate(async token => {
    const response = await fetch('/api/whatsapp/redeem', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token })
    });
    return { status: response.status, pack: await response.json() };
  }, token);
  assert.equal(assets.status, 200);
  assert.equal(assets.pack.stickers.length, 4);
  await mobile.close();
  console.log('Registration, email verification, demo checkout, credit limits, generation, ZIP exports and WhatsApp transfer passed.');

  const reset = await browser.newContext();
  const recovery = await visit(reset);
  await recovery.locator('#account').getByRole('button', { name: 'Sign in' }).click();
  await recovery.locator('#forgotpassword').click();
  await recovery.locator('#recoveryemail').fill(email);
  await post(recovery, '/api/account/forgot', recovery.locator('#recoveryform button'));
  await recovery.goto(await browserAddress(email, 'reset'));
  const newPassword = 'new-local-test-password-924';
  await recovery.locator('#newpassword').fill(newPassword);
  await post(recovery, '/api/account/reset', recovery.locator('#linksubmit'));
  assert.equal((await api(page, '/api/me')).user, null);
  await authenticate(recovery, email, password, { status: 401 });
  await authenticate(recovery, email, newPassword);
  await reset.close();
  console.log('Password reset invalidated the old password and existing session.');

  const adminContext = await browser.newContext();
  const admin = await visit(adminContext);
  const adminEmail = 'admin@example.test';
  await authenticate(admin, adminEmail, password, { register: true });
  await verifyEmail(admin, adminEmail);
  execFileSync(process.execPath, ['tools/admin.mjs', 'grant', adminEmail], { env: environment, windowsHide: true });
  await admin.reload();
  await authenticate(admin, adminEmail, password);
  await admin.locator('#account').getByRole('button', { name: 'Account settings' }).click();
  await admin.locator('#mfapassword').fill(password);
  const enrollment = await post(admin, '/api/account/mfa/start', admin.locator('#mfasetup button'));
  const step = Math.floor(Date.now() / 30_000);
  await admin.locator('#mfaenablecode').fill(totp(enrollment.secret, step - 1));
  await post(admin, '/api/account/mfa/enable', admin.locator('#mfacodeform button'));
  await admin.locator('#authdialog').waitFor();
  const challenge = await authenticate(admin, adminEmail, password, { status: 401 });
  assert.equal(challenge.code, 'mfa_required');
  await admin.locator('#authcode').waitFor();
  await authenticate(admin, adminEmail, password, { code: totp(enrollment.secret) });
  await admin.locator('#account').getByRole('link', { name: 'Admin' }).click();
  await admin.getByRole('button', { name: 'Catalog', exact: true }).click();
  const art = await sharp(Buffer.from('<svg width="80" height="80" xmlns="http://www.w3.org/2000/svg"><path d="M7 10H72V34H34V72H7Z" fill="#2acafe"/><circle cx="60" cy="60" r="12" fill="#f2471c"/></svg>')).png().toBuffer();
  await admin.locator('#importfiles').setInputFiles({ name: 'acceptance-fixture.png', mimeType: 'image/png', buffer: art });
  await admin.locator('#importcategory').selectOption('indian');
  const draft = await post(admin, '/api/admin/stickers/import', admin.getByRole('button', { name: 'Preview import' }));
  assert.equal(draft.candidates.length, 1);
  const title = 'Browser acceptance fixture';
  assert.ok(!(await api(admin, '/api/catalog')).items.some(item => item.name === title));
  await admin.locator('#reviewform input[data-name]').fill(title);
  const result = await post(admin, '/api/admin/stickers/publish', admin.getByRole('button', { name: 'Publish selected stickers' }));
  assert.equal(result.imported.length, 1);
  await until(async () => (await api(admin, '/api/catalog')).items.some(item => item.name === title), 'the published artwork');
  await admin.getByText('Import history', { exact: true }).click();
  admin.once('dialog', prompt => prompt.accept());
  await post(admin, '/api/admin/stickers/revert', admin.getByRole('button', { name: 'Revert batch' }).first());
  assert.ok(!(await api(admin, '/api/catalog')).items.some(item => item.name === title));
  assert.deepEqual(pageErrors, [], 'Unhandled exceptions occurred in browser scripts');
  console.log('Administrator MFA, bulk preview, publish and rollback passed.');

  if (!database || process.env.PG_DUMP_PATH) {
    const backupDir = join(testRoot, 'backups');
    execFileSync(process.execPath, ['tools/backup.mjs'], {
      env: { ...environment, BACKUP_DIR: backupDir }, windowsHide: true
    });
    const [snapshot] = await readdir(backupDir);
    const files = await readdir(join(backupDir, snapshot));
    assert.ok(files.includes(database ? 'app.dump' : 'app.sqlite'));
    assert.ok(files.includes(generated.id + '.png'));
    console.log('Backup contains the database and the image generated through the browser.');
  }
} catch (error) {
  if (output) console.error(output);
  throw error;
} finally {
  await browser?.close();
  app.kill();
  await exited;
  proxy.closeAllConnections();
  await new Promise(resolve => proxy.close(resolve));
  await new Promise(resolve => mail.close(resolve));
  await rm(testRoot, { recursive: true, force: true });
}

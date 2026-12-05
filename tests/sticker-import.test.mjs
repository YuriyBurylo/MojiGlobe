import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodePNG, encodePNG, zipFiles } from '../image-tools.mjs';
import sharp from 'sharp';
import { messengerIntegrations } from '../messenger-integrations.mjs';

function art(width, height, rectangles) {
  const pixels = Buffer.alloc(width * height * 4, 255);
  for (const [x, y, w, h, color] of rectangles) {
    for (let row = y; row < y + h; row++) {
      for (let col = x; col < x + w; col++) Buffer.from(color).copy(pixels, (row * width + col) * 4);
    }
  }
  return encodePNG(width, height, pixels);
}

const upload = (name, bytes) => ({ name, base64: bytes.toString('base64') });

test('admin bulk upload accepts PNG, WebP and ZIP, splits sheets and deduplicates before changing access', async () => {
  const data = mkdtempSync(join(tmpdir(), 'mojiglobe-import-'));
  const env = { ...process.env, DATA_DIR: data, HOST: '127.0.0.1', PORT: '0', DEMO_MODE: '1', PAYMENT_MODE: 'demo', TELEGRAM_BOT_TOKEN: '', WHATSAPP_ACCESS_TOKEN: '' };
  const child = spawn(process.execPath, ['server.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = once(child, 'exit');
  try {
    const [startup] = await Promise.race([once(child.stdout, 'data'), exited.then(() => { throw Error('Server did not start'); })]);
    const base = startup.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    let cookie;
    async function request(path, body, status = 200) {
      const headers = cookie ? { cookie } : {};
      if (body) headers['Content-Type'] = 'application/json';
      const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body) });
      assert.equal(response.status, status, await response.clone().text());
      if (response.headers.has('set-cookie')) cookie = response.headers.get('set-cookie').split(';')[0];
      return response;
    }

    const account = { email: 'import-admin@example.com', password: 'import-test-password' };
    await request('/api/register', account);
    await request('/api/admin/stickers/import', {}, 403);
    await request('/api/admin/messenger', undefined, 403);
    execFileSync(process.execPath, ['tools/admin.mjs', 'grant', account.email], { env });
    await request('/api/login', account);
    assert.deepEqual(await (await request('/api/admin/messenger')).json(), { telegram: false, whatsapp: false, discord: false });
    await request('/api/admin/messenger/telegram', { ids: ['indian-01'] }, 503);

    const sheet = art(72, 44, [[6, 10, 20, 22, [236, 44, 36]], [43, 10, 21, 22, [26, 90, 220]]]);
    const single = art(40, 40, [[9, 9, 21, 21, [50, 151, 45]]]);
    const webp = await sharp(single).webp({ lossless: true }).toBuffer();
    const zip = zipFiles([{ name: 'collection/green_heart.webp', bytes: webp }, { name: 'README.txt', bytes: Buffer.from('Fixture') }]);
    const path = '/api/admin/stickers/import';
    const input = {
      category: 'indian', premium: true, mode: 'auto',
      files: [upload('smiling_sheet.png', sheet), upload('repeated.png', sheet), upload('collection.zip', zip), upload('empty.png', Buffer.from('invalid'))]
    };
    const draft = await (await request(path, input)).json();
    assert.deepEqual(draft.candidates.map(item => item.name), ['Smiling Sheet 01', 'Smiling Sheet 02', 'Green Heart']);
    assert.equal(draft.duplicates.length, 2);
    assert.equal(draft.skipped[0].name, 'empty.png');
    const before = await (await request('/api/catalog')).json();
    assert.ok(!before.items.some(item => item.name === 'Green Heart'));
    const publish = { draftId: draft.draftId, items: draft.candidates.map(({id,name,premium}) => ({id,name,premium})) };
    const result = await (await request('/api/admin/stickers/publish', publish)).json();
    assert.deepEqual(await (await request('/api/admin/stickers/publish', publish)).json(), result);
    const ids = result.imported.map(item => item.id);
    const samePixels = await (await request(path, { category: 'indian', premium: false, files: [upload('green.png', single)] })).json();
    assert.equal(samePixels.duplicates[0].existingId, ids[2]);
    const seed = await (await request(path, {
      category: 'indian', premium: false, removeBackground: false,
      files: [upload('renamed.png', readFileSync('assets/indian-01.png'))]
    })).json();
    assert.equal(seed.duplicates[0].existingId, 'indian-01');

    const catalog = await (await request('/api/catalog')).json();
    const previews = catalog.items.filter(item => ids.includes(item.id));
    for (const preview of previews) {
      assert.equal(preview.premium, true);
      const image = decodePNG(Buffer.from(preview.preview.split(',')[1], 'base64'));
      assert.deepEqual([image.w, image.h, image.p[3]], [128, 128, 0]);
    }
    await request('/api/download/' + ids[0], undefined, 403);
    await request('/api/admin/stickers/access', { ids: [...ids, 'missing'], premium: false }, 404);
    await request('/api/download/' + ids[0], undefined, 403);
    assert.equal((await (await request('/api/admin/stickers/access', { ids, premium: false })).json()).updated, 3);
    const image = decodePNG(Buffer.from(await (await request('/api/download/' + ids[0])).arrayBuffer()));
    assert.deepEqual([image.w, image.h, image.p[3]], [512, 512, 0]);
    assert.deepEqual([...image.p.subarray((256 * 512 + 256) * 4, (256 * 512 + 256) * 4 + 4)], [236, 44, 36, 255]);
    const { batches } = await (await request('/api/admin/stickers/import-history')).json();
    assert.equal(batches[0].count, 3);
    await request('/api/admin/stickers/revert', { id: batches[0].id });
    await request('/api/download/' + ids[0], undefined, 404);
    const audit = await (await request('/api/admin/audit')).json();
    assert.ok(audit.audit.some(entry => entry.action === 'sticker-import'));
    assert.ok(audit.audit.some(entry => entry.action === 'sticker-access'));
  } finally {
    child.kill();
    await exited;
    rmSync(data, { recursive: true, force: true });
  }
});

test('Telegram creates and reuses installable sets and WhatsApp sends an uploaded static sticker', async () => {
  const fixture = { bytes: readFileSync('assets/indian-01.png') };
  const env = {
    TELEGRAM_BOT_TOKEN: '123:test-token', TELEGRAM_STICKER_OWNER_ID: '12345678',
    WHATSAPP_ACCESS_TOKEN: 'test-token', WHATSAPP_PHONE_NUMBER_ID: '987654321', WHATSAPP_GRAPH_API_VERSION: 'v99.0'
  };
  const urls = [];
  let savedSet;
  const integration = messengerIntegrations(env, async (url, init) => {
    urls.push(url);
    assert.equal(init.redirect, 'error');
    if (url.endsWith('/getMe')) return Response.json({ ok: true, result: { username: 'mojiglobe_test_bot' } });
    if (url.endsWith('/createNewStickerSet')) {
      const form = init.body;
      assert.equal(form.get('user_id'), env.TELEGRAM_STICKER_OWNER_ID);
      const stickers = JSON.parse(form.get('stickers'));
      assert.deepEqual(stickers, [{ sticker: 'attach://sticker0', format: 'static', emoji_list: ['🙂'] }]);
      const file = form.get('sticker0');
      assert.equal(file.type, 'image/webp');
      assert.ok(file.size <= 64000);
      assert.equal(form.get('sticker_type'), 'custom_emoji');
      if (savedSet) return Response.json({ ok: false, description: 'Name already occupied' }, { status: 400 });
      savedSet = { name: form.get('name'), title: form.get('title'), sticker_type: form.get('sticker_type'), stickers };
      return Response.json({ ok: true, result: true });
    }
    if (url.includes('/getStickerSet?')) return Response.json({ ok: true, result: savedSet });
    assert.equal(init.headers.Authorization, 'Bearer test-token');
    if (url.endsWith('/media')) {
      assert.equal(init.body.get('messaging_product'), 'whatsapp');
      const file = init.body.get('file');
      assert.equal(file.type, 'image/webp');
      assert.ok(file.size <= 100000);
      return Response.json({ id: 'test-media' });
    }
    assert.ok(url.endsWith('/messages'));
    assert.deepEqual(JSON.parse(init.body), {
      messaging_product: 'whatsapp', recipient_type: 'individual', to: '12025550123', type: 'sticker', sticker: { id: 'test-media' }
    });
    return Response.json({ messages: [{ id: 'wamid.test' }] });
  });
  const options = { title: 'Test pack', emoji: '🙂', format: 'telegram-emoji' };
  const telegram = await integration.publishTelegram([fixture], options);
  assert.match(telegram.installUrl, /^https:\/\/t\.me\/addemoji\/moji[a-f0-9]+_by_mojiglobe_test_bot$/);
  assert.deepEqual(await integration.publishTelegram([fixture], options), telegram);
  assert.deepEqual(await integration.sendWhatsApp(fixture, '+12025550123'), { messageId: 'wamid.test' });
  assert.equal(urls.length, 7);
});

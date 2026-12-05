import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { decodeArtwork } from '../art-images.mjs';
import { generateAI } from '../provider.mjs';

function installMockProvider(jpeg) {
  let moderatedPrompt;
  let awaitingImageReview = false;
  let refuseImage = false;
  globalThis.fetch = async (url, options) => {
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer cloudflare-test');
    if (url === 'https://api.cloudflare.com/client/v4/accounts/test-account/ai/run/@cf/cloudflare/clef-omni') {
      assert.equal(options.headers['Content-Type'], 'application/json');
      const { model, state, images, questions } = JSON.parse(options.body);
      assert.equal(model, 'clef-omni');
      assert.equal(questions.appropriate.type, 'noul');
      if (!images) {
        assert.equal(awaitingImageReview, false);
        moderatedPrompt = state;
      } else {
        assert.equal(awaitingImageReview, true);
        assert.equal(state, 'Generated sticker artwork');
        assert.match(images[0], /^data:image\/png;base64,iVBORw0KGgo/);
        awaitingImageReview = false;
      }
      const noul = images && refuseImage ? 0.4 : 0.99;
      return Response.json({ success: true, result: { answers: { appropriate: { type: 'noul', noul } } } });
    }
    assert.equal(url, 'https://api.cloudflare.com/client/v4/accounts/test-account/ai/run/@cf/black-forest-labs/flux-2-klein-4b');
    assert.equal(options.redirect, 'error');
    assert.ok(options.body instanceof FormData);
    const prompt = options.body.get('prompt');
    assert.ok(moderatedPrompt && prompt.includes(moderatedPrompt));
    assert.equal(awaitingImageReview, false);
    moderatedPrompt = undefined;
    assert.equal(options.body.get('width'), '512');
    assert.equal(options.body.get('height'), '512');
    const reference = options.body.get('input_image_0');
    assert.equal(!!reference, /Expression: (laughing joyfully|surprised|sending warm wishes)/.test(prompt));
    if (reference) {
      assert.equal(reference.type, 'image/png');
      const png = Buffer.from(await reference.arrayBuffer());
      assert.equal(png.readUInt32BE(16), 480);
      assert.equal(png.readUInt32BE(20), 480);
      if (prompt.includes('Quota check')) return new Response(null, { status: 429 });
    }
    refuseImage = prompt.includes('Uncertain image check');
    awaitingImageReview = true;
    return Response.json({ success: true, result: { image: jpeg } });
  };
}

test('Cloudflare alone moderates and generates transparent stickers, and refunds failed requests', { timeout: 30_000 }, async () => {
  const square = await sharp({
    create: { width: 200, height: 200, channels: 3, background: '#d05012' }
  }).png().toBuffer();
  const jpeg = await sharp({
    create: { width: 512, height: 512, channels: 3, background: '#fff' }
  }).composite([{ input: square, left: 156, top: 156 }]).jpeg().toBuffer();
  const mockCode = `import assert from 'node:assert/strict'; (${installMockProvider})(${JSON.stringify(jpeg.toString('base64'))});`;
  const preload = 'data:text/javascript;base64,' + Buffer.from(mockCode).toString('base64');

  const data = mkdtempSync(join(tmpdir(), 'mojiglobe-cloudflare-'));
  const env = {
    ...process.env, DATA_DIR: data, DATABASE_URL: '', HOST: '127.0.0.1', PORT: '0',
    DEMO_MODE: '0', PAYMENT_MODE: 'disabled', SECURE_COOKIE: '0', PUBLIC_BASE_URL: '',
    SMTP_URL: '', REQUIRE_VERIFIED_EMAIL: '0', REQUIRE_ADMIN_MFA: '0', BACKUP_DIR: '',
    IMAGE_PROVIDER: 'cloudflare', CLOUDFLARE_ACCOUNT_ID: 'test-account', CLOUDFLARE_API_TOKEN: 'cloudflare-test',
    OPENAI_API_KEY: '', LIVE_DAILY_IMAGE_LIMIT: '20'
  };
  const child = spawn(process.execPath, ['--import', preload, 'server.mjs'], {
    env, stdio: ['ignore', 'pipe', 'pipe']
  });
  const exited = once(child, 'exit');
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  try {
    const [startup] = await Promise.race([
      once(child.stdout, 'data'),
      exited.then(() => { throw Error('Server did not start: ' + stderr); })
    ]);
    const base = startup.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    let cookie;
    async function request(path, body, status = 200, session = cookie) {
      const headers = session ? { cookie: session } : {};
      if (body) headers['Content-Type'] = 'application/json';
      const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body) });
      if (response.status !== status) assert.equal(response.status, status, (await response.text()) + '\n' + stderr);
      return response;
    }

    assert.equal((await (await request('/health')).json()).mode, 'live-ai');
    assert.equal((await (await request('/api/me')).json()).aiConfigured, true);
    const admin = { email: 'admin@example.test', password: 'admin-test-password' };
    await request('/api/register', admin);
    execFileSync(process.execPath, ['tools/admin.mjs', 'grant', admin.email], { env });
    const adminSession = (await request('/api/login', admin)).headers.get('set-cookie').split(';')[0];
    const customer = { email: 'customer@example.test', password: 'customer-test-password' };
    cookie = (await request('/api/register', customer)).headers.get('set-cookie').split(';')[0];
    const { users } = await (await request('/api/admin/users', undefined, 200, adminSession)).json();
    await request('/api/admin/user', { id: users.find(user => user.email === customer.email).id, delta: 10, reason: 'Fixture' }, 200, adminSession);

    const input = { prompt: 'Smiling fox', theme: 'indian', style: 'Flat sticker' };
    const single = await (await request('/api/generate', input)).json();
    assert.equal(single.demo, false);
    const response = await request(single.url);
    const { w, h, p } = await decodeArtwork(Buffer.from(await response.arrayBuffer()));
    assert.deepEqual([w, h], [512, 512]);
    assert.equal(p[3], 0);
    assert.equal(p[(256 * w + 256) * 4 + 3], 255);

    const pack = await (await request('/api/generate-pack', input)).json();
    assert.equal(pack.images.length, 4);
    assert.equal((await request(pack.pack)).headers.get('content-type'), 'application/zip');
    assert.equal(pack.user.credits, 7);
    const failed = await request('/api/generate-pack', { ...input, prompt: 'Quota check' }, 429);
    assert.match((await failed.json()).error, /credits restored/);
    const uncertain = await request('/api/generate', { ...input, prompt: 'Uncertain image check' }, 422);
    assert.match((await uncertain.json()).error, /credits restored/);
    assert.equal((await (await request('/api/me')).json()).user.credits, 7);
    assert.equal((await (await request('/api/library')).json()).images.length, 5);
    assert.equal(readdirSync(data).filter(name => name.endsWith('.png')).length, 5);
  } finally {
    child.kill();
    await exited;
    rmSync(data, { recursive: true, force: true });
  }
});

test('a rejected or invalid Cloudflare moderation verdict prevents generation', async () => {
  for (const [answer, message] of [
    [{ type: 'noul', noul: 0.3 }, /rejected by moderation/],
    [{ type: 'noul', noul: 2 }, /Moderation unavailable/]
  ]) {
    let calls = 0;
    await assert.rejects(generateAI({
      cloudflare: { accountId: 'test-account', apiToken: 'cloudflare-test' },
      prompt: 'Synthetic moderation fixture', style: 'Flat sticker', theme: 'Test',
      fetcher: async () => {
        calls++;
        return Response.json({ success: true, result: { answers: { appropriate: answer } } });
      }
    }), message);
    assert.equal(calls, 1);
  }
});

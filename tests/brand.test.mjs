import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
test('MojiGlobe rebrand: logo, favicon, metadata, all localized pages, catalog and downloads', async()=>{
 const data=mkdtempSync(join(tmpdir(),'moji-brand-'));
 const child=spawn(process.execPath,['server.mjs'],{env:{...process.env,HOST:'127.0.0.1',PORT:'0',DATA_DIR:data,DEMO_MODE:'1',PAYMENT_MODE:'demo',PUBLIC_BASE_URL:'https://example.test'},stdio:['ignore','pipe','pipe']});
 const exit=once(child,'exit');
 try {
  const port=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('server startup timeout')),8000);child.stdout.on('data',d=>{const m=String(d).match(/MojiGlobe http:\/\/127\.0\.0\.1:(\d+)/);if(m){clearTimeout(timer);resolve(m[1])}});child.once('error',reject);child.once('exit',()=>{clearTimeout(timer);reject(Error('server exited'))})});
  const base=`http://127.0.0.1:${port}`; const get=p=>fetch(base+p);
  const html=await (await get('/')).text(); assert.match(html,/<title>MojiGlobe/);assert.match(html,/brand-icon/);assert.match(html,/og:image.*example.test\/brand\/social.png/);assert.doesNotMatch(html,/emojiland/i);
  for(const [path,type] of [['/favicon.svg','image/svg+xml'],['/favicon.ico','image/x-icon'],['/brand/logo.svg','image/svg+xml'],['/brand/social.png','image/png']]){const r=await get(path);assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),type);assert.ok((await r.arrayBuffer()).byteLength>0)}
  const cat=await (await get('/api/catalog')).json();
  assert.equal(cat.collections.length,24);
  assert.equal(cat.items.length,1036);
  assert.equal(cat.items.filter(i=>!i.premium).length,634);
  for (const [id, en, uk, ru] of [
    ['animals','Animals','Тварини','Животные'],
    ['cars','Cars','Автомобілі','Автомобили'],
    ['food-drinks','Food & Drinks','Їжа та напої','Еда и напитки'],
  ]) {
    assert.equal(cat.collections.find(c=>c.id===id)?.name,en);
    const items=cat.items.filter(i=>i.category===id);
    const free=items.filter(i=>!i.premium);
    assert.equal(items.length,12);
    assert.equal(free.length,8);
    for (const item of items) {
      const preview=await get(item.preview);
      assert.equal(preview.status,200);
      assert.equal(preview.headers.get('content-type'),'image/webp');
      await preview.arrayBuffer();
    }
    for (const [lang, title] of [['uk',uk],['ru',ru]]) {
      const page=await (await get('/'+lang+'/collections/'+id)).text();
      assert.ok(page.includes(title));
      assert.ok(page.includes(free[0].names[lang]));
    }
    const download=await get('/api/download/'+free[0].id);
    assert.equal(download.status,200);
    assert.equal(download.headers.get('content-type'),'image/png');
    await download.arrayBuffer();
    assert.equal((await get('/api/download/'+items.find(i=>i.premium).id)).status,403);
    const exported=await get('/api/export/telegram/collection/'+id);
    assert.equal(exported.status,200,id+' Telegram export');
    const zip=Buffer.from(await exported.arrayBuffer());
    assert.ok(zip.includes(Buffer.from(free[0].id+'.webp')));
    assert.ok(!zip.includes(Buffer.from(items.find(i=>i.premium).id+'.webp')));
  }
  for(const l of ['en','uk','ru'])for(const path of ['collections','business',...cat.collections.map(c=>'collections/'+c.id)]){const r=await get('/'+l+'/'+path);assert.equal(r.status,200);const s=await r.text();assert.match(s,/\| MojiGlobe<\/title>/);assert.match(s,/og:site_name" content="MojiGlobe"/);assert.doesNotMatch(s,/emojiland/i)}
  const r=await get('/api/export/discord/sticker/'+cat.items.find(i=>!i.premium).id);assert.equal(r.status,200);assert.match(r.headers.get('content-disposition'),/mojiglobe-discord.zip/);assert.ok((await r.arrayBuffer()).byteLength>0);
  assert.equal((await (await get('/health')).json()).version,JSON.parse(readFileSync('package.json','utf8')).version);
 }finally{child.kill();await exit;rmSync(data,{recursive:true,force:true})}
});

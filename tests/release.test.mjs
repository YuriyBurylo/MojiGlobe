import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHmac, randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {accountSecurity} from '../accounts.mjs';
import {telegramAccounts} from '../telegram-link.mjs';
import {generateAI} from '../provider.mjs';

test('email links are single-use and password recovery revokes sessions while preserving MFA', async () => {
  const db=new DatabaseSync(':memory:');
  try {
    db.exec("CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT,password TEXT); INSERT INTO users VALUES('u','u@example.test','old'); CREATE TABLE sessions(token TEXT PRIMARY KEY,uid TEXT); INSERT INTO sessions VALUES('s','u');");
    const messages=[];
    const settings=accountSecurity(db,{MAIL_FROM:'test@example.test',MFA_ENCRYPTION_KEY:'ab'.repeat(32)},'https://example.test',{
      hashPassword:value=>'hashed:'+value,transport:{sendMail:async message=>messages.push(message)}
    });
    const user=()=>db.prepare('SELECT * FROM users WHERE id=?').get('u');
    const token=()=>messages.at(-1).text.match(/#\w+=([a-f0-9]{64})/)[1];
    await settings.sendEmail(user(),'verify');
    const first=token();
    settings.consumeEmail(first,'verify');
    assert.ok(user().email_verified);
    assert.throws(()=>settings.consumeEmail(first,'verify'),/expired/);
    const {secret}=settings.startMfa(user());
    const binary=[...secret].map(letter=>'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(letter).toString(2).padStart(5,'0')).join('');
    const key=Buffer.from(binary.match(/.{8}/g).map(byte=>parseInt(byte,2)));
    const counter=Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));
    const mac=createHmac('sha1',key).update(counter).digest();
    const code=String((mac.readUInt32BE(mac.at(-1)&15)&0x7fffffff)%1_000_000).padStart(6,'0');
    settings.enableMfa(user(),code);
    assert.ok(settings.hasMfa('u'));
    assert.throws(()=>settings.checkMfa('u',code),/previously used/);
    db.prepare('INSERT INTO sessions(token,uid,mfa) VALUES(?,?,1)').run('new-session','u');
    await settings.sendEmail(user(),'reset');
    settings.consumeEmail(token(),'reset','new-password-123');
    assert.equal(user().password,'hashed:new-password-123');
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM sessions').get().count,0);
    assert.ok(settings.hasMfa('u'));
  } finally { db.close(); }
});

test('Telegram links require both the trusted webhook and the code delivered to the Telegram account', async () => {
  const db=new DatabaseSync(':memory:');
  try {
    const sent=[];
    const secret='test_secret_'.repeat(4);
    const links=telegramAccounts(db,{TELEGRAM_BOT_USERNAME:'TestMojiBot',TELEGRAM_WEBHOOK_SECRET:secret},
      {botConfigured:true,sendTelegramCode:async (...data)=>sent.push(data)});
    assert.equal(links.authorizes('wrong'),false);
    assert.equal(links.authorizes(secret),true);
    const challenge=links.start('user');
    const command='/start '+new URL(challenge.botUrl).searchParams.get('start');
    await links.webhook({message:{text:command,chat:{id:42,type:'group'},from:{id:42}}});
    assert.equal(sent.length,0);
    await links.webhook({message:{text:command,chat:{id:42,type:'private'},from:{id:42}}});
    assert.ok(!links.owner('user'));
    assert.throws(()=>links.confirm('user','incorrect'),/Invalid/);
    assert.equal(sent[0][0],42);
    links.confirm('user',sent[0][1]);
    assert.equal(links.owner('user'),'42');
    assert.throws(()=>links.confirm('user',sent[0][1]),/expired/);
    links.unlink('user');
    assert.ok(!links.owner('user'));
  } finally { db.close(); }
});

test('live generation checks image output moderation and uses the reference image for pack edits', async () => {
  const image=readFileSync('assets/indian-01.png');
  const calls=[];
  const fetcher=async (url,options)=>{
    calls.push([url,options]);
    if(url.endsWith('images/edits')) return Response.json({data:[{b64_json:image.toString('base64')}]});
    const input=JSON.parse(options.body).input;
    return Response.json({results:[{flagged:Array.isArray(input)}]});
  };
  await assert.rejects(generateAI({key:'mock',prompt:'A friendly mascot',theme:'India',style:'Kawaii',reference:image,checkOutput:true,fetcher}),
    error=>error.status===422);
  assert.equal(calls.length,3);
  assert.equal(calls[1][1].body.get('image[]').type,'image/png');
  assert.equal(JSON.parse(calls[2][1].body).input[0].type,'image_url');
});

test('credits recover an interrupted reservation once, and sharing and mobile transfer are scoped to the owner', async () => {
  const directory=mkdtempSync(join(tmpdir(),'mojiglobe-release-'));
  const environment={...process.env,DATA_DIR:directory,DATABASE_URL:'',DEMO_MODE:'1',PAYMENT_MODE:'demo',
    HOST:'127.0.0.1',PORT:'0',PUBLIC_BASE_URL:'https://example.test',SMTP_URL:'',REQUIRE_VERIFIED_EMAIL:'0'};
  let child, closed, origin, cookie='';
  async function start() {
    child=spawn(process.execPath,['server.mjs'],{env:environment,stdio:['ignore','pipe','pipe']});
    closed=once(child,'exit');
    const [buffer]=await Promise.race([once(child.stdout,'data'),closed.then(()=>{throw Error('Server did not start')})]);
    origin=buffer.toString().match(/http:\/\/127\.0\.0\.1:\d+/)[0];
  }
  async function stop() { child.kill(); await closed; child=null; }
  async function request(path,body,status=200,session=cookie) {
    const headers={...(session?{cookie:session}:{}),...(body?{'Content-Type':'application/json'}:{})};
    const response=await fetch(origin+path,{method:body?'POST':'GET',headers,body:JSON.stringify(body)});
    assert.equal(response.status,status,await response.clone().text().then(text=>text.slice(0,250)));
    return response;
  }
  try {
    await start();
    const account={email:'release-test@example.test',password:'release-test-password'};
    const registered=await request('/api/register',account);
    cookie=registered.headers.get('set-cookie').split(';')[0];
    await request('/api/checkout',{sku:'mini'});
    const pack=await (await request('/api/generate-pack',{prompt:'Five cheerful colors',theme:'indian'})).json();
    const id=pack.pack.split('/').at(-1);
    await request('/api/share',{id},401,'');
    const {url}=await (await request('/api/share',{id})).json();
    const token=new URL(url).hash.split('=')[1];
    assert.equal((await request('/api/share/redeem',{token},200,'')).headers.get('content-type'),'application/zip');
    await request('/api/share',{id,revoke:true});
    await request('/api/share/redeem',{token},404,'');
    const mobile=await (await request('/api/whatsapp/transfer',{scope:'pack',id})).json();
    const transfer=new URL(mobile.url).hash.split('=')[1];
    const preview=await (await request('/api/whatsapp/redeem',{token:transfer},200,'')).json();
    assert.equal(preview.stickers.length,4);
    assert.ok(preview.stickers.every(sticker=>Buffer.from(sticker.webp,'base64').subarray(8,12).toString()==='WEBP'));
    await stop();
    const db=new DatabaseSync(join(directory,'app.sqlite'));
    const file=randomUUID();
    try {
      const user=db.prepare('SELECT id FROM users WHERE email=?').get(account.email);
      db.prepare("INSERT INTO jobs(id,uid,kind,credits,created,status,lease) VALUES(?,?,'demo',1,0,'pending',1)").run('interrupted',user.id);
      db.prepare('UPDATE users SET credits=credits-1 WHERE id=?').run(user.id);
      db.prepare('INSERT INTO job_files VALUES(?,?)').run('interrupted',file);
      writeFileSync(join(directory,file+'.png'),Buffer.from('partial'));
    } finally { db.close(); }
    await start();
    const ledger=await (await request('/api/credits')).json();
    assert.equal(ledger.balance,8);
    assert.deepEqual(ledger.transactions.map(entry=>entry.kind),['generation-refund','generation','purchase','registration']);
    assert.ok(!existsSync(join(directory,file+'.png')));
    await stop();
    await start();
    assert.equal((await (await request('/api/credits')).json()).balance,8);
    await request('/api/account/delete',{password:account.password});
    await request('/api/library',undefined,401);
    await request('/api/whatsapp/redeem',{token:transfer},404,'');
    await request('/api/login',account,401,'');
  } finally {
    if(child)await stop();
    rmSync(directory,{recursive:true,force:true});
  }
});

import {setupGrowth,referral,promoQuote,event,savePromo,addLead,growthReport} from './growth.mjs';
import {seoOrigin,page,sitemap,featured,langs} from './seo.mjs';
import {formats,exportPack} from './messenger.mjs';
import {setupAdmin,isAdmin,blocked,mergedCatalog,assetBytes,report,adminRoute,importStickers,publishImport,revertImport,importHistory,setStickerAccess,selectStickers,audit} from './admin.mjs';
import {importBodyLimit} from './sticker-import.mjs';
import {stickerLinks, whatsappPack} from './sticker-links.mjs';
import {accountSecurity, validPassword} from './accounts.mjs';
import {telegramAccounts} from './telegram-link.mjs';
import {messengerIntegrations} from './messenger-integrations.mjs';
import {changeCredits, creditHistory, recordCredits} from './credits.mjs';
import {setupReliability, requestAllowed, failJob, cleanRemovedImages, securityEvent} from './reliability.mjs';
import http from 'node:http';
import {spawn} from 'node:child_process';
import {paymentConfig,setupPayments,isPremium,listProducts,checkout,callback,history,checkPayment,validOrderId} from './payments.mjs';
import {zipFiles} from './image-tools.mjs';
import {normalizeArtwork} from './art-images.mjs';
import {generateAI,DEFAULT_MODEL} from './provider.mjs';
import {openDatabase} from './database.mjs';
import {randomBytes,randomUUID,scryptSync,timingSafeEqual,createHash} from 'node:crypto';
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=dirname(fileURLToPath(import.meta.url)), data=process.env.DATA_DIR||join(root,'data');
const hosted=process.env.VERCEL==='1';
if(hosted&&!process.env.DATABASE_URL)throw Error('DATABASE_URL is required on Vercel');
const version=JSON.parse(readFileSync(join(root,'package.json'),'utf8')).version;
if(!hosted)mkdirSync(data,{recursive:true});
const db=openDatabase(join(data,'app.sqlite')); db.exec(`PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,password TEXT,credits INTEGER DEFAULT 2,premium INTEGER DEFAULT 0); CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid TEXT,expiry INTEGER); CREATE TABLE IF NOT EXISTS images(id TEXT PRIMARY KEY,uid TEXT,prompt TEXT,created INTEGER,demo INTEGER); CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,uid TEXT,sku TEXT,created INTEGER);`);
db.exec(`CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,uid TEXT,kind TEXT,credits INTEGER,created INTEGER,status TEXT,attempts INTEGER DEFAULT 0); CREATE TABLE IF NOT EXISTS pack_images(pack_id TEXT,image_id TEXT,position INTEGER,PRIMARY KEY(pack_id,image_id));`);
if(hosted)db.exec('CREATE TABLE IF NOT EXISTS image_content(id TEXT PRIMARY KEY REFERENCES images(id) ON DELETE CASCADE,png BLOB NOT NULL)');
const baseCatalog=JSON.parse(readFileSync(join(root,'catalog.json')));
const sha=s=>createHash('sha256').update(s).digest('hex'); const secret=()=>randomBytes(32).toString('hex');
const hash=(p,s=secret())=>s+':'+scryptSync(p,s,64).toString('hex'); const verify=(p,h)=>{try{return timingSafeEqual(Buffer.from(hash(p,h.split(':')[0])),Buffer.from(h))}catch{return false}};
const demo=process.env.DEMO_MODE!=='0', key=process.env.OPENAI_API_KEY?.trim();const secure=hosted||process.env.SECURE_COOKIE==='1';const host=process.env.HOST||(hosted?'0.0.0.0':'127.0.0.1'); const port=Number(process.env.PORT||3000);
const imageProvider = process.env.IMAGE_PROVIDER || 'openai';
if (!demo && !['openai', 'cloudflare'].includes(imageProvider)) throw Error('Invalid IMAGE_PROVIDER');
const cloudflare = !demo && imageProvider === 'cloudflare' ? {
  accountId: process.env.CLOUDFLARE_ACCOUNT_ID?.trim(),
  apiToken: process.env.CLOUDFLARE_API_TOKEN?.trim()
} : undefined;
const aiConfigured = !demo && (cloudflare ? !!(cloudflare.accountId && cloudflare.apiToken) : !!key);
if(demo&&!['127.0.0.1','localhost','::1'].includes(host)&&process.env.ALLOW_REMOTE_DEMO!=='1')throw Error('Demo must be local. Explicitly opt in for a private container preview.');
const pay=paymentConfig(process.env,demo);setupPayments(db,pay.mode,demo);setupAdmin(db);setupGrowth(db);setupReliability(db);
const deploymentOrigin=hosted&&process.env.VERCEL_URL?`https://${process.env.VERCEL_URL}`:undefined;
const origin=seoOrigin({PUBLIC_BASE_URL:process.env.PUBLIC_BASE_URL||deploymentOrigin}),indexable=!demo&&!!origin&&process.env.SEO_INDEXING==='1';
const accounts=accountSecurity(db,process.env,origin,{hashPassword:hash});
let catalog=mergedCatalog(db,baseCatalog);
const messenger = messengerIntegrations(process.env);
const telegram = telegramAccounts(db,process.env,messenger);
const links = stickerLinks(db);
const publishing = new Set();
let mobileExports = 0;
let importing = false;
const json=(r,status,obj)=>{r.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});r.end(JSON.stringify(obj))};
const cookie=(r,t,age)=>r.setHeader('Set-Cookie',`el_session=${t}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secure?'; Secure':''}`);
function user(req){const token=req.headers.cookie?.match(/(?:^|;\s*)el_session=([a-f0-9]{64})(?:;|$)/)?.[1]; const u=token?db.prepare('SELECT u.*, s.mfa AS session_mfa FROM users u JOIN sessions s ON s.uid=u.id WHERE s.token=? AND s.expiry>?').get(sha(token),Date.now()):null;return u&&!blocked(db,u.id)?u:null}
const canAdmin=u=>isAdmin(db,u)&&(!accounts.mfaRequired||!!u.session_mfa)&&(!accounts.emailRequired||!!u.email_verified);
const publicUser=u=>u?{email:u.email,admin:canAdmin(u),adminRole:isAdmin(db,u),mfa:accounts.hasMfa(u.id),emailVerified:!!u.email_verified,credits:u.credits,premium:isPremium(u),premiumUntil:u.premium_until||null}:null;
async function body(req,max=16000){
 const chunks=[];
 let length=0;
 for await(const chunk of req){
  length+=chunk.length;
  if(length>max)throw Object.assign(Error('Request too large'),{status:413});
  chunks.push(chunk);
 }
 try{return length?JSON.parse(Buffer.concat(chunks,length).toString('utf8')):{}}
 catch{throw Object.assign(Error('Invalid JSON'),{status:400})}
}
function artworkBytes(id){
  if(!hosted)return readFileSync(join(data,id+'.png'));
  const image=db.prepare('SELECT png FROM image_content WHERE id=?').get(id);
  if(!image)throw Object.assign(Error('Image not found'),{status:404});
  return Buffer.from(image.png);
}
function sendPng(res,bytes,filename){res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'private, no-store',...(filename?{'Content-Disposition':`attachment; filename="${filename}.png"`}:{})});res.end(bytes)}
const clientIp=req=>(hosted&&req.headers['x-vercel-forwarded-for'])||req.socket.remoteAddress;
const rate=(key,max,ms)=>requestAllowed(db,key,max,ms);
const dayCap=Math.max(1,Math.min(1000,Number(process.env.LIVE_DAILY_IMAGE_LIMIT)||20));
const variants=['happy smile','laughing joyfully','surprised','sending warm wishes'];
function sendZip(res,name,files){const bytes=zipFiles(files);res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':`attachment; filename="${name}.zip"`,'Cache-Control':'private, no-store','Content-Length':bytes.length});res.end(bytes)}
function tx(fn){db.exec('BEGIN IMMEDIATE');try{const r=fn();db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}}
const leaseDuration = 5 * 60_000;
let lastRecovery=0;
function recoverJobs() {
  const now = Date.now();
  tx(() => {
    const expired = db.prepare("SELECT id FROM jobs WHERE status='pending' AND (CASE WHEN lease=0 THEN created+? ELSE lease END)<=?").all(leaseDuration,now);
    for (const job of expired) if (failJob(db,job.id,'interrupted')) securityEvent('generation-interrupted',{job:job.id});
    db.prepare('DELETE FROM request_limits WHERE expires<=?').run(now);
    db.prepare('DELETE FROM sessions WHERE expiry<=?').run(now);
    for (const table of ['email_tokens','mfa_setup','telegram_challenges','sticker_links']) {
      db.prepare(`DELETE FROM ${table} WHERE expires<=?`).run(now);
    }
  });
  if(!hosted)cleanRemovedImages(db,data);
  lastRecovery=now;
}

async function makeImages(u, b, count, ip) {
  const prompt = String(b.prompt || '').trim();
  const theme = catalog.collections.find(item => item.id === b.theme);
  const style = ['3D emoji', 'Flat sticker', 'Kawaii', 'Cartoon'].includes(b.style) ? b.style : '3D emoji';
  const error = (message, status) => Object.assign(Error(message), { status });
  if (prompt.length < 3 || prompt.length > 500 || !theme) throw error('Enter 3–500 characters and choose a theme', 400);
  if (!demo && !aiConfigured) throw error('AI provider not configured', 503);
  if (!rate('gen:' + u.id,4,60000) || !rate('gen-ip:' + ip,10,60000)) throw error('Generation rate limit reached', 429);
  const job = randomUUID();
  tx(() => {
    if (!demo) {
      const { n } = db.prepare("SELECT COALESCE(SUM(credits),0) AS n FROM jobs WHERE created>=? AND kind='live'").get(Date.now()-86400000);
      if (n + count > dayCap) throw error('Daily AI limit reached. Try again later.', 429);
    }
    if (!changeCredits(db,u.id,-count,'generation',job)) throw error('Not enough credits', 402);
    const now = Date.now();
    db.prepare("INSERT INTO jobs(id,uid,kind,credits,created,status,lease) VALUES(?,?,?,?,?,'pending',?)")
      .run(job,u.id,demo?'demo':'live',count,now,now+leaseDuration);
  });
  const made = [];
  let reference;
  try {
    const choices = catalog.items.filter(item => item.category === theme.id && !item.premium);
    for (let n = 0; n < count; n++) {
      if (!db.prepare("UPDATE jobs SET lease=?,attempts=attempts+? WHERE id=? AND status='pending'").run(Date.now()+leaseDuration,demo?0:1,job).changes) {
        throw error('Generation interrupted', 502);
      }
      const description = count === 1 ? prompt : `${prompt}. Expression: ${variants[n]}. Keep the same character design and palette throughout the set.`;
      let bytes;
      if (demo) {
        if (!choices.length) throw error('No free demo stickers in this theme', 422);
        const index = (parseInt(sha(prompt+style).slice(0,8),16)+n)%choices.length;
        bytes = assetBytes(db,root,choices[index].id);
      } else {
        bytes = await generateAI({ key, model:process.env.IMAGE_MODEL || DEFAULT_MODEL, prompt:description, style,
          theme:theme.name, quality:process.env.IMAGE_QUALITY || 'medium', checkOutput:true, userId:u.id, reference, cloudflare });
      }
      const normalized = cloudflare ? bytes : await normalizeArtwork(bytes, { requireAlpha:!demo });
      reference ??= normalized;
      const id = randomUUID();
      if(hosted){
        made.push({id,prompt:description,png:normalized});
        continue;
      }
      tx(() => {
        if (!db.prepare("SELECT 1 FROM jobs WHERE id=? AND status='pending'").get(job)) throw error('Generation interrupted', 502);
        db.prepare('INSERT INTO job_files VALUES(?,?)').run(job,id);
      });
      tx(() => {
        if (!db.prepare("SELECT 1 FROM jobs WHERE id=? AND status='pending'").get(job)) throw error('Generation interrupted', 502);
        writeFileSync(join(data,id+'.png'),normalized,{flag:'wx',flush:true});
      });
      made.push({id,prompt:description});
    }
    tx(() => {
      if (!db.prepare("UPDATE jobs SET status='complete' WHERE id=? AND status='pending'").run(job).changes) throw error('Generation interrupted', 502);
      for (const [position, image] of made.entries()) {
        db.prepare('INSERT INTO images VALUES(?,?,?,?,?)').run(image.id,u.id,image.prompt,Date.now(),demo?1:0);
        if(hosted)db.prepare('INSERT INTO image_content VALUES(?,?)').run(image.id,image.png);
        if (count > 1) db.prepare('INSERT INTO pack_images VALUES(?,?,?)').run(job,image.id,position);
      }
      db.prepare('DELETE FROM job_files WHERE job=?').run(job);
    });
  } catch (failure) {
    tx(() => failJob(db,job,'failed'));
    if(!hosted)cleanRemovedImages(db,data);
    securityEvent('generation-failed',{job,status:failure.status || 502});
    const message = {
      422: 'Request rejected',
      429: 'AI provider limit reached'
    }[failure.status] || 'Generation failed';
    throw error(message + '; credits restored', failure.status || 502);
  }
  return {id:made[0].id,url:'/api/image/'+made[0].id,images:made.map(({id,prompt})=>({id,prompt,url:'/api/image/'+id})),
    pack:count>1?'/api/pack/'+job:null,demo,user:publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(u.id))};
}
recoverJobs();
if(!hosted)setInterval(() => { try { recoverJobs(); } catch { securityEvent('maintenance-failed'); } },60_000).unref();
if(!hosted&&process.env.BACKUP_DIR){
 let running=false;
 const runBackup=()=>{
  if(running)return;
  running=true;
  const task=spawn(process.execPath,[join(root,'tools','backup.mjs')],{stdio:['ignore','inherit','ignore'],windowsHide:true});
  task.on('error',()=>{running=false;securityEvent('backup-failed')});
  task.on('exit',code=>{running=false;if(code!==0)securityEvent('backup-failed',{code})});
 };
 setTimeout(runBackup,10_000).unref();
 setInterval(runBackup,86_400_000).unref();
}
function stickerSource(viewer, scope, id, { premium = false, page = 1 } = {}) {
  const toItem = item => ({ id:item.id,name:item.name,source:item.source,bytes:assetBytes(db,root,item.id) });
  if (scope === 'sticker') {
    const item = catalog.items.find(entry => entry.id === id);
    if (!item) throw Object.assign(Error('Not found'),{status:404});
    if (item.premium && !isPremium(viewer)) throw Object.assign(Error('Premium access required'),{status:403});
    return {items:[toItem(item)],label:item.name};
  }
  if (scope === 'collection') {
    const collection = catalog.collections.find(entry => entry.id === id);
    if (!collection) throw Object.assign(Error('Not found'),{status:404});
    if (premium && !isPremium(viewer)) throw Object.assign(Error('Premium access required'),{status:403});
    if (!Number.isSafeInteger(page) || page<1 || page>1000) throw Object.assign(Error('Invalid page'),{status:400});
    const items = catalog.items.filter(item=>item.category===id&&(!item.premium||premium)).slice((page-1)*30,page*30).map(toItem);
    return {items,label:collection.name};
  }
  if (!viewer) throw Object.assign(Error('Sign in first'),{status:401});
  const rows = scope === 'image' ? db.prepare('SELECT id,demo FROM images WHERE uid=? AND id=?').all(viewer.id,id) :
    db.prepare('SELECT i.id,i.demo FROM pack_images p JOIN images i ON i.id=p.image_id WHERE p.pack_id=? AND i.uid=? ORDER BY p.position').all(id,viewer.id);
  if (!rows.length) throw Object.assign(Error('Not found'),{status:404});
  return {label:'Personal stickers',items:rows.map((item,index)=>({id:item.id,name:'Personal sticker '+(index+1),
    source:item.demo?'Demo catalog sample; see included license notices':'AI-generated personal image',bytes:artworkBytes(item.id)}))};
}
const exportLicenses = () => ['NOTO-LICENSE.txt','APACHE-2.0.txt'].map(name=>({name,bytes:readFileSync(join(root,name))}));
export async function handleRequest(req,res){const url=new URL(req.url,'http://localhost'), p=url.pathname,m=req.method;res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');try{
 if((m==='GET'||m==='HEAD')&&(p==='/privacy'||p==='/terms')){
  const content=readFileSync(join(root,'public','legal',p==='/privacy'?'privacy.html':'terms.html'));
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'public, max-age=0, must-revalidate','Content-Length':content.length,'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"});
  return res.end(m==='HEAD'?undefined:content);
 }
 if(hosted&&Date.now()-lastRecovery>=60_000)recoverJobs();
 if(hosted)catalog=mergedCatalog(db,baseCatalog);
 if(!indexable||p.startsWith('/api/')||p.startsWith('/admin'))res.setHeader('X-Robots-Tag','noindex, nofollow');
 if(m==='GET'&&['/favicon.svg','/favicon.ico','/brand/logo.svg','/brand/social.png'].includes(p)){const files={'/favicon.svg':['logo.svg','image/svg+xml'],'/favicon.ico':['favicon.ico','image/x-icon'],'/brand/logo.svg':['logo.svg','image/svg+xml'],'/brand/social.png':['social.png','image/png']};const [name,type]=files[p];res.writeHead(200,{'Content-Type':type,'Cache-Control':'public, max-age=3600'});return res.end(readFileSync(join(root,'public','brand',name)))}
 if(m==='GET'&&p==='/robots.txt'){res.setHeader('Content-Type','text/plain; charset=utf-8');return res.end('User-agent: *\nDisallow: /api/\nDisallow: /admin\n'+(indexable?'Sitemap: '+origin+'/sitemap.xml\n':''))}
 if(m==='GET'&&p==='/sitemap.xml'){if(!origin)return json(res,404,{error:'Configure PUBLIC_BASE_URL first'});res.setHeader('Content-Type','application/xml; charset=utf-8');return res.end(sitemap(catalog,origin))}
 const seo=p.match(/^\/(en|uk|ru)\/(collections(?:\/([a-z0-9-]+))?|business)$/);if(m==='GET'&&seo){const kind=seo[2]==='business'?'business':seo[3]?'collection':'directory',html=page(catalog,seo[1],kind,seo[3],origin,indexable);if(!html)return json(res,404,{error:'Collection not found'});event(db,kind==='collection'?'collection_view':kind==='business'?'business_view':'directory_view',seo[3]||'');res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(html)}
 if(m==='GET'&&p.startsWith('/preview/')){
  const name=p.slice('/preview/'.length);
  if(!/^[a-z0-9-]+\.webp$/.test(name)||!catalog.items.some(item=>item.preview===p&&name===item.id+'.webp'))return json(res,404,{error:'Not found'});
  res.writeHead(200,{'Content-Type':'image/webp','Cache-Control':'public, max-age=300'});
  return res.end(readFileSync(join(root,'assets','previews',name)));
 }
 if(m==='GET'&&p.startsWith('/share-image/')){const id=p.slice(13).replace(/\.png$/,'');const i=catalog.items.find(x=>x.id===id&&!x.premium);if(!i)return json(res,404,{error:'Not found'});res.setHeader('Content-Type','image/png');res.setHeader('Cache-Control','public, max-age=300');return res.end(assetBytes(db,root,id))}
 if(m==='GET'&&p==='/api/featured')return json(res,200,{ids:featured(catalog)});
 if(m==='GET'&&p==='/'){event(db,'home_view');res.setHeader('Content-Type','text/html; charset=utf-8');const html=readFileSync(join(root,'public','index.html'),'utf8');res.end(origin?html.replace('</head>',`<meta property="og:title" content="MojiGlobe — Every culture, every emotion."><meta property="og:image" content="${origin}/brand/social.png"><meta property="og:type" content="website"></head>`):html);return}
 if(m==='GET'&&p==='/admin/marketing'){if(!canAdmin(user(req)))return json(res,403,{error:'Administrator access required'});res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Cache-Control','no-store');return res.end(readFileSync(join(root,'public','marketing.html')))}
 if(m==='GET'&&p==='/admin'){if(!canAdmin(user(req)))return json(res,403,{error:'Sign in as administrator first'});res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Cache-Control','no-store');return res.end(readFileSync(join(root,'public','admin.html')))}
 if(m==='GET'&&p==='/account-tools.js'){
  res.setHeader('Content-Type','application/javascript; charset=utf-8');return res.end(readFileSync(join(root,'public','account-tools.js')));
 }
 if(m==='GET'&&p==='/admin-catalog.js'){
  res.setHeader('Content-Type','application/javascript; charset=utf-8');
  return res.end(readFileSync(join(root,'public','admin-catalog.js')));
 }
 if(m==='GET'&&p==='/i18n.js'){res.setHeader('Content-Type','application/javascript; charset=utf-8');return res.end(readFileSync(join(root,'public','i18n.js')))}
 if(m==='GET'&&p==='/health'){db.prepare('SELECT 1').get();return json(res,200,{ok:true,version,mode:demo?'demo':aiConfigured?'live-ai':'unconfigured'});}
 if(m==='GET'&&p==='/api/catalog')return json(res,200,catalog);
 if(m==='GET'&&p==='/api/me')return json(res,200,{user:publicUser(user(req)),demo,aiConfigured,paymentMode:pay.mode,mailEnabled:accounts.mailEnabled,mfaAvailable:accounts.mfaAvailable});
 if(m==='GET'&&p==='/api/products')return json(res,200,{mode:pay.mode,products:listProducts(db)});
 if((m==='GET'||m==='POST')&&p==='/payment-return'){
  const orderId=url.searchParams.get('order');
  const location=validOrderId(orderId)?'/?payment='+orderId+'#orders':'/#orders';
  res.writeHead(303,{Location:location,'Cache-Control':'no-store'});
  return res.end();
 }
 if(m==='POST'&&p==='/api/telegram/webhook'){
  if(!telegram.authorizes(req.headers['x-telegram-bot-api-secret-token']))return json(res,403,{error:'Invalid webhook secret'});
  await telegram.webhook(await body(req));return json(res,200,{ok:true});
 }
 if(m==='POST'&&p==='/api/payments/liqpay/callback'){if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))return json(res,415,{error:'Form required'});let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>64000)return json(res,413,{error:'Callback too large'})}const form=new URLSearchParams(raw);if(form.getAll('data').length!==1||form.getAll('signature').length!==1)return json(res,400,{error:'Invalid callback fields'});return json(res,200,callback(db,pay,{data:form.get('data'),signature:form.get('signature')}))}
 if(m==='POST'){if(!req.headers['content-type']?.startsWith('application/json'))return json(res,415,{error:'JSON required'});if(req.headers['sec-fetch-site']==='cross-site')return json(res,403,{error:'Cross-site request rejected'});if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return json(res,403,{error:'Origin mismatch'});}
 if(m==='POST'&&p==='/api/share/redeem'){
  if(!rate('share:'+clientIp(req),20,60_000))return json(res,429,{error:'Too many requests'});
  const {token}=await body(req), share=links.read(token,'share');
  const {items}=stickerSource(share,'pack',share.item);
  return sendZip(res,'mojiglobe-shared-pack',[...items.map((item,index)=>({name:`sticker-${index+1}.png`,bytes:item.bytes})),...exportLicenses()]);
 }
 if(m==='POST'&&p==='/api/whatsapp/redeem'){
  if(!rate('mobile:'+clientIp(req),10,60_000)||mobileExports>=2)return json(res,429,{error:'Mobile export busy'});
  const {token}=await body(req), share=links.read(token,'whatsapp');
  const {scope,id,premium,page}=JSON.parse(share.options);
  const {items,label}=stickerSource(share,scope,id,{premium,page});
  mobileExports++;
  try{return json(res,200,await whatsappPack(items,label,sha(token).slice(0,24)))}
  finally{mobileExports--}
 }
 if(m==='POST'&&p==='/api/business-inquiry'){if(!rate('lead:'+clientIp(req),4,3600000))return json(res,429,{error:'Too many inquiries'});return json(res,200,addLead(db,await body(req)))}
 if(m==='POST'&&['/api/account/verify','/api/account/reset','/api/account/forgot'].includes(p)){
  if(!rate('account:'+clientIp(req),20,60_000))return json(res,429,{error:'Too many attempts'});
  const b=await body(req);
  if(p.endsWith('/forgot')){
   if(!accounts.mailEnabled)return json(res,503,{error:'Email delivery is unavailable'});
   const address=typeof b.email==='string'?b.email.trim().toLowerCase().slice(0,254):'';
   if(rate('reset-email:'+address,3,15*60_000)){
    const target=db.prepare('SELECT * FROM users WHERE email=?').get(address);
    if(target&&!blocked(db,target.id))void accounts.sendEmail(target,'reset').catch(()=>securityEvent('mail-queue-failed'));
   }
   return json(res,200,{ok:true});
  }
  return json(res,200,tx(()=>accounts.consumeEmail(b.token,p.endsWith('/verify')?'verify':'reset',b.password)));
 }
 if(m==='POST'&&['/api/register','/api/login'].includes(p)){
  const ip=clientIp(req);
  const b=await body(req),email=String(b.email||'').trim().toLowerCase(),pw=b.password;
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!validPassword(pw))return json(res,400,{error:'Valid email and password (8–128 characters) required'});
  if(!rate('auth:'+ip,20,60_000)||!rate('auth-email:'+email,12,60_000))return json(res,429,{error:'Too many attempts'});
  let u=db.prepare('SELECT * FROM users WHERE email=?').get(email);
  if(p.endsWith('register')){
   if(u)return json(res,409,{error:'Account already exists'});
   const id=randomUUID(),password=hash(pw);
   tx(()=>{
    db.prepare('INSERT INTO users(id,email,password) VALUES(?,?,?)').run(id,email,password);
    recordCredits(db,id,'registration',id,2,2);
    referral(db,id,b.referral);event(db,'registration');
   });
   u=db.prepare('SELECT * FROM users WHERE id=?').get(id);
   void accounts.sendEmail(u,'verify').catch(()=>securityEvent('mail-queue-failed'));
  }else if(!u||!verify(pw,u.password))return json(res,401,{error:'Invalid credentials'});
  if(blocked(db,u.id))return json(res,403,{error:'Account suspended'});
  const t=secret();
  tx(()=>{
   const secondFactor=accounts.checkMfa(u.id,b.code);
   db.prepare('INSERT INTO sessions(token,uid,expiry,mfa) VALUES(?,?,?,?)').run(sha(t),u.id,Date.now()+86400000*7,+secondFactor);
  });
  cookie(res,t,604800);
  return json(res,200,{user:publicUser({...u,session_mfa:accounts.hasMfa(u.id)})});
 }
 if(m==='POST'&&p==='/api/logout'){const t=req.headers.cookie?.match(/el_session=([a-f0-9]{64})/)?.[1];if(t)db.prepare('DELETE FROM sessions WHERE token=?').run(sha(t));cookie(res,'',0);return json(res,200,{ok:true})}
 if(m==='GET'&&p.startsWith('/api/download/')){const i=catalog.items.find(x=>x.id===p.split('/').at(-1));if(!i)return json(res,404,{error:'Not found'});if(i.premium&&!isPremium(user(req)))return json(res,403,{error:'Premium access required'});res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'private, no-store','Content-Disposition':`attachment; filename="${i.id}.png"`});event(db,'sticker_download',i.category);return res.end(assetBytes(db,root,i.id))}
 if(m==='GET'&&p.startsWith('/api/collection/')){const id=p.split('/').at(-1),theme=catalog.collections.find(c=>c.id===id);if(!theme)return json(res,404,{error:'Collection not found'});const premium=url.searchParams.get('premium')==='1';if(premium&&!isPremium(user(req)))return json(res,403,{error:'Premium access required'});const files=catalog.items.filter(i=>i.category===id&&(!i.premium||premium)).map(i=>({name:i.id+'.png',bytes:assetBytes(db,root,i.id)}));for(const name of ['NOTO-LICENSE.txt','APACHE-2.0.txt'])files.push({name,bytes:readFileSync(join(root,name))});event(db,'collection_download',id);return sendZip(res,id+(premium?'-complete':'-free'),files)}
 if(m==='GET'&&p.startsWith('/api/export/')){const [,api,exp,format,scope,id,...extra]=p.split('/');if(extra.length||!Object.hasOwn(formats,format)||!['sticker','collection','image','pack'].includes(scope)||!id)return json(res,400,{error:'Invalid export request'});const viewer=user(req);if(!rate('export:'+clientIp(req),12,60000))return json(res,429,{error:'Export rate limit reached'});const premium=url.searchParams.get('premium')==='1';const {items,label}=stickerSource(viewer,scope,id,{premium,page:Number(url.searchParams.get('page')||1)});const bytes=await exportPack({format,items,label,language:url.searchParams.get('lang'),licenses:exportLicenses()});res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':`attachment; filename="mojiglobe-${format}.zip"`,'Cache-Control':'private, no-store','Content-Length':bytes.length});event(db,'messenger_export',scope==='collection'?id:'');return res.end(bytes)}
 const u=user(req); if(!u)return json(res,401,{error:'Sign in first'});
 if(m==='POST'&&p.startsWith('/api/account/')){
  if(!rate('account-user:'+u.id,10,60_000))return json(res,429,{error:'Too many attempts'});
  const b=await body(req);
  if(p.endsWith('/resend')){
   if(!accounts.mailEnabled)return json(res,503,{error:'Email delivery is unavailable'});
   if(rate('verify-email:'+u.id,3,15*60_000))void accounts.sendEmail(u,'verify').catch(()=>securityEvent('mail-queue-failed'));
   return json(res,200,{ok:true});
  }
  if(p.endsWith('/mfa/start')||p.endsWith('/mfa/enable')){
   if(!isAdmin(db,u))return json(res,403,{error:'Administrator access required'});
   if(!validPassword(b.password)||!verify(b.password,u.password))return json(res,401,{error:'Invalid credentials'});
   if(p.endsWith('/start'))return json(res,200,accounts.startMfa(u));
   tx(()=>accounts.enableMfa(u,b.code));cookie(res,'',0);return json(res,200,{ok:true});
  }
  if(p.endsWith('/delete')){
   if(isAdmin(db,u))return json(res,403,{error:'Remove the administrator role before deleting the account'});
   if(!validPassword(b.password)||!verify(b.password,u.password))return json(res,401,{error:'Invalid credentials'});
   tx(()=>{
    if(db.prepare("SELECT 1 FROM jobs WHERE uid=? AND status='pending'").get(u.id))throw Object.assign(Error('Wait for generation to finish'),{status:409});
    if(!hosted)db.prepare('INSERT INTO removed_images SELECT id FROM images WHERE uid=? ON CONFLICT DO NOTHING').run(u.id);
    db.prepare('DELETE FROM pack_images WHERE image_id IN (SELECT id FROM images WHERE uid=?)').run(u.id);
    db.prepare("UPDATE jobs SET uid='' WHERE uid=?").run(u.id);
    db.prepare('UPDATE referrals SET inviter=NULL WHERE inviter=?').run(u.id);
    for(const table of ['images','sessions','email_tokens','account_mfa','mfa_setup','referrals','credit_ledger','credit_sequence','reports','blocked_users','redemptions','sticker_links']){
     db.prepare(`DELETE FROM ${table} WHERE uid=?`).run(u.id);
    }
    telegram.unlink(u.id);
    db.prepare('DELETE FROM users WHERE id=?').run(u.id);
   });
   if(!hosted)cleanRemovedImages(db,data);cookie(res,'',0);return json(res,200,{ok:true});
  }
 }
 if(p.startsWith('/api/admin/')&&!canAdmin(u))return json(res,403,{error:'Administrator access required'});
 if(m==='POST'&&accounts.emailRequired&&!u.email_verified&&(/^\/api\/(generate|checkout|telegram|share|whatsapp)/.test(p)))return json(res,403,{error:'Verify your email first'});
 if(m==='POST'&&p==='/api/share'){
  const {id,revoke}=await body(req);
  if(!rate('share-user:'+u.id,10,60_000))return json(res,429,{error:'Too many requests'});
  if(typeof id!=='string')return json(res,400,{error:'Choose a pack'});
  if(revoke===true){links.revoke(u.id,'share',id);return json(res,200,{ok:true})}
  if(!origin)return json(res,503,{error:'Sharing needs a configured HTTPS site address'});
  stickerSource(u,'pack',id);
  const token=tx(()=>links.issue(u.id,'share',id,{},7*86400000));
  return json(res,200,{url:origin+'/#shared='+token});
 }
 if(m==='POST'&&p==='/api/whatsapp/transfer'){
  if(!origin)return json(res,503,{error:'Mobile transfer needs a configured HTTPS site address'});
  if(!rate('mobile-user:'+u.id,8,60_000))return json(res,429,{error:'Too many requests'});
  const {scope,id,premium,page}=await body(req);
  if(!['collection','pack'].includes(scope))return json(res,400,{error:'WhatsApp needs a collection or pack'});
  const selection={scope,id,premium:premium===true,page:page??1};
  const {items}=stickerSource(u,scope,id,selection);
  if(items.length<3)return json(res,400,{error:'WhatsApp needs 3–30 stickers'});
  const token=tx(()=>links.issue(u.id,'whatsapp',id,selection,10*60_000));
  return json(res,200,{url:origin+'/#whatsapp='+token});
 }
 if(m==='GET'&&p==='/api/telegram')return json(res,200,{enabled:telegram.enabled,linked:!!telegram.owner(u.id)});
 if(m==='POST'&&p.startsWith('/api/telegram/')){
  if(!rate('telegram:'+u.id,8,60_000))return json(res,429,{error:'Too many Telegram requests'});
  if(p.endsWith('/start'))return json(res,200,telegram.start(u.id));
  if(p.endsWith('/confirm')){const {code}=await body(req);return json(res,200,tx(()=>telegram.confirm(u.id,code)))}
  if(p.endsWith('/unlink')){tx(()=>telegram.unlink(u.id));return json(res,200,{ok:true})}
  if(p.endsWith('/publish')){
   const b=await body(req), owner=telegram.owner(u.id);
   if(!telegram.enabled||!owner)return json(res,403,{error:'Connect Telegram first'});
   if(!['sticker','collection','image','pack'].includes(b.scope))return json(res,400,{error:'Invalid pack selection'});
   if(publishing.size>=2||publishing.has('telegram:'+u.id))return json(res,429,{error:'Messenger publishing is busy. Try again shortly.'});
   if(b.scope==='sticker'&&catalog.items.find(item=>item.id===b.id)?.premium)return json(res,403,{error:'Telegram packs can only contain Free catalog stickers and your creations'});
   const {items}=stickerSource(u,b.scope,b.id,{page:b.page??1});
   if(!items.length)return json(res,400,{error:'Select at least one sticker'});
   const task='telegram:'+u.id;
   publishing.add(task);
   try{return json(res,200,await messenger.publishTelegram(items,b,owner))}
   finally{publishing.delete(task)}
  }
 }
 if(m==='GET'&&p==='/api/credits')return json(res,200,{balance:u.credits,transactions:creditHistory(db,u.id)});
 if(m==='POST'&&p==='/api/admin/test-credits'){
  if(!isAdmin(db,u))return json(res,403,{error:'Administrator access required'});
  if(!demo)return json(res,403,{error:'Test credits are available in demo mode only'});
  const {amount,reason}=await body(req);
  if(!Number.isInteger(amount)||amount<1||amount>100||typeof reason!=='string'||!reason.trim()||reason.trim().length>250)return json(res,400,{error:'Enter 1–100 credits and a reason'});
  return json(res,200,tx(()=>{
   const reference=randomUUID();
   changeCredits(db,u.id,amount,'admin-test',reference);
   audit(db,u,'test-credits',reference,{amount,reason:reason.trim()});
   return {balance:db.prepare('SELECT credits FROM users WHERE id=?').get(u.id).credits};
  }));
 }
 if(m==='GET'&&p==='/api/referral'){const r=referral(db,u.id);return json(res,200,{code:r.code,rewarded:db.prepare('SELECT COUNT(*) n FROM referrals WHERE inviter=? AND rewarded=1').get(u.id).n})}
 if(m==='POST'&&p==='/api/promo-quote'){const b=await body(req),product=listProducts(db).find(x=>x.sku===b.sku);if(!product)return json(res,400,{error:'Unknown product'});return json(res,200,promoQuote(db,u.id,b.promo,product.uah*100))}
 if(p.startsWith('/api/admin/marketing')){if(!isAdmin(db,u))return json(res,403,{error:'Administrator access required'});if(m==='GET'&&p==='/api/admin/marketing')return json(res,200,growthReport(db));if(m==='POST'&&p==='/api/admin/marketing/promo'){const b=await body(req);return json(res,200,tx(()=>{const result=savePromo(db,b);db.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?)').run(randomUUID(),u.id,'promo',String(b.code).toUpperCase(),JSON.stringify({percent:b.percent,cap:b.cap,active:b.active}),Date.now());return result}))}if(m==='POST'&&p==='/api/admin/marketing/lead'){const b=await body(req);if(!['new','contacted','closed'].includes(b.status))return json(res,400,{error:'Invalid status'});return json(res,200,tx(()=>{if(!db.prepare('UPDATE business_leads SET status=? WHERE id=?').run(b.status,b.id).changes)throw Object.assign(Error('Inquiry not found'),{status:404});db.prepare('INSERT INTO audit VALUES(?,?,?,?,?,?)').run(randomUUID(),u.id,'business-lead',b.id,JSON.stringify({status:b.status}),Date.now());return {ok:true}}))}return json(res,404,{error:'Not found'})}
 if(p==='/api/admin/messenger'&&m==='GET'){
  if(!isAdmin(db,u))return json(res,403,{error:'Administrator access required'});
  return json(res,200,messenger.status);
 }
 if(m==='GET'&&p==='/api/admin/stickers/import-history')return json(res,200,importHistory(db,u));
 if(m==='POST'&&['/api/admin/stickers/import','/api/admin/stickers/access','/api/admin/stickers/publish','/api/admin/stickers/revert','/api/admin/messenger/telegram','/api/admin/messenger/whatsapp','/api/admin/messenger/discord'].includes(p)){
  if(!isAdmin(db,u))return json(res,403,{error:'Administrator access required'});
  if(p.endsWith('/import')){
   if(importing)return json(res,429,{error:'A sticker import is already running'});
   importing=true;
   try{
    const b=await body(req,importBodyLimit);
    if(!b||typeof b!=='object'||Array.isArray(b))return json(res,400,{error:'Invalid import request'});
    const result=await importStickers(db,baseCatalog,root,u,b);
    return json(res,200,result);
   }finally{importing=false}
  }
  const b=await body(req,100000);
  if(!b||typeof b!=='object'||Array.isArray(b))return json(res,400,{error:'Invalid request'});
  if(p.includes('/stickers/')){
   const result=p.endsWith('/access')?setStickerAccess(db,baseCatalog,u,b):p.endsWith('/revert')?revertImport(db,u,b.id):await publishImport(db,baseCatalog,root,u,b);
   catalog=mergedCatalog(db,baseCatalog);
   return json(res,200,result);
  }
  const service=p.split('/').at(-1);
  if(!messenger.status[service])return json(res,503,{error:'Configure the messenger integration first'});
  if(publishing.has(service)||!rate('publish:'+service+':'+u.id,5,60000))return json(res,429,{error:'Messenger publishing is busy. Try again shortly.'});
  const items=selectStickers(catalog,b.ids,service==='telegram'?50:1);
  if(service!=='whatsapp'&&items.some(item=>item.premium))return json(res,400,{error:'Public messenger uploads can only contain Free stickers'});
  const selected=items.map(item=>({...item,bytes:assetBytes(db,root,item.id)}));
  publishing.add(service);
  try{
   const result=service==='telegram'?await messenger.publishTelegram(selected,b):service==='discord'?await messenger.publishDiscord(selected[0],b.name):await messenger.sendWhatsApp(selected[0],b.recipient);
   const reference=result.id||result.name||result.messageId;
   audit(db,u,'messenger-'+service,reference,{ids:b.ids});
   return json(res,200,result);
  }finally{publishing.delete(service)}
 }
 const paymentCheck=m==='POST'&&p.match(/^\/api\/(orders|admin\/payments)\/([^/]+)\/check$/);
 if(paymentCheck){
  const [,scope,id]=paymentCheck;
  if(!validOrderId(id))return json(res,404,{error:'Unknown order'});
  if(!rate('liqpay-check:'+u.id,8,60_000))return json(res,429,{error:'Too many payment checks'});
  const admin=scope==='admin/payments';
  const order=await checkPayment(db,pay,id,admin?{}:{uid:u.id});
  if(admin)audit(db,u,'payment-check',id,{status:order.status});
  return json(res,200,{order});
 }
 if(p.startsWith('/api/admin/')){
  if(!isAdmin(db,u))return json(res,403,{error:'Administrator access required'});
  const b=m==='POST'?await body(req,p==='/api/admin/sticker'?5700000:16000):{};
  const result=await adminRoute(db,baseCatalog,u,p,m,b);
  if(m==='POST')catalog=mergedCatalog(db,baseCatalog);
  if(p==='/api/admin/overview')return json(res,200,{...result,demo});
  if(p==='/api/admin/payments')return json(res,200,{...result,paymentMode:pay.mode});
  return json(res,200,result);
 }
 if(m==='POST'&&p==='/api/report'){if(!rate('report:'+u.id,10,60000))return json(res,429,{error:'Too many reports'});return json(res,200,report(db,u,await body(req),catalog))}
 if(m==='GET'&&p==='/api/orders')return json(res,200,{orders:history(db,u.id)});
 if(m==='POST'&&p==='/api/checkout'){
  if(!rate('checkout:'+u.id,12,60000))return json(res,429,{error:'Checkout rate limit reached'});
  const {sku,requestId,promo,expectedMinor,language}=await body(req);
  const result=checkout(db,pay,u.id,sku,requestId,promo,expectedMinor,language);
  return json(res,200,{...result,user:publicUser(user(req))});
 }
 if(m==='POST'&&['/api/generate','/api/generate-pack'].includes(p)){const b=await body(req);return json(res,200,await makeImages(u,b,p.endsWith('-pack')?4:1,clientIp(req)))}
 if(m==='GET'&&p.startsWith('/api/pack/')){const id=p.split('/').at(-1);const rows=db.prepare('SELECT i.id FROM pack_images p JOIN images i ON i.id=p.image_id WHERE p.pack_id=? AND i.uid=? ORDER BY p.position').all(id,u.id);if(!rows.length)return json(res,404,{error:'Pack not found'});return sendZip(res,'mojiglobe-pack',rows.map((i,n)=>({name:`emoji-${n+1}.png`,bytes:artworkBytes(i.id)})))}
 if(m==='GET'&&p==='/api/library')return json(res,200,{images:db.prepare('SELECT id,prompt,created,demo FROM images WHERE uid=? ORDER BY created DESC').all(u.id),packs:db.prepare('SELECT j.id,j.created FROM jobs j WHERE j.uid=? AND j.status=\'complete\' AND j.credits=4 ORDER BY j.created DESC').all(u.id)});
 if(m==='GET'&&p.startsWith('/api/image/')){const id=p.split('/').at(-1);if(!db.prepare('SELECT id FROM images WHERE id=? AND uid=?').get(id,u.id))return json(res,404,{error:'Not found'});return sendPng(res,artworkBytes(id),url.searchParams.has('download')?id:null)}
 return json(res,404,{error:'Not found'})
}catch(e){
 if(!e.status)securityEvent('request-error',{method:m,code:e.code||'internal'});
 const response={error:e.status?e.message:'Server error'};
 if(e.code==='mfa_required')response.code=e.code;
 return json(res,e.status||500,response);
}}
export default handleRequest;

if(process.argv.includes('--init-db'))db.close();
else if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const server=http.createServer(handleRequest);
 server.listen(port,host,()=>console.log(`MojiGlobe http://${host}:${server.address().port} (${demo?'local demo':'live mode'})`));
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {receiveFilmClick,parseBundle,handleBundleStart,processBundleQueue,cleanupBundleCopies} from '../archive-bundles.mjs';
import {resumeDownload} from '../progressive-download-quota.mjs';
const TOKEN='abcdefghijklmnopqrstuvwx',CHANNEL='-1001234567890';
const items=Array.from({length:5},(_,i)=>({chat:CHANNEL,message:101+i,label:'Partie '+(i+1)}));
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../migrations/031_archive_bundles.sql',import.meta.url),'utf8'));
 db.exec("CREATE TABLE bot_settings(setting_key TEXT PRIMARY KEY,value TEXT NOT NULL)");
 db.exec("INSERT INTO bot_settings VALUES('cine_delivery_enabled','1')");
 db.prepare("INSERT INTO cine_archive_bundles(token,source_key,title,items_json,rights_attested) VALUES(?,?,?,?,1)").run(TOKEN,CHANNEL+':99','Saga',JSON.stringify(items));
  const wrap=sql=>{
  let params=[];
  return {
   bind(...p){params=p;return this},
   async first(){return db.prepare(sql).get(...params)||null},
   async all(){return {results:db.prepare(sql).all(...params)}},
   async run(){const x=db.prepare(sql).run(...params);return {meta:{changes:Number(x.changes)}}},
  };
 };
 const DB={prepare:wrap,async batch(statements){
  db.exec('BEGIN');try{const out=[];for(const item of statements)out.push(await item.run());db.exec('COMMIT');return out}catch(e){db.exec('ROLLBACK');throw e;}
 }};

 return {db,env:{DB,TELEGRAM_TOKEN:'123:fake-bot'}};
}
const request=(id=77)=>({update_id:id,message:{chat:{type:'private',id:321},from:{id:321},text:'/start ab_'+TOKEN}});
test('five ordered files, one request, one 12h notice, only private copies removed',async()=>{
 const {db,env}=fixture(),old=globalThis.fetch,calls=[];let next=900;
 globalThis.fetch=async(url,opt)=>{const method=String(url).split('/').at(-1),body=JSON.parse(opt.body);calls.push({method,body});return Response.json({ok:true,result:method==='deleteMessage'?true:{message_id:next++}})};
 try{
  assert.equal((await handleBundleStart(env,request())).accepted,true);
  assert.equal((await handleBundleStart(env,request(78))).duplicate,true);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM cine_bundle_job_items').get().n,5);
  assert.equal(calls.length,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM cine_bundle_jobs').get().n,1);
  // Duplicate-request acknowledgement consumes the same recipient quota.
  await new Promise(resolve=>setTimeout(resolve,1100));calls.length=0;
  assert.equal((await processBundleQueue(env)).processed,5);
  assert.equal((await processBundleQueue(env)).processed,0);
  assert.deepEqual(calls.filter(x=>x.method==='copyMessage').map(x=>x.body.message_id),[99,101,102,103,104,105]);
  assert.equal(calls.filter(x=>x.method==='sendMessage').length,1);assert.match(calls.at(-1).body.text,/Ces 5 vidéos.*12 heures/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_bundle_job_items WHERE delete_after=datetime(sent_at,'+12 hours')").get().n,5);
  db.exec("UPDATE cine_bundle_job_items SET sent_at=datetime('now','-13 hours'),delete_after=datetime('now','-1 hour'),delete_retry_at=datetime('now','-1 hour')");
  assert.equal((await cleanupBundleCopies(env)).deleted,5);
  assert.deepEqual(calls.filter(x=>x.method==='deleteMessage').map(x=>[x.body.chat_id,x.body.message_id]),[901,902,903,904,905].map(id=>[321,id]));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM cine_archive_bundles').get().n,1);
 }finally{globalThis.fetch=old;db.close()}
});
test('invalid or unapproved bundle never sends a video',async()=>{
 assert.equal(parseBundle(JSON.stringify([items[0],items[0]])),null);
 assert.equal(parseBundle(JSON.stringify([{chat:321,message:1,label:'x'}])),null);
 const {db,env}=fixture(),old=globalThis.fetch;
 globalThis.fetch=async()=>Response.json({ok:true,result:{message_id:99}});
 try{db.exec('UPDATE cine_archive_bundles SET rights_attested=0');assert.equal((await handleBundleStart(env,request())).accepted,false);assert.equal(db.prepare('SELECT COUNT(*) n FROM cine_bundle_jobs').get().n,0)}finally{globalThis.fetch=old;db.close()}
});

test('one video is delivered by the same Radar route and expires after 12h',async()=>{
 const {db,env}=fixture(),old=globalThis.fetch,calls=[];let next=1000;
 db.prepare('UPDATE cine_archive_bundles SET items_json=?').run(JSON.stringify([items[0]]));
 globalThis.fetch=async(url,opt)=>{const method=String(url).split('/').at(-1),body=JSON.parse(opt.body);calls.push({method,body});return Response.json({ok:true,result:method==='deleteMessage'?true:{message_id:next++}})};
 try{
  assert.equal((await handleBundleStart(env,request())).accepted,true);
  assert.equal((await processBundleQueue(env)).processed,1);
  assert.deepEqual(calls.map(x=>x.method),['copyMessage','copyMessage','sendMessage']);
  assert.deepEqual(calls.slice(0,2).map(x=>x.body.message_id),[99,101]);
  assert.deepEqual(calls[0].body.reply_markup,{inline_keyboard:[]});
  assert.equal(calls[1].body.reply_markup.inline_keyboard[0][0].callback_data,'cinex:save_help');
  assert.match(calls.find(x=>x.method==='sendMessage').body.text,/Cette vidéo.*12 heures/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_bundle_job_items WHERE delete_after=datetime(sent_at,'+12 hours')").get().n,1);
 }finally{globalThis.fetch=old;db.close()}
});

test('one-file download uses the same queue and private expiry',async()=>{
 const {db,env}=fixture(),old=globalThis.fetch,calls=[];
 db.prepare('UPDATE cine_archive_bundles SET items_json=?').run(JSON.stringify([items[0]]));
 globalThis.fetch=async(url,opt)=>{const method=String(url).split('/').at(-1);calls.push({method,body:JSON.parse(opt.body)});return Response.json({ok:true,result:method==='deleteMessage'?true:{message_id:901}})};
 try{
  assert.equal((await handleBundleStart(env,request())).accepted,true);
  assert.equal((await processBundleQueue(env)).processed,1);
  assert.deepEqual(calls.map(x=>x.method),['copyMessage','copyMessage','sendMessage']);
  assert.deepEqual(calls.slice(0,2).map(x=>x.body.message_id),[99,101]);
  assert.deepEqual(calls[0].body.reply_markup,{inline_keyboard:[]});
  assert.equal(calls[1].body.reply_markup.inline_keyboard[0][0].callback_data,'cinex:save_help');
  assert.match(calls.find(x=>x.method==='sendMessage').body.text,/Cette vidéo sera supprimée automatiquement/);
  db.exec("UPDATE cine_bundle_job_items SET sent_at=datetime('now','-13 hours'),delete_after=datetime('now','-1 hour'),delete_retry_at=datetime('now','-1 hour')");
  assert.equal((await cleanupBundleCopies(env)).deleted,1);
  assert.deepEqual(calls.find(x=>x.method==='deleteMessage').body,{chat_id:321,message_id:901});
 }finally{globalThis.fetch=old;db.close()}
});

test('active progressive policy sends only the free video, resumes remaining ordered bundle after verified subscription',async()=>{
 const {db,env}=fixture(),old=globalThis.fetch,calls=[];let next=900,joined=false;
 env.CINEX_PROGRESSIVE_QUOTA='1';
 db.exec(readFileSync(new URL('../migrations/20261207_progressive_download_quota.sql',import.meta.url),'utf8'));
 db.prepare("UPDATE cine_archive_bundles SET source_key=?").run('-1003921647496:99');
 globalThis.fetch=async(url,opt)=>{
  const method=String(url).split('/').at(-1),body=JSON.parse(opt.body);calls.push({method,body});
  if(method==='getMe')return Response.json({ok:true,result:{id:123}});
  if(method==='getChatMember')return Response.json({ok:true,result:{status:body.user_id===123?'administrator':joined?'member':'left'}});
  return Response.json({ok:true,result:{message_id:next++}});
 };
 try{
  assert.equal((await handleBundleStart(env,request())).accepted,true);
  assert.equal((await processBundleQueue(env)).processed,1);
  assert.equal(db.prepare("SELECT delivered_items FROM cine_bundle_jobs").get().delivered_items,1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_download_wait").get().n,1);
  const prompt=calls.find(x=>x.method==='sendMessage'&&x.body.text.includes('téléchargement gratuit'));
  assert.ok(prompt);assert.equal(prompt.body.reply_markup.inline_keyboard[0][0].url,'https://t.me/mrxpronosfr');
  assert.equal((await processBundleQueue(env)).processed,0);
  joined=true;
  await new Promise(resolve=>setTimeout(resolve,1100));
  const cb={callback_query:{id:'1',data:prompt.body.reply_markup.inline_keyboard.at(-1)[0].callback_data,from:{id:321},message:{chat:{type:'private',id:321}}}};
  assert.equal(await resumeDownload(env,cb,{bundles:processBundleQueue}),true);
  assert.equal(db.prepare("SELECT status FROM cine_bundle_jobs").get().status,'complete');
  assert.deepEqual(calls.filter(x=>x.method==='copyMessage').map(x=>x.body.message_id),[99,101,102,103,104,105]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_download_slots").get().n,5);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_bundle_job_items WHERE delete_after=datetime(sent_at,'+12 hours')").get().n,5);
 }finally{globalThis.fetch=old;db.close()}
});

test('ambiguous card receipt blocks the video, releases the film quota and is not retried',async()=>{
 const {db,env}=fixture(),old=globalThis.fetch,calls=[];
 env.CINEX_PROGRESSIVE_QUOTA='1';
 db.exec(readFileSync(new URL('../migrations/20261207_progressive_download_quota.sql',import.meta.url),'utf8'));
 globalThis.fetch=async(url,opt)=>{calls.push(JSON.parse(opt.body).message_id);throw Error('timeout')};
 try{
  assert.equal((await handleBundleStart(env,request())).accepted,true);
  assert.equal((await processBundleQueue(env)).errors,1);
  assert.equal((await processBundleQueue(env)).processed,0);
  assert.deepEqual(calls,[99]);
  assert.equal(db.prepare('SELECT status FROM cine_bundle_jobs').get().status,'needs_review');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM cine_download_slots').get().n,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM cine_bundle_job_items WHERE delete_after IS NOT NULL').get().n,0);
 }finally{globalThis.fetch=old;db.close()}
});

test('rate limits before and after card confirmation resume in order with one confirmed card',async()=>{
 const {db,env}=fixture(),old=globalThis.fetch,calls=[];
 db.prepare("UPDATE cine_archive_bundles SET source_key=?,items_json=?").run(CHANNEL+':99:video:101',JSON.stringify([items[0]]));
 globalThis.fetch=async(url,opt)=>{
  const body=JSON.parse(opt.body);calls.push(body.message_id||'notice');
  if(calls.length===1||calls.length===3)return Response.json({ok:false,error_code:429,parameters:{retry_after:3}},{status:429});
  return Response.json({ok:true,result:{message_id:800+calls.length}});
 };
 try{
  await handleBundleStart(env,request());
  for(const expected of [[99],[99,99,101]]){
   assert.equal((await processBundleQueue(env)).processed,0);
   assert.deepEqual(calls,expected);
   assert.equal(db.prepare("SELECT status FROM cine_bundle_jobs").get().status,'queued');
   db.exec("DELETE FROM cine_telegram_send_quota; UPDATE cine_bundle_jobs SET not_before=CURRENT_TIMESTAMP");
  }
  assert.equal((await processBundleQueue(env)).processed,1);
  assert.deepEqual(calls,[99,99,101,101,'notice']);
  assert.equal(db.prepare('SELECT message_id FROM cine_delivery_cards').get().message_id,802);
  assert.equal(db.prepare('SELECT delivered_message_id FROM cine_bundle_job_items').get().delivered_message_id,804);
 }finally{globalThis.fetch=old;db.close()}
});

test('a disabled switch after the poster stops a film in flight',async()=>{
 const {db,env}=fixture(),old=globalThis.fetch,calls=[];
 globalThis.fetch=async(url,opt)=>{
  calls.push(JSON.parse(opt.body).message_id);
  db.exec("UPDATE bot_settings SET value='0' WHERE setting_key='cine_delivery_enabled'");
  return Response.json({ok:true,result:{message_id:200}});
 };
 try{
  await handleBundleStart(env,request());
  assert.equal((await processBundleQueue(env)).processed,0);
  assert.deepEqual(calls,[99]);
  assert.equal(db.prepare('SELECT delivered_items FROM cine_bundle_jobs').get().delivered_items,0);
 }finally{globalThis.fetch=old;db.close()}
});

test('missing poster falls back only on a definite rejection and rights are rechecked before video',async()=>{
 const {db,env}=fixture(),old=globalThis.fetch,calls=[];
 globalThis.fetch=async(url,opt)=>{
  const method=String(url).split('/').at(-1);
  calls.push([method,JSON.parse(opt.body)]);
  if(calls.length===1)return Response.json({ok:false,error_code:400,description:'Bad Request: message to copy not found'},{status:400});
  db.exec("UPDATE cine_archive_bundles SET rights_attested=0");
  return Response.json({ok:true,result:{message_id:800}});
 };
 try{
  await handleBundleStart(env,request());
  assert.equal((await processBundleQueue(env)).processed,0);
  assert.deepEqual(calls.map(x=>x[0]),['copyMessage','sendMessage']);
  assert.match(calls[1][1].text,/<b>Saga<\/b>/);
  assert.equal(db.prepare("SELECT delivered_items FROM cine_bundle_jobs").get().delivered_items,0);
 }finally{globalThis.fetch=old;db.close()}
});

function clickBody(extra={}){
 return JSON.stringify({token:TOKEN,viewer:321,event:77,at:Date.now(),...extra});
}
async function clickRequest(raw,secret='sample-canal',signatureFor=raw){
 const enc=new TextEncoder(),key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const signature=Buffer.from(await crypto.subtle.sign('HMAC',key,enc.encode('cinex/film-click/v1\n'+signatureFor))).toString('hex');
 return new Request('https://test.invalid/internal/film-click',{method:'POST',body:raw,headers:{'x-cinex-signature':signature}});
}
test('direct channel click delivers through the same private queue, once, with no start message',async()=>{
 const {db,env}=fixture(),old=globalThis.fetch,calls=[],pending=[];
 env.CANAL_BOT_TOKEN='sample-canal';env.CINEX_PROGRESSIVE_QUOTA='1';
 db.exec(readFileSync(new URL('../migrations/20261207_progressive_download_quota.sql',import.meta.url),'utf8'));
 db.prepare("UPDATE cine_archive_bundles SET items_json=?").run(JSON.stringify([items[0]]));
 globalThis.fetch=async(url,opts)=>{
  const method=String(url).split('/').at(-1),body=JSON.parse(opts.body);
  calls.push({method,body});
  return Response.json({ok:true,result:method==='sendChatAction'?true:{message_id:900+calls.length}});
 };
 try{
  const click=async extra=>(await receiveFilmClick(await clickRequest(clickBody(extra)),env,{waitUntil:x=>pending.push(x)})).json();
  assert.equal((await click({probe:true})).result,'ready');assert.equal(calls.length,0);
  assert.equal((await click({})).result,'queued');
  assert.equal((await click({})).result,'duplicate');
  assert.equal((await click({event:78})).result,'duplicate');
  await Promise.all(pending);
  assert.equal((await handleBundleStart(env,request())).duplicate,true);
  assert.deepEqual(calls.map(x=>x.method),['sendChatAction','copyMessage','copyMessage','sendMessage']);
  assert.ok(calls.every(c=>c.body.chat_id===321));
  assert.deepEqual(calls.slice(1,3).map(c=>c.body.message_id),[99,101]);
  assert.match(calls.at(-1).body.text,/12 heures/);
  assert.equal(db.prepare("SELECT telegram_update_id FROM cine_bundle_jobs WHERE status='complete'").get().telegram_update_id,-78);
  assert.equal(db.prepare('SELECT count(*) n FROM cine_download_slots').get().n,1);
  assert.equal(db.prepare("SELECT delivered_message_id FROM cine_bundle_job_items WHERE delete_after=datetime(sent_at,'+12 hours')").get().delivered_message_id,903);
 }finally{globalThis.fetch=old;db.close()}
});
test('unsigned, stale, modified, invalid or disabled clicks never dispatch, first contact needs Telegram consent',async()=>{
 const {db,env}=fixture(),old=globalThis.fetch,calls=[];
 env.CANAL_BOT_TOKEN='sample-canal';
 globalThis.fetch=async(url,opts)=>{
  calls.push(String(url).split('/').at(-1));
  return Response.json({ok:false,error_code:403,description:'Forbidden'},{status:403});
 };
 try{
  const request=clickBody();
  for(const r of [new Request('https://test.invalid',{method:'POST',body:request}),
   await clickRequest(request,'wrong'),await clickRequest(clickBody({at:Date.now()-90000})),
   await clickRequest(clickBody({viewer:77}),'sample-canal',request),await clickRequest(clickBody({viewer:-1})),
   await clickRequest(clickBody({token:'invalid'})),await clickRequest(clickBody({event:-1}))]){
   assert.ok((await receiveFilmClick(r,env)).status>=400);
  }
  const click=async ()=>(await receiveFilmClick(await clickRequest(clickBody()),env)).json();
  db.exec("UPDATE bot_settings SET value='0'");assert.equal((await click()).result,'paused');
  db.exec("UPDATE bot_settings SET value='1';UPDATE cine_archive_bundles SET rights_attested=0");
  assert.equal((await click()).result,'unavailable');assert.equal(calls.length,0);
  db.exec("UPDATE cine_archive_bundles SET rights_attested=1");
  assert.equal((await click()).result,'start');assert.deepEqual(calls,['sendChatAction']);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_bundle_jobs").get().n,0);
 }finally{globalThis.fetch=old;db.close()}
});

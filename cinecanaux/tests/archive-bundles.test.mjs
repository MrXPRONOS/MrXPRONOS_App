import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {parseBundle,handleBundleStart,processBundleQueue,cleanupBundleCopies} from '../archive-bundles.mjs';
import {resumeDownload} from '../progressive-download-quota.mjs';
const TOKEN='abcdefghijklmnopqrstuvwx',CHANNEL='-1001234567890';
const items=Array.from({length:5},(_,i)=>({chat:CHANNEL,message:101+i,label:'Partie '+(i+1)}));
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../migrations/031_archive_bundles.sql',import.meta.url),'utf8'));
 db.exec("CREATE TABLE bot_settings(setting_key TEXT PRIMARY KEY,value TEXT NOT NULL)");
 db.exec("INSERT INTO bot_settings VALUES('cine_delivery_enabled','1')");
 db.prepare("INSERT INTO cine_archive_bundles(token,source_key,title,items_json,rights_attested) VALUES(?,?,?,?,1)").run(TOKEN,'test','Saga',JSON.stringify(items));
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
  assert.deepEqual(calls.filter(x=>x.method==='copyMessage').map(x=>x.body.message_id),[101,102,103,104,105]);
  assert.equal(calls.filter(x=>x.method==='sendMessage').length,1);assert.match(calls.at(-1).body.text,/Ces 5 vidéos.*12 heures/);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_bundle_job_items WHERE delete_after=datetime(sent_at,'+12 hours')").get().n,5);
  db.exec("UPDATE cine_bundle_job_items SET sent_at=datetime('now','-13 hours'),delete_after=datetime('now','-1 hour'),delete_retry_at=datetime('now','-1 hour')");
  assert.equal((await cleanupBundleCopies(env)).deleted,5);
  assert.ok(calls.filter(x=>x.method==='deleteMessage').every(x=>x.body.chat_id===321));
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
  assert.equal(calls.filter(x=>x.method==='copyMessage').length,1);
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
  assert.equal(calls.filter(x=>x.method==='copyMessage').length,1);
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
  assert.deepEqual(calls.filter(x=>x.method==='copyMessage').map(x=>x.body.message_id),[101,102,103,104,105]);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_download_slots").get().n,5);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_bundle_job_items WHERE delete_after=datetime(sent_at,'+12 hours')").get().n,5);
 }finally{globalThis.fetch=old;db.close()}
});

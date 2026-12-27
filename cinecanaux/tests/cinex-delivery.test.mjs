import test from 'node:test';
import assert from 'node:assert/strict';
import {downloadUrl,validSequence,handleDeliveryStart,handleSaveHelp,processDeliveryQueue} from '../cinex-delivery.mjs';
const TOKEN='ABCDEFGHIJKLMNOPQRSTUVWX';
const message=(text,chat=123,update_id=45)=>({update_id,message:{chat:{id:chat,type:'private'},from:{id:chat},text}});
test('deep links contain exactly a 24-character opaque token, never a channel ID',()=>{
 assert.equal(downloadUrl(TOKEN),'https://t.me/CineRadarFr_Bot?start=d_'+TOKEN);
 assert.equal(downloadUrl('-1004455497484'),null);
 assert.equal(downloadUrl(''),null);
});
test('a season is complete only if all numbered episodes are contiguous',()=>{
 const seq=[1,2,3].map(n=>({season_number:1,episode_number:n}));
 assert.equal(validSequence('series',1,seq),false); // declared total missing
 assert.equal(validSequence('series',1,seq,3),true);
 assert.equal(validSequence('series',1,seq,10),false);
 assert.equal(validSequence('series',1,[seq[0],seq[2]],3),false);
 assert.equal(validSequence('series',1,[seq[0],seq[0]],2),false);
 assert.equal(validSequence('series',2,seq,3),false);
 assert.equal(validSequence('film',0,[{season_number:null,episode_number:null}]),true);
 assert.equal(validSequence('film',0,seq),false);
 assert.equal(validSequence('series',1,Array(101).fill(seq[0])),false);
});
test('a disabled download never copies media or creates a job',async()=>{
 const calls=[];
 const old=globalThis.fetch;
 globalThis.fetch=async(url,opt)=>{calls.push(String(url).split('/').pop());return Response.json({ok:true,result:{message_id:3}})};
 let sql=[];
 const DB={prepare(query){sql.push(query);return{bind(){return this},run:async()=>({meta:{changes:1}}),first:async()=>query.startsWith('INSERT INTO cine_telegram_send_quota')?{used:1}:{value:'0'}}}};
 try{
  const result=await handleDeliveryStart({DB,TELEGRAM_TOKEN:'fake'},message('/start d_'+TOKEN));
  assert.equal(result.handled,true);assert.equal(result.accepted,false);
  assert.deepEqual(calls,['sendMessage']);
  assert.ok(!sql.some(q=>q.includes('cine_delivery_jobs')));
 }finally{globalThis.fetch=old;}
});
test('unrelated /start still uses existing CineRadar welcome screen',async()=>{
 const result=await handleDeliveryStart({DB:null},message('/start'));
 assert.equal(result.handled,false);
});
test('save-help callback only gives instructions, cannot forward user files silently',async()=>{
 const methods=[],old=globalThis.fetch;
 globalThis.fetch=async(url,opt)=>{methods.push(String(url).split('/').at(-1));return Response.json({ok:true,result:true})};
 try{
  assert.equal(await handleSaveHelp({TELEGRAM_TOKEN:'fake'},{callback_query:{id:'a',data:'cinex:save_help'}}),true);
  assert.deepEqual(methods,['answerCallbackQuery']);
  assert.equal(await handleSaveHelp({TELEGRAM_TOKEN:'fake'},{callback_query:{id:'b',data:'category:series:2'}}),false);
 }finally{globalThis.fetch=old;}
});
test('download code has no legacy per-title manual approval endpoint',async()=>{
 const fs=await import('node:fs/promises');
 const source=await fs.readFile(new URL('../cinex-delivery.mjs',import.meta.url),'utf8');
 assert.equal(source.includes('/api/admin/cinex/approve'),false);
 assert.equal(source.includes("t.approval='approved'"),false);
 assert.equal(source.includes("availability='approved'"),false);
});
test('catalogue SQL enforces the same atomic no-repeat condition',async()=>{
 const {readFile} = await import('node:fs/promises');
 const src=await readFile(new URL('../cinex-delivery.mjs',import.meta.url),'utf8');
 assert.match(src,/INSERT OR IGNORE INTO cine_delivery_jobs[\s\S]*?WHERE NOT EXISTS \(SELECT 1 FROM cine_delivery_jobs/);
 assert.match(src,/status IN \('queued','sending','complete','needs_review'\)/);
});
test('catalogue uses the shared card gate with a separate expiry notice',async()=>{
 const {readFile} = await import('node:fs/promises');
 const src = await readFile(new URL('../cinex-delivery.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(src,/if\(media\.length>1\)\{[\s\S]*?await say\(env,chat/);
 assert.match(src,/await copyAfterCard/);
 assert.match(src,/reply_markup:keyboard\(\)/);
 assert.doesNotMatch(src,/caption:copyExpiryCaption/);
 assert.match(src,/queueExpiryNotice\(env,'libraries',job\.id\)/);
});
test('worker cron stops without even touching Telegram when disabled',async()=>{
 const DB={prepare(sql){return{first:async()=>({value:'0'})}}};
 assert.deepEqual(await processDeliveryQueue({DB,TELEGRAM_TOKEN:'fake'}),{processed:0,errors:0,disabled:true});
});

test('site film link sends a safe title card, then the exact private file and one 12h reminder',async()=>{
 const {DatabaseSync}=await import('node:sqlite');
 const {readFileSync}=await import('node:fs');
 const db=new DatabaseSync(':memory:'),old=globalThis.fetch,calls=[];
 for(const file of ['014_cinex_delivery_catalog','015_cinex_delivery_jobs','016_cinex_delivery_expiry',
  '017_cinex_season_evidence','019_cinex_individual_series','020_cinex_owner_chat_vault']){
  db.exec(readFileSync(new URL('../migrations/'+file+'.sql',import.meta.url),'utf8'));
 }
 db.exec(`
  CREATE TABLE admin_users(user_id INTEGER PRIMARY KEY,role TEXT);
  CREATE TABLE bot_settings(setting_key TEXT PRIMARY KEY,value TEXT);
  INSERT INTO bot_settings VALUES('cine_delivery_enabled','1');
  INSERT INTO cine_delivery_libraries(category,public_handle,private_chat_id,rights_attested,owner_access,bot_access,last_scanned_at)
   VALUES('action','@sample','-1001234567890',1,'verified','verified',CURRENT_TIMESTAMP);
  INSERT INTO cine_delivery_titles(title_key,category,normalized_title,display_title,content_kind,rights_attested)
   VALUES('sample','action','sample','A & B <VF> https://t.me/c/123/20','film',1);
  INSERT INTO cine_delivery_media(category,source_message_id,title_key,media_kind) VALUES('action',77,'sample','document');
 `);
 db.prepare("INSERT INTO cine_delivery_links(token,title_key,category,enabled) VALUES(?,'sample','action',1)").run(TOKEN);
 const DB={prepare(sql){
  let args=[];return {bind(...x){args=x;return this},
   async first(){return db.prepare(sql).get(...args)||null},
   async all(){return {results:db.prepare(sql).all(...args)}},
   async run(){return {meta:{changes:Number(db.prepare(sql).run(...args).changes)}}}};
 },async batch(stmts){for(const stmt of stmts)await stmt.run()}};
 const env={DB,TELEGRAM_TOKEN:'fake'};
 globalThis.fetch=async(url,opt)=>{
  calls.push({method:String(url).split('/').at(-1),body:JSON.parse(opt.body)});
  return Response.json({ok:true,result:{message_id:900+calls.length}});
 };
 try{
  assert.equal((await handleDeliveryStart(env,message('/start d_'+TOKEN))).accepted,true);
  assert.equal((await processDeliveryQueue(env)).processed,1);
  assert.deepEqual(calls.map(c=>c.method),['sendMessage','copyMessage','sendMessage']);
  assert.ok(calls.every(c=>c.body.chat_id===123));
  assert.match(calls[0].body.text,/<b>A &amp; B &lt;VF&gt;<\/b>/);
  assert.doesNotMatch(calls[0].body.text,/t\.me/);
  assert.equal(calls[1].body.message_id,77);
  assert.equal(calls[1].body.reply_markup.inline_keyboard[0][0].callback_data,'cinex:save_help');
  assert.match(calls[2].body.text,/12 heures/);
  assert.equal(db.prepare("SELECT delivered_message_id FROM cine_delivery_job_items WHERE delete_after=datetime(sent_at,'+12 hours')").get().delivered_message_id,902);
 }finally{globalThis.fetch=old;db.close()}
});

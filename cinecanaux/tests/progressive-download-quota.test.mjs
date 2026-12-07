import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {reserveDownload,settleDownload,budget,originRef,resumeDownload,quotaFilter} from '../progressive-download-quota.mjs';
function fixture(){
 const db=new DatabaseSync(':memory:');
 db.exec(readFileSync(new URL('../migrations/20261207_progressive_download_quota.sql',import.meta.url),'utf8'));
 for(const name of ['cine_classic_deliveries','cine_delivery_jobs','cine_series_jobs','cine_bundle_jobs','cine_franchise_jobs'])db.exec("CREATE TABLE "+name+"(id INTEGER PRIMARY KEY,status TEXT,lock_until TEXT,telegram_chat_id INTEGER,telegram_update_id INTEGER)");
 const DB={prepare(sql){let params=[];return {bind(...p){params=p;return this},async first(){return db.prepare(sql).get(...params)||null},async run(){return {meta:{changes:Number(db.prepare(sql).run(...params).changes)}}}}}};
 return {db,env:{DB,CINEX_PROGRESSIVE_QUOTA:'1',TELEGRAM_TOKEN:'123:fixture',CANAL_BOT_TOKEN:'456:fixture'}};
}
test('1/5/7 budgets, verified membership and mapped origins',()=>{
 assert.equal(budget(0,false,false),1);assert.equal(budget(1,false,false),1);
 assert.equal(budget(1,true,false),5);assert.equal(budget(5,true,false),5);
 assert.equal(budget(5,true,true),7);assert.equal(originRef('-1004462439590'),'@filmsaction2026vf');
 assert.equal(originRef('CineXFilms_vf'),'@CineXFilms_vf');assert.equal(originRef('https://invalid.example'),null);
});
test('all families share a rolling cap; definite failures release, uncertain sends retain slot; owner-only resume',async()=>{
 const {db,env}=fixture(),old=globalThis.fetch,now=Date.now(),calls=[];let partner=false,source=false;
 globalThis.fetch=async(url,opt)=>{
  const method=String(url).split('/').at(-1),p=JSON.parse(opt.body);calls.push({method,p});
  if(method==='getMe')return Response.json({ok:true,result:{id:456}});
  if(method==='getChatMember')return Response.json({ok:true,result:{status:p.user_id===456?'administrator':p.chat_id==='@mrxpronosfr'?(partner?'member':'left'):(source?'member':'left')}});
  return Response.json({ok:true,result:{message_id:123}});
 };
 const familyTables={classics:'cine_classic_deliveries',libraries:'cine_delivery_jobs',series:'cine_series_jobs',bundles:'cine_bundle_jobs',franchise:'cine_franchise_jobs'};
 const reserve=async(family,job,at=now,chat=321)=>{
  db.prepare("INSERT INTO "+familyTables[family]+" VALUES(?,'sending',NULL,?,?) ON CONFLICT(id) DO UPDATE SET status='sending'").run(job,chat,job+1000);
  return reserveDownload(env,{family,job,part:1,chat,origin:'@CineXFilms_vf',now:at});
 };
 try{
  assert.equal(await reserve('classics',1),true);
  assert.equal(calls.filter(x=>x.method==='getChatMember').length,0);
  assert.equal(await reserve('bundles',2),false);
  assert.equal(db.prepare("SELECT status FROM cine_bundle_jobs WHERE id=2").get().status,'queued');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_download_slots").get().n,1);
  assert.ok(calls.some(x=>x.method==='sendMessage'&&x.p.text.includes('5 vidéos')));
  let resumed=0;const cb={callback_query:{id:'cb',data:'cinequota:bundles:2',from:{id:999},message:{chat:{type:'private',id:999}}}};
  await resumeDownload(env,cb,{bundles:async()=>{resumed++}});assert.equal(resumed,0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_download_wait").get().n,1);
  partner=true;cb.callback_query.from.id=321;cb.callback_query.message.chat.id=321;
  await resumeDownload(env,cb,{bundles:async()=>{resumed++}});assert.equal(resumed,1);
  assert.equal(await reserve('bundles',2),true);
  assert.equal(await reserve('series',3),true);
  assert.equal(await reserve('franchise',4),true);
  assert.equal(await reserve('libraries',5),true);
  assert.equal(await reserve('classics',6),false);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_download_slots").get().n,5);
  source=true;
  db.exec("DELETE FROM cine_download_wait WHERE family='classics' AND job_id=6");
  assert.equal(await reserve('classics',6),true);
  assert.equal(await reserve('series',7),true);
  assert.equal(await reserve('franchise',8),false);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_download_slots").get().n,7);
  await settleDownload(env,'series',7,1,{ok:false,error_code:429});
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_download_slots").get().n,6);
  await settleDownload(env,'classics',6,1,{ok:false,error_code:500});
  assert.equal(db.prepare("SELECT COUNT(*) n FROM cine_download_slots").get().n,6);
  assert.equal(await reserve('libraries',9,now+3600001),true);
  assert.equal(await reserve('libraries',10,now,654),true);
  assert.match(quotaFilter(env,'bundles','j'),/cine_download_wait/);
 }finally{globalThis.fetch=old;db.close()}
});

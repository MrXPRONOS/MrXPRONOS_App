import {copyAfterCard,bundlePoster} from './delivery-card.mjs';
import {quotaEnabled,quotaFilter,reserveDownload,settleDownload} from './progressive-download-quota.mjs';
import {guardTelegramMethod,noteTelegramFloodWait} from './telegram-global-quota.mjs';
import {queueExpiryNotice,processExpiryNotices} from './expiry-notice-outbox.mjs';
import {deletionDecision} from './cinex-expiry.mjs';
const TG='https://api.telegram.org/bot';
const START=/^\/start(?:@[A-Za-z0-9_]+)?\s+ab_([A-Za-z0-9_-]{24})\s*$/i;
const validId=x=>Number.isSafeInteger(Number(x))&&Number(x)>0;
const validChat=x=>/^-100[0-9]{6,}$/.test(String(x));
async function telegram(env,method,payload){
 const quota=await guardTelegramMethod(env,method,payload);
 if(quota&&!quota.allowed)return {ok:false,code:429,retry_after:quota.retryAfter,quotaDeferred:true};
 const response=await fetch(TG+env.TELEGRAM_TOKEN+'/'+method,{
  method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify(payload),signal:AbortSignal.timeout(12000)
 });
 let data;try{data=await response.json();}catch{throw Error('telegram_response_unknown')}
 if(Number(data?.error_code||response.status)===429)await noteTelegramFloodWait(env,Number(data?.parameters?.retry_after||30));
 if(!response.ok||!data?.ok)return {ok:false,code:Number(data?.error_code||response.status),retry_after:Number(data?.parameters?.retry_after||0),description:String(data?.description||'').slice(0,140)};
 return data;
}
const enabled=async env=>(await env.DB.prepare("SELECT value FROM bot_settings WHERE setting_key='cine_delivery_enabled'").first())?.value==='1';
async function notify(env,chat,text){try{await telegram(env,'sendMessage',{chat_id:chat,text})}catch{}}
export function parseBundle(raw){
 try{
  const items=JSON.parse(raw);
  if(!Array.isArray(items)||items.length<1||items.length>48||items.some(x=>!validChat(x.chat)||!validId(x.message)||typeof x.label!=='string'||!x.label))return null;
  if(new Set(items.map(x=>x.chat+':'+x.message)).size!==items.length)return null;
  return items;
 }catch{return null}
}
export async function handleBundleStart(env,update){
 const m=update?.message,match=START.exec(String(m?.text||'').trim());if(!match)return {handled:false};
 const chat=m?.chat?.id,token=match[1];
 if(m?.chat?.type!=='private'||chat!==m?.from?.id||!validId(chat)||!Number.isSafeInteger(update.update_id)||update.update_id<0)return {handled:true,accepted:false};
 return enqueueBundle(env,chat,token,update.update_id);
}
async function enqueueBundle(env,chat,token,updateId){
 try{
  if(!await enabled(env)){await notify(env,chat,'Téléchargements temporairement suspendus.');return {handled:true,accepted:false};}
  const row=await env.DB.prepare("SELECT items_json FROM cine_archive_bundles WHERE token=? AND rights_attested=1 AND status='published'").bind(token).first(),items=parseBundle(row?.items_json);
  if(!items){await notify(env,chat,'Cet ensemble est indisponible.');return {handled:true,accepted:false};}
  // Job and all items are inserted in a single transactional D1 batch; no partial job.
  const stmts=[env.DB.prepare("INSERT OR IGNORE INTO cine_bundle_jobs(token,telegram_chat_id,telegram_update_id,planned_items) SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM cine_bundle_jobs WHERE telegram_chat_id=? AND token=? AND created_at>=datetime('now','-10 minutes'))"+(quotaEnabled(env)?"":" AND (SELECT COUNT(*) FROM cine_bundle_jobs WHERE telegram_chat_id=? AND created_at>=datetime('now','-1 hour'))<2")).bind(token,chat,updateId,items.length,chat,token,...(quotaEnabled(env)?[]:[chat])),
   env.DB.prepare("INSERT OR IGNORE INTO cine_bundle_job_items(job_id,ordinal,source_chat_id,source_message_id) SELECT j.id,CAST(x.key AS INTEGER)+1,json_extract(x.value,'$.chat'),json_extract(x.value,'$.message') FROM cine_bundle_jobs j,json_each(?) x WHERE j.telegram_update_id=? AND j.telegram_chat_id=? AND j.token=? AND j.status='queued' AND j.planned_items=? AND NOT EXISTS (SELECT 1 FROM cine_bundle_job_items i WHERE i.job_id=j.id)").bind(JSON.stringify(items),updateId,chat,token,items.length)];
  const out=await env.DB.batch(stmts);
  if(Number(out[0]?.meta?.changes||0)!==1){const existing=await env.DB.prepare("SELECT id,status FROM cine_bundle_jobs WHERE telegram_chat_id=? AND token=? AND created_at>=datetime('now','-10 minutes') LIMIT 1").bind(chat,token).first();if(!existing)await notify(env,chat,'Limite de téléchargements atteinte.');return {handled:true,accepted:false,duplicate:!!existing,review:existing?.status==='needs_review'};}
  return {handled:true,accepted:true};
 }catch(e){console.warn('cine_bundle_start_failed',String(e?.name||'Error'));await notify(env,chat,'Service temporairement indisponible.');return {handled:true,accepted:false}}
}
// A channel click is a separate, authenticated event. It never fabricates a
// Telegram /start, records an opt-in, or accepts a caller-supplied media source.
export async function receiveFilmClick(request,env,ctx){
 const reply=(result,status=200)=>Response.json({result},{status,headers:{'cache-control':'no-store'}});
 const secret=env.CANAL_BOT_TOKEN,signature=request.headers.get('x-cinex-signature')||'';
 if(request.method!=='POST'||!secret||!env.TELEGRAM_TOKEN||!env.DB||
    !/^[a-f0-9]{64}$/.test(signature)||Number(request.headers.get('content-length'))>512)return reply('denied',403);
 const raw=await request.text();
 if(raw.length>512)return reply('denied',403);
 const enc=new TextEncoder();
 const key=await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
 const sig=Uint8Array.from(signature.match(/../g),v=>parseInt(v,16));
 if(!await crypto.subtle.verify('HMAC',key,sig,enc.encode('cinex/film-click/v1\n'+raw)))return reply('denied',403);
 let data;try{data=JSON.parse(raw)}catch{return reply('denied',400)}
 if(!Number.isSafeInteger(data?.at)||Math.abs(Date.now()-data.at)>30000)return reply('denied',403);
 if(data.probe===true)return reply('ready');
 const {viewer,token,event}=data;
 if(!Number.isSafeInteger(viewer)||viewer<=0||!Number.isSafeInteger(event)||event<0||event>=Number.MAX_SAFE_INTEGER||
    typeof token!=='string'||!/^[A-Za-z0-9_-]{24}$/.test(token))return reply('denied',400);
 // Disjoint from this bot's non-negative Telegram update IDs, including on resume.
 const updateId=-1-event;
 if(!await enabled(env))return reply('paused');
 const registered=await env.DB.prepare("SELECT 1 AS ok FROM cine_archive_bundles WHERE token=? AND status='published' AND rights_attested=1").bind(token).first();
 if(!registered)return reply('unavailable');
 const previous=await env.DB.prepare("SELECT status FROM cine_bundle_jobs WHERE telegram_update_id=? OR (telegram_chat_id=? AND token=? AND created_at>=datetime('now','-10 minutes')) ORDER BY id DESC LIMIT 1").bind(updateId,viewer,token).first();
 if(previous)return reply(previous.status==='needs_review'?'review':'duplicate');
 // Telegram is authoritative about write access, including users who blocked the bot.
 const action=await telegram(env,'sendChatAction',{chat_id:viewer,action:'upload_video'}).catch(()=>null);
 if(!action?.ok||action.result!==true)return reply([400,403].includes(action?.code)?'start':'busy');
 const accepted=await enqueueBundle(env,viewer,token,updateId);
 if(!accepted.accepted)return reply(accepted.review?'review':accepted.duplicate?'duplicate':'busy');
 const work=processBundleQueue(env,{updateId,repairStale:false}).catch(()=>console.warn('cine_click_delivery_deferred'));
 if(ctx?.waitUntil)ctx.waitUntil(work);else await work;
 return reply('queued');
}

export async function processBundleQueue(env,{limit=8,updateId=null,repairStale=true}={}){
 if(!env?.DB||!env?.TELEGRAM_TOKEN||!await enabled(env))return {processed:0,disabled:true};
 if(repairStale&&updateId===null)await env.DB.prepare("UPDATE cine_bundle_jobs SET status='needs_review' WHERE status='sending' AND lock_until<CURRENT_TIMESTAMP").run();
 if(repairStale&&updateId===null)await env.DB.prepare("UPDATE cine_bundle_job_items SET state='needs_review' WHERE state='sending' AND job_id IN (SELECT id FROM cine_bundle_jobs WHERE status='needs_review')").run();
 const jobs=(await env.DB.prepare("SELECT j.id,j.telegram_chat_id,j.token,j.planned_items,b.items_json,b.source_key,b.title FROM cine_bundle_jobs j JOIN cine_archive_bundles b ON b.token=j.token WHERE j.status='queued'"+quotaFilter(env,'bundles','j')+(Number.isSafeInteger(updateId)?" AND j.telegram_update_id="+updateId:"")+" AND j.not_before<=CURRENT_TIMESTAMP AND b.status='published' AND b.rights_attested=1 ORDER BY j.id LIMIT 2").all()).results||[];
 let processed=0,errors=0;
 for(const j of jobs){
  const items=(await env.DB.prepare("SELECT ordinal,source_chat_id,source_message_id,state FROM cine_bundle_job_items WHERE job_id=? ORDER BY ordinal").bind(j.id).all()).results||[];
  const manifest=parseBundle(j.items_json);
  if(!validId(j.telegram_chat_id)||!manifest||items.length!==Number(j.planned_items)||items.some(x=>!manifest.some(m=>String(m.chat)===String(x.source_chat_id)&&Number(m.message)===Number(x.source_message_id)))){await env.DB.prepare("UPDATE cine_bundle_jobs SET status='needs_review' WHERE id=? AND status='queued'").bind(j.id).run();errors++;continue;}
  const pending=items.filter(x=>x.state==='queued').slice(0,Math.min(12,Math.max(1,Number(limit)||8)));
  for(const item of pending){
   if(!await enabled(env))return {processed,errors};
   const claim=await env.DB.prepare("UPDATE cine_bundle_jobs SET status='sending',lock_until=datetime('now','+4 minutes') WHERE id=? AND status='queued' AND not_before<=CURRENT_TIMESTAMP AND EXISTS(SELECT 1 FROM cine_bundle_job_items i WHERE i.job_id=cine_bundle_jobs.id AND i.ordinal=? AND i.state='queued' AND NOT EXISTS(SELECT 1 FROM cine_bundle_job_items prev WHERE prev.job_id=i.job_id AND prev.ordinal<i.ordinal AND prev.state!='sent')) AND EXISTS(SELECT 1 FROM cine_archive_bundles b WHERE b.token=cine_bundle_jobs.token AND b.status='published' AND b.rights_attested=1 AND EXISTS(SELECT 1 FROM json_each(b.items_json) x WHERE json_extract(x.value,'$.chat')=? AND json_extract(x.value,'$.message')=?))").bind(j.id,item.ordinal,String(item.source_chat_id),Number(item.source_message_id)).run();
   if(Number(claim.meta?.changes||0)!==1)break;
   if(!await reserveDownload(env,{family:'bundles',job:j.id,part:item.ordinal,chat:j.telegram_chat_id,origin:String(j.source_key||'').split(':')[0]}))break;
   const locked=await env.DB.prepare("UPDATE cine_bundle_job_items SET state='sending' WHERE job_id=? AND ordinal=? AND state='queued'").bind(j.id,item.ordinal).run();
   if(Number(locked.meta?.changes||0)!==1){await env.DB.prepare("UPDATE cine_bundle_jobs SET status='needs_review' WHERE id=?").bind(j.id).run();break;}
   let answer;try{answer=await copyAfterCard(env,telegram,{
    family:'bundles',job:j.id,chat:j.telegram_chat_id,title:j.title,
    detail:items.length===1?'Film':items.length+' vidéos',poster:bundlePoster(j.source_key,manifest),
   },()=>telegram(env,'copyMessage',{chat_id:j.telegram_chat_id,from_chat_id:item.source_chat_id,message_id:item.source_message_id,protect_content:false,reply_markup:{inline_keyboard:[[{text:'💾 Comment enregistrer',callback_data:'cinex:save_help'}]]}}))}catch{}
   await settleDownload(env,'bundles',j.id,item.ordinal,answer);
   const delivered=Number(answer?.result?.message_id);
   if(answer?.ok&&validId(delivered)){
    await env.DB.batch([env.DB.prepare("UPDATE cine_bundle_job_items SET state='sent',delivered_message_id=?,sent_at=CURRENT_TIMESTAMP,delete_after=datetime('now','+12 hours'),delete_retry_at=datetime('now','+12 hours') WHERE job_id=? AND ordinal=? AND state='sending'").bind(delivered,j.id,item.ordinal),env.DB.prepare("UPDATE cine_bundle_jobs SET delivered_items=delivered_items+1,status=CASE WHEN delivered_items+1=planned_items THEN 'complete' ELSE 'queued' END,lock_until=NULL WHERE id=? AND status='sending'").bind(j.id)]);
    processed++;
   }else{
    const retry=answer?.code===429&&answer.retry_after>0;
    await env.DB.batch([env.DB.prepare("UPDATE cine_bundle_job_items SET state=? WHERE job_id=? AND ordinal=? AND state='sending'").bind(retry?'queued':'needs_review',j.id,item.ordinal),env.DB.prepare("UPDATE cine_bundle_jobs SET status=?,not_before=datetime('now',?),lock_until=NULL WHERE id=? AND status='sending'").bind(retry?'queued':'needs_review','+'+Math.max(5,Number(answer?.retry_after)||5)+' seconds',j.id)]);
    errors++;break;
   }
   const state=await env.DB.prepare("SELECT status FROM cine_bundle_jobs WHERE id=?").bind(j.id).first();
   if(state?.status==='complete'){try{await queueExpiryNotice(env,'bundles',j.id);await processExpiryNotices(env,{family:'bundles',jobId:j.id,limit:1})}catch{}break;}
   await new Promise(resolve=>setTimeout(resolve,1100));
  }
 }
 return {processed,errors};
}
export async function cleanupBundleCopies(env,{limit=12,now=Date.now()}={}){
 if(!env?.DB||!env?.TELEGRAM_TOKEN)return {deleted:0,disabled:true};
 const result={deleted:0,already_gone:0,retry:0,manual_review:0};
 await env.DB.prepare("UPDATE cine_bundle_job_items SET delete_state='retry',delete_retry_at=CURRENT_TIMESTAMP,delete_lock_until=NULL WHERE delete_state='deleting' AND delete_lock_until<CURRENT_TIMESTAMP").run();
 const rows=(await env.DB.prepare(
  "SELECT i.job_id,i.ordinal,i.delivered_message_id,i.sent_at,i.delete_attempts,j.telegram_chat_id FROM cine_bundle_job_items i JOIN cine_bundle_jobs j ON j.id=i.job_id WHERE i.state='sent' AND i.delivered_message_id IS NOT NULL AND i.delete_after<=CURRENT_TIMESTAMP AND COALESCE(i.delete_retry_at,i.delete_after)<=CURRENT_TIMESTAMP AND i.delete_state IN ('pending','retry') ORDER BY i.delete_after,i.job_id,i.ordinal LIMIT ?"
 ).bind(Math.max(1,Math.min(24,Number(limit)||12))).all()).results||[];
 for(const row of rows){
  const chat=Number(row.telegram_chat_id),message=Number(row.delivered_message_id);
  if(!Number.isSafeInteger(chat)||chat<=0||!Number.isSafeInteger(message)||message<=0){
   await env.DB.prepare("UPDATE cine_bundle_job_items SET delete_state='manual_review',delete_last_error='invalid_private_receipt' WHERE job_id=? AND ordinal=? AND state='sent' AND delete_state IN ('pending','retry') AND delete_after<=CURRENT_TIMESTAMP AND COALESCE(delete_retry_at,delete_after)<=CURRENT_TIMESTAMP").bind(row.job_id,row.ordinal).run();
   result.manual_review++;continue;
  }
  const claimed=await env.DB.prepare("UPDATE cine_bundle_job_items SET delete_state='deleting',delete_lock_until=datetime('now','+2 minutes'),delete_attempts=delete_attempts+1 WHERE job_id=? AND ordinal=? AND state='sent' AND delete_state IN ('pending','retry') AND delete_after<=CURRENT_TIMESTAMP AND COALESCE(delete_retry_at,delete_after)<=CURRENT_TIMESTAMP").bind(row.job_id,row.ordinal).run();
  if(Number(claimed.meta?.changes)!==1)continue;
  const attempt=Number(row.delete_attempts||0)+1;
  const opts={sentAt:row.sent_at,now,attempt};
  let decision=deletionDecision({networkError:true},opts);
  if(!['telegram_48h_window','invalid_sent_at','not_due','retry_limit'].includes(decision.reason)){
   try{
    const answer=await telegram(env,'deleteMessage',{chat_id:chat,message_id:message});
    decision=deletionDecision(answer.ok?{ok:true,result:answer.result}:{
     ok:false,error_code:answer.code,description:answer.description,
     parameters:{retry_after:answer.retry_after}
    },opts);
   }catch{decision=deletionDecision({networkError:true},opts)}
  }
  if(decision.state==='deleted'||decision.state==='already_gone'){
   await env.DB.prepare("UPDATE cine_bundle_job_items SET delete_state=?,delete_lock_until=NULL,delete_retry_at=NULL,delete_last_error=NULL WHERE job_id=? AND ordinal=? AND delete_state='deleting'").bind(decision.state,row.job_id,row.ordinal).run();
   result[decision.state==='deleted'?'deleted':'already_gone']++;
  }else if(decision.state==='retry'){
   await env.DB.prepare("UPDATE cine_bundle_job_items SET delete_state='retry',delete_retry_at=datetime('now',?),delete_lock_until=NULL,delete_last_error=? WHERE job_id=? AND ordinal=? AND delete_state='deleting'").bind('+'+Math.max(60,Math.min(3600,decision.retrySeconds||90))+' seconds',decision.reason||'retry',row.job_id,row.ordinal).run();
   result.retry++;
  }else{
   await env.DB.prepare("UPDATE cine_bundle_job_items SET delete_state='manual_review',delete_lock_until=NULL,delete_last_error=? WHERE job_id=? AND ordinal=? AND delete_state='deleting'").bind(decision.reason||'unresolved',row.job_id,row.ordinal).run();
   result.manual_review++;
  }
 }
 return result;
}

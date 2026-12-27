// One rolling, per-user media budget across all authorized delivery queues.
// Reservations are atomic in D1; no video bytes or membership details are stored.
import {guardTelegramMethod,noteTelegramFloodWait} from './telegram-global-quota.mjs';
export const PARTNER='@mrxpronosfr';
const WINDOW=3600000;
const TABLES={classics:'cine_classic_deliveries',libraries:'cine_delivery_jobs',series:'cine_series_jobs',bundles:'cine_bundle_jobs',franchise:'cine_franchise_jobs'};
const LIBRARIES=Object.freeze({
 '-1004462439590':'@filmsaction2026vf','-1004455497484':'@seriesvf_cinex',
 '-1004392607284':'@CineXFilms_vf','-1004416009337':'@CineXAnimeFR',
 '-1004305932623':'@CineXComediefr','-1004319686642':'@CineXDesirfr'
});
const userId=x=>Number.isSafeInteger(Number(x))&&Number(x)>0;
const publicHandle=x=>/^@[A-Za-z][A-Za-z0-9_]{3,31}$/.test(String(x||''));
const channelId=x=>/^-100[0-9]{6,}$/.test(String(x||''));
const active=env=>String(env.CINEX_PROGRESSIVE_QUOTA||'')==='1';
export const quotaEnabled=active;
export function budget(used,partner,origin){return used<1?1:!partner?1:used<5?5:origin?7:5;}
export function originRef(ref){
 const value=String(ref||'').trim();
 if(LIBRARIES[value])return LIBRARIES[value];
 if(channelId(value)||publicHandle(value))return value;
 if(/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(value))return '@'+value;
 return null;
}
export function quotaFilter(env,family,alias){
 if(!active(env))return '';
 if(!TABLES[family]||!['j','d'].includes(alias))throw Error('quota_family_invalid');
 return " AND NOT EXISTS(SELECT 1 FROM cine_download_wait q WHERE q.family='"+family+"' AND q.job_id="+alias+".id AND q.until_ms>CAST(strftime('%s','now') AS INTEGER)*1000)";
}
async function tg(token,method,payload){
 if(!token)return null;
 try{const r=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(8000)});
 const b=await r.json();return r.ok&&b.ok?b.result:null;}catch{return null}
}
const cache=new Map();
async function checker(env,channel){
 const tokens=[env.CANAL_BOT_TOKEN,env.TELEGRAM_TOKEN].filter(Boolean);
 for(const token of new Set(tokens)){
  // Cache only the bot's administrative access, not the user's subscription.
  const k=String(channel)+':'+tokens.indexOf(token),old=cache.get(k);
  if(old?.until>Date.now()&&old.token===token)return token;
  const me=await tg(token,'getMe',{});if(!me?.id)continue;
  const self=await tg(token,'getChatMember',{chat_id:channel,user_id:me.id});
  if(['administrator','creator'].includes(self?.status)){
   if(cache.size>256)cache.clear();cache.set(k,{until:Date.now()+300000,token});return token;
  }
 }
 return null;
}
export function isMember(member){return ['member','administrator','creator'].includes(member?.status)||member?.status==='restricted'&&member.is_member===true;}
async function membership(env,channel,chat){
 const token=await checker(env,channel);if(!token)return null;
 const result=await tg(token,'getChatMember',{chat_id:channel,user_id:Number(chat)});
 return result?isMember(result):null;
}
async function publicOrigin(env,ref){
 const mapped=originRef(ref);if(!mapped)return null;
 if(publicHandle(mapped))return mapped;
 for(const token of new Set([env.CANAL_BOT_TOKEN,env.TELEGRAM_TOKEN].filter(Boolean))){
  const chat=await tg(token,'getChat',{chat_id:mapped});
  if(chat?.type==='channel'&&String(chat.id)===mapped&&typeof chat.username==='string'&&publicHandle('@'+chat.username))return '@'+chat.username;
 }
 return null;
}
async function notice(env,chat,family,job,reason,origin,minutes){
 const rows=[];
 let text;
 if(reason==='partner'){text='🎬 Tu as utilisé ton téléchargement gratuit. Rejoins MR X Plus pour obtenir jusqu’à 5 vidéos par heure.';rows.push([{text:'📢 Rejoindre MR X Plus',url:'https://t.me/mrxpronosfr'}]);}
 else if(reason==='origin'){text='🎬 Tu as utilisé 5 téléchargements. Rejoins aussi le canal d’origine pour obtenir jusqu’à 7 vidéos par heure.';rows.push([{text:'📢 Rejoindre le canal du film',url:'https://t.me/'+origin.slice(1)}]);}
 else if(reason==='limit')text='🎬 Tu as atteint ton quota de 7 vidéos par heure. Nouveau créneau dans environ '+minutes+' min. Tes vidéos restantes sont conservées.';
 else text='La vérification de l’abonnement est temporairement indisponible. Tes vidéos restent en attente.';
 rows.push([{text:'✅ Vérifier et continuer',callback_data:'cinequota:'+family+':'+job}]);
 const payload={chat_id:Number(chat),text,reply_markup:{inline_keyboard:rows}};
 const slot=await guardTelegramMethod(env,'sendMessage',payload);if(slot&&!slot.allowed)return false;
 return !!await tg(env.TELEGRAM_TOKEN,'sendMessage',payload);
}
async function pause(env,family,job,chat,reason,origin,until,now){
 // Store the wait before releasing the queue lease. No repeated cron notices
 // until the next slot, or an authenticated user explicitly asks to resume.
 await env.DB.prepare("INSERT INTO cine_download_wait(family,job_id,telegram_chat_id,until_ms) VALUES(?,?,?,?) ON CONFLICT(family,job_id) DO UPDATE SET until_ms=excluded.until_ms").bind(family,job,chat,until).run();
 await env.DB.prepare("UPDATE "+TABLES[family]+" SET status='queued',lock_until=NULL WHERE id=? AND status='sending'").bind(job).run();
 const shown=await notice(env,chat,family,job,reason,origin,Math.max(1,Math.ceil((until-now)/60000))).catch(()=>false);
 if(!shown)await env.DB.prepare("UPDATE cine_download_wait SET until_ms=? WHERE family=? AND job_id=? AND until_ms=?").bind(Math.min(until,now+60000),family,job,until).run();
 return false;
}
async function reserveInternal(env,{family,job,part=0,chat,origin,now=Date.now()}){
 if(!active(env))return true;
 if(!TABLES[family]||!userId(job)||!userId(chat)||!Number.isSafeInteger(Number(part)))throw Error('quota_identity_invalid');
 const key=family+':'+job+':'+part;
 // Only reservations in the rolling hour count. Ambiguous sends conservatively
 // occupy a slot until it expires; definite rejections release their slot.
 const stats=await env.DB.prepare("SELECT COUNT(*) n,MIN(created_ms) oldest,(SELECT until_ms FROM cine_download_wait WHERE family=? AND job_id=?) blocked FROM cine_download_slots WHERE telegram_chat_id=? AND created_ms>?").bind(family,job,chat,now-WINDOW).first();
 if(Number(stats?.blocked||0)>now){await env.DB.prepare("UPDATE "+TABLES[family]+" SET status='queued',lock_until=NULL WHERE id=? AND status='sending'").bind(job).run();return false;}
 const used=Number(stats?.n||0),until=Math.max(now+1000,Number(stats?.oldest||now)+WINDOW);
 let partner=false,source=false,handle=null,reason='limit';
 if(used>=1&&used<7){
  partner=await membership(env,PARTNER,chat);
  if(partner===null)return pause(env,family,job,chat,'unavailable',null,now+60000,now);
  if(!partner)reason='partner';
  else if(used>=5){
   handle=await publicOrigin(env,origin);
   if(!handle||handle.toLowerCase()===PARTNER)return pause(env,family,job,chat,'unavailable',null,now+60000,now);
   source=await membership(env,handle,chat);
   if(source===null)return pause(env,family,job,chat,'unavailable',null,now+60000,now);
   if(!source)reason='origin';
  }
 }
 const cap=budget(used,partner,source);
 if(used>=cap)return pause(env,family,job,chat,reason,handle,until,now);
 const slot=await env.DB.prepare("INSERT INTO cine_download_slots(slot_key,telegram_chat_id,created_ms) SELECT ?,?,? WHERE (SELECT COUNT(*) FROM cine_download_slots WHERE telegram_chat_id=? AND created_ms>?)<? ON CONFLICT(slot_key) DO UPDATE SET created_ms=excluded.created_ms WHERE cine_download_slots.created_ms<=? RETURNING slot_key").bind(key,chat,now,chat,now-WINDOW,cap,now-WINDOW).first();
 if(!slot)return pause(env,family,job,chat,'unavailable',null,now+10000,now);
 return true;
}
export async function reserveDownload(env,request){
 try{return await reserveInternal(env,request);}
 catch(e){
  // No Telegram call happened. Release the claim, never classify it as an
  // uncertain media transmission. A reserved slot may expire conservatively.
  const table=TABLES[request.family];
  if(table)await env.DB.prepare("UPDATE "+table+" SET status='queued',lock_until=NULL WHERE id=? AND status='sending'").bind(request.job).run().catch(()=>{});
  throw e;
 }
}
export async function settleDownload(env,family,job,part,answer){
 if(!active(env))return;
 const code=Number(answer?.error_code||answer?.code||0);
 // A failed card cannot have sent the video. Ambiguous video sends keep the slot.
 if(answer?.ok===false&&(answer.cardOnly===true||[400,401,403,404,429].includes(code))){
  await env.DB.prepare("DELETE FROM cine_download_slots WHERE slot_key=?").bind(family+':'+job+':'+part).run().catch(()=>console.warn("cine_quota_release_unconfirmed"));
 }
}
export async function resumeDownload(env,update,processors,ctx){
 if(!active(env))return false;
 const cb=update?.callback_query,m=/^cinequota:(classics|libraries|series|bundles|franchise):([0-9]+)$/.exec(String(cb?.data||''));
 if(!m)return false;
 const chat=cb?.message?.chat?.id;
 if(cb?.message?.chat?.type!=='private'||chat!==cb?.from?.id||!userId(chat)||!userId(m[2]))return true;
 const family=m[1],job=Number(m[2]);
 const waiting=await env.DB.prepare("SELECT 1 AS ok FROM cine_download_wait WHERE family=? AND job_id=? AND telegram_chat_id=?").bind(family,job,chat).first();
 await tg(env.TELEGRAM_TOKEN,'answerCallbackQuery',{callback_query_id:cb.id,text:waiting?'Vérification en cours…':'Aucune vidéo en attente.'});
 if(waiting){
  await env.DB.prepare("DELETE FROM cine_download_wait WHERE family=? AND job_id=? AND telegram_chat_id=?").bind(family,job,chat).run();
  const original=await env.DB.prepare("SELECT telegram_update_id FROM "+TABLES[family]+" WHERE id=? AND telegram_chat_id=? AND status='queued'").bind(job,chat).first();
  if(original&&processors[family]){
   const work=processors[family](env,{updateId:Number(original.telegram_update_id),repairStale:false}).catch(()=>{});
   if(ctx?.waitUntil)ctx.waitUntil(work);else await work;
  }
 }
 return true;
}
export async function pruneDownloadQuota(env){
 if(!active(env))return;
 await env.DB.prepare("DELETE FROM cine_download_slots WHERE created_ms<?").bind(Date.now()-86400000).run();
 await env.DB.prepare("DELETE FROM cine_download_wait WHERE until_ms<?").bind(Date.now()-86400000).run();
}

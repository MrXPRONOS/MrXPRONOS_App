// Shared owner-manager safety policy. Fail closed on unavailable control DB.
export type Row=Record<string,any>;
export type Api=(method:string,data:Row)=>Promise<any>;
const URL=Deno.env.get("SUPABASE_URL")||"";
const KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const TABLE=URL+"/rest/v1/cinex_publish_settings";
export class Hold extends Error{}
export class TelegramFailure extends Error{
 constructor(public method:string,public code:number,public retryAfter:number=0){super("Telegram "+method+" ("+code+")");}
}
export class CooldownUnconfirmed extends TelegramFailure{
 constructor(e:TelegramFailure){super(e.method,429,e.retryAfter);this.message="Quota Telegram reçu mais délai non enregistré. Reprise automatique arrêtée ; vérifie le contrôle.";}
}
export function classifyFailure(e:unknown){
 if(e instanceof CooldownUnconfirmed)return "rejected";
 if(e instanceof TelegramFailure){
  if(e.code===429)return "rate_limit";
  if(e.code===400||e.code===403||e.code===401)return "rejected";
 }
 if(e instanceof Hold)return "hold";
 return "uncertain";
}
async function request(q:Row,method="GET",data?:Row):Promise<Row[]>{
 if(!URL||!KEY)throw new Hold("Contrôle de sécurité indisponible.");
 const res=await fetch(TABLE+"?"+new URLSearchParams(Object.entries(q).map(([k,v])=>[k,String(v)])),{method,headers:{apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json",Prefer:"return=representation"},body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(7000)});
 if(!res.ok)throw new Hold("Contrôle de sécurité indisponible.");
 return await res.json();
}
export async function setting(k:string){return (await request({key:"eq."+k,limit:1}))[0]?.value as string|undefined;}
export async function setSetting(k:string,value:string){
 const result=await request({key:"eq."+k},"PATCH",{value});
 if(result.length!==1)throw new Hold("Paramètre de sécurité absent.");
}
export async function compareSetting(k:string,previous:string,value:string){
 const result=await request({key:"eq."+k,value:"eq."+previous},"PATCH",{value});return result.length===1;
}
export function leaseAvailable(raw:string,clock:number){
 try{const l=JSON.parse(raw);return typeof l.token==="string"&&Number.isFinite(l.until)&&l.until<=clock;}catch{return false;}
}
export async function takeLease(){
 const raw=await setting("manager_lease");if(raw===undefined||!leaseAvailable(raw,Date.now()))return null;
 const token=JSON.stringify({token:crypto.randomUUID(),until:Date.now()+10*60*1000});
 if(!await compareSetting("manager_lease",raw,token))return null;
 return token;
}
export async function releaseLease(token:string){await compareSetting("manager_lease",token,'{"token":"","until":0}');}
export async function state(){
 const rs=await request({key:"in.(manager_paused,deletion_paused,legacy_mutation_paused,telegram_cooldown_until)"});
 const m=Object.fromEntries(rs.map(r=>[r.key,r.value]));
 const until=parseCooldown(m.telegram_cooldown_until);
 return {paused:m.manager_paused!=="false",deleteHeld:m.deletion_paused!=="false",legacyHeld:m.legacy_mutation_paused!=="false",cooldown:until};
}
export async function ready(){const s=await state();return !s.paused&&s.cooldown<=Date.now();}
const MAX_DATE=253402300799000;
export function parseCooldown(raw:unknown){
 if(typeof raw!=="string"||!/^\d{1,15}$/.test(raw))return MAX_DATE;
 const n=Number(raw);return Number.isSafeInteger(n)&&n>=0&&n<=MAX_DATE?n:MAX_DATE;
}
export function cooldownUntil(seconds:number,clock=Date.now()){
 const delay=Number.isFinite(seconds)&&seconds>0?Math.max(5,Math.ceil(seconds)):60;
 return Math.min(MAX_DATE,clock+delay*1000);
}
export async function noteCooldown(seconds:number){
 const until=cooldownUntil(seconds);
 for(let attempt=0;attempt<5;attempt++){
  const raw=await setting("telegram_cooldown_until");
  if(raw===undefined)throw new Hold("Paramètre de quota absent.");
  if(parseCooldown(raw)>=until)return;
  if(await compareSetting("telegram_cooldown_until",raw,String(until)))return;
 }
 throw new Hold("Conflit de quota ; opération arrêtée.");
}
export function isChannelWrite(method:string,chat:unknown){return /^(?:-100\d{5,}|@[A-Za-z0-9_]{5,})$/.test(String(chat))&&/^(?:send|copy|forward|edit|delete|pin|unpin|createChatInviteLink|revokeChatInviteLink)/.test(method);}
// A manual archive deletion is deliberately separate from scheduled/legacy cleanup.
export function manualDeleteProof(session:Row,receipt:Row,data:Row,clock=Date.now()){
 const w=session?.payload?.work,p=receipt?.proof,age=clock-Number(p?.manual_delete?.source_date)*1000;
 return session?.state==="running"&&session.payload?.rights_ack===true&&String(session.batch_id)===String(data.batch_id)&&String(session.owner_id)===String(data.owner_id)&&w?.phase==="delete_inflight"&&String(w.source)===String(data.chat_id)&&String(w.delete_mid)===String(data.message_id)&&receipt?.stage==="saved"&&String(receipt.source_chat)===String(data.chat_id)&&String(receipt.source_message)===String(data.message_id)&&String(receipt.destination_chat)===String(w.dest)&&String(receipt.source_poster)===String(w.poster)&&receipt.archive_video>0&&receipt.proof?.private_ready===true&&p.manual_delete?.batch_id===session.batch_id&&p.manual_delete?.source_unique===receipt.source_unique&&p.manual_delete?.archive_unique===receipt.source_unique&&p.manual_delete?.public_verified===true&&Number.isFinite(age)&&age>=0&&age<47.95*3600000&&clock-Date.parse(p.manual_delete?.verified_at)>=0&&clock-Date.parse(p.manual_delete?.verified_at)<120000;
}
async function authorizeManualDelete(data:Row){
 if(!/^-100\d{6,}$/.test(String(data.chat_id))||!Number.isSafeInteger(Number(data.message_id))||Number(data.message_id)<=0||!Number.isSafeInteger(Number(data.owner_id))||! /^[a-f0-9-]{36}$/.test(String(data.batch_id)))return false;
 if(await setting("manager_owner_id")!==String(data.owner_id))return false;
 const get=async(table:string,q:Row)=>{
  const r=await fetch(URL+"/rest/v1/"+table+"?"+new URLSearchParams(Object.entries(q).map(([k,v])=>[k,String(v)])),{headers:{apikey:KEY,Authorization:"Bearer "+KEY},signal:AbortSignal.timeout(7000)});
  if(!r.ok)throw new Hold("Preuves de retrait indisponibles.");
  return (await r.json())[0];
 };
 const s=await get("cinex_archive_sessions",{owner_id:"eq."+data.owner_id,batch_id:"eq."+data.batch_id,limit:1});
 const r=await get("cinex_archive_receipts",{source_chat:"eq."+data.chat_id,source_message:"eq."+data.message_id,limit:1});
 return manualDeleteProof(s,r,data);
}
export function guarded(api:Api,control={state,noteCooldown,pause:()=>setSetting("manager_paused","true")}):Api{
 return async(method,data)=>{
  if(method==="cinexDeleteArchivedOriginal"){
   const st=await control.state();if(st.paused||st.deleteHeld||st.cooldown>Date.now())throw new Hold("Retrait manuel suspendu par le contrôle global.");
   if(!await authorizeManualDelete(data))throw new Hold("Preuves de retrait manuel insuffisantes.");
   method="deleteMessage";data={chat_id:data.chat_id,message_id:data.message_id};
   try{return await api(method,data);}catch(e){if(e instanceof TelegramFailure&&e.code===429){try{await control.noteCooldown(e.retryAfter);}catch{await control.pause().catch(()=>{});throw new CooldownUnconfirmed(e);}}throw e;}
  }
  // DMs and join processing are outside the channel-mutation pause.
  if(isChannelWrite(method,data.chat_id)){
   const s=await control.state();
   if(s.paused)throw new Hold("Opérations suspendues par le propriétaire.");
   if(s.cooldown>Date.now())throw new Hold("Telegram impose un délai ; aucune nouvelle mutation.");
   if(/^delete/.test(method)&&s.deleteHeld)throw new Hold("Suppression automatique sécurisée en attente de certification.");
  }
  try{return await api(method,data);}
  catch(e){if(e instanceof TelegramFailure&&e.code===429){try{await control.noteCooldown(e.retryAfter);}catch{await control.pause().catch(()=>{});throw new CooldownUnconfirmed(e);}}throw e;}
 };
}

// Durable owner-only notification outbox, stored in the existing private settings
// table. Pending values sort by due time; completed keys retain deduplication.
// Only private sendMessage is retried; no channel operation is ever replayed.
const NOTICE_PREFIX="cinex_notice_v22:";
type Notice={uid:number;text:string;markup?:Row;attempt:number};
export function noticeDelay(attempt:number,retryAfter=0){
 const delays=[60,300,900,3600,21600,86400];
 return Math.max(delays[Math.min(Math.max(0,attempt-1),delays.length-1)],Number.isFinite(retryAfter)?Math.max(0,retryAfter):0)*1000;
}
export function encodeNotice(at:number,n:Notice){return "pending:"+String(Math.trunc(at)).padStart(13,"0")+":"+JSON.stringify(n);}
export function decodeNotice(raw:unknown):{at:number;notice:Notice}|null{
 if(typeof raw!=="string"||!/^pending:\d{13}:/.test(raw))return null;
 try{const n=JSON.parse(raw.slice(22)),at=Number(raw.slice(8,21));if(!Number.isSafeInteger(n.uid)||n.uid<=0||typeof n.text!=="string"||!n.text||!Number.isSafeInteger(n.attempt)||n.attempt<0)return null;return {at,notice:n};}catch{return null;}
}
async function deliverNotice(api:Api,key:string,raw:string,clock=Date.now()){
 const parsed=decodeNotice(raw);if(!parsed||parsed.at>clock)return false;
 const n=parsed.notice;
 // Check owner again on every retry; old owner notifications must not leak.
 if(await setting("manager_owner_id")!==String(n.uid)){await compareSetting(key,raw,"discarded:owner_changed");return false;}
 const attempt=n.attempt+1,claimed=encodeNotice(clock+Math.max(600000,noticeDelay(attempt)),{...n,attempt});
 if(!await compareSetting(key,raw,claimed))return false;
 try{
  const result=await api("sendMessage",{chat_id:n.uid,text:n.text.slice(0,3900),disable_web_page_preview:true,...(n.markup?{reply_markup:n.markup}:{})});
  if(!result||!Number.isSafeInteger(result.message_id)||result.message_id<=0)throw Error("notification_unconfirmed");
  await compareSetting(key,claimed,"sent:"+new Date(clock).toISOString());return true;
 }catch(e){
  const retry=e instanceof TelegramFailure&&e.code===429?e.retryAfter:0;
  // Private notifications can be duplicated after a lost response, but the
  // same publication or archive is never repeated. Do not retry permanently
  // invalid request payloads; keep a visible failure marker.
  const value=e instanceof TelegramFailure&&e.code===400?"failed:invalid_request":encodeNotice(Date.now()+noticeDelay(attempt,retry),{...n,attempt});
  await compareSetting(key,claimed,value).catch(()=>false);return false;
 }
}
export async function durableNotice(api:Api,key:string,uid:number,text:string,markup?:Row){
 if(!/^[a-z0-9:_-]{1,150}$/i.test(key)||!Number.isSafeInteger(uid)||uid<=0)throw Error("notification_invalid");
 const k=NOTICE_PREFIX+key,raw=encodeNotice(Date.now(),{uid,text:text.slice(0,3900),markup,attempt:0});
 if(!URL||!KEY)throw new Hold("Contrôle de sécurité indisponible.");
 const res=await fetch(TABLE+"?on_conflict=key",{method:"POST",headers:{apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json",Prefer:"resolution=ignore-duplicates,return=representation"},body:JSON.stringify({key:k,value:raw}),signal:AbortSignal.timeout(7000)});
 if(!res.ok)throw Error("notification_not_persisted");
 const rows=await res.json();
 if(rows.length===1)await deliverNotice(api,k,raw);
}
export async function drainNotices(api:Api,clock=Date.now()){
 const rs=await request({key:"like."+NOTICE_PREFIX+"*",value:"like.pending:*",order:"value.asc,key.asc",limit:3});
 for(const r of rs){const p=decodeNotice(r.value);if(!p||p.at>clock)continue;await deliverNotice(api,r.key,r.value,clock);}
}
export const managerMenu={keyboard:[[{text:"📦 Archivage"},{text:"📤 Publier"}],[{text:"📢 Campagnes"},{text:"📋 Mes listes"}],[{text:"📊 Activité"},{text:"⚙️ Outils"}],[{text:"🛍 Gestion du catalogue"}],[{text:"🏠 Menu"}]],resize_keyboard:true,is_persistent:true};
export async function bootstrapOwner(api:Api){
 const saved=await setting("manager_owner_id");
 if(saved&&/^[1-9]\d{3,15}$/.test(saved))return true;
 if(saved!==""&&saved!==undefined)return false;
 const me=await api("getMe",{});
 if(me?.id!==8586885516||String(me.username||"").toLowerCase()!=="mrxpronos_canal_bot")return false;
 const admins=await api("getChatAdministrators",{chat_id:"@CineXFilms_vf"});
 const creators=Array.isArray(admins)?admins.filter(a=>a.status==="creator"&&a.user&&!a.user.is_bot):[];
 if(creators.length!==1||!Number.isSafeInteger(creators[0].user.id)||creators[0].user.id<=0)return false;
 return await compareSetting("manager_owner_id","",String(creators[0].user.id))||await setting("manager_owner_id")===String(creators[0].user.id);
}
export async function isOwner(api:Api,uid:number){
 if(!Number.isSafeInteger(uid)||uid<=0)return false;
 const saved=await setting("manager_owner_id");
 if(saved&&saved!==String(uid))return false;
 if(!saved)return false;
 const me=await api("getMe",{});
 return me?.id===8586885516&&String(me.username||"").toLowerCase()==="mrxpronos_canal_bot";
}


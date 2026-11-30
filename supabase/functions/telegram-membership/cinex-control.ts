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
export function classifyFailure(e:unknown){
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
async function compareSetting(k:string,previous:string,value:string){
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
 const until=Number(m.telegram_cooldown_until);
 return {paused:m.manager_paused!=="false",deleteHeld:m.deletion_paused!=="false",legacyHeld:m.legacy_mutation_paused!=="false",cooldown:Number.isFinite(until)&&until>=0?until:Number.MAX_SAFE_INTEGER};
}
export async function ready(){const s=await state();return !s.paused&&s.cooldown<=Date.now();}
export async function noteCooldown(seconds:number){
 const until=Date.now()+Math.max(5,Math.min(86400,Number(seconds)||30))*1000;
 for(let attempt=0;attempt<5;attempt++){
  const raw=await setting("telegram_cooldown_until");
  if(raw===undefined)throw new Hold("Paramètre de quota absent.");
  if(Number(raw)>=until)return;
  if(await compareSetting("telegram_cooldown_until",raw,String(until)))return;
 }
 throw new Hold("Conflit de quota ; opération arrêtée.");
}
export function isChannelWrite(method:string,chat:unknown){return /^(?:-100\d{5,}|@[A-Za-z0-9_]{5,})$/.test(String(chat))&&/^(?:send|copy|forward|edit|delete|pin|unpin|createChatInviteLink|revokeChatInviteLink)/.test(method);}
export function guarded(api:Api):Api{
 return async(method,data)=>{
  // DMs and join processing are outside the channel-mutation pause.
  if(isChannelWrite(method,data.chat_id)){
   const s=await state();
   if(s.paused)throw new Hold("Opérations suspendues par le propriétaire.");
   if(s.cooldown>Date.now())throw new Hold("Telegram impose un délai ; aucune nouvelle mutation.");
   if(/^delete/.test(method)&&s.deleteHeld)throw new Hold("Suppression automatique sécurisée en attente de certification.");
  }
  try{return await api(method,data);}
  catch(e){if(e instanceof TelegramFailure&&e.code===429){await noteCooldown(e.retryAfter).catch(()=>{});}throw e;}
 };
}

export const managerMenu={keyboard:[[{text:"📦 Archivage"},{text:"📤 Publier"}],[{text:"📋 Mes listes"},{text:"➕ Créer une liste"}],[{text:"🕘 Historique"},{text:"📅 Programmations"}],[{text:"📁 Brouillons"},{text:"⚙️ Contrôle"}]],resize_keyboard:true,is_persistent:true};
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

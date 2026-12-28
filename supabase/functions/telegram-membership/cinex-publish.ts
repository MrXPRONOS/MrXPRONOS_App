import { fold, searchLists, paginate, stateLabel, theme, expectedRange, preflightTargets, shouldRunTask, confirmationAvailable, channelTheme, sortFavorites, changeTargets, copyPublication, themes, matchingDistributionChannels, mergeDistributionTargets, suggestedListName, parseFutureUtc, canRescheduleJob, reschedulePatch, jobChannelSummary, compactJobDashboard, combinePublicationLists, publicationListIds, snapshotTargetsAllowed, filmPublicationConfig, filmRouteCandidates, filmConfigAllowed, parseChannelProfile, cleanChannelProfile, channelProfileConfig, themeNames, categoryTargets, listUsage, rankPublicationLists, inferContentCategory, suggestedDraftTargets, nextUtcTime, schedulingChoices, archiveMediaDiagnostic, webhookHealth, schedulerHealth, bundleRegistryHealth, shouldRunDailyHealth, validDraftSchedule, verifiedPostingMember, suggestedContentLists, canRestartPreflight, scheduledPreflightNeeded, workspaceNavigation, publicationSnapshotStillAllowed } from "./cinex-manager-ui.ts";
import { cleanText, cleanTextDetailed, remapFormatting, styledEntities, normalizeSignatures, extractMetadata } from "./cinex-text.ts";
export { cleanText, styleText } from "./cinex-text.ts";
import { Hold, TelegramFailure, classifyFailure, ready, state as safetyState, setting, setSetting, takeLease, releaseLease, managerMenu, isOwner, bootstrapOwner, durableNotice, drainNotices } from "./cinex-control.ts";
import { bundleManifest,registryManifestMatches,historicalPublicationLabels, posterMatches, manualArchiveLabels, drainArchive, media, sequentialArchiveLabels, registerBundle, checkBundleAccess, archiveButtons, probeMedia, legacyProofTick } from "./cinex-archive.ts";
import { createCampaignEngine } from "./cinex-campaign.ts";
import { createRelayEngine, validRelayItem, relaySourceMatches, relayCaptionEntities } from "./cinex-relay.ts";
import { ACTU,filmHandle,filmHub,filmAnnex,FILM_FOLDER_LABEL,FILM_FOLDER as FOLDER,filmDownloadButtons,filmViewButtons,filmLabel,verifiedFilmPost,filmMain, validFilmRelay, filmCaptionSafe, filmRelaySteps, deliverFilmStep } from "./cinex-film-relay.ts";
// Owner-only Telegram publication editor and durable Bot API delivery engine.
type R=Record<string,any>;
type Api=(method:string,data:R)=>Promise<any>;
const URL=Deno.env.get("SUPABASE_URL")||"";
const KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const BOT=8586885516;
const STOCK_HASH="57b1f0a97d7db124ab9f72f470f7d63b92960e06b876397795e5780f5c5cc2b8";
const TABLES=new Set(["channels","lists","sessions","jobs","receipts","expiry","settings","events","drafts","list_backups"]);
const now=()=>new Date().toISOString();
const eq=(a:any,b:any)=>String(a)===String(b);
const esc=(s:string)=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
const menu=managerMenu;
async function archiveWorkspace(uid:number){const r=await fetch(URL+"/rest/v1/cinex_archive_sessions?owner_id=eq."+uid+"&select=state,payload&limit=1",{headers:{apikey:KEY,Authorization:"Bearer "+KEY},signal:AbortSignal.timeout(7000)});if(!r.ok)throw new Review("État d’archivage indisponible.");return (await r.json())[0];}
export class Review extends Error{}
export class RetryRead extends Review{}
export function safeReadDelay(attempt:unknown){
 const n=Number(attempt||0);return Number.isInteger(n)&&n>=0&&n<3?[60,180,600][n]:null;
}
async function readTelegram(api:Api,method:"getChat"|"getChatMember",payload:R){
 try{return await api(method,payload);}
 catch(e){if(classifyFailure(e)==="uncertain")throw new RetryRead("Lecture Telegram temporairement indisponible.");throw e;}
}
async function deferRead(j:R,stats:R,key:string){
 const retries={...(stats.read_retries||{})},n=Number(retries[key]||0),delay=safeReadDelay(n);
 if(delay===null)return false;
 retries[key]=n+1;stats.read_retries=retries;
 await updateJob(j,{state:"queued",run_at:new Date(Date.now()+delay*1000).toISOString(),stats});return true;
}
// PostgREST returns HTTP 201 with an empty body for successful minimal inserts.
export async function publicationDbRows(r:Response,prefer:string):Promise<R[]>{
 if(!r.ok)throw Error("publish_db_"+r.status);
 if(r.status===204||prefer.split(",").some(x=>x.trim()==="return=minimal"))return [];
 const rows=await r.json();
 if(!Array.isArray(rows))throw Error("publish_db_invalid_rows");
 return rows;
}
async function db(t:string,q:R={},method="GET",data?:any,prefer="return=representation"):Promise<R[]>{
 if(!TABLES.has(t)||!URL||!KEY)throw Error("publish_db_unavailable");
 const u=new URLSearchParams();for(const [k,v] of Object.entries(q))u.set(k,String(v));
 const r=await fetch(URL+"/rest/v1/"+(t==="events"?"cinex_manager_events":"cinex_publish_"+t)+"?"+u,{method,headers:{apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json",Prefer:prefer},body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error("publish_db_"+r.status);
 return await publicationDbRows(r,prefer);
}
async function workspaceRpc(name:"cinex_save_draft_v16"|"cinex_restore_draft_v16"|"cinex_backup_lists_v18"|"cinex_restore_list_copy_v18",body:R){
 const res=await fetch(URL+"/rest/v1/rpc/"+name,{method:"POST",headers:{apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
 if(!res.ok)throw new Review("Opération de sauvegarde ou de restauration refusée ; vérifie les destinations et l’état du brouillon.");
 return await res.json();
}
async function campaignTotals(uid:number,id:string|null,from:string|null,to:string|null){
 const res=await fetch(URL+"/rest/v1/rpc/cinex_campaign_totals_v134",{method:"POST",headers:{apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json"},body:JSON.stringify({p_owner:uid,p_campaign:id,p_from:from,p_to:to}),signal:AbortSignal.timeout(10000)});
 if(!res.ok)throw new Review("Statistiques globales indisponibles.");
 return await res.json();
}
async function campaignChannelTotals(uid:number,id:string,from:string|null,to:string|null){
 const res=await fetch(URL+"/rest/v1/rpc/cinex_campaign_channels_v1",{method:"POST",headers:{apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json"},body:JSON.stringify({p_owner:uid,p_campaign:id,p_from:from,p_to:to}),signal:AbortSignal.timeout(10000)});
 if(!res.ok)throw new Review("Statistiques par canal indisponibles.");return await res.json();
}
const btn=(text:string,callback_data:string)=>({text,callback_data});
const kb=(inline_keyboard:R[][])=>({inline_keyboard:inline_keyboard.filter(row=>row.length>0)});
async function say(api:Api,uid:number,text:string,markup:R=menu){return api("sendMessage",{chat_id:uid,text:text.slice(0,3900),reply_markup:markup,disable_web_page_preview:true});}
async function owner(api:Api,uid:number){return isOwner(api,uid);}

async function getSession(uid:number){return (await db("sessions",{owner_id:"eq."+uid,limit:1}))[0];}
async function begin(uid:number,state:string,payload:R){
 const old=await getSession(uid);
 if(old){if(old.state!=="idle")throw new Review("Un brouillon actif est conservé. Reprends-le ou annule-le explicitement.");return change(old,state,payload,true);}
 const created=await db("sessions",{on_conflict:"owner_id"},"POST",{owner_id:uid,state,payload},"resolution=ignore-duplicates,return=representation");
 if(created.length!==1)throw new Review("Une session a été ouverte simultanément ; aucun brouillon remplacé.");
 return created[0];
}
async function change(s:R,state:string,payload:R,renew=false){
 const r=await db("sessions",{owner_id:"eq."+s.owner_id,nonce:"eq."+s.nonce,revision:"eq."+s.revision},"PATCH",{state,payload,revision:s.revision+1,updated_at:now(),...(renew?{nonce:crypto.randomUUID()}:{})});
 if(r.length!==1)throw new Review("Session modifiée ; ouvre le menu à nouveau.");
 return r[0];
}
async function channels(){return db("channels",{order:"title.asc"});}
const PROFILE_PREFIX="channel_profile:";
async function readChannelProfile(uid:number,chat:string){
 const r=(await db("settings",{key:"eq."+PROFILE_PREFIX+chat,limit:1}))[0];if(!r)return {};
 const p=JSON.parse(r.value);if(!eq(p.owner_id,uid)||!eq(p.chat_id,chat))throw new Review("Profil non autorisé.");
 return cleanChannelProfile(p.profile);
}
async function snapshotProfiles(uid:number,config:R){
 const {channel_profiles:_previous,...base}=config;
 if(config.mode!=="simple"&&!bundleDraft(config))return base;
 const records=await db("settings",{key:"like."+PROFILE_PREFIX+"*",limit:1000});
 if(records.length>=1000)throw new Review("Trop de profils ; aucun profil ignoré.");
 const profiles:R={};
 for(const r of records){
  const id=String(r.key).slice(PROFILE_PREFIX.length);
  if(!validChannelId(id)||!config.targets.some((x:unknown)=>eq(x,id))||eq(id,config.archive_chat))continue;
  const p=JSON.parse(r.value);if(!eq(p.owner_id,uid)||!eq(p.chat_id,id))throw new Review("Profil non autorisé.");
  const profile=cleanChannelProfile(p.profile);
  if(Object.keys(profile).length)profiles[id]=profile;
 }
 return {...base,channel_profiles:profiles};
}

const CHANNEL_HEALTH_PREFIX="channel_health:";
const validChannelId=(id:unknown)=>/^-100\d{10,}$/.test(String(id))&&Number.isSafeInteger(Number(id));
export function channelPermissionSnapshot(member:R,info:R,role:string){
 const admin=member?.status==="creator"||member?.status==="administrator",creator=member?.status==="creator";
 const post=admin&&(creator||member.can_post_messages===true),edit=admin&&(creator||member.can_edit_messages===true),remove=admin&&(creator||member.can_delete_messages===true),invite=admin&&(creator||member.can_invite_users===true);
 const eligible=info?.type==="channel"&&!info.has_protected_content&&(role!=="archive"||!info.username);
 return {status:!admin?"inaccessible":!post||!eligible?"limited":"ok",admin,post,edit,remove,invite,eligible};
}
export function nextChannelHealthCheck(cs:R[],health:Map<string,R>,clock=Date.now()){
 return cs.map(c=>({c,at:Date.parse(health.get(String(c.chat_id))?.checked_at||"")||0})).filter(x=>x.at<=clock-24*3600000).sort((a,b)=>a.at-b.at||String(a.c.chat_id).localeCompare(String(b.c.chat_id)))[0]?.c;
}
async function channelHealthRows(){
 const rows=await db("settings",{key:"like."+CHANNEL_HEALTH_PREFIX+"*",limit:1000});
 const map=new Map<string,R>();for(const row of rows){try{const id=String(row.key).slice(CHANNEL_HEALTH_PREFIX.length);if(validChannelId(id)){const v=JSON.parse(row.value);if(v&&typeof v==="object")map.set(id,v);}}catch{/* malformed cache is not evidence */}}
 return map;
}
async function storeChannelHealth(chat:unknown,value:R){
 if(!validChannelId(chat))throw new Review("Identifiant de canal invalide.");
 const r=await db("settings",{on_conflict:"key"},"POST",{key:CHANNEL_HEALTH_PREFIX+String(chat),value:JSON.stringify(value)},"resolution=merge-duplicates,return=representation");
 if(r.length!==1)throw Error("channel_health_not_saved");
}
async function inspectChannel(api:Api,chat:unknown,role:string){
 if(!validChannelId(chat))throw new Review("Canal invalide.");
 const info=await api("getChat",{chat_id:chat});
 if(!eq(info.id,chat)||info.type!=="channel")throw new Review("Identité du canal non confirmée.");
 const m=await api("getChatMember",{chat_id:chat,user_id:BOT});
 if(!eq(m?.user?.id,BOT))throw new Review("Identité du bot non confirmée.");
 return {...channelPermissionSnapshot(m,info,role),checked_at:now(),title:String(info.title||"Canal").slice(0,150),username:info.username||null,is_private:!info.username};
}
async function refreshKnownChannel(api:Api,c:R){
 let h:R;
 try{h=await inspectChannel(api,c.chat_id,c.role);}
 catch(e){
  if(e instanceof Hold||classifyFailure(e)==="rate_limit"||e instanceof TelegramFailure&&e.code===401)throw e;
  h={status:e instanceof TelegramFailure&&[400,403].includes(e.code)?"inaccessible":"unknown",checked_at:now(),title:c.title};
 }
 // Never alter the inventory role, list targets, or category on permission failure.
 await storeChannelHealth(c.chat_id,h);
 if(h.status==="ok")await db("channels",{chat_id:"eq."+c.chat_id,role:"eq."+c.role},"PATCH",{title:h.title,username:h.username,is_private:h.is_private,verified_at:h.checked_at});
 return h;
}
async function inspectCandidate(api:Api,chat:unknown,uid:number){
 const h=await inspectChannel(api,chat,"distribution");
 if(h.status!=="ok")return null;
 const m=await api("getChatMember",{chat_id:chat,user_id:uid});
 if(!eq(m?.user?.id,uid)||!(m.status==="creator"||m.status==="administrator"&&m.can_post_messages===true))return null;
 return {...h,candidate:true};
}
export function validChannelMembershipUpdate(update:R){
 const e=update.my_chat_member;
 return !!e&&e.chat?.type==="channel"&&validChannelId(e.chat.id)&&eq(e.new_chat_member?.user?.id,BOT);
}
export async function trackChannelMembership(update:R,api:Api){
 if(!validChannelMembershipUpdate(update))return false;
 const e=update.my_chat_member,id=e.chat.id,known=(await db("channels",{chat_id:"eq."+id,limit:1}))[0];
 if(known){await refreshKnownChannel(api,known);return true;}
 const uid=Number(await setting("manager_owner_id"));
 // Discover only owner-authorized channels. Never auto-enrol an unknown private channel as a distribution target.
 if(!Number.isSafeInteger(uid)||uid<=0)return true;
 const previous=(await channelHealthRows()).get(String(id));
 const member=e.new_chat_member;
 if(!(member.status==="creator"||member.status==="administrator"&&member.can_post_messages===true)){
  if(previous?.candidate)await storeChannelHealth(id,{...previous,status:"inaccessible",checked_at:now()});
  return true;
 }
 let h:R|null;
 try{h=await inspectCandidate(api,id,uid);}
 catch(e){if(e instanceof Hold||classifyFailure(e)==="rate_limit")throw e;return true;}
 if(h)await storeChannelHealth(id,h);
 return true;
}
async function scheduledChannelHealth(api:Api){
 if(!await ready())return;
 const c=nextChannelHealthCheck(await channels(),await channelHealthRows());
 if(c)await refreshKnownChannel(api,c);
}
const healthLabel=(h:R|undefined)=>h?.status==="ok"?"✅":h?.status==="limited"?"⚠️":h?.status==="inaccessible"?"⛔":"❔";
async function showInventory(api:Api,uid:number,page=0){
 const cs=await channels(),health=await channelHealthRows(),ids=new Set(cs.map(c=>String(c.chat_id)));
 const pending=[...health.entries()].filter(([id,h])=>!ids.has(id)&&h.candidate&&h.status==="ok").map(([id,h])=>({chat_id:id,title:h.title,role:"candidate"}));
 const all=[...pending,...cs],p=paginate(all,page,10);
 const ok=cs.filter(c=>health.get(String(c.chat_id))?.status==="ok").length,limited=cs.filter(c=>["limited","inaccessible"].includes(health.get(String(c.chat_id))?.status)).length;
 await say(api,uid,"📡 Inventaire des canaux\n"+cs.length+" enregistrés · "+pending.length+" à confirmer\n✅ "+ok+" · ⚠️/⛔ "+limited+" · ❔ "+(cs.length-ok-limited)+"\nContrôle progressif quotidien, sans suppression des listes.\nPage "+(p.page+1)+"/"+p.pages,kb([...p.rows.map(c=>[btn((c.role==="candidate"?"🆕":healthLabel(health.get(String(c.chat_id))))+" "+shorten(String(c.title),36)+(c.role==="archive"?" · archive":c.role==="protected"?" · protégé":""),"pub:channelinfo:"+c.chat_id)]),[...(p.page>0?[btn("◀","pub:inventory:"+(p.page-1))]:[]),...(p.page+1<p.pages?[btn("▶","pub:inventory:"+(p.page+1))]:[]),btn("Retour","pub:lists")]]));
}

const CATEGORY_RULE="list_category:",USAGE_PREFIX="list_usage:";
async function categoryRules(uid:number,key?:string){
 const prefix=CATEGORY_RULE+uid+":";
 const rows=await db("settings",{key:key?"eq."+prefix+key:"like."+prefix+"*",limit:1000});
 const map=new Map<string,string>();
 for(const r of rows){const id=String(r.key).slice(prefix.length);if(!/^[a-f0-9-]{36}$/.test(id)||!themes.includes(r.value))throw new Review("Règle de liste dynamique invalide.");map.set(id,r.value);}
 return map;
}
async function resolveCategoryLists(uid:number,ls:R[],key?:string){
 if(!ls.length)return ls;
 const rules=await categoryRules(uid,key);
 if(!rules.size)return ls;
 const inventory=await channels(),health=await channelHealthRows();
 return ls.map(l=>{
  const category=rules.get(String(l.id));
  if(!category)return l;
  if(l.mode!=="simple"||!eq(l.owner_id,uid))throw new Review("Liste dynamique incompatible.");
  const targets=categoryTargets(inventory,category,health);
  if(targets.length>100)throw new Review("Liste dynamique : plus de 100 destinations.");
  return {...l,targets,category_rule:category};
 });
}
async function lists(uid:number){return resolveCategoryLists(uid,await db("lists",{owner_id:"eq."+uid,active:"eq.true",order:"name.asc"}));}
async function listBy(uid:number,key:string){
 if(!/^[0-9a-f-]{36}$/.test(key))return undefined;
 return (await resolveCategoryLists(uid,await db("lists",{id:"eq."+key,owner_id:"eq."+uid,active:"eq.true",limit:1}),key))[0];
}
async function recordListUsage(uid:number,config:R){
 try{
  const ids=publicationListIds(config);
  for(const id of ids){
   const key=USAGE_PREFIX+uid+":"+id;
   const old=(await db("settings",{key:"eq."+key,limit:1}))[0];
   let prev:R|undefined;try{prev=old?JSON.parse(old.value):undefined;}catch{}
   await db("settings",{on_conflict:"key"},"POST",{key,value:JSON.stringify(listUsage(prev))},"resolution=merge-duplicates,return=minimal");
  }
  await db("settings",{on_conflict:"key"},"POST",{key:"last_publication_list:"+uid,value:ids[0]},"resolution=merge-duplicates,return=minimal");
 }catch{console.warn("cinex_list_usage_not_saved");}
}
async function usageRows(uid:number){
 const prefix=USAGE_PREFIX+uid+":",rs=await db("settings",{key:"like."+prefix+"*",limit:1000}),out=new Map<string,R>();
 for(const r of rs){try{out.set(String(r.key).slice(prefix.length),JSON.parse(r.value));}catch{}}
 return out;
}
async function categoryListMenu(api:Api,uid:number){
 const cs=await channels(),hs=await channelHealthRows();
 await say(api,uid,"📂 Listes par catégorie\nCrée une liste à partir des canaux de diffusion déjà enregistrés. Les vidéothèques et canaux protégés sont exclus.",kb([...themes.map(t=>[btn(themeNames[t]+" · "+categoryTargets(cs,t,hs).length,"pub:catlist:"+t)]),[btn("Retour","pub:lists")]]));
}
const nonce=(s:R)=>s.nonce.slice(0,8);
const action=(s:R,a:string,v="")=>"pub:"+nonce(s)+":"+a+(v?":"+v:"");
const shorten=(s:string,n=40)=>[...s].slice(0,n).join("");
async function promptFilm(api:Api,s:R){
 const l=s.payload.list,n=l.targets.length;
 await say(api,s.owner_id,"🎬 "+l.name+" · "+n+(n===1?" canal":" canaux")+"\nEnvoie l’affiche avec sa description, puis la vidéo ou le fichier du film.\n\n🎬 Voir le film → la fiche sur @"+filmHandle(l)+"\n⬇️ Télécharger le film → @CineRadarFr_Bot\n"+FILM_FOLDER_LABEL+" → dossier Telegram\n\nLes fichiers restent dans le stock privé. Vérifie l’aperçu avant de confirmer.",kb([
  [btn("Vérifier le relais",action(s,"finish"))],[btn("Annuler","pub:cancel")]
 ]));
}
// Verify a public hub by username AND stable ID. No global enrolment:
 // a dedicated film relay does not opt the channel into other campaigns.
async function verifyActu(api:Api,uid:number,inventory:R[]):Promise<{status:string,id?:string}>{
 const chat=await api("getChat",{chat_id:"@"+ACTU}).catch(()=>null);
 if(!chat||chat.type!=="channel"||!validChannelId(chat.id)||String(chat.username||"").toLowerCase()!==ACTU.toLowerCase())return {status:"channel_unavailable"};
 if(chat.has_protected_content)return {status:"protected"};
 const route={film_hub:ACTU,film_main:String(chat.id)};
 if(!filmHub(route,inventory))return {status:"inventory_conflict"};
 const member=await api("getChatMember",{chat_id:chat.id,user_id:BOT}).catch(()=>null);
 if(!verifiedPostingMember(member,BOT))return {status:"bot_post_required"};
 if(!inventory.some(c=>eq(c.chat_id,chat.id)&&c.role==="distribution")){
  const admin=await api("getChatMember",{chat_id:chat.id,user_id:uid}).catch(()=>null);
  if(!admin||!eq(admin.user?.id,uid)||!(admin.status==="creator"||admin.status==="administrator"&&admin.can_post_messages===true))return {status:"owner_post_required"};
 }
 return {status:"verified",id:route.film_main};
}
export async function setupActuRelay(api:Api){
 const uid=Number(await setting("manager_owner_id"));
 if(!await owner(api,uid))throw new Review("Propriétaire non confirmé.");
 return relayEngine.ensureActu(api,uid);
}
const relayEngine=createRelayEngine({db,verifyActu,channels,lists,listBy,begin,change,say,btn,kb,preview,promptFilm,Review});
const campaignEngine=createCampaignEngine({db,channels,listBy,lists,expiryEnabled:campaignExpiryEnabled,wake:(id:string)=>background(kick(id)),totals:campaignTotals,channelTotals:campaignChannelTotals,profileSnapshot:snapshotProfiles,notify:durableNotice,previewItem:async(api,uid,item,config)=>sendItem(api,uid,item,config,simpleMarkup(item,config)),setting,takeLease,releaseLease,assertContent,preflightTargets,begin,change,say,btn,kb,action,Review});
async function selectedSourceLists(uid:number,config:R){
 const ids=publicationListIds(config),all=await lists(uid);
 return ids.map(id=>all.find(l=>l.id===id)).filter((l):l is R=>!!l);
}
async function multiListMenu(api:Api,s:R,page=0){
 const selected=s.payload.selected_lists||[],ls=sortFavorites(await lists(s.owner_id)).filter(l=>!s.payload.campaign_intent||l.mode==="simple"),p=paginate(ls,page,8);
 const base=ls.find(l=>eq(l.id,selected[0])),uniqueTargets=new Set(ls.filter(l=>selected.includes(l.id)).flatMap(l=>l.targets.map(String))).size;
 await say(api,s.owner_id,"Plusieurs listes · "+selected.length+" sélectionnée(s) · "+uniqueTargets+" canaux uniques\n"+(base?"Profil appliqué : "+base.name+" (première liste choisie)":"Choisis une première liste pour ses réglages.")+"\nLes canaux communs ne seront servis qu’une fois.",kb([
 ...p.rows.map(l=>[btn((selected.includes(l.id)?"✅ ":"▫️ ")+shorten(l.name,35)+" · "+l.targets.length,action(s,"mlt",l.id+","+p.page))]),
 [...(p.page>0?[btn("◀",action(s,"mlp",String(p.page-1)))]:[]),...(p.page+1<p.pages?[btn("▶",action(s,"mlp",String(p.page+1)))]:[])],
 [btn("✅ Valider les listes",action(s,"mld")),btn("Annuler","pub:cancel")]
 ]));
}
async function contentListMenu(api:Api,s:R,page=0){
 const all=await channels(),category=inferContentCategory(s.payload.items||[]),available=suggestedContentLists(await lists(s.owner_id),all,await channelHealthRows(),category,s.owner_id);
 const compatible=available.flatMap(l=>{
  try{const config=l.mode==="smart"?filmPublicationConfig(l,all,s.owner_id):l;assertContent(s.payload.items,config);preflightTargets(config);return [config];}catch{return [];}
 });
 const pg=paginate(compatible,page,8);
 await say(api,s.owner_id,"🎯 Destinations suggérées — "+(category?themeNames[category]:"catégorie indéterminée")+"\n"+s.payload.items.length+" contenus · "+compatible.length+" listes compatibles\nAucun canal ajouté automatiquement ; choisis le profil. Les listes intelligentes utilisent la vidéothèque permanente.",kb([...pg.rows.map(l=>[btn(shorten(l.name,32)+" · "+l.targets.length+(l.mode==="smart"?" · privé":" · simple"),action(s,"cfselect",l.id))]),[...(pg.page>0?[btn("◀",action(s,"cfpage",String(pg.page-1)))]:[]),...(pg.page+1<pg.pages?[btn("▶",action(s,"cfpage",String(pg.page+1)))]:[])],[btn("➕ Créer une liste pour ce lot",action(s,"cfnew"))],[btn("Ajouter du contenu",action(s,"cfback")),btn("Sauver le brouillon",action(s,"savedraft"))],[btn("Annuler","pub:cancel")]].filter(row=>row.length)));
}
async function filmMenu(api:Api,uid:number,page=0,byChannel=false){
 const ls=sortFavorites(await lists(uid)),inventory=await channels();
 const choices:R[]=byChannel?filmRouteCandidates(ls,inventory,uid):ls.flatMap(l=>{try{return [{config:filmPublicationConfig(l,inventory,uid)}];}catch{return [];}});
 const p=paginate(choices,page,9),kind=byChannel?"filmroutes":"filmchoose";
 await say(api,uid,"🎬 Publier des films — "+(byChannel?"canaux avec vidéothèque connue":"profils existants")+"\nLes fichiers resteront dans la vidéothèque privée, seules les affiches seront diffusées.\n"+(choices.length?"Choisis la destination.":"Aucune destination éligible. Configure une liste intelligente avec vidéothèque."),kb([
 [btn("🎬 Film unique via @mrxpronosfr","pub:filmrelay")],
 [btn("🎬 Films · @ActuCrypto24H","pub:relay:profile:actu")],
 ...p.rows.map(x=>[btn(shorten(byChannel?x.channel.title:x.config.name,40),byChannel?"pub:filmchannel:"+x.channel.chat_id:"pub:filmlist:"+x.config.id)]),
 [...(p.page>0?[btn("◀","pub:"+kind+":"+(p.page-1))]:[]),...(p.page+1<p.pages?[btn("▶","pub:"+kind+":"+(p.page+1))]:[])],
 [btn(byChannel?"Par listes":"Par canal","pub:"+(byChannel?"filmchoose":"filmroutes")+":0"),btn("Mes listes","pub:lists")],[btn("Menu","pub:menu")]
 ]));
}
async function startFilmDraft(api:Api,uid:number,config:R){
 const s=await begin(uid,"collect",{list:config,items:[],fast_film:true});
 await say(api,uid,"🎬 "+config.name+" · "+config.targets.length+" canal(aux)\nTransfère les affiches suivies de leurs fichiers, uniquement si tu as les droits de republication.\n« Terminer et publier » autorise explicitement l’archivage permanent et la diffusion après contrôle des destinations. La liste enregistrée reste inchangée.",kb([[btn("✅ Terminer et publier (droits confirmés)",action(s,"fastdone"))],[btn("Aperçu facultatif",action(s,"finish")),btn("Annuler","pub:cancel")]]));
}
async function showLists(api:Api,uid:number,page=0,query=""){
 const all=sortFavorites(await lists(uid)),ls=searchLists(all,query),p=paginate(ls,page);
 await say(api,uid,"📋 Tes listes — "+ls.length+"/"+all.length+" · Page "+(p.page+1)+"/"+p.pages+(query?"\nRecherche : "+query:"")+(ls.length?"":"\nAucun résultat."),kb([...p.rows.map(l=>[btn((l.favorite?"⭐ ":"")+(l.protected?"🔒 ":"")+(l.category_rule?"↻ ":"")+l.name+" · "+l.targets.length+" canaux","pub:list:"+l.id)]),...(p.pages>1?[[btn("◀","pub:page:"+Math.max(0,p.page-1)),btn("▶","pub:page:"+(p.page+1))]]:[]),[btn("🔍 Rechercher","pub:searchlist"),btn("Toutes les listes","pub:clearlist")],[btn("⚡ Liste rapide","pub:quicknew"),btn("➕ Créer une liste","pub:new")],[btn("📂 Listes par catégorie","pub:catlists"),btn("Brouillons","pub:drafts:0")],[btn("Catégories des canaux","pub:categories:0"),btn("Sauvegardes","pub:backups:0")],[btn("Publication","pub:publishmenu"),btn("🏠 Menu","pub:menu")]]));
}
async function showDrafts(api:Api,uid:number,page=0){
 page=Math.min(10000,Math.max(0,Math.floor(page)||0));const size=10;
 const rows=await db("drafts",{owner_id:"eq."+uid,order:"created_at.desc,id.desc",offset:page*size,limit:size+1});
 await say(api,uid,"📁 Brouillons — page "+(page+1)+(rows.length?"":"\nAucun brouillon sauvegardé."),kb([...rows.slice(0,size).map(d=>[btn(shorten(String(d.payload?.list?.name||d.payload?.name||"Brouillon"),30)+" · "+(d.payload?.items?.length||d.payload?.content_first_items?.length||0)+" messages","pub:draft:"+d.id)]),[...(page>0?[btn("◀","pub:drafts:"+(page-1))]:[]),...(rows.length>size?[btn("▶","pub:drafts:"+(page+1))]:[]),btn("Retour","pub:lists")]]));
}
async function draftDestinationInventory(s:R){
 const list=s.payload.list,all=await channels();
 if(list.film_relay)return all.filter(c=>filmAnnex(c,list)).sort((a,b)=>Number(channelTheme(b)==="films")-Number(channelTheme(a)==="films"));
 let allowed:Set<string>|null=null;
 if(list.source_list_ids){
  const selected=await selectedSourceLists(s.owner_id,list);
  if(selected.length!==publicationListIds(list).length)throw new Review("Une liste sélectionnée est indisponible.");
  allowed=new Set(combinePublicationLists(selected,all,s.owner_id).targets);
 }else if(list.film_entry||list.category_rule){
  const base=await listBy(s.owner_id,list.id);
  if(!base||list.category_rule&&base.category_rule!==list.category_rule)throw new Review("Profil ou règle de catégorie indisponible.");
  allowed=new Set((base.targets||[]).map(String));
 }
 return all.filter(c=>c.role==="distribution"&&(!allowed||allowed.has(String(c.chat_id))));
}
async function draftTargets(api:Api,s:R,page=0){
 const rows=await draftDestinationInventory(s),p=paginate(rows,page,10),selected=new Set((s.payload.target_edit||[]).map(String));
 const prompt=s.payload.list.film_relay?
  "🎬 Relais dynamique · "+selected.size+" sélectionné(s) · page "+(p.page+1)+"/"+p.pages+"\nChoisis les canaux qui afficheront « Voir le film ».\nLa fiche sur @"+filmHandle(s.payload.list)+" proposera « Télécharger le film » via @CineRadarFr_Bot.\n"+FILM_FOLDER_LABEL+" → dossier Telegram":
  "Destinataires de CE lot : "+selected.size+" · page "+(p.page+1)+"/"+p.pages+"\nLa liste enregistrée ne sera pas modifiée.";
 await say(api,s.owner_id,prompt,kb([...p.rows.map(c=>[btn((selected.has(String(c.chat_id))?"✅ ":"▫️ ")+shorten(c.title,40),action(s,"drafttoggle",String(c.chat_id)+","+p.page))]),[...(p.page>0?[btn("◀",action(s,"draftpage",String(p.page-1)))]:[]),...(p.page+1<p.pages?[btn("▶",action(s,"draftpage",String(p.page+1)))]:[])],[btn("Valider",action(s,"draftdestok")),btn("Annuler",action(s,"draftdestcancel"))]].filter(row=>row.length)));
}
async function showCategories(api:Api,uid:number,page=0){
 const rows=(await channels()).filter(c=>c.role==="distribution"),p=paginate(rows,page,12);
 await say(api,uid,"Catégories — page "+(p.page+1)+"/"+p.pages+"\nLes catégories automatiques restent indicatives ; tu peux les corriger.",kb([...p.rows.map(c=>[btn((c.category_override?"✓ ":"~ ")+shorten(c.title,32)+" · "+channelTheme(c),"pub:cat:"+String(c.chat_id))]),[...(p.page>0?[btn("◀","pub:categories:"+(p.page-1))]:[]),...(p.page+1<p.pages?[btn("▶","pub:categories:"+(p.page+1))]:[]),btn("Retour","pub:lists")]]));
}
async function listMenu(api:Api,uid:number,l:R){
 await say(api,uid,l.name+"\n"+(l.mode==="smart"?"Intelligente":"Simple")+" · "+l.targets.length+" canaux"+(l.category_rule?"\n↻ Dynamique : "+themeNames[l.category_rule]+" · actualisée à chaque utilisation":"")+"\nNettoyage : "+(l.clean?"oui":"non")+" · Style : "+(l.style?"oui":"non")+(l.mode==="smart"?"\nVidéos : "+(l.hours?l.hours+" h":"permanentes"):""),kb([
 [btn("📤 Publier","pub:send:"+l.id),l.category_rule?btn("Figer la liste","pub:catfreeze:"+l.id):btn("✏️ Modifier","pub:edit:"+l.id)],...(l.mode==="simple"?[[btn("📢 Créer une campagne","pub:campsend:"+l.id)]]:[]),
 [btn(l.favorite?"Retirer des favoris":"⭐ Ajouter aux favoris","pub:fav:"+l.id+":"+(l.favorite?"0":"1")),btn(l.protected?"🔒 Déverrouiller":"🔒 Protéger","pub:lock:"+l.id+":"+(l.protected?"0":"1"))],[btn("📑 Dupliquer","pub:duplicate:"+l.id),btn("🗑 Supprimer la liste","pub:remove:"+l.id)],[btn("⬅️ Mes listes","pub:lists")]]));
}
async function editPanel(api:Api,s:R){
 const p=s.payload;
 await say(api,s.owner_id,"Configuration : "+(p.name||"Nouvelle liste")+"\nMode : "+(p.mode==="smart"?"intelligent":"simple")+"\nCanaux : "+(p.targets||[]).length+"\nNettoyage : "+(p.clean?"oui":"non")+"\nStyle : "+(p.style?"oui":"non")+"\nSilencieux : "+(p.silent?"oui":"non")+(p.mode==="smart"?"\nDurée : "+(p.hours?p.hours+" h":"permanente"):""),kb([
 [btn("Nom",action(s,"name")),btn("Type",action(s,"type"))],
 [btn("Choisir les canaux",action(s,"channels","0")),btn("Importer une liste",action(s,"mergelist","0"))],[btn("💡 Nom automatique",action(s,"autoname"))],
 ...(p.mode==="smart"?[[btn("Vidéothèque",action(s,"archive")),btn("Durée",action(s,"hours"))]]:[]),
 [btn("Nettoyage "+(p.clean?"✅":"❌"),action(s,"clean")),btn("Style "+(p.style?"✅":"❌"),action(s,"style"))],
 [btn("Signatures à retirer ("+normalizeSignatures(p.cleanup_signatures).length+")",action(s,"signatures"))],
 [btn("Silencieux "+(p.silent?"✅":"❌"),action(s,"silent"))],
 ...(p.content_first_items?.length?[[btn("Sauver le brouillon avec les contenus",action(s,"savedraft"))]]:[]),[btn("✅ Enregistrer",action(s,"save")),btn("Annuler","pub:cancel")]]));
}
async function selectChannels(api:Api,s:R,page:number){
 const all=matchingDistributionChannels(await channels(),s.payload),size=12;
 page=Math.max(0,Math.min(Math.max(0,Math.ceil(all.length/size)-1),page));
 const p=s.payload,selected=new Set((p.targets||[]).map(String));
 const opts=all.slice(page*size,(page+1)*size).map(c=>[btn((selected.has(String(c.chat_id))?"✅ ":"▫️ ")+shorten(c.title,40),action(s,"toggle",String(c.chat_id)+","+page))]);
 await say(api,s.owner_id,"Canaux : "+selected.size+" sélectionnés\nPage "+(page+1)+"/"+Math.max(1,Math.ceil(all.length/size)),kb([...opts,[btn("◀",action(s,"channels",String(Math.max(0,page-1)))),btn("▶",action(s,"channels",String(page+1)))],[btn("🔍 Rechercher",action(s,"search")),btn("Thème",action(s,"theme")),btn("Visibilité",action(s,"visibility"))],[btn("Tout sélectionner ("+all.length+")",action(s,"bulkadd",String(page))),btn("Retirer les résultats",action(s,"bulkremove",String(page)))],[btn("Effacer les filtres",action(s,"clearsearch"))],[btn("Vider la sélection",action(s,"none"))],[btn("✅ Valider",action(s,"back"))]]));
}
function classify(m:R){
 const cover=media(m);if(cover?.kind==="poster")return cover.media_type==="document"?{...cover,method:"sendDocument"}:cover;
 const other=["animation","audio","video_note"].find(k=>!!m[k]);
 if(other){const f=media(m);if(!f)return null;return {...f,kind:"video",method:other==="animation"?"sendAnimation":other==="audio"?"sendAudio":"sendVideoNote"};}
 if(m.video||m.document){if(!media(m))return null;const f=m.video||m.document;const video=!!m.video||String(f.mime_type||"").startsWith("video/")||/\.(mp4|mkv|avi|mov|webm|m4v)$/i.test(f.file_name||"");
 return {kind:video?"video":"document",media_type:m.video?"video":"document",method:m.video?"sendVideo":"sendDocument",file:f.file_id,unique:f.file_unique_id,name:f.file_name||"",size:f.file_size||0};}

 if(m.text)return {kind:"text"};
 return null;
}
export function normalizedItem(m:R):R|null{
 const f=classify(m);if(!f||m.has_protected_content||m.forward_origin?.chat?.has_protected_content)return null;
 return {...f,id:m.message_id,raw:m.caption??m.text??"",entities:m.caption_entities??m.entities??[],markup:m.reply_markup||null};
}
function content(i:R,l:R,limit:number){
 if(i.relay_source){if(typeof i.raw!=="string"||i.raw.length>limit)throw new Review("Description du relais invalide.");return {text:i.raw,entities:relayCaptionEntities(i.raw,i.caption_entities),parse_mode:undefined};}
 const m=cleanTextDetailed(i.raw,i.entities,l.clean,l.cleanup_signatures),base=m.text;
 const footer=i.method==="sendVideoNote"?"":String(l.footer||""),t=base+(footer?(base?"\n\n":"")+footer:"");
 if(t.length>limit)throw new Review("Description trop longue ("+limit+" caractères).");
 const original=l.clean?remapFormatting(i.raw,base,i.entities,m.offsets):i.entities||[];
 return {text:t,entities:l.style?styledEntities(t,original,!l.clean):original,parse_mode:undefined};
}
export function bundleDraft(l:R){return l.mode==="smart"&&!l.hours;}
function assertContent(items:R[],l:R){
 if(!items.length)throw new Review("Aucun contenu reçu.");
 if(l.film_relay&&items.some(i=>!filmCaptionSafe(i)))throw new Review("Retire les liens privés de la description avant de publier.");
 if(items.some(i=>!validRelayItem(i,l)))throw new Review("Relais invalide : le canal source est exclu, le lien et le bouton doivent rester intacts.");
 if(l.mode==="smart"){for(const g of smartGroups(items,bundleDraft(l))){content(g.poster,l,1024);for(const v of g.videos)content(v,l,1024);}}
 for(const i of items)content(i,l,i.kind==="text"?4096:1024);
 if(l.channel_profiles){for(const id of l.targets){const profile=channelProfileConfig(l,id);for(const i of bundleDraft(l)?smartGroups(items,true).map(g=>g.poster):items)content(i,profile,i.kind==="text"?4096:1024);}}
}
export function group(items:R[],ordered=true){
 const groups:R[]=[];let current:R|null=null;
 for(const i of [...items].sort((a,b)=>a.id-b.id)){
  if(i.kind==="poster"){current={poster:i,videos:[]};groups.push(current);}
  else if((i.kind==="video"||ordered&&i.kind==="document"&&i.media_type==="document"&&i.unique)&&current){if(current.videos.some((v:R)=>v.unique===i.unique))throw new Review("Vidéo en double dans une œuvre.");current.videos.push(i);}
  else if(i.kind==="text"&&current&&!current.videos.length&&!current.poster.raw){current.poster={...current.poster,raw:i.raw,entities:i.entities};}
  else throw new Review("Mode intelligent : commence par une affiche, puis ses vidéos.");
 }
 if(!groups.length)throw new Review("Aucune affiche.");
 return groups;
}
function draftArchiveGroup(g:R){
 return {poster:{...g.poster,caption:g.poster.raw,source_message:g.poster.id,source_chat:"draft"},videos:g.videos.map((v:R)=>({...v,caption:v.raw,source_message:v.id,source_chat:"draft"}))};
}
export function assignDraftLabels(items:R[],posterId:string,raw:string){
 const g=group(items,true).find(x=>String(x.poster.id)===posterId);
 if(!g)throw new Review("Affiche introuvable.");
 let labels;try{labels=manualArchiveLabels(draftArchiveGroup(g),raw);}catch(e){throw new Review(e instanceof Error?e.message:"Libellés invalides.");}
 const manual_labels=labels.map((l,i)=>({label:l.label,unique:g.videos[i].unique,message:g.videos[i].id}));
 return items.map(i=>String(i.id)===posterId?{...i,manual_labels}:i);
}
// Owner-selected groups always follow the input order, independent of duration,
// inferred category, captions, filenames or optional numbering.
export function smartGroups(items:R[],_ordered=true):R[]{
 return group(items,true).map(g=>{
  if(!g.videos.length||g.videos.length>40)throw new Review("Ajoute de 1 à 40 fichiers après chaque affiche.");
  let ids;try{ids=sequentialArchiveLabels(draftArchiveGroup(g));}catch(e){throw new Review(e instanceof Error?e.message:"Fichiers invalides.");}
  return {...g,videos:g.videos.map((v:R,i:number)=>({...v,verified_label:ids[i].label,verified_kind:ids[i].kind}))};
 });
}
// Old non-permanent jobs may already have receipts keyed by the former sorted
// task order. Only reproduce that order where it was valid; no title rejection.
function existingLegacyGroups(items:R[]):R[]{
 try{return group(items,false).map(g=>{
  const ids=historicalPublicationLabels(draftArchiveGroup(g));
  const pairs=g.videos.map((v:R,i:number)=>({...v,verified_label:ids[i].label,verified_kind:ids[i].kind}));
  pairs.sort((a:R,b:R)=>String(a.verified_label).localeCompare(String(b.verified_label),"fr",{numeric:true}));
  return {...g,videos:pairs};
 });}catch{return smartGroups(items);}
}
export function missingNumbers(labels:string[]){
 const groups=new Map<string,number[]>();
 for(const l of labels){const m=l.match(/^(S\d+E|Partie )(\d+)$/);if(m){const n=Number(m[2]);if(n>0&&n<=1000)groups.set(m[1],[...(groups.get(m[1])||[]),n]);}}
 const missing:string[]=[];
 for(const [prefix,nums] of groups){const seen=new Set(nums);for(let n=Math.min(...nums);n<=Math.max(...nums);n++){if(!seen.has(n))missing.push(prefix+(prefix.startsWith("S")?String(n).padStart(2,"0"):n));}}
 return missing;
}
function label(v:R,n:number,count:number){
 if(v.verified_label)return String(v.verified_label);
 const raw=String(v.name||"")+" "+String(v.raw||"");
 const ep=raw.match(/\bS(\d{1,2})[ ._-]*E(\d{1,3})\b/i);
 const part=raw.match(/\b(?:partie|part|pt|volume)[ ._-]*(\d{1,3})\b/i);
 return ep?"S"+ep[1].padStart(2,"0")+"E"+ep[2].padStart(2,"0"):part?"Partie "+part[1]:count===1?"Vidéo":"Vidéo "+(n+1);
}
async function checkChannel(api:Api,c:R,role:string,deleteNeeded=false){
 const info=await readTelegram(api,"getChat",{chat_id:c.chat_id});
 if(!eq(info.id,c.chat_id)||info.type!=="channel"||info.has_protected_content||c.role!==role||(role==="archive"&&info.username))throw new Review("Canal invalide ou protégé.");
 const m=await readTelegram(api,"getChatMember",{chat_id:c.chat_id,user_id:BOT});
 if(!verifiedPostingMember(m,BOT,deleteNeeded))throw new Review("Identité du bot ou permissions insuffisantes : "+c.title);
 return info;
}
async function sendItem(api:Api,chat:any,i:R,l:R,markup?:R){
 const c=content(i,l,i.kind==="text"?4096:1024);
 if(i.kind==="text"){
  if(!c.text)throw new Review("Texte vide après nettoyage.");
  return api("sendMessage",{chat_id:chat,text:c.text,...(c.parse_mode?{parse_mode:c.parse_mode}:{entities:c.entities}),disable_web_page_preview:true,disable_notification:l.silent,...(markup?{reply_markup:markup}:{})});
 }
 const method=i.kind==="poster"?(i.media_type==="document"?"sendDocument":"sendPhoto"):i.method||"sendDocument",params:Record<string,string>={sendPhoto:"photo",sendVideo:"video",sendDocument:"document",sendAnimation:"animation",sendAudio:"audio",sendVideoNote:"video_note"};
 const param=params[method];if(!param||!i.file)throw new Review("Type de fichier non autorisé.");
 if(method==="sendVideoNote"&&c.text)throw new Review("Une note vidéo ne peut pas contenir de description.");
 return api(method,{chat_id:chat,[param]:i.file,...(method==="sendVideoNote"?{}:{caption:c.text,...(c.parse_mode?{parse_mode:c.parse_mode}:{caption_entities:c.entities})}),disable_notification:l.silent,...(markup?{reply_markup:markup}:{})});
}

export function verifiedUrlButtons(expected:R,actual:R|undefined){
 const wanted=expected?.inline_keyboard,got=actual?.inline_keyboard;
 if(!Array.isArray(wanted)||!Array.isArray(got)||wanted.length!==got.length)return false;
 return wanted.every((row:R[],i:number)=>Array.isArray(got[i])&&row.length===got[i].length&&row.every((b:R,k:number)=>{
  const a=got[i][k];return !!a&&a.url===b.url&&a.callback_data===b.callback_data&&a.text===b.text&&(a.style||"")===(b.style||"")&&(a.icon_custom_emoji_id||"")===(b.icon_custom_emoji_id||"");
 }));
}

export function verifyMessage(m:R,i:R,chat:any,markup?:R,l?:R){
 if(l){const expected=content(i,l,i.kind==="text"?4096:1024);const visible=expected.parse_mode?expected.text.replace(/<\/?(?:b|i|blockquote)>/g,"").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&amp;/g,"&"):expected.text;
 const actual=String(i.kind==="text"?m?.text??"":m?.caption??"");if(actual.replace(/\s+/g," ").trim()!==visible.replace(/\s+/g," ").trim())throw new Review("Texte Telegram différent du contenu validé.");}
 if(!m?.message_id||!eq(m.chat?.id,chat))throw new Review("Reçu Telegram non confirmé.");
 if(i.kind==="poster"&&(!posterMatches(m,i.unique)||i.media_type==="document"&&m.document?.file_unique_id!==i.unique))throw new Review("Affiche copiée non identique.");
 if(["video","document"].includes(i.kind)){const f=i.method==="sendAnimation"?m.animation:i.method==="sendAudio"?m.audio:i.method==="sendVideoNote"?m.video_note:i.method==="sendVideo"?m.video:i.method==="sendDocument"?m.document:m.video||m.document;if(f?.file_unique_id!==i.unique||(i.size&&f.file_size!==i.size))throw new Review("Fichier copié non identique.");}
 if(markup){if(!verifiedUrlButtons(markup,m.reply_markup))throw new Review("Boutons, ordre ou couleurs non confirmés.");}
}
function privateLink(chat:any,mid:any){return "https://t.me/c/"+String(chat).slice(4)+"/"+mid;}
async function rescueButton(api:Api,all:R[],source:R){
 const base=String(source.title||"").trim().toLocaleLowerCase();
 const candidates=all.filter(x=>x.role==="protected"&&x.is_private&&String(x.title||"").trim().toLocaleLowerCase()===base+" secours");
 if(candidates.length!==1)return null;
 try{const c=await api("getChat",{chat_id:candidates[0].chat_id});
  if(!eq(c.id,candidates[0].chat_id)||c.type!=="channel"||c.username||!/^https:\/\/t\.me\/(?:\+|joinchat\/)[A-Za-z0-9_-]{12,}$/.test(String(c.invite_link||"")))return null;
  return {text:"🛟 Rejoindre le canal secours",url:c.invite_link,style:"danger"};
 }catch{return null;}
}

// Only messages created by this publication engine, never private stock or
// legacy temporary-video originals, are eligible for the new mutation queue.
export function publicCopyProof(j:R,chat:unknown,key:string,i:R,m:R,markup?:R){
 if(!Array.isArray(j.config?.targets)||!j.config.targets.some((id:unknown)=>eq(id,chat))||eq(chat,j.config.archive_chat)||!Number.isSafeInteger(m.message_id)||m.message_id<=0||!Number.isSafeInteger(m.date)||m.date<=0)return null;
 if(!(j.config.mode==="simple"&&key==="item:"+i.id||j.config.bundle_v2===true&&i.kind==="poster"&&/^g\d+:poster$/.test(key)))return null;
 const buttons=markup?.inline_keyboard||[];
 if(!Array.isArray(buttons)||buttons.some((row:R[])=>!Array.isArray(row)||row.some(b=>typeof b.url!=="string")))return null;
 return {version:1,kind:i.kind,method:i.method||null,unique:i.unique||null,size:i.size||0,buttons,created_at:m.date};
}
async function campaignExpiryEnabled(){
 return !(await safetyState()).deleteHeld&&await setting("campaign_expiry_v2_ready")==="true";
}
export function campaignCopyExpiryProof(j:R,chat:unknown,key:string,m:R,copy:R|null){
 const hours=j.config?.campaign_expiry_hours;
 if(!hours)return {};
 if(j.config?.mode!=="simple"||!j.stats?.campaign_id||!/^[a-f0-9-]{36}$/.test(String(j.stats.campaign_id))||!Number.isInteger(hours)||hours<1||hours>47||!copy||copy.version!==1||!Array.isArray(j.config.targets)||!j.config.targets.some((id:unknown)=>eq(id,chat))||eq(j.config.archive_chat,chat)||!Number.isSafeInteger(m.message_id)||m.message_id<=0||copy.created_at!==m.date||m.chat?.type!=="channel"||!eq(m.chat?.id,chat)||!validChannelId(chat)||!/^item:\d+$/.test(key)||!Number.isSafeInteger(copy.created_at)||copy.created_at<=0)throw new Review("Preuve d’échéance publicitaire non confirmée.");
 const due=new Date(copy.created_at*1000+hours*3600000).toISOString();
 return {campaign_expiry_state:"pending",campaign_expiry_due_at:due,campaign_expiry_hours:hours,campaign_expiry_id:j.stats.campaign_id,campaign_expiry_chat_id:String(chat),campaign_expiry_message_id:m.message_id};
}
export function campaignExpiryDecision(j:R|undefined,r:R,inventory:R[],clock=Date.now()){
 const p=r.proof,copy=p?.public_copy,h=p?.campaign_expiry_hours;
 if(!j||j.config?.mode!=="simple"||!j.stats?.campaign_id||!eq(j.id,r.job_id)||!eq(j.stats.campaign_id,p?.campaign_expiry_id)||j.config.campaign_expiry_hours!==h||!Number.isInteger(h)||h<1||h>47||r.stage!=="confirmed"||copy?.version!==1||!Number.isSafeInteger(r.message_id)||r.message_id<=0||!validChannelId(r.chat_id)||!Array.isArray(j.config.targets)||!j.config.targets.some((id:unknown)=>eq(id,r.chat_id))||eq(j.config.archive_chat,r.chat_id)||!inventory.some(c=>eq(c.chat_id,r.chat_id)&&c.role==="distribution")||!/^item:\d+$/.test(r.item_key)||!Array.isArray(j.items)||!j.items.some((i:R)=>r.item_key==="item:"+i.id&&i.kind===copy.kind&&(i.unique||null)===(copy.unique||null)))return "review";
 if(p.campaign_expiry_chat_id!==String(r.chat_id)||p.campaign_expiry_message_id!==r.message_id||!Number.isSafeInteger(copy.created_at)||copy.created_at!==p.date||(copy.unique||null)!==(p.unique||null))return "review";
 if(p.withdrawn_at)return "deleted";
 const sent=Number(copy.created_at)*1000,due=Date.parse(p.campaign_expiry_due_at||"");
 if(!Number.isFinite(sent)||sent<=0||!Number.isFinite(due)||due!==sent+h*3600000||clock<sent)return "review";
 if(clock>=sent+47.9*3600000)return "expired";
 return clock<due?"pending":"eligible";
}
async function expireCampaignCopies(api:Api){
 if(!await campaignExpiryEnabled())return;
 const uid=Number(await setting("manager_owner_id"));if(!Number.isSafeInteger(uid)||uid<=0)return;
 const patch=async(r:R,from:string,to:string,extra:R={})=>{
  const result=await db("receipts",{job_id:"eq."+r.job_id,chat_id:"eq."+r.chat_id,item_key:"eq."+r.item_key,stage:"eq.confirmed",message_id:"eq."+r.message_id,"proof->>campaign_expiry_state":"eq."+from},"PATCH",{proof:{...r.proof,campaign_expiry_state:to,...extra}});
  return result[0];
 };
 const stale=await db("receipts",{stage:"eq.confirmed","proof->>campaign_expiry_state":"eq.running","proof->>campaign_expiry_started_at":"lt."+new Date(Date.now()-15*60000).toISOString(),limit:10});
 for(const r of stale)await patch(r,"running","review",{campaign_expiry_note:"Réponse de retrait incertaine ; pas de renvoi."});
 const rows=await db("receipts",{stage:"eq.confirmed","proof->>campaign_expiry_state":"eq.pending","proof->>campaign_expiry_due_at":"lte."+now(),order:"created_at.asc",limit:5});
 if(!rows.length)return;
 const inventory=await channels();if(!await owner(api,uid))return;
 for(const r of rows){
  const j=(await db("jobs",{id:"eq."+r.job_id,owner_id:"eq."+uid,limit:1}))[0];
  const decision=campaignExpiryDecision(j,r,inventory);
  if(decision==="pending")continue;
  if(decision!=="eligible"){await patch(r,"pending",decision,{campaign_expiry_note:decision==="expired"?"Délai Telegram dépassé.":decision==="review"?"Preuve de retrait insuffisante.":null});continue;}
  const channel=inventory.find(c=>eq(c.chat_id,r.chat_id));
  try{await checkChannel(api,channel!,"distribution",true);}
  catch(e){if(e instanceof Hold||e instanceof RetryRead||classifyFailure(e)==="rate_limit")return;await patch(r,"pending","review",{campaign_expiry_note:"Permissions non confirmées."});continue;}
  const locked=await patch(r,"pending","running",{campaign_expiry_started_at:now()});
  if(!locked)continue;
  try{
   if(!await campaignExpiryEnabled()||campaignExpiryDecision(j,locked,inventory)!=="eligible"){await patch(locked,"running","review",{campaign_expiry_note:"Délai dépassé avant retrait."});continue;}
   if(await api("deleteMessage",{chat_id:r.chat_id,message_id:r.message_id})!==true)throw new Review("Retrait non confirmé.");
   if(!await patch(locked,"running","deleted",{withdrawn_at:now(),campaign_expiry_note:null}))throw new Review("Reçu de retrait non confirmé.");
  }catch(e){
   const safe=e instanceof Hold||classifyFailure(e)==="rate_limit";
   await patch(locked,"running",safe?"pending":"review",{campaign_expiry_note:safe?"Délai de sécurité ; reprise contrôlée.":"Résultat incertain ; aucun retrait automatique répété."}).catch(()=>{});
   if(safe)return;
  }
 }
}
export function mutationCandidates(job:R,receipts:R[],inventory:R[],kind:string,key?:string,clock=Date.now()){
 if(!["complete","partial","review","cancelled"].includes(job.state)||!["edit","remove"].includes(kind))return [];
 return receipts.filter(r=>{
  const p=r.proof?.public_copy,chat=String(r.chat_id);
  if(r.stage!=="confirmed"||!eq(r.job_id,job.id)||p?.version!==1||r.proof?.withdrawn_at||!validChannelId(chat)||!Number.isSafeInteger(r.message_id)||r.message_id<=0||!job.config.targets.some((id:unknown)=>eq(id,chat))||eq(chat,job.config.archive_chat)||!inventory.some(c=>eq(c.chat_id,chat)&&c.role==="distribution"))return false;
  if(!(job.config.mode==="simple"&&/^item:\d+$/.test(r.item_key)||job.config.bundle_v2===true&&p.kind==="poster"&&/^g\d+:poster$/.test(r.item_key)))return false;
  if(!Array.isArray(p.buttons)||p.buttons.some((row:R[])=>!Array.isArray(row)||row.some(b=>typeof b.url!=="string"||typeof b.text!=="string")))return false;
  if(kind==="edit")return r.item_key===key&&["text","poster","video","document"].includes(p.kind)&&p.method!=="sendVideoNote";
  const age=clock-Number(p.created_at)*1000;
  return Number.isFinite(age)&&age>=0&&age<47.9*3600000;
 });
}
const MUTATION_PREFIX="publication_mutation:";
async function mutationList(uid:number){
 const rs:R[]=[];
 for(let offset=0;offset<5000;offset+=500){
  const page=await db("settings",{key:"like."+MUTATION_PREFIX+"*",order:"key.asc",offset,limit:500});rs.push(...page);
  if(page.length<500)break;if(offset===4500)throw new Review("Journal trop volumineux ; aucune opération ignorée silencieusement.");
 }
 return rs.flatMap(r=>{try{const x=JSON.parse(r.value);return eq(x.owner_id,uid)&&r.key===MUTATION_PREFIX+x.id?[x]:[];}catch{return [];}});
}
async function mutationRead(uid:number,id:string){
 if(!/^[a-f0-9-]{36}$/.test(id))return undefined;
 const r=(await db("settings",{key:"eq."+MUTATION_PREFIX+id,limit:1}))[0];
 if(!r)return undefined;
 try{const x=JSON.parse(r.value);return eq(x.owner_id,uid)&&x.id===id?x:undefined;}catch{return undefined;}
}
async function mutationSave(x:R){
 const r=await db("settings",{key:"eq."+MUTATION_PREFIX+x.id},"PATCH",{value:JSON.stringify({...x,updated_at:now()})});
 if(r.length!==1)throw new Review("Journal de modification non confirmé.");
}
async function mutationJob(uid:number,id:string){
 return (await db("jobs",{id:"eq."+id,owner_id:"eq."+uid,limit:1}))[0];
}
async function mutationReceipts(j:R){
 const rs:R[]=[];for(let offset=0;offset<5000;offset+=500){
  const page=await db("receipts",{job_id:"eq."+j.id,stage:"eq.confirmed",order:"chat_id.asc,item_key.asc",offset,limit:500});
  rs.push(...page);if(page.length<500)return rs;
 }
 throw new Review("Lot trop volumineux pour une modification groupée.");
}
async function mutationStatus(api:Api,uid:number,x:R){
 await say(api,uid,"Opération "+(x.kind==="edit"?"Modification":"Retrait")+" — "+x.state+"\nConfirmés : "+(x.ok||0)+"/"+x.entries.length+"\nRestants : "+Math.max(0,x.entries.length-x.cursor)+(x.error?"\n"+x.error:""),kb([[btn("Actualiser","pub:mutstatus:"+x.id),btn("Lot initial","pub:job:"+x.job_id)]]));
}
async function mutationQueue(api:Api,uid:number,s:R){
 const p=s.payload,j=await mutationJob(uid,p.job_id);
 if(!j)throw new Review("Lot indisponible.");
 if(p.kind==="remove"&&(await safetyState()).deleteHeld)throw new Review("Retraits suspendus par le contrôle de sécurité.");
 const rs=mutationCandidates(j,await mutationReceipts(j),await channels(),p.kind,p.item_key);
 if(!rs.length||rs.length>100)throw new Review("Aucune copie éligible ou limite de 100 messages atteinte.");
 const entries=rs.map(r=>({chat_id:String(r.chat_id),message_id:r.message_id,item_key:r.item_key}));
 if(JSON.stringify(entries)!==JSON.stringify(p.entries))throw new Review("Les copies ont changé ; recommence la confirmation.");
 const lease=await takeLease();if(!lease)throw new Review("Gestionnaire occupé, réessaie.");
 try{
  if((await mutationList(uid)).some(x=>["queued","running","review"].includes(x.state)&&x.job_id===j.id))throw new Review("Une opération de ce lot est déjà active ou à vérifier.");
  const x={id:s.nonce,owner_id:uid,job_id:j.id,kind:p.kind,item_key:p.item_key||null,entries,raw:p.raw||"",entities:p.entities||[],state:"queued",cursor:0,ok:0,created_at:now(),updated_at:now()};
  const result=await db("settings",{on_conflict:"key"},"POST",{key:MUTATION_PREFIX+x.id,value:JSON.stringify(x)},"resolution=ignore-duplicates,return=representation");
  if(result.length!==1)throw new Review("Opération non confirmée ou déjà enregistrée.");
 }finally{await releaseLease(lease);}
 await change(s,"idle",{},true);
 await say(api,uid,"Opération enregistrée. Les copies seront traitées une par une, sans toucher aux fichiers privés.",kb([[btn("Suivre l’opération","pub:mutstatus:"+s.nonce)]]));
 background(kick());
}
async function mutationTick(api:Api){
 const uid=Number(await setting("manager_owner_id"));
 if(!Number.isSafeInteger(uid)||uid<=0)return false;
 const all=await mutationList(uid);
 const stale=all.find(x=>x.state==="running"&&Date.now()-Date.parse(x.updated_at)>15*60000);
 if(stale){await mutationSave({...stale,state:"review",error:"Réponse précédente incertaine ; aucun nouvel envoi."});return true;}
 const x=all.filter(x=>x.state==="queued").sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at)))[0];
 if(!x)return false;
 if(!await owner(api,uid))return false;
 if(x.kind==="remove"&&(await safetyState()).deleteHeld){await mutationSave({...x,state:"review",error:"Retraits suspendus par le contrôle de sécurité."});return true;}
 const j=await mutationJob(uid,x.job_id),entry=x.entries[x.cursor];
 if(!j||!entry){await mutationSave({...x,state:"review",error:"Lot ou copie non confirmé."});return true;}
 const inventory=await channels(),rs=await mutationReceipts(j);
 const r=mutationCandidates(j,rs,inventory,x.kind,x.item_key).find(r=>eq(r.chat_id,entry.chat_id)&&eq(r.message_id,entry.message_id)&&r.item_key===entry.item_key);
 if(!r){await mutationSave({...x,state:"review",error:"Copie non éligible ; aucun changement."});return true;}
 const c=inventory.find(c=>eq(c.chat_id,r.chat_id));
 try{await checkChannel(api,c!,"distribution",x.kind==="remove");}
 catch(e){if(e instanceof Hold||classifyFailure(e)==="rate_limit")return true;await mutationSave({...x,state:"review",error:"Permissions de la destination non confirmées."});return true;}
 await mutationSave({...x,state:"running"});
 try{
  if(x.kind==="edit"){
   const p=r.proof.public_copy,markup=kb(p.buttons),item={kind:p.kind,method:p.method,unique:p.unique,size:p.size,raw:x.raw,entities:x.entities};
   const body={chat_id:r.chat_id,message_id:r.message_id,reply_markup:markup};
   const m=await api(p.kind==="text"?"editMessageText":"editMessageCaption",{...body,...(p.kind==="text"?{text:x.raw,entities:x.entities,disable_web_page_preview:true}:{caption:x.raw,caption_entities:x.entities})});
   verifyMessage(m,item,r.chat_id,p.buttons.length?markup:undefined,{clean:false,style:false});if(!p.buttons.length&&m.reply_markup?.inline_keyboard?.length)throw new Review("Clavier inattendu.");if(!eq(m.message_id,r.message_id))throw new Review("Message différent.");
  }else if(await api("deleteMessage",{chat_id:r.chat_id,message_id:r.message_id})!==true)throw new Review("Retrait non confirmé.");
  const patch=await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+r.chat_id,item_key:"eq."+r.item_key,stage:"eq.confirmed",message_id:"eq."+r.message_id},"PATCH",{proof:{...r.proof,...(x.kind==="edit"?{last_edit_at:now()}:{withdrawn_at:now()})}});
  if(patch.length!==1)throw new Review("Reçu de mutation non confirmé.");
  const cursor=x.cursor+1,done=cursor===x.entries.length;
  const next={...x,cursor,ok:x.ok+1,state:done?"complete":"queued"};
  await mutationSave(next);if(done)await mutationStatus(api,uid,next).catch(()=>console.warn("cinex_mutation_notice_deferred"));
 }catch(e){
  // A rate limit or a pre-write safety hold is known not to have applied.
  const safe=e instanceof Hold||classifyFailure(e)==="rate_limit";
  await mutationSave({...x,state:safe?"queued":"review",error:safe?"Délai Telegram ; reprise contrôlée.":"Résultat incertain ou refusé ; aucun renvoi automatique."});
 }
 return true;
}
async function receipt(j:R,chat:any,key:string,write:()=>Promise<R>,i:R,markup?:R,expiry?:R,profile?:R){
 const q={job_id:"eq."+j.id,chat_id:"eq."+chat,item_key:"eq."+key};
 const old=(await db("receipts",{...q,limit:1}))[0];
 if(old){if(old.stage==="confirmed")return old;throw new Review("Écriture précédente incertaine, aucun doublon automatique.");}
 if(j.config.mode==="smart"&&(i.kind==="video"||i.kind==="document")&&i.unique){
  const existing=await db("receipts",{chat_id:"eq."+chat,job_id:"neq."+j.id,stage:"eq.confirmed","proof->>unique":"eq."+i.unique,limit:1});
  if(existing.length)throw new Review("Cette vidéo existe déjà dans cette destination ; archive à rapprocher.");
 }
 await db("receipts",{},"POST",{job_id:j.id,chat_id:chat,item_key:key,stage:"reserved",proof:{unique:i.unique||null}});
 let m:R;
 try{m=await write();}
 catch(e){
  const type=classifyFailure(e);
  // A Telegram rejection is definite; timeouts or unknown responses never are.
  if(type==="rate_limit"||type==="rejected"||type==="hold")await db("receipts",{...q,stage:"eq.reserved"},"DELETE",undefined,"return=minimal");
  if(type==="rejected")throw new Review(e instanceof Error?e.message:"Telegram a refusé l'envoi.");
  throw e;
 }
 verifyMessage(m,i,chat,markup,profile||j.config);
 const copy=publicCopyProof(j,chat,key,i,m,markup),campaignExpiry=campaignCopyExpiryProof(j,chat,key,m,copy);
 const r=await db("receipts",{...q,stage:"eq.reserved"},"PATCH",{stage:"confirmed",message_id:m.message_id,proof:{unique:i.unique||null,date:m.date,urls:(markup?.inline_keyboard||[]).flat().map((b:R)=>b.url).filter(Boolean),...(copy?{public_copy:copy}:{}),...(expiry?{expiry}:{}),...campaignExpiry}});
 if(r.length!==1)throw new Review("Reçu non enregistré.");
 await new Promise(resolve=>setTimeout(resolve,1100));
 return r[0];
}
const CF=Deno.env.get("CINEX_CF_API_TOKEN")||"";
async function d1(sql:string,params:any[]=[]){
 if(!CF)throw new Review("Connexion au registre CineRadar non configurée.");
 const r=await fetch("https://api.cloudflare.com/client/v4/accounts/9c86118191b804d91b5f5b2c89114999/d1/database/fa8b5009-bc1a-4a6e-b143-7a487c7297a5/query",{method:"POST",headers:{Authorization:"Bearer "+CF,"Content-Type":"application/json"},body:JSON.stringify({sql,params}),signal:AbortSignal.timeout(12000)});
 const p=await r.json();if(!r.ok||!p.success||!p.result?.[0]?.success)throw new Review("Registre CineRadar indisponible (quota ou connexion).");
 return p.result[0].results||[];
}
const HEALTH_KEY="cinex_system_health_v2",HEALTH_DAILY="cinex_system_health_daily";
async function saveHealthSetting(key:string,value:string){const r=await db("settings",{on_conflict:"key"},"POST",{key,value},"resolution=merge-duplicates,return=representation");if(r.length!==1)throw new Review("État technique non enregistré.");}
async function systemHealthSnapshot(api:Api){
 const clock=Date.now(),ctl=await safetyState(),inventory=await channels(),cached=await channelHealthRows();
 let webhook="unknown",radar="unknown",registry="unknown",downloads:R|null=null;
 try{webhook=webhookHealth(await api("getWebhookInfo",{}),URL.replace(/\/$/,"")+"/functions/v1/telegram-membership",clock);}catch{}
 try{
  const res=await fetch("https://cinecanaux-bot.cinecanaux-xpronos.workers.dev/health",{signal:AbortSignal.timeout(7000)});
  const h=await res.json();radar=res.ok&&h?.archiveBundles===true&&h?.database===true?"ok":"degraded";
  if(radar==="ok"){
   const sample=(await d1("SELECT (SELECT value FROM bot_settings WHERE setting_key='cine_delivery_enabled') AS delivery, (SELECT rights_attested FROM cine_archive_bundles WHERE status='published' ORDER BY updated_at DESC LIMIT 1) AS rights, (SELECT CASE WHEN json_valid(items_json) THEN json_array_length(items_json) ELSE -1 END FROM cine_archive_bundles WHERE status='published' ORDER BY updated_at DESC LIMIT 1) AS sample_count"))[0];
   registry=bundleRegistryHealth(sample);
   // Accepted /start requests are measurable, raw Telegram URL clicks are not.
   const totals=(await d1("SELECT COUNT(*) AS requests, COALESCE(SUM(CASE WHEN status='complete' THEN 1 ELSE 0 END),0) AS complete, COALESCE(SUM(delivered_items),0) AS delivered FROM cine_bundle_jobs WHERE created_at>=datetime('now','-1 day')"))[0];
   if(totals&&["requests","complete","delivered"].every(k=>Number.isSafeInteger(Number(totals[k]))&&Number(totals[k])>=0))downloads={requests:Number(totals.requests),complete:Number(totals.complete),delivered:Number(totals.delivered)};
  }
 }catch{}
 const fresh=inventory.filter(c=>{const h=cached.get(String(c.chat_id)),t=Date.parse(h?.checked_at||"");return Number.isFinite(t)&&t<=clock&&clock-t<=24*3600000;});
 const insufficient=fresh.filter(c=>["limited","inaccessible"].includes(cached.get(String(c.chat_id))?.status)).length;
 const progress=await db("settings",{key:"in.(cinex_last_publication_progress_v21,cinex_last_archive_progress_v21,cinex_last_worker_tick_v21)"});
 const telemetry:R={};for(const r of progress){try{telemetry[r.key]=JSON.parse(r.value);}catch{/* unknown */}}
 const queued=(await db("jobs",{state:"eq.queued",paused:"eq.false",run_at:"lte."+now(),order:"run_at.asc",limit:1}))[0];
 const running=(await db("jobs",{state:"eq.running",updated_at:"lt."+new Date(clock-15*60000).toISOString(),limit:1}))[0];
 const ownerId=Number(await setting("manager_owner_id")),archive=Number.isSafeInteger(ownerId)&&ownerId>0?await archiveWorkspace(ownerId):undefined;
 const noticePending=await db("settings",{key:"like.cinex_notice_v22:*",value:"like.pending:*",select:"key",limit:101});
 const noticeFailed=await db("settings",{key:"like.cinex_notice_v22:*",value:"like.failed:*",select:"key",limit:101});
 return {checked_at:now(),webhook,radar,registry,downloads,worker:telemetry.cinex_last_worker_tick_v21||null,publication:telemetry.cinex_last_publication_progress_v21||null,archive:telemetry.cinex_last_archive_progress_v21||null,dueSince:queued?.run_at||null,staleRunning:!!running,archiveState:archive?.state||null,archiveCursor:archive?.payload?.cursor??null,noticePending:noticePending.length,noticeFailed:noticeFailed.length,cron:schedulerHealth(await setting("cinex_scheduler_heartbeat_v2"),clock),total:inventory.length,fresh:fresh.length,insufficient,paused:ctl.paused,deleteHeld:ctl.deleteHeld,cooldown:ctl.cooldown>clock};
}
function systemHealthText(h:R){
 const label=(x:unknown)=>({ok:"OK",unknown:"Non confirmé",invalid:"Incohérent",limited:"Limité",degraded:"Dégradé",stale:"Inactif ou en retard",suspended:"Suspendu",no_sample:"Aucun ensemble à examiner"} as R)[String(x)]||"Non confirmé";
 return "🩺 État technique CinéX\nContrôlé : "+String(h.checked_at||"").slice(0,16).replace("T"," ")+" UTC\nWebhook principal : "+label(h.webhook)+"\nPlanificateur SQL : "+label(h.cron)+"\nDernier passage du worker : "+(h.worker?.at||"non observé")+" · "+(({held:"suspendu",busy:"occupé",returned:"passage terminé",interrupted:"interrompu"} as R)[h.worker?.state]||"état inconnu")+"\nDernière progression publication : "+(h.publication?.at||"non observée")+" · "+(h.publication?.state||"—")+(h.publication?" · "+(h.publication.phase||"—")+" · étape "+h.publication.cursor:"")+"\nDernière progression archivage : "+(h.archive?.at||"non observée")+" · "+(h.archive?.state||"—")+(h.archive?" · "+(h.archive.phase||"—")+" · étape "+h.archive.cursor:"")+"\nArchivage actuel : "+(h.archiveState||"aucun")+" · étape "+(h.archiveCursor??"—")+"\nNotifications privées : "+(h.noticePending>100?"100+":h.noticePending??"—")+" en attente · "+(h.noticeFailed>100?"100+":h.noticeFailed??"—")+" erreurs définitives"+(h.dueSince?"\nLot dû depuis : "+h.dueSince:"")+(h.staleRunning?"\n⚠️ Lot en cours depuis plus de 15 min sans progression.":"")+"\nCinéRadar : "+label(h.radar)+"\nRegistre (un échantillon, pas un téléchargement) : "+label(h.registry)+(h.downloads?"\nTéléchargements groupés sur 24 h : "+h.downloads.requests+" demandes acceptées, "+h.downloads.complete+" lots terminés, "+h.downloads.delivered+" fichiers livrés (pas les clics bruts).":"\nStatistiques CinéRadar non confirmées.")+"\nCanaux contrôlés depuis moins de 24 h : "+h.fresh+"/"+h.total+" · droits insuffisants : "+h.insufficient+"\nPublications : "+(h.paused?"suspendues":"autorisées")+" · retraits : "+(h.deleteHeld?"suspendus":"sous contrôle")+"\nQuota Telegram : "+(h.cooldown?"délai actif":"normal")+"\nAucun téléchargement, envoi public ou retrait n’est effectué par ce diagnostic.";
}
async function systemHealthTick(api:Api){
 if(!shouldRunDailyHealth(await setting(HEALTH_DAILY)))return;
 const uid=Number(await setting("manager_owner_id"));if(!Number.isSafeInteger(uid)||uid<=0)return;
 const h=await systemHealthSnapshot(api);
 await saveHealthSetting(HEALTH_KEY,JSON.stringify(h));
 await saveHealthSetting(HEALTH_DAILY,now());
 if(await setting("cinex_system_health_report")==="true")await say(api,uid,systemHealthText(h),kb([[btn("État technique","pub:systemhealth")]])).catch(()=>console.warn("cinex_health_report_uncertain"));
}
async function radarStock(api:Api){
 const rs=await d1("SELECT stock_chat_id,radar_bot_id FROM cine_private_stock_config WHERE singleton=1 AND ready=1 LIMIT 1");
 if(rs.length!==1)throw new Review("Stock CineRadar non validé.");
 const s=rs[0];const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(String(s.stock_chat_id)))),x=>x.toString(16).padStart(2,"0")).join("");
 if(hash!==STOCK_HASH)throw new Review("Stock CineRadar différent du stock approuvé.");
 const gate=await d1("SELECT value FROM bot_settings WHERE setting_key='cine_delivery_enabled' LIMIT 1");
 if(gate[0]?.value!=="1")throw new Review("Téléchargements CineRadar désactivés.");
 const c=await api("getChat",{chat_id:s.stock_chat_id});
 if(!eq(c.id,s.stock_chat_id)||c.type!=="channel"||c.username||c.has_protected_content)throw new Review("Stock CineRadar non privé ou protégé.");
 const m=await api("getChatMember",{chat_id:s.stock_chat_id,user_id:BOT});
 const radar=await api("getChatMember",{chat_id:s.stock_chat_id,user_id:Number(s.radar_bot_id)});
 if(!verifiedPostingMember(m,BOT))throw new Review("Bot principal non autorisé dans le stock CineRadar.");
 if(radar?.user?.id!==Number(s.radar_bot_id)||radar.user.is_bot!==true||!["member","administrator","creator"].includes(radar.status))throw new Review("CineRadar ne peut pas lire le stock.");
 return s.stock_chat_id;
}
async function radarRegister(chat:any,mid:number,title:string,handle:string){
 const candidate=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18)))).replace(/\+/g,"-").replace(/\//g,"_");
 await d1("INSERT OR IGNORE INTO cine_classic_links(token,source_chat_id,source_message_id,title,public_handle,status) VALUES(?,?,?,?,?,'published')",[candidate,String(chat),mid,title.slice(0,180),handle]);
 const r=await d1("SELECT token,status FROM cine_classic_links WHERE source_chat_id=? AND source_message_id=? LIMIT 1",[String(chat),mid]);
 if(r.length!==1||r[0].status!=="published"||!/^[A-Za-z0-9_-]{24}$/.test(r[0].token))throw new Review("Lien CineRadar non confirmé.");
 return "https://t.me/CineRadarFr_Bot?start=d_"+r[0].token;
}
export function tasks(j:R){
 const l=j.config,items=j.items;
 if(l.mode==="simple")return l.targets.flatMap((chat:any)=>items.map((item:R)=>({chat,kind:"simple",items:[item]})));
 if(l.film_relay)return filmRelaySteps(l,smartGroups(items));
 const grouped=j.config.bundle_v2===true;
 const groups=!grouped&&l.sequential_v1!==true?existingLegacyGroups(items):smartGroups(items);
 return groups.flatMap((g:R,i:number)=>[
  {kind:"archive_cover",g,i,chat:l.archive_chat},
  ...g.videos.map((_:R,n:number)=>({kind:"archive_video",g,i,n,chat:l.archive_chat})),
  {kind:"archive_finish",g,i,chat:l.archive_chat},
  ...l.targets.flatMap((chat:any)=>[{kind:"smart_poster",g,i,chat},...(grouped?[]:g.videos.map((_:R,n:number)=>({kind:"smart_video",g,i,n,chat})))])
 ]);
}
function simpleMarkup(i:R,l:R){
const existing=!l.clean&&i.markup?.inline_keyboard?.every((r:R[])=>r.every(b=>typeof b.url==="string"&&/^https:\/\/[^\s]+$/.test(b.url)))?i.markup.inline_keyboard.map((r:R[])=>r.map(b=>({text:b.text,url:b.url,...(["primary","success","danger"].includes(b.style)?{style:b.style}:{}),...(b.icon_custom_emoji_id?{icon_custom_emoji_id:b.icon_custom_emoji_id}:{})}))):[];
   const buttons=[...existing,...(i.custom_buttons||[]).map((b:R)=>[b])];return buttons.length?kb(buttons):undefined;
}
export function verifiedBundleRecords(g:R,proofs:R[],prefix:string,chat:unknown){
 const cover=proofs.find(x=>x.item_key===prefix+"poster"&&eq(x.chat_id,chat)&&x.stage==="confirmed"&&Number(x.message_id)>0&&x.proof?.unique===g.poster.unique);
 if(!cover)throw new Review("Affiche privée non confirmée.");
 const records=g.videos.map((v:R,n:number)=>{
  const r=proofs.find(x=>x.item_key===prefix+"v"+n&&eq(x.chat_id,chat)&&x.stage==="confirmed"&&Number(x.message_id)>0&&x.proof?.unique===v.unique);
  if(!r)throw new Review("Fichier privé non confirmé.");
  return {destination_chat:chat,archive_photo:cover.message_id,archive_video:r.message_id,label:v.verified_label||"Film",source_message:r.message_id};
 });
 return {cover,records};
}
export function privateReuseCandidates(chat:unknown,unique:string,published:R[],archived:R[]){
 const out=new Set<number>();
 for(const r of published){
  if(eq(r.chat_id,chat)&&r.stage==="confirmed"&&/^g\d+:v\d+$/.test(r.item_key||"")&&r.proof?.unique===unique&&Number.isSafeInteger(r.message_id)&&r.message_id>0)out.add(r.message_id);
 }
 for(const r of archived){
  if(eq(r.destination_chat,chat)&&r.source_unique===unique&&(["published","deleted"].includes(r.stage)||r.stage==="saved"&&r.proof?.private_ready===true)&&Number.isSafeInteger(Number(r.archive_video))&&Number(r.archive_video)>0)out.add(Number(r.archive_video));
 }
 return [...out].sort((a,b)=>a-b);
}
async function reusePrivateMedia(api:Api,j:R,chat:string,key:string,v:R){
 if(!j.config.bundle_v2||!eq(chat,j.config.archive_chat)||!/^g\d+:v\d+$/.test(key)||!v.unique)return false;
 const q={job_id:"eq."+j.id,chat_id:"eq."+chat,item_key:"eq."+key};
 const existing=(await db("receipts",{...q,limit:1}))[0];
 if(existing){
  if(existing.stage==="confirmed"&&existing.proof?.unique===v.unique&&Number(existing.message_id)>0)return true;
  throw new Review("Reçu antérieur incertain.");
 }
 const published=await db("receipts",{chat_id:"eq."+chat,job_id:"neq."+j.id,stage:"eq.confirmed","proof->>unique":"eq."+v.unique,order:"message_id.asc",limit:100});
 const params=new URLSearchParams({destination_chat:"eq."+chat,source_unique:"eq."+v.unique,select:"destination_chat,source_unique,archive_video,stage,proof",order:"archive_video.asc",limit:"100"});
 const res=await fetch(URL+"/rest/v1/cinex_archive_receipts?"+params,{headers:{apikey:KEY,Authorization:"Bearer "+KEY},signal:AbortSignal.timeout(10000)});
 if(!res.ok)throw new RetryRead("Inventaire privé momentanément indisponible.");
 const candidates=privateReuseCandidates(chat,v.unique,published,await res.json());
 if(!candidates.length)return false;
 // Never trust a historical row alone: verify exact media and forward origin.
 // The probe is only sent to the owner, and its temporary copy is removed.
 const mid=candidates[0],m=await probeMedia(api,j.owner_id,chat,mid,v.unique,"video",true),f=media(m);
 if(!f||f.unique!==v.unique||v.size&&Number(f.size)!==Number(v.size)||v.media_type&&f.media_type!==v.media_type)throw new Review("Archive existante différente ; aucun nouveau fichier ni retrait.");
 const rows=await db("receipts",{on_conflict:"job_id,chat_id,item_key"},"POST",{job_id:j.id,chat_id:chat,item_key:key,stage:"confirmed",message_id:mid,proof:{unique:v.unique,date:m.forward_origin?.date||null,reused:true,verified_at:now(),urls:[]}},"resolution=ignore-duplicates,return=representation");
 const saved=rows[0]||(await db("receipts",{...q,limit:1}))[0];
 if(saved?.stage!=="confirmed"||!eq(saved.message_id,mid)||saved.proof?.unique!==v.unique)throw new Review("Réutilisation non confirmée.");
 return true;
}
async function processBundleTask(api:Api,j:R,t:R,all:R[],c:R){
 const l=j.config,g=t.g,poster=g.poster,prefix="g"+t.i+":";
 const archive=all.find(x=>eq(x.chat_id,l.archive_chat)&&x.role==="archive");
 if(!archive||l.hours)throw new Review("Vidéothèque ou mode permanent non confirmé.");
 const publicSource=all.find(x=>l.targets.some((id:unknown)=>eq(id,x.chat_id))&&x.username&&x.role==="distribution");
 if(!publicSource)throw new Review("Canal public de référence manquant.");
 if(t.kind.startsWith("archive_")){
  await checkChannel(api,archive,"archive");
  if(t.kind==="archive_cover"){await receipt(j,l.archive_chat,prefix+"poster",()=>sendItem(api,l.archive_chat,poster,l),poster);return;}
  if(t.kind==="archive_video"){
   const v=g.videos[t.n];const cover=(await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+l.archive_chat,item_key:"eq."+prefix+"poster",stage:"eq.confirmed",limit:1}))[0];
   if(!cover)throw new Review("Affiche privée non confirmée.");
   if(await reusePrivateMedia(api,j,String(l.archive_chat),prefix+"v"+t.n,v))return;
   await receipt(j,l.archive_chat,prefix+"v"+t.n,()=>sendItem(api,l.archive_chat,v,l),v);return;
  }
 }
 const proofs=await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+l.archive_chat,stage:"eq.confirmed",limit:1000});
 const {cover,records}=verifiedBundleRecords(g,proofs,prefix,l.archive_chat);
 if(t.kind==="archive_finish"){
  if(cover.proof?.bundle&&cover.proof?.buttons)return;
  if(cover.proof?.bundle_edit_inflight)throw new Review("Boutons privés à réconcilier ; aucun renvoi incertain.");
  const dl=await registerBundle(api,{chat_id:l.archive_chat},{source_message:cover.message_id,caption:poster.raw},records);
  const buttons=archiveButtons(records,{chat_id:l.archive_chat},cover.message_id,false,undefined,dl,cover.message_id);
  const origin=buttons.find(row=>row[0]?.text==="📢 Canal d’origine");if(origin)origin[0]={text:"📢 Canal principal",url:"https://t.me/"+String(publicSource.username).replace(/^@/,""),style:"primary"};
  const markup=kb(buttons),reserved=await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+l.archive_chat,item_key:"eq."+prefix+"poster",stage:"eq.confirmed","proof->>bundle_edit_inflight":"is.null"},"PATCH",{proof:{...cover.proof,bundle_edit_inflight:true}});
  if(reserved.length!==1)throw new Review("Réservation des boutons non confirmée.");
  let edited:R;
  try{edited=await api("editMessageReplyMarkup",{chat_id:l.archive_chat,message_id:cover.message_id,reply_markup:markup});}
  catch(e){
   if(["rate_limit","rejected","hold"].includes(classifyFailure(e))){
    const cleared=await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+l.archive_chat,item_key:"eq."+prefix+"poster",stage:"eq.confirmed","proof->>bundle_edit_inflight":"eq.true"},"PATCH",{proof:cover.proof});
    if(cleared.length!==1)throw new Review("Réservation privée non réconciliée.");
   }
   throw e;
  }
  verifyMessage(edited,poster,l.archive_chat,markup,l);if(!eq(edited.message_id,cover.message_id))throw new Review("Affiche privée différente.");
  const saved=await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+l.archive_chat,item_key:"eq."+prefix+"poster",stage:"eq.confirmed"},"PATCH",{proof:{...cover.proof,bundle:dl,buttons:true,urls:buttons.flat().map(b=>b.url)}});
  if(saved.length!==1)throw new Review("Preuve des boutons privés non enregistrée.");return;
 }
 if(t.kind!=="smart_poster")throw new Review("Aucun fichier public dans le mode archive permanente.");
 if(!cover.proof?.buttons||!/^https:\/\/t\.me\/CineRadarFr_Bot\?start=ab_[A-Za-z0-9_-]{24}$/.test(cover.proof?.bundle||""))throw new Review("Téléchargement groupé non confirmé.");
 await checkChannel(api,c,"distribution");
 const rescue=await rescueButton(api,all,c);
 const markup=kb(archiveButtons(records,{chat_id:c.chat_id},cover.message_id,true,rescue?.url,cover.proof.bundle,cover.message_id));
 const profile=channelProfileConfig(l,t.chat);
 await receipt(j,t.chat,prefix+"poster",()=>sendItem(api,t.chat,poster,profile,markup),poster,markup,undefined,profile);
}
async function processTask(api:Api,j:R,t:R){
 const l=j.config,all=await channels(),c=all.find(x=>eq(x.chat_id,t.chat));
 if(l.film_relay){
  const stock=String(l.archive_chat);
  return deliverFilmStep(j,t,all,{
   stop:message=>{throw new Review(message);},
   stock:()=>radarStock(api),
   check:dest=>checkChannel(api,dest,"distribution"),
   confirmed:chat=>db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+chat,stage:"eq.confirmed",item_key:"like.g"+t.i+":*",limit:50}),
   reuse:(key,v)=>reusePrivateMedia(api,j,stock,key,v),
   save:(key,item,rows)=>{
    const markup=rows?kb(rows):undefined;
    return receipt(j,t.chat,key,()=>sendItem(api,t.chat,item,l,markup),item,markup);
   },
   register:(proofs,prefix)=>{
    const {cover,records}=verifiedBundleRecords(t.g,proofs,prefix,stock);
    return registerBundle(api,{chat_id:stock},{source_message:cover.message_id,caption:t.g.poster.raw},records);
   }
  });
 }
 if(!c)throw new Review("Canal absent de l’inventaire.");
 const key=(i:any)=>"g"+t.i+":"+i;
 if(t.kind==="simple"){
  if(l.campaign_expiry_hours&&!await campaignExpiryEnabled())throw new Review("Retraits suspendus ; aucun envoi temporaire.");
  await checkChannel(api,c,"distribution",!!l.campaign_expiry_hours);
  for(const i of t.items){
   if(!validRelayItem(i,l))throw new Review("Relais invalide ; aucun envoi.");
   const profile=channelProfileConfig(l,t.chat),markup=simpleMarkup(i,profile);
   await receipt(j,t.chat,"item:"+i.id,()=>sendItem(api,t.chat,i,profile,markup),i,markup,undefined,profile);
  }
  return;
 }
 if(l.bundle_v2===true){await processBundleTask(api,j,t,all,c);return;}
 const g=t.g,vs=g.videos,poster=g.poster;
 const archive=all.find(x=>eq(x.chat_id,l.archive_chat));if(!archive)throw new Review("Vidéothèque absente.");
 const publicSource=all.find(x=>l.targets.some((id:any)=>eq(id,x.chat_id))&&x.username&&x.role==="distribution");
 if(!publicSource)throw new Review("Une liste CineRadar nécessite au moins un canal public.");
 const handle="@"+publicSource.username.replace(/^@/,"");
 if(t.kind.startsWith("archive_")){
  await checkChannel(api,archive,"archive");
  const stock=await radarStock(api);if(eq(stock,l.archive_chat)||l.targets.some((x:any)=>eq(x,stock)))throw new Review("Le stock doit rester distinct.");
  if(t.kind==="archive_cover"){
   await receipt(j,l.archive_chat,key("poster"),()=>sendItem(api,l.archive_chat,poster,l),poster);
   return;
  }
  const proofs=await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+l.archive_chat,stage:"eq.confirmed"});
  const ap=proofs.find(x=>x.item_key===key("poster"));if(!ap)throw new Review("Affiche privée non confirmée.");
  if(t.kind==="archive_video"){
   const n=t.n,v=vs[n];
   const a=await receipt(j,l.archive_chat,key("v"+n),()=>sendItem(api,l.archive_chat,v,l),v);
   await receipt(j,stock,key("stock-p"+n),()=>sendItem(api,stock,poster,l),poster);
   const sv=await receipt(j,stock,key("stock-v"+n),()=>sendItem(api,stock,v,l),v);
   const dl=await radarRegister(stock,sv.message_id,cleanText(poster.raw,poster.entities,l.clean,l.cleanup_signatures).split("\n")[0]||"Vidéo",handle);
   await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+l.archive_chat,item_key:"eq."+key("v"+n),stage:"eq.confirmed"},"PATCH",{proof:{...a.proof,download:dl,stock_chat:stock,stock_message:sv.message_id}});
   return;
  }
  const links:R[][]=[];
  for(let n=0;n<vs.length;n++){
   const a=proofs.find(x=>x.item_key===key("v"+n));
   if(!a?.proof?.download)throw new Review("Archive incomplète : un téléchargement manque.");
   links.push([{text:"⬇️ "+label(vs[n],n,vs.length),url:a.proof.download,style:"success"}]);
  }
  links.push([{text:"📢 Canal principal",url:"https://t.me/"+handle.slice(1),style:"primary"},{text:"📁 Dossier",url:FOLDER,style:"primary"}]);
  if(ap.proof?.buttons)return;
  const edited=await api("editMessageReplyMarkup",{chat_id:l.archive_chat,message_id:ap.message_id,reply_markup:kb(links)});
  verifyMessage(edited,poster,l.archive_chat,kb(links));
  if(!eq(edited.message_id,ap.message_id))throw new Review("Affiche privée différente.");
  await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+l.archive_chat,item_key:"eq."+key("poster"),stage:"eq.confirmed"},"PATCH",{proof:{...ap.proof,buttons:true,urls:links.flat().map(b=>b.url)}});
  return;
 }
 await checkChannel(api,c,"distribution",!!l.hours);
 const proofs=await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+l.archive_chat,stage:"eq.confirmed"});
 const ap=proofs.find(x=>x.item_key===key("poster"));if(!ap?.proof?.buttons)throw new Review("Affiche privée non vérifiée.");
 const markup:R[][]=[],videos:R[]=[];
 for(let n=0;n<vs.length;n++){
  const a=proofs.find(x=>x.item_key===key("v"+n));
  if(!a||!/^https:\/\/t\.me\/CineRadarFr_Bot\?start=d_[A-Za-z0-9_-]{24}$/.test(a.proof?.download||""))throw new Review("Archive ou téléchargement manquant.");
  markup.push([{text:"▶️ "+label(vs[n],n,vs.length),url:privateLink(l.archive_chat,a.message_id),style:"success"},{text:"⬇️ Télécharger",url:a.proof.download,style:"success"}]);videos.push(a);
 }
 if(t.kind==="smart_poster"){
  const rescue=await rescueButton(api,all,c);if(rescue)markup.push([rescue]);
  markup.push([{text:"📁 Rejoindre le dossier",url:FOLDER,style:"primary"}]);
  await receipt(j,t.chat,key("poster"),()=>sendItem(api,t.chat,poster,l,kb(markup)),poster,kb(markup));
  return;
 }
 const pp=(await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+t.chat,item_key:"eq."+key("poster"),stage:"eq.confirmed",limit:1}))[0];
 const n=t.n,v=vs[n];
 if(!pp?.proof?.urls?.includes(privateLink(l.archive_chat,videos[n].message_id))||!pp.proof.urls.includes(videos[n].proof.download))throw new Review("Affiche de diffusion non vérifiée.");
 const rr=await receipt(j,t.chat,key("v"+n),()=>sendItem(api,t.chat,v,l),v,undefined,l.hours?{archive_chat:l.archive_chat,archive_message:videos[n].message_id,poster_message:pp.message_id}:undefined);
 if(l.hours){
  // For newly confirmed receipts, SQL creates the expiry in the same transaction.
  // The idempotent fallback also reconciles older receipts on safe retries.
  const sent=Number(rr.proof?.date)*1000;if(!Number.isFinite(sent)||sent<=0)throw new Review("Date de publication non confirmée.");
  await db("expiry",{on_conflict:"chat_id,message_id"},"POST",{job_id:j.id,chat_id:t.chat,message_id:rr.message_id,archive_chat:l.archive_chat,archive_message:videos[n].message_id,poster_message:pp.message_id,sent_at:new Date(sent).toISOString(),due_at:new Date(sent+l.hours*3600000).toISOString()},"resolution=ignore-duplicates,return=minimal");
 }
}
async function updateJob(j:R,data:R){
 const r=await db("jobs",{id:"eq."+j.id,state:"eq.running",cursor:"eq."+j.cursor},"PATCH",{...data,updated_at:now()});
 if(r.length!==1)throw new Review("Lot modifié pendant traitement.");
 // Best-effort monitoring never changes the committed job outcome.
 await saveHealthSetting("cinex_last_publication_progress_v21",JSON.stringify({at:now(),state:r[0].state,cursor:r[0].cursor,phase:r[0].stats?.phase||"unknown"})).catch(()=>console.warn("cinex_progress_telemetry_failed"));
 return r[0];
}
// Historical temporary publications may be withdrawn only after direct readback
// of the public video, poster, private archive and registered delivery stock.
export function legacyExpiryPlan(job:R|undefined,r:R,proofs:R[],inventory:R[],clock=Date.now()){
 const positive=(n:unknown)=>Number.isSafeInteger(n)&&Number(n)>0;
 const safeChannel=(x:unknown)=>validChannelId(x);
 if(!job||!eq(job.id,r.job_id)||job.config?.mode!=="smart"||job.config.bundle_v2||!["complete","partial"].includes(job.state)||!Array.isArray(job.config.targets)||!job.config.targets.some((x:unknown)=>eq(x,r.chat_id))||!eq(job.config.archive_chat,r.archive_chat)||!safeChannel(r.chat_id)||!safeChannel(r.archive_chat)||eq(r.chat_id,r.archive_chat)||![r.message_id,r.archive_message,r.poster_message].every(positive)||!inventory.some(c=>eq(c.chat_id,r.chat_id)&&c.role==="distribution")||!inventory.some(c=>eq(c.chat_id,r.archive_chat)&&c.role==="archive"&&c.is_private===true))return null;
 const sent=Date.parse(r.sent_at),due=Date.parse(r.due_at),hours=job.config.hours;
 if(!Number.isInteger(hours)||hours<1||hours>47||!Number.isFinite(sent)||due!==sent+hours*3600000||clock<due||clock>=sent+47.9*3600000)return null;
 const confirmed=proofs.filter(x=>eq(x.job_id,job.id)&&x.stage==="confirmed"&&!x.proof?.withdrawn_at);
 const v=confirmed.find(x=>eq(x.chat_id,r.chat_id)&&eq(x.message_id,r.message_id)&&/^g\d+:v\d+$/.test(x.item_key));
 if(!v||!v.proof?.unique||Number(v.proof.date)*1000!==sent)return null;
 const prefix=String(v.item_key).split(":")[0],a=confirmed.find(x=>eq(x.chat_id,r.archive_chat)&&eq(x.message_id,r.archive_message)&&x.item_key===v.item_key&&x.proof?.unique===v.proof.unique);
 const p=confirmed.find(x=>eq(x.chat_id,r.chat_id)&&eq(x.message_id,r.poster_message)&&x.item_key===prefix+":poster");
 const ap=confirmed.find(x=>eq(x.chat_id,r.archive_chat)&&x.item_key===prefix+":poster"&&x.proof?.unique===p?.proof?.unique);
 if(!a||!p?.proof?.unique||!ap||!positive(ap.message_id)||ap.proof?.buttons!==true||!safeChannel(a.proof.stock_chat)||!positive(a.proof.stock_message)||!/^https:\/\/t\.me\/CineRadarFr_Bot\?start=d_[A-Za-z0-9_-]{24}$/.test(a.proof.download||""))return null;
 const stock=confirmed.find(x=>eq(x.chat_id,a.proof.stock_chat)&&eq(x.message_id,a.proof.stock_message)&&x.item_key===prefix+":stock-"+String(v.item_key).split(":")[1]&&x.proof?.unique===v.proof.unique);
 if(!stock||eq(stock.chat_id,r.chat_id)||!Array.isArray(p.proof.urls)||!p.proof.urls.includes(privateLink(r.archive_chat,r.archive_message))||!p.proof.urls.includes(a.proof.download))return null;
 return {v,a,p,ap,stock,token:String(a.proof.download).split("start=d_")[1],urls:[privateLink(r.archive_chat,r.archive_message),a.proof.download]};
}
async function expire(api:Api){
 if((await safetyState()).deleteHeld)return;
 const rows=await db("expiry",{state:"eq.pending",due_at:"lte."+now(),order:"due_at.asc",limit:1});
 for(const r of rows){
  const q={chat_id:"eq."+r.chat_id,message_id:"eq."+r.message_id};
  const age=Date.now()-Date.parse(r.sent_at);
  if(Number.isFinite(age)&&age>=47.9*3600000){await db("expiry",{...q,state:"eq.pending"},"PATCH",{state:"expired",updated_at:now()});continue;}
  const lock=await db("expiry",{...q,state:"eq.pending"},"PATCH",{state:"running",updated_at:now()});if(!lock.length)continue;
  let state="review";
  try{
   const uid=Number(await setting("manager_owner_id"));
   if(!Number.isSafeInteger(uid)||uid<=0||!await owner(api,uid))throw new Review("Propriétaire non confirmé.");
   const job=(await db("jobs",{id:"eq."+r.job_id,owner_id:"eq."+uid,limit:1}))[0];
   const inventory=await channels(),proofs=job?await db("receipts",{job_id:"eq."+r.job_id,stage:"eq.confirmed"}):[];
   const plan=legacyExpiryPlan(job,r,proofs,inventory);
   if(!plan)throw new Review("Preuves historiques insuffisantes.");
   await checkChannel(api,inventory.find(c=>eq(c.chat_id,r.chat_id))!,"distribution",true);
   await checkChannel(api,inventory.find(c=>eq(c.chat_id,r.archive_chat))!,"archive");
   const stock=await radarStock(api);
   if(!eq(stock,plan.stock.chat_id))throw new Review("Stock différent.");
   const registered=await d1("SELECT status,source_chat_id,source_message_id FROM cine_classic_links WHERE token=? LIMIT 1",[plan.token]);
   if(registered.length!==1||registered[0].status!=="published"||!eq(registered[0].source_chat_id,stock)||!eq(registered[0].source_message_id,plan.stock.message_id))throw new Review("Téléchargement non confirmé.");
   await probeMedia(api,uid,r.archive_chat,r.archive_message,plan.a.proof.unique,"video",true);
   await probeMedia(api,uid,stock,plan.stock.message_id,plan.a.proof.unique,"video",true);
   const live=await probeMedia(api,uid,r.chat_id,r.message_id,plan.v.proof.unique,"video",true);
   if(Number(live.forward_origin?.date)*1000!==Date.parse(r.sent_at))throw new Review("Date du fichier public différente.");
   await probeMedia(api,uid,r.archive_chat,plan.ap.message_id,plan.ap.proof.unique,"poster",true);
   const poster=await probeMedia(api,uid,r.chat_id,r.poster_message,plan.p.proof.unique,"poster",true);
   // Telegram may omit a forwarded keyboard. Absence is not evidence.
   const urls=new Set((poster.reply_markup?.inline_keyboard||[]).flat().map((b:R)=>b.url));
   if(!plan.urls.every(u=>urls.has(u)))throw new Review("Boutons publics non relus ; vidéo conservée.");
   if((await safetyState()).deleteHeld||!legacyExpiryPlan(job,r,proofs,await channels()))throw new Review("Retrait devenu non autorisé.");
   if(await api("deleteMessage",{chat_id:r.chat_id,message_id:r.message_id})!==true)throw new Review("Retrait non confirmé.");
   state="deleted";
  }catch(e){
   if(e instanceof Hold||classifyFailure(e)==="rate_limit"||e instanceof RetryRead)state="pending";
   // An uncertain mutation is never retried automatically.
  }
  await db("expiry",{...q,state:"eq.running"},"PATCH",{state,updated_at:now()});
 }
}
async function tickInner(api:Api,exact?:string):Promise<string|undefined>{
 // Recover interrupted executions as review, never blindly replay Telegram writes.
 const staleAt=new Date(Date.now()-15*60000).toISOString();
 const stale=await db("jobs",{state:"eq.running",updated_at:"lt."+staleAt,order:"updated_at.asc",limit:20});
 for(const old of stale){
  const receipts=await db("receipts",{job_id:"eq."+old.id,limit:1});
  const retry=canRestartPreflight(old,receipts);
  const changed=await db("jobs",{id:"eq."+old.id,state:"eq.running",cursor:"eq."+old.cursor,updated_at:"eq."+old.updated_at},"PATCH",{state:retry?"queued":"review",...(retry?{run_at:now(),stats:{...old.stats,interrupted_preflight:Number(old.stats?.interrupted_preflight||0)+1}}:{stats:{...old.stats,notes:[...(old.stats?.notes||[]),"Interruption détectée ; reçus conservés."]}}),updated_at:now()});
  if(changed.length===1&&!retry&&await owner(api,old.owner_id))await durableNotice(api,"job:"+old.id+":interrupted:"+old.cursor,old.owner_id,"⚠️ Lot interrompu ; aucun renvoi automatique.",kb([[btn("Voir le lot","pub:job:"+old.id)]])).catch(()=>console.warn("cinex_review_notice_uncertain"));
 }
 await db("expiry",{state:"eq.running",updated_at:"lt."+new Date(Date.now()-15*60000).toISOString()},"PATCH",{state:"review",updated_at:now()});
 await expire(api);
 const q:R={state:"eq.queued",paused:"eq.false",run_at:"lte."+now(),order:"run_at.asc",limit:1};if(exact)q.id="eq."+exact;
 const j=(await db("jobs",q))[0];if(!j)return;
 const locked=await db("jobs",{id:"eq."+j.id,state:"eq.queued",paused:"eq.false",cursor:"eq."+j.cursor},"PATCH",{state:"running",updated_at:now()});
 if(!locked.length)return;
 let stats={...j.stats,notes:[...(j.stats?.notes||[])],completed:[...(j.stats?.completed||[])],failed_tasks:[...(j.stats?.failed_tasks||[])]};
 try{
  if(!await owner(api,j.owner_id))throw new Review("Propriétaire non confirmé.");
  if(j.config.film_relay&&(!validFilmRelay(j.config,await channels(),j.owner_id,true)||!await relayEngine.pinned(j.owner_id,j.config)))throw new Review("Destination du relais modifiée. Aucune nouvelle diffusion.");
  if(j.config.film_entry&&!filmConfigAllowed(j.config,await listBy(j.owner_id,j.config.id),await channels(),j.owner_id))throw new Review("Profil cinéma modifié ; aucun nouvel envoi.");
  if(j.config.source_list_ids&&!snapshotTargetsAllowed(j.config,await selectedSourceLists(j.owner_id,j.config),await channels(),j.owner_id))throw new Review("Destinations ou listes modifiées ; aucun nouvel envoi.");
  if(j.config.category_rule&&!j.config.source_list_ids){
   const current=await listBy(j.owner_id,j.config.id);
   if(!current||current.category_rule!==j.config.category_rule||!j.config.targets.every((id:unknown)=>current.targets.some((x:unknown)=>eq(x,id))))throw new Review("Règle ou destinations dynamiques modifiées ; aucun nouvel envoi.");
  }
  if(!j.config.film_relay&&!j.config.film_entry&&!j.config.source_list_ids&&!j.config.category_rule&&!publicationSnapshotStillAllowed(j.config,await listBy(j.owner_id,j.config.id),await channels(),j.owner_id))throw new Review("Liste ou destinations modifiées ; aucun nouvel envoi.");
  if(!await campaignEngine.allowed(j)){await updateJob(j,{state:j.cursor?"partial":"cancelled",stats:{...stats,notes:[...stats.notes,"Campagne suspendue, arrêtée ou destinations modifiées ; aucun nouvel envoi."]}});return;}
  if(j.cursor===0&&!stats.campaign_id&&stats.phase==="publish"&&stats.scheduled_at&&Date.now()-Date.parse(stats.scheduled_at)>15*60000){
   if((await db("receipts",{job_id:"eq."+j.id,limit:1})).length)throw new Review("Envois déjà enregistrés ; contrôle de reprise nécessaire.");
   stats.phase="preflight";stats.schedule_late=true;throw new Review("Créneau dépassé de plus de 15 minutes ; reprogramme ce lot.");
  }
  if(scheduledPreflightNeeded(j)){
   if((await db("receipts",{job_id:"eq."+j.id,limit:1})).length)throw new Review("Envois déjà enregistrés ; contrôle de reprise nécessaire.");
   stats={...stats,phase:"preflight",preflight_cursor:0,due_rechecked:true,auto_confirm:true};
   await updateJob(j,{state:"queued",stats});return j.id;
  }
  if(stats.phase==="preflight"){
   const plan=preflightTargets(j.config),idx=Number(stats.preflight_cursor||0);
   try{
    if(idx<plan.length){
     const entry=plan[idx],inventory=await channels();
     const isHub=j.config.film_relay&&eq(entry.chat,j.config.film_main);
     const c=isHub?filmHub(j.config,inventory):inventory.find(x=>eq(x.chat_id,entry.chat));
     if(!c)throw new Review("Canal absent de l’inventaire.");
     const info=await checkChannel(api,c,entry.role,entry.role==="distribution"&&!!(j.config.hours||j.config.campaign_expiry_hours));
     if(j.config.film_relay){
      const live={...c,username:info.username};
      if(!(isHub?filmHub(j.config,[live]):filmAnnex(live,j.config)))throw new Review("Destination du relais non confirmée.");
     }
     stats.preflight_cursor=idx+1;
     await updateJob(j,{state:"queued",stats});return j.id;
    }
    for(const i of j.items||[]){if(i.relay_source||i.relay_card_id){if(!validRelayItem(i,j.config))throw new Review("Relais invalide.");const source=(await channels()).find(c=>eq(c.chat_id,i.relay_source.chat_id)&&c.role==="distribution");if(!source||!relaySourceMatches(i.relay_source,await readTelegram(api,"getChat",{chat_id:source.chat_id})))throw new Review("Le canal source du relais a changé ; aucune diffusion.");}}
    if(j.config.film_relay&&!eq(await radarStock(api),j.config.archive_chat))throw new Review("Stock CinéRadar modifié.");
    if(j.config.bundle_v2===true)await checkBundleAccess(api,[String(j.config.archive_chat)]);
    else if(j.config.mode==="smart")await radarStock(api);
   }catch(e){
    if(e instanceof Hold||classifyFailure(e)==="rate_limit"){const pause=await safetyState();await updateJob(j,{state:"queued",run_at:new Date(Math.max(Date.now()+60000,pause.cooldown)).toISOString(),stats});return;}
    if((e instanceof RetryRead||!(e instanceof Review)&&classifyFailure(e)==="uncertain")&&await deferRead(j,stats,"preflight:"+idx))return;
    stats.notes.push(e instanceof Review?e.message:"Prévol indisponible.");
    await updateJob(j,{state:"review",stats});
    if(stats.campaign_id)await campaignEngine.notice(api,{...j,state:"review",stats});else await durableNotice(api,"job:"+j.id+":preflight_rejected:"+j.updated_at.replace(/[^a-z0-9]/gi,""),j.owner_id,"Prévol refusé. Aucune publication envoyée. "+stats.notes.at(-1),kb([[btn("Voir le détail","pub:job:"+j.id)]]));return;
   }
   if(stats.auto_confirm){if(stats.scheduled_at&&Date.now()-Date.parse(stats.scheduled_at)>15*60000){stats.schedule_late=true;throw new Review("Prévol terminé avec plus de 15 minutes de retard ; reprogramme ce lot.");}if(stats.scheduled_at&&!stats.due_rechecked&&Date.parse(stats.scheduled_at)<=Date.now()){stats.due_rechecked=true;stats.notes.push("Prévol terminé dans la tolérance de 15 minutes après l’horaire prévu.");}stats.phase="publish";stats.preflight_at=now();await updateJob(j,{state:"queued",paused:false,run_at:stats.due_rechecked?now():stats.scheduled_at||now(),stats});if(!stats.scheduled_at||stats.due_rechecked)return j.id;return;}
   if(stats.campaign_id){stats.phase="publish";stats.preflight_at=now();await updateJob(j,{state:"queued",paused:false,stats});return j.id;}
   stats.phase="preflight_ready";stats.preflight_at=now();
   await updateJob(j,{state:"queued",paused:true,stats});
   await durableNotice(api,"job:"+j.id+":preflight_ready:"+j.updated_at.replace(/[^a-z0-9]/gi,""),j.owner_id,"✅ Prévol réussi : "+plan.length+" destinations vérifiées"+(j.config.mode==="smart"?", connexion CineRadar confirmée":"")+". Aucune diffusion n’a encore eu lieu.",kb([[btn("Confirmer la diffusion","pub:confirmjob:"+j.id)],[btn("Annuler","pub:canceljob:"+j.id)]])).catch(()=>console.warn("cinex_preflight_notice_not_persisted"));
   return;
  }
  if(stats.phase==="preflight_ready"){await updateJob(j,{state:"queued",paused:true,stats});return;}
  const ts=tasks(j);const t=ts[j.cursor];
  if(t&&shouldRunTask(stats,j.cursor,t.chat))try{await processTask(api,j,t);stats.completed.push(j.cursor);stats.failed_tasks=stats.failed_tasks.filter((n:number)=>n!==j.cursor);}catch(e){
   if(e instanceof Hold||classifyFailure(e)==="rate_limit"){const pause=await safetyState();await updateJob(j,{state:"queued",run_at:new Date(Math.max(Date.now()+60000,pause.cooldown)).toISOString(),stats});return;}
   if(e instanceof RetryRead&&await deferRead(j,stats,"task:"+j.cursor))return;
   stats.notes.push(e instanceof Review?e.message:"Envoi incertain ; aucun renvoi automatique.");
   if(!stats.failed_tasks.includes(j.cursor))stats.failed_tasks.push(j.cursor);
   if(!(e instanceof Review))throw e;
  }
  stats.ok=stats.completed.length;stats.failed=stats.failed_tasks.length;
  const done=j.cursor+1>=ts.length;
  if(done)delete stats.retry_chat;
  await updateJob(j,{cursor:j.cursor+1,state:done?(stats.failed||stats.completed.length<ts.length?"partial":"complete"):"queued",stats});
   if(done&&stats.campaign_id)await campaignEngine.notice(api,{...j,state:stats.failed||stats.completed.length<ts.length?"partial":"complete",stats});
   else if(done)await durableNotice(api,"job:"+j.id+":final:"+j.cursor,j.owner_id,"✅ Publication terminée\nÉtapes confirmées : "+(stats.ok||0)+"\nÉtapes à vérifier : "+(stats.failed||0)+(stats.notes.length?"\n"+stats.notes.slice(0,8).join("\n"):"")).catch(()=>console.warn("cinex_final_notice_uncertain"));
  else return j.id;
 }catch(e){const failure={...stats,notes:[...stats.notes,e instanceof Review?e.message:"Traitement interrompu. Reçus conservés."]};
  try{await updateJob(j,{state:"review",stats:failure});if(stats.campaign_id)await campaignEngine.notice(api,{...j,state:"review",stats:failure});else if(await owner(api,j.owner_id))await durableNotice(api,"job:"+j.id+":review:"+j.updated_at.replace(/[^a-z0-9]/gi,""),j.owner_id,"⚠️ Publication arrêtée. Reçus conservés. "+failure.notes.at(-1),kb([[btn("Voir le lot","pub:job:"+j.id)]]));}catch{console.warn("cinex_job_review_not_confirmed");}
 }
}
async function tick(api:Api,exact?:string){
 if(!await ready())return "held";
 const lock=await takeLease();if(!lock)return "busy";
 let next:string|undefined;
 try{if(!exact)try{await expireCampaignCopies(api);}catch{console.warn("cinex_campaign_expiry_deferred");}if(!exact)try{await campaignEngine.tick(api);}catch{console.warn("cinex_campaign_tick_deferred");}next=await tickInner(api,exact);if(!exact&&!next){let mutated=false;try{mutated=await mutationTick(api);}catch{console.warn("cinex_mutation_tick_deferred");}if(!mutated)try{await campaignEngine.reportTick(api);await scheduledChannelHealth(api);await systemHealthTick(api);}catch{console.warn("cinex_channel_health_deferred");}}}finally{await releaseLease(lock);}
 if(next)await kick(next);
 return "returned";
}
function background(p:Promise<any>){const r=(globalThis as any).EdgeRuntime;if(r?.waitUntil)r.waitUntil(p.catch(()=>console.error("publication_background_interrupted")));else p.catch(()=>{});}
async function schedulerKey(){return (await db("settings",{key:"eq.scheduler_key",limit:1}))[0]?.value;}
async function kick(job?:string){const key=await schedulerKey();if(!key)return;const r=await fetch(URL+"/functions/v1/telegram-membership",{method:"POST",headers:{"Content-Type":"application/json","x-cinex-publish-tick":key},body:JSON.stringify({job}),signal:AbortSignal.timeout(10000)});if(!r.ok)throw new Error("Relais non confirmé ; le planificateur reprendra.");}
export async function publishTick(req:Request,api:Api):Promise<Response|null>{
 const provided=req.headers.get("x-cinex-publish-tick");if(provided===null)return null;
 const response=(status:number)=>new Response(JSON.stringify({ok:status===200}),{status,headers:{"Content-Type":"application/json"}});
 try{const key=await schedulerKey();if(!key||provided!==key||req.method!=="POST")return response(401);
 const data=await req.json();if(data.job&&!/^[a-f0-9-]{36}$/.test(data.job))return response(400);
 background((async()=>{
  try{
   if(!data.job)await drainNotices(api).catch(()=>console.warn("cinex_notice_drain_failed"));
   if(!data.job&&await drainArchive(api)){await saveHealthSetting("cinex_last_worker_tick_v21",JSON.stringify({at:now(),kind:"archive",state:"returned"})).catch(()=>{});return;}
   const status=await tick(api,data.job);if(!data.job)await legacyProofTick(api);
   await saveHealthSetting("cinex_last_worker_tick_v21",JSON.stringify({at:now(),kind:data.job?"publication":"scheduler",state:status})).catch(()=>{});
  }catch(e){await saveHealthSetting("cinex_last_worker_tick_v21",JSON.stringify({at:now(),kind:"scheduler",state:"interrupted"})).catch(()=>{});throw e;}
 })());return response(200);}catch{return response(503);}
}
async function queueDraft(api:Api,uid:number,s:R,auto:boolean,massConfirmed=false){const p=s.payload;
   if(!validDraftSchedule(p.run_at)){if(s.state==="mass_review")s=await change(s,"preview",{...p,mass_auto:undefined,mass_confirmed:false},true);await say(api,uid,"La date du brouillon a expiré ou est invalide. Choisis un nouvel horaire ou explicitement la publication immédiate.",kb([[btn("Reprogrammer",action(s,"schedule"))],[btn("Annuler","pub:cancel")]]));return true;}
   const standalone=p.list.film_relay===true;
   const base=standalone?undefined:await listBy(uid,p.list.id);
   if(standalone){
    if(!validFilmRelay(p.list,await channels(),uid)||!await relayEngine.pinned(uid,p.list))throw new Review("Sélection de canaux invalide. Reprends le relais dynamique.");
   }else if(!base)throw new Review("Liste supprimée ou indisponible ; aucune diffusion.");
    if(p.list.category_rule&&!p.list.source_list_ids&&(!base||base.category_rule!==p.list.category_rule||!Array.isArray(p.list.targets)||p.list.targets.some((id:unknown)=>!base.targets.some((x:unknown)=>eq(x,id)))))throw new Review("Destinations dynamiques modifiées ; recrée le brouillon.");
   if(p.list.film_entry&&!filmConfigAllowed(p.list,base,await channels(),uid))throw new Review("Profil cinéma modifié ou non autorisé.");
   if(p.list.source_list_ids&&!snapshotTargetsAllowed(p.list,await selectedSourceLists(uid,p.list),await channels(),uid))throw new Review("Les listes ou leurs destinataires ont changé. Recrée la sélection.");
   assertContent(p.items,p.list);
   const inventory=await channels(),mixed=p.list.mode==="smart"&&inventory.some(c=>p.list.targets.some((id:any)=>eq(id,c.chat_id))&&["crypto","sport","autre"].includes(channelTheme(c)));
   if((p.list.targets.length>=15||mixed)&&!massConfirmed){
    s=await change(s,"mass_review",{...p,mass_confirmed:false,mass_auto:auto},true);
    await say(api,uid,"⚠️ "+p.list.targets.length+" canaux destinataires."+ (mixed?" Certains ne sont pas classés cinéma.":"")+" Confirme expressément ces destinations.",kb([[btn("Confirmer tous ces canaux",action(s,"massok"))],[btn("Retour à l’aperçu",action(s,"massback"))],[btn("Annuler","pub:cancel")]]));return true;
   }
   const all=await channels();for(const id of p.list.targets){const c=all.find(x=>eq(x.chat_id,id));if(!c||c.role!=="distribution")throw new Review("Destination non autorisée.");}
   if(!standalone&&p.list.mode==="smart"){const ar=all.find(x=>eq(x.chat_id,p.list.archive_chat));if(!ar||ar.role!=="archive")throw new Review("Vidéothèque invalide.");if(!all.some(x=>p.list.targets.some((id:any)=>eq(id,x.chat_id))&&x.username))throw new Review("Un canal public est nécessaire pour CineRadar.");}
   const config:R=standalone?{...p.list,archive_chat:String(await radarStock(api))}:await snapshotProfiles(uid,p.list);
   if(!standalone&&!config.film_entry&&!config.source_list_ids&&!config.category_rule){
    config.explicit_extra_targets=(Array.isArray(p.explicit_extra_targets)?p.explicit_extra_targets:[]).map(String).filter((id:string)=>config.targets.some((x:unknown)=>eq(x,id)));
    if(!publicationSnapshotStillAllowed(config,base,inventory,uid))throw new Review("Destinations modifiées. Vérifie les destinataires de ce lot.");
   }
   assertContent(p.items,config);preflightTargets(config);
   // Session nonce doubles as job UUID: duplicate callback cannot create another job.
   const created=await db("jobs",{on_conflict:"id"},"POST",{id:s.nonce,owner_id:uid,list_id:standalone?null:p.list.id,config:{...config,...(config.mode==="smart"?{sequential_v1:true}:{}),...(bundleDraft(config)?{bundle_v2:true}:{})},items:p.items,state:"queued",run_at:now(),stats:{phase:"preflight",preflight_cursor:0,scheduled_at:p.run_at||null,...(auto?{auto_confirm:true}:{})}},"resolution=ignore-duplicates,return=representation");
    if(created.length){
     if(!standalone)await recordListUsage(uid,config);
     if(p.run_at&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/.test(p.run_at))try{await db("settings",{on_conflict:"key"},"POST",{key:"last_schedule_time:"+uid,value:p.run_at.slice(11,16)},"resolution=merge-duplicates,return=minimal");}catch{console.warn("cinex_last_schedule_not_saved");}
    }
   await change(s,"idle",{},true);await say(api,uid,auto?"Vérification lancée. La diffusion autorisée démarrera automatiquement si tous les contrôles réussissent.":"Vérification de toutes les destinations lancée. Tu recevras la confirmation finale avant toute diffusion.",kb([[btn("Voir la progression","pub:job:"+s.nonce)]]));
   background(kick(s.nonce));return true;
}
async function showSchedule(api:Api,s:R){
 const uid=s.owner_id,previous=(await db("settings",{key:"eq.last_schedule_time:"+uid,limit:1}))[0]?.value;
 const choices=schedulingChoices(previous);
 await say(api,uid,"🗓 Choisis le prochain créneau UTC (Togo), ou saisis une date AAAA-MM-JJ HH:MM.\nAucune diffusion avant validation.",kb([...choices.map(c=>[btn((c.time===previous?"🕘 ":"")+c.at.slice(0,10)+" · "+c.time,action(s,"scheduleat",c.at))]),[btn("Publication immédiate",action(s,"scheduleclear")),btn("Annuler","pub:cancel")]]));
}
async function preview(api:Api,s:R){
 const l=s.payload.list,items=s.payload.items||[];
 try{assertContent(items,l);}catch(e){
  if(!(e instanceof Review))throw e;
  await say(api,s.owner_id,"⚠️ Diffusion bloquée jusqu’à correction : "+e.message+"\nTu peux ajouter les fichiers manquants ou retirer un contenu. Aucun envoi n’a eu lieu.",kb([...(items.length?[[btn("Examiner les contenus",action(s,"inspect","0"))]]:[]),[btn("Ajouter des contenus",action(s,"resume"))],[btn("Sauver le brouillon",action(s,"savedraft")),btn("Annuler","pub:cancel")]]));return;
 }
 if(s.payload.relay_card_id&&items.length===1&&items[0].relay_source){
  const i=items[0],all=await channels(),names=all.filter(c=>l.targets.some((id:unknown)=>eq(id,c.chat_id))).map(c=>c.title);
  await say(api,s.owner_id,"🔗 Relais permanent · "+(s.payload.campaign_name||l.name)+"\n"+l.targets.length+" canaux : "+names.slice(0,25).join(", ")+(names.length>25?" …":"")+"\n"+i.custom_buttons[0].url+"\n"+(s.payload.run_at?"Date UTC : "+s.payload.run_at+"\n":"")+"La fiche originale est sauvegardée. Confirmer atteste les droits de diffusion.",kb([[btn("👁 Aperçu privé",action(s,"inspect","0"))],[btn(s.payload.run_at?"✅ Confirmer la programmation":"✅ Publier maintenant",action(s,"quickconfirm"))],[btn("🗓 Programmer une fois",action(s,"schedule"))],[btn("🔁 Programmer régulièrement",action(s,"campaignstart"))],[btn("Abandonner ce lot (fiche conservée)","pub:cancel")]]));return;
 }
 if(l.film_relay){
  const inventory=await channels();
  if(!validFilmRelay(l,inventory,s.owner_id))throw new Review("La sélection du relais a changé. Vérifie les canaux.");
  const names=inventory.filter(c=>l.targets.map(String).includes(String(c.chat_id))).map(c=>shorten(c.title,30));
  const groups=smartGroups(items);
  await say(api,s.owner_id,"🎬 "+l.name+"\n"+groups.length+(groups.length===1?" affiche":" affiches")+" · "+groups.reduce((n,g)=>n+g.videos.length,0)+" fichier(s) en stock privé\n"+
   "Canaux sélectionnés ("+names.length+")\n"+names.join(", ")+"\n\n🎬 Voir le film → la fiche sur @"+filmHandle(l)+"\n⬇️ Télécharger le film → @CineRadarFr_Bot\n"+FILM_FOLDER_LABEL+" → dossier Telegram\n"+
   (s.payload.run_at?"Envoi prévu le "+s.payload.run_at+"\n":"")+"Confirmer atteste tes droits de diffusion.",kb([
    [btn("👁 Examiner les contenus",action(s,"inspect","0"))],[btn("Modifier les canaux",action(s,"draftdest"))],
    [btn(s.payload.run_at?"✅ Confirmer la programmation":"✅ Publier le relais",action(s,"quickconfirm"))],
    [btn("🗓 Programmer",action(s,"schedule")),btn("Ajouter un fichier",action(s,"resume"))],
    [btn("Sauver le brouillon",action(s,"savedraft")),btn("Annuler","pub:cancel")]
   ]));return;
 }
 const gs=l.mode==="smart"?smartGroups(items,bundleDraft(l)):[];
 const notes=gs.map((g:R)=>{const labels=g.videos.map((v:R)=>v.verified_label),expected=Number(g.poster.expected_count||0);
  const absent=[...new Set([...missingNumbers(labels),...expectedRange(labels,expected)])];
  const fields=extractMetadata(cleanText(g.poster.raw,g.poster.entities,l.clean,l.cleanup_signatures));
  return shorten(fields.titre||"Affiche",80)+(fields.langue?" · "+shorten(fields.langue,20):"")+(fields.qualite?" · "+shorten(fields.qualite,20):"")+" : "+g.videos.length+(expected?"/"+expected:"")+" vidéo(s)"+(absent.length?" — numéros manquants "+absent.slice(0,12).join(", "):"");});
 const all=await channels(),selectedChannels=all.filter(c=>l.targets.some((id:any)=>eq(id,c.chat_id))),targets=selectedChannels.map(c=>c.title);
 const themes=[...new Set(selectedChannels.map(c=>channelTheme(c)))];
 const category=inferContentCategory(items),suggested=category?suggestedDraftTargets(l,all,await channelHealthRows(),category):[];
 const warnings=(l.mode==="smart"&&themes.some(t=>["crypto","sport","autre"].includes(t))?"\n⚠️ Certains canaux ne sont pas classés cinéma : vérifie les destinataires.":"")+(category?"\nCatégorie suggérée : "+themeNames[category]+(suggested.length?" · "+suggested.length+" canal(aux) dans la sélection":" · aucun canal correspondant"):"\nCatégorie du contenu non déterminée ; aucune destination ajoutée.");
 await say(api,s.owner_id,"Aperçu : "+l.name+"\n"+items.length+" messages · "+l.targets.length+" canaux\n"+targets.slice(0,20).join(", ")+(targets.length>20?" …":"")+warnings+"\n"+notes.slice(0,12).join("\n")+"\n"+(l.mode==="smart"?(bundleDraft(l)?"Vidéothèque privée : fichiers conservés, affiche publique avec téléchargement groupé.":"Ancien mode temporaire : suppression suspendue jusqu’à certification."):"Copie sans mention Transféré")+"\nConfirmer implique que tu détiens les droits de republication.",kb([[btn("👁 Examiner tous les contenus",action(s,"inspect","0"))],[btn("Modifier les destinataires du lot",action(s,"draftdest")),btn("Sauver le brouillon",action(s,"savedraft"))],...(category&&suggested.length&&suggested.length<l.targets.length?[[btn("Limiter à "+themeNames[category],action(s,"draftsuggest",category))]]:[]),[btn("⚙ Nettoyage : "+(l.clean?"oui":"non"),action(s,"draftclean")),btn("Style : "+(l.style?"oui":"non"),action(s,"draftstyle"))],[btn(bundleDraft(l)||l.mode==="simple"?"✅ Vérifier et publier automatiquement":"✅ Vérifier avant publication",action(s,bundleDraft(l)||l.mode==="simple"?"quickconfirm":"confirm"))],...(l.mode==="smart"&&l.hours&&!l.source_list_ids?[[btn("🎬 Publier en archive permanente",action(s,"makepermanent"))]]:[]),[btn("🗓 Programmer (UTC)",action(s,"schedule"))],...(l.mode==="simple"?[[btn("📢 Créer une campagne récurrente",action(s,"campaignstart"))]]:[]),[btn("↩ Revenir au lot",action(s,"resume"))],[btn("❌ Annuler","pub:cancel")]]));
}
export async function handlePublish(update:R,api:Api):Promise<boolean>{
 if(update.my_chat_member)return trackChannelMembership(update,api);
 const cb=update.callback_query,m=update.message||cb?.message;
 if(m?.chat?.type!=="private")return false;
 const uid=cb?.from?.id||m.from?.id;if(uid!==m.chat.id||!Number.isSafeInteger(uid))return false;
 const txt=String(m.text||"").trim(),cmd=txt.replace(/^(\/[a-z_]+)@[A-Za-z0-9_]+(?=\s|$)/i,"$1");
 const raw=cb?.data||({"/relais":"pub:relay:home:0","🔗 Mes relais":"pub:relay:home:0","📤 Publier":"pub:publishmenu","📋 Mes listes":"pub:lists","➕ Créer une liste":"pub:new","🕘 Historique":"pub:history","/publier":"pub:publishmenu","/listes":"pub:lists","/creer_liste":"pub:new","/historique":"pub:history","/brouillons":"pub:drafts:0","📁 Brouillons":"pub:drafts:0","📅 Programmations":"pub:active:0","/programmations":"pub:active:0","/calendrier":"pub:calendar:0","/canaux":"pub:inventory:0","/liste_rapide":"pub:quicknew","/tableau":"pub:dashboard","/publication_rapide":"pub:quickpublish","/publication_intelligente":"pub:contentfirst","/campagnes":"pub:campaigns:0","📢 Campagnes":"pub:campaigns:0","/relais_dynamique":"pub:relay:dynamic:0","/relais_actu":"pub:relay:profile:actu","/relais_films":"pub:filmrelay","/films":"pub:filmchoose:0","🎬 Publier des films":"pub:filmchoose:0","⚙️ Contrôle":"pub:control","⚙️ Outils":"pub:tools","📊 Activité":"pub:dashboard","🏠 Menu":"pub:menu","/aide":"pub:help","/controle":"pub:control","/suspendre":"pub:pause","/reprendre":"pub:resume","/menu":"pub:menu","/start":"pub:menu"} as R)[cmd]||"";
 const relevant=String(raw).startsWith("pub:");const current=await getSession(uid);
 const relayActive=String(current?.state||"").startsWith("relay_"),relayInput=relayActive&&!cb&&!relevant&&(!cmd.startsWith("/")||["/annuler","/annuler_archivage"].includes(cmd))&&!["📦 Archivage","📊 Statut","📦 Statut archivage","✅ Terminer et archiver"].includes(cmd);
 if(String(raw).startsWith("pub:relay:")||relayActive&&["pub:keepdraft","pub:cancel"].includes(String(raw))||relayInput){
  if(!await owner(api,uid))return false;
  if(workspaceNavigation(undefined,await archiveWorkspace(uid)).archiveActive){await say(api,uid,"Un archivage est conservé. Reprends-le avant de préparer un relais.",kb([[btn("Voir l’archivage","arc:status")],[btn("Menu","pub:menu")]]));return true;}
  if(cb)try{await api("answerCallbackQuery",{callback_query_id:cb.id});}catch{}
  if(await relayEngine.handle(api,uid,current,String(raw),m,cmd))return true;
 }
 // An archive or foreign callback is never text input to the publication wizard.
 if(cb&&!relevant&&raw!=="arc:open")return false;
 // Legacy reply keyboards and commands must never become wizard text.
 if(!cb&&!relevant&&current&&current.state!=="idle"){
  if(["📊 Statut","📦 Statut archivage","/statut_archivage"].includes(cmd))return false;
  const collecting=["collect","smart_collect"].includes(current.state);
  const cancel=["❌ Annuler","/annuler_archivage"].includes(cmd)||cmd==="/annuler"&&!["signatures","archive_signatures","expected_count","manual_labels","edit_text","channel_profile","mutation_text","campaign_name","campaign_schedule","reschedule"].includes(current.state);
  const finish=["✅ Terminer et archiver","/terminer"].includes(cmd);
  if(!collecting&&(cancel||finish||cmd.startsWith("/bouton "))){
   if(!await owner(api,uid))return false;
   await say(api,uid,cancel?"Abandonner le brouillon actuel ?":"Cette action est réservée à la collecte. Reprends la configuration.",kb(cancel?[[btn("Confirmer l’abandon",action(current,"discard")),btn("Conserver","pub:keepdraft")]]:[[btn("Reprendre","pub:keepdraft"),btn("Annuler","pub:cancel")]]));return true;
  }
 }
 if((["/archivage","📦 Archivage"].includes(cmd)&&!cb||raw==="arc:open")){if(current&&current.state!=="idle"&&await owner(api,uid)){await say(api,uid,"Un brouillon de publication est actif. Annule-le explicitement ou termine-le.",kb([[btn("Annuler le brouillon","pub:cancel")]]));return true;}return false;}
 if(!relevant&&(!current||!["name","collect","smart_collect","schedule","reschedule","campaign_schedule","campaign_name","mutation_text","channel_profile","edit_text","channel_search","list_search","expected_count","signatures","archive_signatures","manual_labels"].includes(current.state)||(!m.text&&!classify(m)&&!["collect","smart_collect"].includes(current.state))))return false;
 if(!relevant&&cmd.startsWith("/")&&!["/terminer","/annuler","/annuler_archivage"].includes(cmd)&&!cmd.startsWith("/bouton "))return false;
 if(!await owner(api,uid))return false;
 if(["pub:control","pub:pause","pub:resume"].includes(String(raw))){
  if(cb)try{await api("answerCallbackQuery",{callback_query_id:cb.id});}catch{}
  if(raw==="pub:pause")await setSetting("manager_paused","true");
  if(raw==="pub:resume")await setSetting("manager_paused","false");
  const ctl=await safetyState();await say(api,uid,"⚙️ Contrôle\nPublications : "+(ctl.paused?"suspendues":"autorisées")+"\nSuppression automatique : "+(ctl.deleteHeld?"suspendue (y compris les originaux archivés)":"sous contrôle de preuves directes")+"\nAnciennes rotations : "+(ctl.legacyHeld?"suspendues":"actives")+"\nQuota Telegram : "+(ctl.cooldown>Date.now()?new Date(ctl.cooldown).toISOString():"normal"),kb([[btn("⏸ Suspendre","pub:pause"),btn("▶ Reprendre les publications","pub:resume")],[btn("Signatures d’archive","pub:arcsign"),btn("🩺 État technique","pub:systemhealth")],[btn("🏠 Menu","pub:menu")]]));return true;
 }
 if(relevant&&!["pub:menu","pub:tools","pub:help","pub:dashboard","pub:publishmenu"].includes(String(raw))){
 const ar=await archiveWorkspace(uid);
 if(workspaceNavigation(undefined,ar).archiveActive){await say(api,uid,"Un archivage est conservé. Reprends-le avant de publier.",kb([[btn("Voir l’archivage","arc:status")],[btn("Menu","pub:menu")]]));return true;}
 }
 if(cb)try{await api("answerCallbackQuery",{callback_query_id:cb.id});}catch{}
 let s=current;
 if(raw==="pub:systemhealth"||raw==="pub:systemrefresh"||raw==="pub:systemreporton"||raw==="pub:systemreportoff"){
  if(raw==="pub:systemreporton"||raw==="pub:systemreportoff")await saveHealthSetting("cinex_system_health_report",raw==="pub:systemreporton"?"true":"false");
  let h:R|undefined;try{const v=await setting(HEALTH_KEY);h=v?JSON.parse(v):undefined;}catch{}
  // Use the persisted daily snapshot by default; manual refresh is rate bounded.
  if(!h||!Number.isFinite(Date.parse(h.checked_at))||raw==="pub:systemrefresh"&&Date.now()-Date.parse(h.checked_at)>5*60000){
   h=await systemHealthSnapshot(api);await saveHealthSetting(HEALTH_KEY,JSON.stringify(h));
  }
  const enabled=await setting("cinex_system_health_report")==="true";
  await say(api,uid,systemHealthText(h)+"\nRapport privé quotidien à 08 h : "+(enabled?"activé":"désactivé"),kb([[btn("Actualiser (5 min min.)","pub:systemrefresh")],[btn(enabled?"Désactiver le rapport":"Activer le rapport",enabled?"pub:systemreportoff":"pub:systemreporton")],[btn("Retour","pub:control")]]));return true;
 }
 if(raw==="pub:menu"){
 const nav=workspaceNavigation(s,await archiveWorkspace(uid));
 await say(api,uid,"🎬 CINÉX — Menu principal"+(nav.archiveActive?"\nArchivage conservé.": "")+(nav.publicationActive?"\nBrouillon de publication conservé.":""),kb(nav.rows));return true;
 }
 if(raw==="pub:publishmenu"){
  await say(api,uid,"📤 Publication\nChoisis comment préparer ton contenu. Aucune diffusion avant confirmation.",kb([...(s&&s.state!=="idle"?[[btn("Reprendre le brouillon","pub:keepdraft")]]:[]),[btn("🎯 Envoyer puis choisir","pub:contentfirst")],[btn("🔗 Mes relais · Permanents et dynamiques","pub:relay:home:0")],[btn("🎬 Relais sans enregistrer les canaux","pub:filmrelay")],[btn("🎬 Films, séries et animés","pub:filmchoose:0")],[btn("⚡ Liste existante","pub:quickpublish"),btn("Plusieurs listes","pub:multisend")],[btn("Brouillons","pub:drafts:0"),btn("Menu","pub:menu")]]));return true;
 }
 if(raw==="pub:tools"||raw==="pub:help"){
  await say(api,uid,"⚙️ Outils CinéX\nLes commandes historiques restent disponibles. /menu revient à l’accueil sans effacer le travail. /terminer finalise le lot en cours. /annuler demande une confirmation.",kb([[btn("🔎 Audit des archives","arc:auditpage:0"),btn("Statut archivage","arc:status")],[btn("Journal des archives","arc:journal:0"),btn("Droits d’archivage","arc:rights")],[btn("Inventaire des canaux","pub:inventory:0"),btn("Sauvegardes","pub:backups:0")],[btn("État technique","pub:systemhealth"),btn("Contrôle","pub:control")],[btn("Rapports","pub:reportmenu"),btn("Menu","pub:menu")]]));return true;
 }
 if(/^pub:inventory:\d+$/.test(String(raw))){await showInventory(api,uid,Number(String(raw).split(":").at(-1)));return true;}
 const profileAction=String(raw).match(/^pub:channelprofile:(-100\d{10,})$/);
 if(profileAction){
  if(s&&s.state!=="idle")throw new Review("Termine ou annule ton brouillon actif.");
  const chat=profileAction[1],known=(await channels()).find(c=>eq(c.chat_id,chat)&&c.role==="distribution");
  if(!known)throw new Review("Canal non autorisé.");
  const p=await readChannelProfile(uid,chat);
  await begin(uid,"channel_profile",{chat_id:chat});
  const value=(x:unknown)=>x===undefined?"liste":x?"oui":"non";
  await say(api,uid,"Profil de "+known.title+"\nEnvoie une ligne style=oui|non|liste silence=oui|non|liste puis, facultativement, un pied de description (160 caractères). Exemple actuel :\nstyle="+value(p.style)+" silence="+value(p.silent)+"\n"+(p.footer||"-")+"\nS'applique aux futurs lots simples et affiches permanentes, jamais aux archives. Les boutons sont inchangés. /annuler pour conserver.");return true;
 }
 const channelAction=String(raw).match(/^pub:(channelinfo|channelcheck|channeladd):(-100\d{10,})$/);
 if(channelAction&&validChannelId(channelAction[2])){
  const [,op,chat]=channelAction;
  const known=(await db("channels",{chat_id:"eq."+chat,limit:1}))[0];
  const cached=(await channelHealthRows()).get(chat);
  if(known){
   const h=op==="channelcheck"?await refreshKnownChannel(api,known):cached;
   const flags=h?["Publication : "+(h.post?"oui":"non confirmé"),"Modification : "+(h.edit?"oui":"non confirmé"),"Suppression : "+(h.remove?"oui":"non confirmé"),"Invitations : "+(h.invite?"oui":"non confirmé"),"Contrôlé : "+(h.checked_at||"inconnu")].join("\n"):"Contrôle en attente.";
   await say(api,uid,healthLabel(h)+" "+known.title+"\nRôle : "+known.role+"\n"+flags,kb([[btn("🔄 Vérifier maintenant","pub:channelcheck:"+chat)],...(known.role==="distribution"?[[btn("🎨 Profil de publication","pub:channelprofile:"+chat)]]:[]),[btn("Retour","pub:inventory:0")]]));return true;
  }
  if(!cached?.candidate){await say(api,uid,"Canal non découvert ou non autorisé.",kb([[btn("Retour","pub:inventory:0")]]));return true;}
  if(op==="channeladd"){
   const h=await inspectCandidate(api,chat,uid);
   if(!h){await say(api,uid,"Permissions insuffisantes. Aucun ajout.",kb([[btn("Retour","pub:inventory:0")]]));return true;}
   const rows=await db("channels",{on_conflict:"chat_id"},"POST",{chat_id:chat,title:h.title,username:h.username,is_private:h.is_private,role:"distribution",verified_at:h.checked_at},"resolution=ignore-duplicates,return=representation");
   if(rows.length)await storeChannelHealth(chat,{...h,candidate:false});
   await say(api,uid,rows.length?"✅ Canal de diffusion ajouté. Il est disponible dans tes listes.":"Canal déjà enregistré ; aucun rôle modifié.",kb([[btn("Retour","pub:inventory:0")]]));return true;
  }
  await say(api,uid,"🆕 Canal détecté : "+String(cached.title||"Canal")+"\nConfirme uniquement s’il s’agit d’un canal de diffusion, jamais d’une vidéothèque privée ou d’un canal protégé. Aucun envoi automatique.",kb([[btn("✅ Ajouter comme canal de diffusion","pub:channeladd:"+chat)],[btn("Retour","pub:inventory:0")]]));return true;
 }
 if(raw==="pub:dashboard"){
  const rows=await db("jobs",{owner_id:"eq."+uid,order:"created_at.desc,id.desc",limit:200});
  const count=compactJobDashboard(rows),ls=await lists(uid),cs=await channels(),hs=await channelHealthRows(),ar=await archiveWorkspace(uid),nav=workspaceNavigation(s,ar);
  const accessible=cs.filter(c=>c.role==="distribution"&&hs.get(String(c.chat_id))?.status==="ok").length;
  const pending=rows.filter(j=>j.state==="queued"&&!j.paused&&Date.parse(j.run_at)>Date.now()).sort((a,b)=>Date.parse(a.run_at)-Date.parse(b.run_at));
  await say(api,uid,"📊 Activité — 200 derniers lots maximum\nArchivage : "+(ar?stateLabel(ar.state):"aucun")+" · "+(ar?.payload?.deferred?.length||0)+" affiche(s) en attente\nBrouillon : "+(nav.publicationActive?"conservé":"aucun")+"\nListes actives : "+ls.length+" · favorites : "+ls.filter(l=>l.favorite).length+"\nCanaux de diffusion vérifiés OK : "+accessible+"/"+cs.filter(c=>c.role==="distribution").length+"\nEn attente : "+count.queued+" · en cours : "+count.running+"\nTerminés : "+count.complete+" · partiels : "+count.partial+"\nÀ vérifier : "+count.review+" · suspendus : "+count.paused+"\nAnnulés : "+count.cancelled+"\nProchaine programmation connue : "+(pending[0]?.run_at||"aucune"),kb([[btn("Actives","pub:active:0"),btn("Historique","pub:history")],[btn("Permissions","pub:inventory:0"),btn("Mes listes","pub:lists")],[btn("Archivage","arc:status"),btn("Campagnes","pub:campaigns:0")],[btn("Actualiser","pub:dashboard"),btn("Menu","pub:menu")]]));return true;
 }
 if(raw==="pub:catlists"){await categoryListMenu(api,uid);return true;}
 const categoryAction=String(raw).match(/^pub:catlist:(films|series|anime|sport|crypto|autre)$/);
 if(categoryAction){
  if(s&&s.state!=="idle")throw new Review("Termine ou annule le brouillon actif.");
  const category=categoryAction[1],all=await channels(),targets=categoryTargets(all,category,await channelHealthRows());
  if(!targets.length||targets.length>100)throw new Review("Aucun canal éligible ou plus de 100 canaux.");
  const name=suggestedListName(targets,all,await lists(uid));
  s=await begin(uid,"category_review",{category,targets,name});
  await say(api,uid,"📂 "+themeNames[category]+" — "+targets.length+" canaux\n"+all.filter(c=>targets.includes(String(c.chat_id))).slice(0,35).map(c=>shorten(c.title,45)).join("\n")+(targets.length>35?"\n…":"")+"\nFixe : conserve cette sélection. Dynamique : actualise les canaux enregistrés de cette catégorie à chaque utilisation. Le prévol reste obligatoire ; aucune publication maintenant.",kb([[btn("Créer fixe",action(s,"catcreate","fixed")),btn("Créer dynamique",action(s,"catcreate","dynamic"))],[btn("Annuler","pub:cancel")]]));return true;
 }
 const freeze=String(raw).match(/^pub:(catfreeze|catfreezeok):([a-f0-9-]{36})$/);
 if(freeze){
  if(s&&s.state!=="idle")throw new Review("Termine ou annule le brouillon actif.");
  const l=await listBy(uid,freeze[2]);if(!l?.category_rule)throw new Review("Liste dynamique indisponible.");
  if(freeze[1]==="catfreeze"){await say(api,uid,"Figer les "+l.targets.length+" canaux actuels ? Les campagnes ne recevront plus les nouveaux canaux de cette catégorie.",kb([[btn("Confirmer","pub:catfreezeok:"+l.id),btn("Retour","pub:list:"+l.id)]]));return true;}
  if(!l.targets.length||l.targets.length>100)throw new Review("Nombre de canaux incompatible.");
  const updated=await db("lists",{id:"eq."+l.id,owner_id:"eq."+uid,active:"eq.true",updated_at:"eq."+l.updated_at},"PATCH",{targets:l.targets,updated_at:now()});
  if(updated.length!==1)throw new Review("Liste modifiée ; recommence.");
  await db("settings",{key:"eq."+CATEGORY_RULE+uid+":"+l.id},"DELETE");
  await say(api,uid,"✅ Liste figée. Les destinataires restent modifiables.");await listMenu(api,uid,updated[0]);return true;
 }
 if(raw==="pub:quicknew"||raw==="pub:campquick"){
  if(s&&s.state!=="idle"){await say(api,uid,"Un brouillon est ouvert. Termine-le ou annule-le.");return true;}
  s=await begin(uid,"edit",{name:"",mode:"simple",targets:[],clean:false,style:false,silent:false,quick_create:true,...(raw==="pub:campquick"?{campaign_create:true}:{})});
  await selectChannels(api,s,0);return true;
 }
 if(raw==="pub:filmrelay"){
  if(s&&s.state!=="idle")throw new Review("Termine ou sauvegarde ton brouillon avant de lancer un relais dynamique.");
  const inventory=await channels(),hubs=inventory.filter(filmMain);
  if(hubs.length!==1)throw new Review("Canal principal @mrxpronosfr non confirmé dans l’inventaire.");
  const list={film_relay:true,film_main:String(hubs[0].chat_id),owner_id:uid,name:"Relais dynamique · Film unique",mode:"smart",hours:null,
              targets:[],clean:false,style:false,silent:false};
  s=await begin(uid,"draft_targets",{list,items:[],target_edit:[],film_start:true});
  await draftTargets(api,s);return true;
 }
 const fm=String(raw).match(/^pub:(filmchoose|filmroutes):(\d+)$/);
 if(fm){await filmMenu(api,uid,Number(fm[2]),fm[1]==="filmroutes");return true;}
 const fl=String(raw).match(/^pub:filmlist:([a-f0-9-]{36})$/),fc=String(raw).match(/^pub:filmchannel:(-100\d{6,})$/);
 if(fl||fc){
  if(s&&s.state!=="idle")throw new Review("Termine ou annule ton brouillon actif.");
  const inventory=await channels();let config:R|undefined;
  if(fl){const l=await listBy(uid,fl[1]);if(l)config=filmPublicationConfig(l,inventory,uid);}
  else if(fc){config=filmRouteCandidates(await lists(uid),inventory,uid).find(x=>eq(x.channel.chat_id,fc[1]))?.config;}
  if(!config)throw new Review("Destination ou vidéothèque non confirmée.");
  await startFilmDraft(api,uid,config);return true;
 }
 if(raw==="pub:contentfirst"){
  if(s&&s.state!=="idle")throw new Review("Termine ou sauvegarde ton brouillon actif.");
  s=await begin(uid,"smart_collect",{items:[]});
  await say(api,uid,"🎯 Publication intelligente\nTransfère tes contenus autorisés, puis termine pour voir les listes compatibles. Aucune diffusion sans choix et confirmation.",kb([[btn("✅ Choisir la destination",action(s,"cfdone"))],[btn("Annuler","pub:cancel")]]));return true;
 }
 if(raw==="pub:multisend"||raw==="pub:campmulti"){
  if(s&&s.state!=="idle")throw new Review("Termine ou annule ton brouillon actif.");
  s=await begin(uid,"multi_lists",{selected_lists:[],campaign_intent:raw==="pub:campmulti"});await multiListMenu(api,s);return true;
 }
 const quick=String(raw).match(/^pub:quickpublish(?::(films|series|anime|sport|crypto|autre))?$/);
 if(quick){
  const available=await lists(uid),last=(await db("settings",{key:"eq.last_publication_list:"+uid,limit:1}))[0]?.value,usage=await usageRows(uid);
  const ordered=rankPublicationLists(available,usage,last,quick[1],quick[1]?await channels():[]);
  await say(api,uid,"⚡ Publication rapide"+(quick[1]?" · "+themeNames[quick[1]]:"")+"\nSuggestions selon la catégorie, les favoris et les utilisations confirmées. Choisis la destination.",kb([...ordered.slice(0,12).map(l=>[btn((l.id===last?"🕘 ":l.favorite?"⭐ ":"")+shorten(l.name,35)+" · "+l.targets.length,"pub:send:"+l.id)]),[btn("Films","pub:quickpublish:films"),btn("Séries","pub:quickpublish:series"),btn("Animés","pub:quickpublish:anime")],[btn("Sport","pub:quickpublish:sport"),btn("Crypto","pub:quickpublish:crypto"),btn("Autres","pub:quickpublish:autre")],[btn("Toutes les listes","pub:lists"),btn("Créer une liste","pub:quicknew")],[btn("Plusieurs listes","pub:multisend")]]));return true;
 }
 if(await campaignEngine.handle(api,uid,s,String(raw)))return true;
 if(raw==="pub:backupnew"){
  const created=await workspaceRpc("cinex_backup_lists_v18",{p_owner:uid,p_reason:"manual"});
  await say(api,uid,created?"✅ Sauvegarde créée dans la base privée.":"Aucune liste active à sauvegarder.",kb([[btn("Voir les sauvegardes","pub:backups:0")]]));return true;
 }
 const backups=String(raw).match(/^pub:backups:(\d+)$/);
 if(backups){
  const page=Math.min(10000,Number(backups[1])),size=10;
  const rows=await db("list_backups",{owner_id:"eq."+uid,select:"id,created_at,reason",order:"created_at.desc,id.desc",offset:page*size,limit:size+1});
  await say(api,uid,"🔐 Sauvegardes des listes — page "+(page+1)+"\nSauvegarde automatique quotidienne ; restauration en nouvelle liste, sans écraser l’ancienne.",kb([...rows.slice(0,size).map(x=>[btn(new Date(x.created_at).toISOString().slice(0,16).replace("T"," ")+" · "+(x.reason==="daily"?"Auto":"Manuelle"),"pub:backup:"+x.id+":0")]),[...(page>0?[btn("◀","pub:backups:"+(page-1))]:[]),...(rows.length>size?[btn("▶","pub:backups:"+(page+1))]:[]),btn("Retour","pub:lists")],[btn("Sauvegarder maintenant","pub:backupnew")]]));return true;
 }
 const backup=String(raw).match(/^pub:(backup|restore|restoreok):([a-f0-9-]{36}):(\d+)$/);
 if(backup){
  const b=(await db("list_backups",{owner_id:"eq."+uid,id:"eq."+backup[2],limit:1}))[0];
  if(!b||!Array.isArray(b.lists))throw new Review("Sauvegarde introuvable.");
  if(backup[1]==="backup"){
   const size=10,p=paginate(b.lists,Number(backup[3]),size);
   await say(api,uid,"Sauvegarde du "+new Date(b.created_at).toISOString().slice(0,16).replace("T"," ")+" · "+b.lists.length+" listes",kb([...p.rows.map((l:R,i:number)=>[btn(shorten(l.name,40)+" · "+(l.targets?.length||0)+" canaux","pub:restore:"+b.id+":"+(p.page*size+i))]),[...(p.page>0?[btn("◀","pub:backup:"+b.id+":"+(p.page-1))]:[]),...(p.page+1<p.pages?[btn("▶","pub:backup:"+b.id+":"+(p.page+1))]:[]),btn("Retour","pub:backups:0")]]));return true;
  }
  const l=b.lists[Number(backup[3])];if(!l)throw new Review("Liste sauvegardée introuvable.");
  if(backup[1]==="restore"){await say(api,uid,"Restaurer "+l.name+" en nouvelle liste ? Aucun contenu Telegram ni liste existante ne sera modifié.",kb([[btn("Confirmer la copie","pub:restoreok:"+b.id+":"+backup[3]),btn("Retour","pub:backup:"+b.id+":0")]]));return true;}
  const id=await workspaceRpc("cinex_restore_list_copy_v18",{p_owner:uid,p_backup:b.id,p_list:l.id});
  const restored=await listBy(uid,String(id));if(!restored)throw new Review("Restauration à vérifier.");
  await listMenu(api,uid,restored);return true;
 }
 if(/^pub:drafts:\d+$/.test(String(raw))){await showDrafts(api,uid,Number(String(raw).split(":").at(-1)));return true;}
 if(/^pub:categories:\d+$/.test(String(raw))){await showCategories(api,uid,Number(String(raw).split(":").at(-1)));return true;}
 const cat=String(raw).match(/^pub:cat:(-100\d+)(?::(films|series|anime|sport|crypto|autre|auto))?$/);
 if(cat){
  const c=(await channels()).find(x=>eq(x.chat_id,cat[1])&&x.role==="distribution");if(!c)throw new Review("Canal non autorisé.");
  if(cat[2]){
   const rows=await db("channels",{chat_id:"eq."+cat[1],role:"eq.distribution"},"PATCH",{category_override:cat[2]==="auto"?null:cat[2]});
   if(rows.length!==1)throw new Review("Canal modifié.");
   await showCategories(api,uid);return true;
  }
  await say(api,uid,c.title+" — "+channelTheme(c),kb([...themes.map(t=>[btn(t,"pub:cat:"+cat[1]+":"+t)]),[btn("Automatique","pub:cat:"+cat[1]+":auto"),btn("Retour","pub:categories:0")]]));return true;
 }
 const draftAction=String(raw).match(/^pub:(draft|restoredraft|removedraft|deletedraft):([a-f0-9-]{36})$/);
 if(draftAction){
  const d=(await db("drafts",{id:"eq."+draftAction[2],owner_id:"eq."+uid,limit:1}))[0];
  if(!d){await say(api,uid,"Brouillon introuvable.");return true;}
  if(draftAction[1]==="restoredraft"){
   if(s&&s.state!=="idle"){await say(api,uid,"Sauvegarde ou termine le brouillon actif avant de reprendre celui-ci.",kb([[btn("Brouillon actif","pub:keepdraft")]]));return true;}
   if(!s)s=await begin(uid,"idle",{});
   if(!await workspaceRpc("cinex_restore_draft_v16",{p_owner:uid,p_draft:d.id}))throw new Review("Brouillon ou session modifié.");
   // Restore using the same state-specific renderer as a live interrupted session.
   return handlePublish({callback_query:{id:cb?.id,from:{id:uid},data:"pub:keepdraft",message:m}},api);
  }
  if(draftAction[1]==="removedraft"){await say(api,uid,"Effacer seulement ce brouillon sauvegardé ?",kb([[btn("Confirmer","pub:deletedraft:"+d.id),btn("Retour","pub:draft:"+d.id)]]));return true;}
  if(draftAction[1]==="deletedraft"){await db("drafts",{owner_id:"eq."+uid,id:"eq."+d.id},"DELETE");await showDrafts(api,uid);return true;}
  await say(api,uid,String(d.payload?.list?.name||d.payload?.name||"Brouillon")+" · "+(d.payload?.items?.length||d.payload?.content_first_items?.length||0)+" contenus",kb([[btn("Reprendre","pub:restoredraft:"+d.id),btn("Effacer","pub:removedraft:"+d.id)],[btn("Retour","pub:drafts:0")]]));return true;
 }
 const listFlag=String(raw).match(/^pub:(fav|lock|unlock):([a-f0-9-]{36}):([01])$/);
 if(listFlag){
  const l=await listBy(uid,listFlag[2]);if(!l)throw new Review("Liste introuvable.");
  const val=listFlag[3]==="1";
  if(listFlag[1]==="lock"&&!val){await say(api,uid,"Déverrouiller "+l.name+" ? La suppression de la liste deviendra possible.",kb([[btn("Confirmer","pub:unlock:"+l.id+":0"),btn("Retour","pub:list:"+l.id)]]));return true;}
  if(listFlag[1]==="unlock"&&val)throw new Review("Action invalide.");
  const rows=await db("lists",{id:"eq."+l.id,owner_id:"eq."+uid,active:"eq.true"},"PATCH",{[listFlag[1]==="fav"?"favorite":"protected"]:val,updated_at:now()});
  if(rows.length!==1)throw new Review("Liste modifiée.");await listMenu(api,uid,rows[0]);return true;
 }
 if(raw==="pub:cancel"){
  if(!s||s.state==="idle"){await showLists(api,uid);return true;}
  await say(api,uid,"Abandonner le brouillon actuel ? Cette action efface uniquement ce brouillon, jamais les publications.",kb([[btn("Confirmer l’abandon",action(s,"discard")),btn("Conserver","pub:keepdraft")]]));return true;
 }
 if(raw==="pub:keepdraft"){
  if(s?.state==="mass_review"){s=await change(s,"preview",{...s.payload,mass_auto:undefined,mass_confirmed:false},true);await preview(api,s);return true;}
  if(s?.state==="preview"){await preview(api,s);return true;}
  if(s?.state==="smart_choose"){await contentListMenu(api,s);return true;}
  if(s?.state==="smart_collect"){await say(api,uid,"Contenu conservé. Continue ou choisis la destination.",kb([[btn("Choisir la destination",action(s,"cfdone"))],[btn("Sauver le brouillon",action(s,"savedraft")),btn("Annuler","pub:cancel")]]));return true;}
  if(s?.state==="collect"&&s.payload.list.film_relay){await say(api,uid,"Relais dynamique en cours. Ajoute les fichiers de l’affiche ou vérifie le relais.",kb([[btn("Vérifier le relais",action(s,"finish"))],[btn("Annuler","pub:cancel")]]));return true;}
  if(s?.state==="collect"){await say(api,uid,"Brouillon conservé. Continue ou termine.",kb([...(bundleDraft(s.payload.list)?[[btn("✅ Terminer et publier (droits confirmés)",action(s,"fastdone"))]]:[]),[btn("Prévisualiser",action(s,"finish")),btn("Sauver le brouillon",action(s,"savedraft"))],[btn("Annuler","pub:cancel")]]));return true;}
  if(s?.state==="draft_targets"){await draftTargets(api,s);return true;}
  if(s?.state==="edit"){await editPanel(api,s);return true;}
  if(s?.state==="schedule"){await showSchedule(api,s);return true;}
  if(s?.state==="multi_lists"){await multiListMenu(api,s);return true;}
  if(s?.state==="category_review"){const p=s.payload;await say(api,uid,"Liste "+p.name+" · "+p.targets.length+" canaux. Choisis le mode de la liste.",kb([[btn("Créer fixe",action(s,"catcreate","fixed")),btn("Créer dynamique",action(s,"catcreate","dynamic"))],[btn("Annuler","pub:cancel")]]));return true;}
  if(s?.state==="campaign_review"){await campaignEngine.showReview(api,uid,s);return true;}
  if(s&&await campaignEngine.resume(api,uid,s))return true;
  if(s?.state==="mutation_choose"){const p=s.payload;await say(api,uid,"Choisis le contenu à modifier.",kb([...p.keys.slice(0,10).map((key:string,i:number)=>[btn("Contenu "+key,action(s,"mutselect",String(i)))]),...(p.keys.length>10?[[btn("Suivants",action(s,"mutpage","1") )]]:[]),[btn("Annuler","pub:cancel")]]));return true;}
  if(s?.state==="mutation_review"){await say(api,uid,"Vérifie "+s.payload.entries.length+" copies confirmées. "+(s.payload.kind==="delete"?"Retrait de copies uniquement.":"Modification : "+String(s.payload.raw||"").slice(0,800)),kb([[btn("Confirmer",action(s,"mutok")),btn("Annuler","pub:cancel")]]));return true;}
  const prompts:R={name:"Envoie le nom de la liste (1 à 60 caractères).",schedule:"Envoie une date UTC AAAA-MM-JJ HH:MM.",reschedule:"Envoie la nouvelle date UTC AAAA-MM-JJ HH:MM.",campaign_schedule:"Envoie la fréquence et l’horaire de la campagne. Exemple : quotidien 08:00.",campaign_name:"Envoie le nouveau nom de la campagne.",mutation_text:"Envoie le nouveau texte à appliquer aux copies.",channel_profile:"Envoie style=oui|non|liste silence=oui|non|liste et éventuellement un pied de description.",edit_text:"Envoie le texte de remplacement.",channel_search:"Envoie le nom ou une partie du nom du canal.",list_search:"Envoie une partie du nom de la liste.",expected_count:"Envoie le nombre attendu d’épisodes (0 = inconnu).",signatures:"Envoie les signatures exactes, une par ligne ; - pour vider.",archive_signatures:"Envoie les signatures d’archive, une par ligne ; - pour vider.",manual_labels:"Envoie un libellé par fichier dans l’ordre : Film, Partie 1, S01E01…"};
  if(s&&prompts[s.state]){await say(api,uid,prompts[s.state],kb([[btn("Annuler","pub:cancel")],[btn("Accueil","pub:menu")]]));return true;}
  await say(api,uid,s&&s.state!=="idle"?"Brouillon conservé. État non reconnu : aucun changement.":"Aucun brouillon actif.",kb([[btn("Menu","pub:menu"),btn("Annuler","pub:cancel")]]));return true;
 }
 if(raw==="pub:lists"||raw==="pub:clearlist"){
  if(s?.state==="idle"&&raw==="pub:clearlist")s=await change(s,"idle",{});
  await showLists(api,uid,0,s?.state==="idle"?String(s.payload.list_query||""):"");return true;
 }
 if(raw==="pub:arcsign"){
  if(s&&s.state!=="idle"){await say(api,uid,"Termine ou conserve ton brouillon avant de modifier les signatures.");return true;}
  let currentRules:string[]=[];try{currentRules=normalizeSignatures(JSON.parse(await setting("archive_signatures")||"[]"));}catch{}
  await begin(uid,"archive_signatures",{});await say(api,uid,"Signatures d’archive actuelles : "+(currentRules.join("\n")||"aucune")+"\nEnvoie une signature exacte par ligne ; - pour vider ; /annuler pour conserver. Les crédits sont protégés.");return true;
 }
 if(raw==="pub:searchlist"){
  if(s&&s.state!=="idle"){await say(api,uid,"Termine ou conserve le brouillon avant de rechercher une liste.",kb([[btn("Revenir au brouillon","pub:keepdraft")]]));return true;}
  await begin(uid,"list_search",{});await say(api,uid,"Envoie une partie du nom de la liste.",kb([[btn("Annuler","pub:cancel")]]));return true;
 }
 if(/^pub:page:\d+$/.test(String(raw))){await showLists(api,uid,Number(String(raw).split(":").at(-1)),s?.state==="idle"?String(s.payload.list_query||""):"");return true;}
 if(raw==="pub:new"){if(s&&s.state!=="idle"){await say(api,uid,"Un brouillon est ouvert. Termine-le ou annule-le.",kb([[btn("Annuler le brouillon","pub:cancel")]]));return true;}s=await begin(uid,"name",{name:"",mode:"simple",targets:[],archive_chat:null,hours:null,clean:false,style:false,silent:false});await say(api,uid,"Quel nom souhaites-tu donner à la liste ?");return true;}
 const historyView=String(raw).match(/^pub:(history|active|calendar)(?::(\d+))?$/);
 if(historyView){
  const mode=historyView[1],page=Math.min(10000,Math.max(0,Number(historyView[2])||0)),size=10;
  if(mode==="calendar"){
   const rows=await db("expiry",{select:"job_id,chat_id,due_at,state,cinex_publish_jobs!inner(owner_id,config)","cinex_publish_jobs.owner_id":"eq."+uid,state:"in.(pending,running,review)",order:"due_at.asc,chat_id.asc,message_id.asc",offset:page*size,limit:size+1});
   const all=await channels();
   const lines=rows.slice(0,size).map(x=>shorten(x.cinex_publish_jobs?.config?.name||"Publication",30)+" · "+shorten(all.find(c=>eq(c.chat_id,x.chat_id))?.title||"Canal",30)+"\n"+new Date(x.due_at).toISOString().slice(0,16).replace("T"," ")+" UTC · "+stateLabel(x.state));
   await say(api,uid,"📅 Échéances actives — page "+(page+1)+"\n"+(lines.join("\n\n")||"Aucune échéance sur cette page.")+"\nSuppressions suspendues jusqu’à certification.",kb([[...(page>0?[btn("◀","pub:calendar:"+(page-1))]:[]),...(rows.length>size?[btn("▶","pub:calendar:"+(page+1))]:[]),btn("Retour","pub:history")]]));return true;
  }
  const q:R={owner_id:"eq."+uid,order:"created_at.desc,id.desc",offset:page*size,limit:size+1};
  if(mode==="active")q.state="in.(queued,running)";
  const jobs=await db("jobs",q);
  await say(api,uid,(mode==="active"?"📅 Publications actives et programmées":"🕘 Historique complet")+" — page "+(page+1)+(jobs.length?"":"\nAucun résultat."),kb([...jobs.slice(0,size).map(j=>[btn(shorten(j.config.name,30)+" · "+(j.stats?.phase==="preflight_ready"?"À confirmer":stateLabel(j.state,j.paused)),"pub:job:"+j.id)]),[...(page>0?[btn("◀","pub:"+mode+":"+(page-1))]:[]),...(jobs.length>size?[btn("▶","pub:"+mode+":"+(page+1))]:[]),btn("🏠 Menu","pub:menu")],[btn("Actives","pub:active:0"),btn("Calendrier","pub:calendar:0"),btn("Tout","pub:history:0")]]));return true;
 }
 const mutStatus=String(raw).match(/^pub:mutstatus:([a-f0-9-]{36})$/);
 if(mutStatus){const x=await mutationRead(uid,mutStatus[1]);if(!x)throw new Review("Opération introuvable.");await mutationStatus(api,uid,x);return true;}
 const mutation=String(raw).match(/^pub:(mutedit|mutremove):([a-f0-9-]{36})$/);
 if(mutation){
  if(s&&s.state!=="idle")throw new Review("Termine ou annule le brouillon actif.");
  const j=await mutationJob(uid,mutation[2]);if(!j)throw new Review("Publication introuvable.");
  const kind=mutation[1]==="mutedit"?"edit":"remove",rs=await mutationReceipts(j),inventory=await channels();
  if(kind==="remove"){
   if((await safetyState()).deleteHeld)throw new Review("Retraits suspendus par le contrôle de sécurité.");
   const entries=mutationCandidates(j,rs,inventory,kind).map(r=>({chat_id:String(r.chat_id),message_id:r.message_id,item_key:r.item_key}));
   if(!entries.length||entries.length>100)throw new Review("Aucune copie retirable ou lot supérieur à 100 messages.");
   s=await begin(uid,"mutation_review",{kind,job_id:j.id,entries});
   await say(api,uid,"Retirer "+entries.length+" copies de diffusion confirmées ? Les archives privées restent intactes.",kb([[btn("Confirmer le retrait",action(s,"mutok")),btn("Annuler","pub:cancel")]]));return true;
  }
  const keys=[...new Set<string>(rs.map(r=>String(r.item_key)))].filter(key=>mutationCandidates(j,rs,inventory,kind,key).length);
  if(!keys.length)throw new Review("Aucune publication avec preuve complète ; les anciens boutons ne seront pas remplacés à l’aveugle.");
  s=await begin(uid,"mutation_choose",{kind,job_id:j.id,keys});
  await say(api,uid,"Choisis le contenu à modifier dans toutes ses destinations confirmées.",kb([...keys.slice(0,10).map((key,i)=>[btn("Contenu "+key,action(s,"mutselect",String(i)))]),...(keys.length>10?[[btn("Suivants",action(s,"mutpage","1"))]]:[]),[btn("Annuler","pub:cancel")]]));return true;
 }
 const jobAction=String(raw).match(/^pub:(job|canceljob|retryjob|pausejob|resumejob|confirmjob|expiry|retrychoose|retrych|journal|clonejob|resched|report):([a-f0-9-]{36})(?::(-?\d+))?$/);
 if(jobAction){
  const j=(await db("jobs",{id:"eq."+jobAction[2],owner_id:"eq."+uid,limit:1}))[0];
  if(!j){await say(api,uid,"Publication introuvable.");return true;}
  if(jobAction[1]==="resched"){
   if(!canRescheduleJob(j)||(await db("receipts",{job_id:"eq."+j.id,limit:1})).length){await say(api,uid,"Seuls les lots programmés admissibles sans envoi peuvent être reprogrammés.");return true;}
   if(s&&s.state!=="idle"){await say(api,uid,"Termine ton brouillon actif avant de modifier la programmation.");return true;}
   await begin(uid,"reschedule",{job_id:j.id});
   await say(api,uid,"Nouvelle date UTC (Togo) : AAAA-MM-JJ HH:MM, dans les 30 prochains jours. /annuler pour revenir.",kb([[btn("Annuler","pub:cancel")]]));return true;
  }
  if(jobAction[1]==="report"){
   const inventory=await channels(),targets=[...new Set<string>(j.config.targets.map(String))],p=paginate(targets,Number(jobAction[3])||0,5);
   const lines=[];
   for(const chat of p.rows){
    const receipts:R[]=[];
    for(let offset=0;;offset+=500){
     const page=await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+chat,order:"item_key.asc",offset,limit:500});
     receipts.push(...page);if(page.length<500)break;
     if(offset>=4500)throw new Review("Rapport trop volumineux : aucune statistique tronquée affichée.");
    }
    const confirmed=receipts.filter(r=>r.stage==="confirmed"&&Number.isSafeInteger(r.message_id)&&r.message_id>0).length,uncertain=receipts.length-confirmed;
    const expiry=receipts.filter(r=>r.proof?.campaign_expiry_state);
    const deleted=expiry.filter(r=>r.proof.campaign_expiry_state==="deleted").length,failed=expiry.filter(r=>["expired","review"].includes(r.proof.campaign_expiry_state)).length;
    lines.push(shorten(inventory.find(c=>eq(c.chat_id,chat))?.title||"Canal",45)+" : "+confirmed+" confirmé(s), "+uncertain+" à vérifier"+(expiry.length?" · retraits "+deleted+"/"+expiry.length+" confirmés, "+failed+" à vérifier":""));
   }
   await say(api,uid,"📊 Rapport par canal — "+j.config.name+"\nPage "+(p.page+1)+"/"+p.pages+"\n"+lines.join("\n")+"\nLes reçus incertains ne sont jamais comptés comme réussites.",kb([[...(p.page>0?[btn("◀","pub:report:"+j.id+":"+(p.page-1))]:[]),...(p.page+1<p.pages?[btn("▶","pub:report:"+j.id+":"+(p.page+1))]:[]),btn("Retour","pub:job:"+j.id)]]));return true;
  }
  if(jobAction[1]==="clonejob"){
   if(s&&s.state!=="idle"){await say(api,uid,"Sauvegarde ou termine ton brouillon actif avant de dupliquer.",kb([[btn("Brouillon actif","pub:keepdraft")]]));return true;}
   if(j.config?.film_relay){
    if(!validFilmRelay(j.config,await channels(),uid,true))throw new Review("Recrée la sélection du relais dynamique.");
    const {archive_chat,bundle_v2,sequential_v1,...list}=j.config;
    s=await begin(uid,"preview",{list,items:structuredClone(j.items)});
    await preview(api,s);return true;
   }
   const l=await listBy(uid,j.list_id);if(!l)throw new Review("La liste associée n’est plus disponible.");
   const data=copyPublication(j,l);s=await begin(uid,"collect",data);
   await say(api,uid,"Contenu copié dans un nouveau brouillon, sans reçus ni programmation. Les destinations actuelles seront revérifiées.",kb([[btn("Prévisualiser",action(s,"finish")),btn("Sauver",action(s,"savedraft"))]]));return true;
  }
  if(jobAction[1]==="confirmjob"){
   if(!confirmationAvailable(j)){await say(api,uid,"Prévol expiré ou publication déjà confirmée.");return true;}
   const age=Date.now()-Date.parse(j.stats.preflight_at||"");
   if(!Number.isFinite(age)||age>15*60000||age<0){
    const reset=await db("jobs",{id:"eq."+j.id,owner_id:"eq."+uid,state:"eq.queued",paused:"eq.true",cursor:"eq.0"},"PATCH",{paused:false,run_at:now(),stats:{...j.stats,phase:"preflight",preflight_cursor:0},updated_at:now()});
    if(reset.length)background(kick(j.id));await say(api,uid,"Le prévol a expiré. Nouvelle vérification avant confirmation.");return true;
   }
   const scheduled=j.stats.scheduled_at?Date.parse(j.stats.scheduled_at):NaN;
   if(j.stats.scheduled_at&&(!Number.isFinite(scheduled)||scheduled<=Date.now())){
    await say(api,uid,"L’heure programmée est passée. Reprogramme ce lot sans retransférer les contenus.",kb([[btn("Modifier la date","pub:resched:"+j.id)],[btn("Voir le lot","pub:job:"+j.id)]]));return true;
   }
   const res=await db("jobs",{id:"eq."+j.id,owner_id:"eq."+uid,state:"eq.queued",paused:"eq.true",cursor:"eq.0"},"PATCH",{paused:false,run_at:j.stats.scheduled_at||now(),stats:{...j.stats,phase:"publish"},updated_at:now()});
   if(res.length&&!j.stats.scheduled_at)background(kick(j.id));
   await say(api,uid,res.length?(j.stats.scheduled_at?"✅ Programmation confirmée.":"✅ Diffusion confirmée."):"État du lot modifié.");return true;
  }
  if(jobAction[1]==="pausejob"||jobAction[1]==="resumejob"){
   if(!["queued","running"].includes(j.state)||j.stats?.phase==="preflight_ready"){await say(api,uid,"Ce lot ne peut pas être suspendu ou repris de cette façon.");return true;}
   const pause=jobAction[1]==="pausejob";
   const res=await db("jobs",{id:"eq."+j.id,owner_id:"eq."+uid,state:"in.(queued,running)",paused:"eq."+(!pause)},"PATCH",{paused:pause});
   if(res.length&&!pause)background(kick(j.id));
   await say(api,uid,res.length?(pause?"Lot suspendu après l’étape déjà engagée.":"Lot repris."):"État déjà modifié.",kb([[btn("Retour au lot","pub:job:"+j.id)]]));return true;
  }
  if(jobAction[1]==="canceljob"){
   const cancelled=await db("jobs",{id:"eq."+j.id,owner_id:"eq."+uid,state:"eq.queued",cursor:"eq.0"},"PATCH",{state:"cancelled",updated_at:now()});
   await say(api,uid,cancelled.length?"Programmation annulée.":"Déjà démarrée : aucune annulation automatique.");return true;
  }
  if(jobAction[1]==="journal"){
   const page=Math.min(10000,Math.max(0,Number(jobAction[3])||0)),size=10;
   const rows=await db("events",{job_id:"eq."+j.id,owner_id:"eq."+uid,order:"id.desc",offset:page*size,limit:size+1});
   const all=await channels(),scopes:Record<string,string>={job:"Lot",receipt:"Reçu",expiry:"Échéance"};
   const actions:Record<string,string>={created:"création",updated:"mise à jour",removed:"réservation retirée"};
   const lines=rows.slice(0,size).map(x=>{
    const channel=all.find(c=>eq(c.chat_id,x.detail?.chat_id))?.title;
    const transition=x.current_state?stateLabel(x.current_state,x.detail?.paused===true):"Retiré";
    return new Date(x.occurred_at).toISOString().slice(0,19).replace("T"," ")+" · "+(scopes[x.scope]||"Opération")+" · "+(actions[x.event]||"changement")+" · "+transition+(channel?" · "+shorten(channel,30):"")+(Number.isInteger(x.detail?.cursor)?" · étape "+x.detail.cursor:"");
   });
   await say(api,uid,"📒 Journal — "+j.config.name+"\n"+(lines.join("\n")||"Aucun événement sur cette page."),kb([[...(page>0?[btn("◀","pub:journal:"+j.id+":"+(page-1))]:[]),...(rows.length>size?[btn("▶","pub:journal:"+j.id+":"+(page+1))]:[]),btn("Retour","pub:job:"+j.id)]]));return true;
  }
  if(jobAction[1]==="expiry"){
   const page=Math.max(0,Math.min(10000,Number(jobAction[3])||0)),size=8,all=await channels();
   const temporary=!!j.config.campaign_expiry_hours;
   const rows=temporary?await db("receipts",{job_id:"eq."+j.id,stage:"eq.confirmed","proof->>campaign_expiry_state":"not.is.null",order:"created_at.asc,chat_id.asc,item_key.asc",offset:page*size,limit:size+1}):await db("expiry",{job_id:"eq."+j.id,order:"due_at.asc,chat_id.asc,message_id.asc",offset:page*size,limit:size+1});
   const lines=rows.slice(0,size).map(x=>{
    const due=temporary?x.proof.campaign_expiry_due_at:x.due_at,st=temporary?x.proof.campaign_expiry_state:x.state;
    return (all.find(c=>eq(c.chat_id,x.chat_id))?.title||"Canal")+" · "+String(due||"").slice(0,16).replace("T"," ")+" UTC · "+stateLabel(st)+(temporary&&x.proof.campaign_expiry_note?" — "+shorten(x.proof.campaign_expiry_note,100):"");
   });
   const hold=temporary?!await campaignExpiryEnabled():true;
   await say(api,uid,"Échéances — page "+(page+1)+"\n"+(lines.join("\n")||"Aucune échéance sur cette page.")+"\n"+(hold?"Retraits automatiques suspendus.":"Retraits des seules copies publicitaires avec reçus vérifiés."),kb([[...(page>0?[btn("◀","pub:expiry:"+j.id+":"+(page-1))]:[]),...(rows.length>size?[btn("▶","pub:expiry:"+j.id+":"+(page+1))]:[]),btn("Retour","pub:job:"+j.id)]]));return true;
  }
  if(jobAction[1]==="retrychoose"){
   if(!["partial","review"].includes(j.state)||j.stats?.phase!=="publish"){await say(api,uid,"Aucune reprise par canal disponible.");return true;}
   const ts=tasks(j),ids=[...new Set<string>(((j.stats?.failed_tasks||[]) as number[]).map((i:number)=>String(ts[i]?.chat||"")).filter(Boolean))];
   const all=await channels(),pg=paginate(ids,Number(jobAction[3])||0,10);
   await say(api,uid,"Canaux avec tâches échouées — "+ids.length,kb([...pg.rows.map(id=>[btn(shorten(all.find(c=>eq(c.chat_id,id))?.title||"Destination",45),"pub:retrych:"+j.id+":"+id)]),[...(pg.page>0?[btn("◀","pub:retrychoose:"+j.id+":"+(pg.page-1))]:[]),...(pg.page+1<pg.pages?[btn("▶","pub:retrychoose:"+j.id+":"+(pg.page+1))]:[]),btn("Retour","pub:job:"+j.id)]]));return true;
  }
  if(jobAction[1]==="retryjob"||jobAction[1]==="retrych"){
   if(!["partial","review"].includes(j.state)){await say(api,uid,"Ce lot n'est pas relançable.");return true;}
   const uncertain=await db("receipts",{job_id:"eq."+j.id,stage:"neq.confirmed",limit:1});
   if(uncertain.length||(await db("receipts",{job_id:"eq."+j.id,"proof->>bundle_edit_inflight":"eq.true",limit:1})).length){await say(api,uid,"Envoi ou boutons incertains : réconciliation manuelle nécessaire, aucun doublon.");return true;}
   const stats={...j.stats};
   if(stats.phase==="preflight"||stats.phase==="preflight_ready"){stats.phase="preflight";stats.preflight_cursor=0;}
   if(jobAction[1]==="retrych"){
    const ts=tasks(j),chat=String(jobAction[3]||"");
    if(stats.phase!=="publish"||!(stats.failed_tasks||[]).some((i:number)=>eq(ts[i]?.chat,chat))){await say(api,uid,"Canal sans échec identifié.");return true;}
    stats.retry_chat=chat;
   }else delete stats.retry_chat;
   const retry=await db("jobs",{id:"eq."+j.id,owner_id:"eq."+uid,state:"eq."+j.state},"PATCH",{state:"queued",paused:false,cursor:0,stats,run_at:now(),updated_at:now()});
   if(retry.length)background(kick(j.id));await say(api,uid,retry.length?"Reprise des tâches non confirmées.":"État modifié.");return true;
  }
  const ex=await db("expiry",{job_id:"eq."+j.id,order:"due_at.asc",limit:100});
  const totals=Object.fromEntries(["pending","running","deleted","review","expired"].map(st=>[st,ex.filter(x=>x.state===st).length]));
  const confirmed=j.stats?.completed?.length||j.stats?.ok||0,failed=j.stats?.failed_tasks?.length||j.stats?.failed||0;
  let total=0;try{total=tasks(j).length;}catch{}
  const percent=total?Math.floor(100*confirmed/total):0;
  await say(api,uid,j.config.name+" · "+(j.stats?.phase==="preflight_ready"?"À confirmer":stateLabel(j.state,j.paused))+"\n"+(j.stats?.phase==="preflight"?"Prévol : "+(j.stats.preflight_cursor||0)+"/"+preflightTargets(j.config).length+"\n":"")+"Progression : "+"█".repeat(Math.min(10,Math.floor(percent/10)))+"░".repeat(Math.max(0,10-Math.floor(percent/10)))+" "+percent+" %\nÉtapes confirmées : "+confirmed+"/"+total+"\nÀ vérifier : "+failed+" · restantes : "+Math.max(0,total-confirmed-failed)+"\nÉchéances (100 premières) : "+Object.entries(totals).map(([k,v])=>stateLabel(k)+" "+v).join(" · ")+(j.stats?.notes?.length?"\n"+j.stats.notes.slice(-5).join("\n"):""),kb([
   ...(confirmationAvailable(j)?[[btn("Confirmer la diffusion","pub:confirmjob:"+j.id)]]:[]),
   ...(["queued","running"].includes(j.state)&&j.stats?.phase!=="preflight_ready"?[[btn(j.paused?"Reprendre ce lot":"Suspendre ce lot","pub:"+(j.paused?"resumejob:":"pausejob:")+j.id)]]:[]),
   ...(j.state==="queued"&&j.cursor===0?[[btn("Annuler le lot non démarré","pub:canceljob:"+j.id)]]:[]),
   ...(["review","partial"].includes(j.state)?[[btn("Relancer les échecs sûrs","pub:retryjob:"+j.id)],...(j.stats?.phase==="publish"?[[btn("Choisir un canal à relancer","pub:retrychoose:"+j.id+":0")]]:[])]:[]),
   ...(canRescheduleJob(j)?[[btn("🗓 Modifier la date","pub:resched:"+j.id)]]:[]),[btn("📊 Rapport par canal","pub:report:"+j.id+":0")],[btn("Voir les échéances","pub:expiry:"+j.id+":0"),btn("Journal","pub:journal:"+j.id+":0")],[btn("Modifier les copies publiques","pub:mutedit:"+j.id),btn("Retirer les copies publiques","pub:mutremove:"+j.id)],[btn("Dupliquer le contenu","pub:clonejob:"+j.id)],[btn("Actualiser","pub:job:"+j.id),btn("Retour","pub:history")]]));return true;
 }
 const top=String(raw).match(/^pub:(list|send|campsend|edit|duplicate|remove|delete):([a-f0-9-]{36})$/);
 if(top){
  const l=await listBy(uid,top[2]);if(!l){await say(api,uid,"Liste introuvable.");return true;}
  if(top[1]==="list"){await listMenu(api,uid,l);return true;}
  if(["remove","delete"].includes(top[1])&&l.protected){await say(api,uid,"Liste protégée. Déverrouille-la explicitement avant toute suppression.");return true;}
  if(top[1]==="remove"){await say(api,uid,"Supprimer la liste "+l.name+" ? Les publications existantes restent intactes.",kb([[btn("Confirmer","pub:delete:"+l.id),btn("Annuler","pub:list:"+l.id)]]));return true;}
  if(top[1]==="delete"){const rows=await db("lists",{id:"eq."+l.id,owner_id:"eq."+uid,protected:"eq.false",active:"eq.true"},"PATCH",{active:false,updated_at:now()});if(rows.length!==1)throw new Review("Liste protégée ou modifiée.");await showLists(api,uid);return true;}
  if(["edit","duplicate"].includes(top[1])&&s&&s.state!=="idle"){await say(api,uid,"Un brouillon est actif. Termine-le ou annule-le.");return true;}
  if(top[1]==="send"||top[1]==="campsend"){if(top[1]==="campsend"&&l.mode!=="simple")throw new Review("Choisis une liste simple pour la campagne.");if(s&&s.state!=="idle"){await say(api,uid,"Un brouillon existe. Annule-le explicitement avant un nouveau lot.",kb([[btn("Annuler le brouillon","pub:cancel")]]));return true;}s=await begin(uid,"collect",{list:l,items:[],...(top[1]==="campsend"?{campaign_intent:true}:{})});try{await db("settings",{on_conflict:"key"},"POST",{key:"last_publication_list:"+uid,value:l.id},"resolution=merge-duplicates,return=minimal");}catch{console.warn("cinex_last_list_not_saved");}await say(api,uid,"Envoie les contenus pour "+l.name+". "+(l.mode==="smart"?"Affiche puis vidéo(s), répète pour chaque œuvre.":"Texte, photo, vidéo ou document. /bouton Nom | https://adresse pour ajouter un bouton au dernier message.")+"\nTermine lorsque tout est envoyé.",kb([[btn("✅ Prévisualiser / terminer",action(s,"finish"))],[btn("Sauver le brouillon",action(s,"savedraft")),btn("❌ Annuler","pub:cancel")]]));return true;}
  if(l.category_rule&&top[1]==="edit")throw new Review("Fige la liste dynamique avant de modifier ses destinataires.");
  const p={...l};delete p.owner_id;delete p.updated_at;delete p.active;delete p.category_rule;
  if(top[1]==="duplicate"){delete p.id;p.favorite=false;p.protected=false;p.name=shorten(l.name,52)+" copie";}s=await begin(uid,"edit",p);await editPanel(api,s);return true;
 }
 if(!s){if(!relevant)return false;await say(api,uid,"Ouvre /listes pour commencer.");return true;}
 if(["signatures","archive_signatures"].includes(s.state)&&!relevant&&m.text){
  if(cmd==="/annuler"){if(s.state==="signatures"){s=await change(s,"edit",s.payload);await editPanel(api,s);}else{await change(s,"idle",{},true);await say(api,uid,"Configuration conservée.");}return true;}
  const lines=txt==="-"?[]:m.text.split("\n").map((x:string)=>x.trim()).filter(Boolean);
  if(lines.length>30||lines.some((x:string)=>x.length>200)){await say(api,uid,"Maximum 30 signatures de 200 caractères chacune.");return true;}
  const signatures=normalizeSignatures(lines);
  if(s.state==="archive_signatures"){await setSetting("archive_signatures",JSON.stringify(signatures));await change(s,"idle",{},true);await say(api,uid,"✅ Signatures d’archivage enregistrées : "+signatures.length);return true;}
  s=await change(s,"edit",{...s.payload,cleanup_signatures:signatures});await editPanel(api,s);return true;
 }
 if(s.state==="expected_count"&&!relevant&&m.text){
  if(cmd==="/annuler"){s=await change(s,"preview",s.payload);await preview(api,s);return true;}
  const expected=Number(txt);
  if(!/^\d{1,3}$/.test(txt)||!Number.isInteger(expected)||expected<0||expected>120){await say(api,uid,"Envoie un nombre de 1 à 120, ou 0 pour retirer l’indication.");return true;}
  const g=smartGroups(s.payload.items,bundleDraft(s.payload.list)).find(x=>String(x.poster.id)===s.payload.expected_id);
  if(!g)throw new Review("Affiche introuvable.");
  const labels=g.videos.map((v:R)=>String(v.verified_label)),parts=labels.map((l:string)=>l.match(/^(S\d+E|Partie )(\d+)$/));
  if(expected&&(!parts.length||parts.some((x:RegExpMatchArray|null)=>!x||x[1]!==parts[0]?.[1]||Number(x[2])>expected)))throw new Review("Nombre incompatible avec les épisodes ou parties reconnus. Vérifie les numéros.");
  const items=s.payload.items.map((i:R)=>String(i.id)===s.payload.expected_id?{...i,expected_count:expected||null}:i);
  s=await change(s,"preview",{...s.payload,items,mass_confirmed:false});await preview(api,s);return true;
 }
 if(s.state==="manual_labels"&&!relevant&&m.text){
  if(cmd==="/annuler"){s=await change(s,"preview",s.payload,true);await preview(api,s);return true;}
  const items=assignDraftLabels(s.payload.items,s.payload.manual_id,txt);
  const payload={...s.payload,items,mass_confirmed:false};delete payload.manual_id;
  s=await change(s,"preview",payload,true);await preview(api,s);return true;
 }
 if(s.state==="edit_text"&&!relevant&&m.text){if(cmd==="/annuler"){s=await change(s,"preview",s.payload);await preview(api,s);return true;}const items=s.payload.items.map((i:R)=>String(i.id)===s.payload.edit_id?{...i,raw:m.text,entities:m.entities||[]}:i);s=await change(s,"collect",{...s.payload,items,mass_confirmed:false});await say(api,uid,"Texte modifié.",kb([[btn("Prévisualiser",action(s,"finish"))]]));return true;}
 if(s.state==="name"&&!relevant&&m.text&&!cmd.startsWith("/")){
  const name=txt.trim();if(!name||name.length>60)throw new Review("Nom de 1 à 60 caractères.");if((await lists(uid)).some(l=>l.id!==s.payload.id&&String(l.name).toLowerCase()===name.toLowerCase()))throw new Review("Ce nom est déjà utilisé.");
  s=await change(s,"edit",{...s.payload,name});await editPanel(api,s);return true;
 }
 if(s.state==="list_search"&&!relevant&&m.text&&!cmd.startsWith("/")){s=await change(s,"idle",{list_query:txt.slice(0,80)});await showLists(api,uid,0,s.payload.list_query);return true;}
 if(s.state==="channel_search"&&!relevant&&m.text&&!cmd.startsWith("/")){s=await change(s,"edit",{...s.payload,search:txt.slice(0,80)});await selectChannels(api,s,0);return true;}
 if(s.state==="channel_profile"&&!relevant&&m.text){
  if(cmd==="/annuler"){await change(s,"idle",{},true);await say(api,uid,"Profil conservé.");return true;}
  const profile=parseChannelProfile(m.text),chat=String(s.payload.chat_id);
  if(!profile)throw new Review("Format invalide. Exemple : style=oui silence=liste suivi d’un pied de description facultatif.");
  if(!(await channels()).some(c=>eq(c.chat_id,chat)&&c.role==="distribution"))throw new Review("Canal non autorisé.");
  const r=await db("settings",{on_conflict:"key"},"POST",{key:PROFILE_PREFIX+chat,value:JSON.stringify({owner_id:uid,chat_id:chat,profile})},"resolution=merge-duplicates,return=representation");
  if(r.length!==1)throw new Review("Profil non enregistré.");
  await change(s,"idle",{},true);await say(api,uid,"✅ Profil enregistré pour les futures publications.",kb([[btn("Retour au canal","pub:channelinfo:"+chat)]]));return true;
 }
 if(s.state==="mutation_text"&&!relevant&&m.text){
  if(cmd==="/annuler"){await change(s,"idle",{},true);await say(api,uid,"Modification annulée.");return true;}
  const p=s.payload,max=p.media_kind==="text"?4096:1024;
  if(!txt||String(m.text).length>max)throw new Review("Texte vide ou trop long (maximum "+max+").");
  s=await change(s,"mutation_review",{...p,raw:m.text,entities:m.entities||[]},true);
  await say(api,uid,"Appliquer ce texte à "+p.entries.length+" copies confirmées ? Les boutons et fichiers restent inchangés.",kb([[btn("Confirmer la modification",action(s,"mutok")),btn("Annuler","pub:cancel")]]));return true;
 }
 if(!cb&&!relevant&&m.text&&await campaignEngine.textInput(api,uid,s,txt))return true;
 if(s.state==="reschedule"&&!relevant&&m.text){
  if(cmd==="/annuler"){await change(s,"idle",{},true);await say(api,uid,"Programmation conservée.",kb([[btn("Retour","pub:job:"+s.payload.job_id)]]));return true;}
  const j=(await db("jobs",{id:"eq."+s.payload.job_id,owner_id:"eq."+uid,limit:1}))[0];
  const patch=j?reschedulePatch(j,txt):null;
  if(!patch){await say(api,uid,"Date invalide ou lot déjà démarré. /annuler pour quitter.");return true;}
  if((await db("receipts",{job_id:"eq."+j.id,limit:1})).length)throw new Review("Des envois existent : aucun déplacement.");
  const rows=await db("jobs",{id:"eq."+j.id,owner_id:"eq."+uid,state:"eq."+j.state,cursor:"eq.0",run_at:"eq."+j.run_at,updated_at:"eq."+j.updated_at},"PATCH",{...patch,updated_at:now()});
  if(rows.length&&patch.stats.phase==="preflight")background(kick(j.id));
  await change(s,"idle",{},true);await say(api,uid,rows.length?"✅ Nouvelle date : "+patch.stats.scheduled_at:"Le lot a changé, aucune modification.",kb([[btn("Retour","pub:job:"+j.id)]]));return true;
 }
 if(s.state==="schedule"&&!relevant&&m.text&&!cmd.startsWith("/")){
  const at=parseFutureUtc(txt);
  if(!at){await say(api,uid,"Date UTC invalide. Format : AAAA-MM-JJ HH:MM (dans les 30 prochains jours).");return true;}
  s=await change(s,"preview",{...s.payload,run_at:at});await say(api,uid,"Programmé pour "+at,kb([[btn(bundleDraft(s.payload.list)||s.payload.list.mode==="simple"?"✅ Programmer (droits confirmés)":"✅ Vérifier la programmation",action(s,bundleDraft(s.payload.list)||s.payload.list.mode==="simple"?"quickconfirm":"confirm"))],[btn("Annuler","pub:cancel")]]));return true;
 }
 const a=String(raw).match(/^pub:([a-f0-9]{8}):([a-z]+)(?::(.*))?$/);
 if(a&&a[1]!==nonce(s)){await say(api,uid,"Ce menu a expiré. Ouvre /listes.");return true;}
 if(a){
  const op=a[2],v=a[3]||"",p=s.payload;
  if(s.state==="smart_collect"&&op==="cfdone"){
   if(!p.items?.length)throw new Review("Aucun contenu reçu.");
   s=await change(s,"smart_choose",p,true);await contentListMenu(api,s);return true;
  }
  if(s.state==="smart_choose"&&op==="cfpage"){await contentListMenu(api,s,Number(v)||0);return true;}
  if(s.state==="smart_choose"&&op==="cfback"){s=await change(s,"smart_collect",p,true);await say(api,uid,"Ajoute les contenus.",kb([[btn("Choisir la destination",action(s,"cfdone"))]]));return true;}
  if(s.state==="smart_choose"&&op==="cfnew"){
   const category=inferContentCategory(p.items||[]),cinema=p.items.some((i:R)=>i.kind==="poster")&&p.items.some((i:R)=>i.kind==="video"||i.kind==="document");
   const mode=cinema?"smart":"simple";
   s=await change(s,"edit",{name:category?themeNames[category]:"",mode,targets:[],archive_chat:null,hours:null,clean:cinema,style:cinema,silent:false,content_first_items:p.items,quick_create:true},true);
   await editPanel(api,s);return true;
  }
  if(s.state==="smart_choose"&&op==="cfselect"){
   const all=await channels(),list=await listBy(uid,v);
   if(!list||!suggestedContentLists([list],all,await channelHealthRows(),inferContentCategory(p.items),uid).length)throw new Review("Liste devenue indisponible.");
   const config=list.mode==="smart"?filmPublicationConfig(list,all,uid):list;
   assertContent(p.items,config);preflightTargets(config);
   s=await change(s,"preview",{list:config,items:p.items},true);await preview(api,s);return true;
  }
  if(s.state==="category_review"&&op==="catcreate"&&["fixed","dynamic"].includes(v)){
   const targets=categoryTargets(await channels(),p.category,await channelHealthRows());
   if(!targets.length||targets.length>100||JSON.stringify(targets)!==JSON.stringify(p.targets))throw new Review("La catégorie a changé ; ouvre de nouveau le menu.");
   const data={id:s.nonce,owner_id:uid,name:p.name,mode:"simple",targets,archive_chat:null,hours:null,clean:false,style:false,silent:false,favorite:false,protected:false,updated_at:now()};
   const written=await db("lists",{on_conflict:"id"},"POST",data,"resolution=ignore-duplicates,return=representation"),l=written[0]||await listBy(uid,s.nonce);
   if(!l||!eq(l.owner_id,uid)||l.mode!=="simple"||l.name!==p.name||JSON.stringify(l.targets.map(String).sort())!==JSON.stringify(targets))throw new Review("Création non confirmée.");
   if(v==="dynamic"){
    const r=await db("settings",{on_conflict:"key"},"POST",{key:CATEGORY_RULE+uid+":"+l.id,value:p.category},"resolution=merge-duplicates,return=representation");
    if(r.length!==1)throw new Review("Liste créée, règle dynamique non confirmée. Réessaie.");
   }
   await change(s,"idle",{},true);await say(api,uid,"✅ Liste "+(v==="dynamic"?"dynamique":"fixe")+" créée.");await listMenu(api,uid,(await listBy(uid,l.id))!);return true;
  }
  if(s.state==="mutation_choose"&&op==="mutpage"){
   const pg=paginate<string>(p.keys.map(String),Number(v)||0,10);
   await say(api,uid,"Choisis le contenu à modifier.",kb([...pg.rows.map((key:string,i:number)=>[btn("Contenu "+key,action(s,"mutselect",String(pg.page*10+i)))]),[...(pg.page>0?[btn("◀",action(s,"mutpage",String(pg.page-1)))]:[]),...(pg.page+1<pg.pages?[btn("▶",action(s,"mutpage",String(pg.page+1)))]:[])],[btn("Annuler","pub:cancel")]]));return true;
  }
  if(s.state==="mutation_choose"&&op==="mutselect"){
   const key=p.keys[Number(v)],j=await mutationJob(uid,p.job_id);if(!key||!j)throw new Review("Contenu indisponible.");
   const rs=mutationCandidates(j,await mutationReceipts(j),await channels(),"edit",key);
   if(!rs.length||rs.length>100)throw new Review("Aucune copie éligible ou lot trop volumineux.");
   const entries=rs.map(r=>({chat_id:String(r.chat_id),message_id:r.message_id,item_key:r.item_key}));
   await change(s,"mutation_text",{...p,item_key:key,entries,media_kind:rs[0].proof.public_copy.kind},true);
   await say(api,uid,"Envoie le nouveau texte pour "+entries.length+" copies. /annuler pour conserver.");return true;
  }
  if(s.state==="mutation_review"&&op==="mutok"){await mutationQueue(api,uid,s);return true;}
  if(await campaignEngine.destinationAction(api,uid,s,op,v))return true;
  if(s.state==="multi_lists"&&["mlt","mlp","mld"].includes(op)){
   if(op==="mlp"){await multiListMenu(api,s,Number(v)||0);return true;}
   const ls=await lists(uid),selected=(p.selected_lists||[]).map(String);
   if(op==="mlt"){
    const [id,page]=v.split(","),l=ls.find(x=>x.id===id);
    if(!l||p.campaign_intent&&l.mode!=="simple")throw new Review("Liste non autorisée.");
    const next=selected.includes(id)?selected.filter((x:string)=>x!==id):[...selected,id];
    if(next.length>20)throw new Review("Maximum 20 listes.");
    if(next.length){const chosen=next.map((x:string)=>ls.find(l=>l.id===x));if(chosen.some((x:R|undefined)=>!x))throw new Review("Liste retirée.");combinePublicationLists(chosen,await channels(),uid);}
    s=await change(s,"multi_lists",{...p,selected_lists:next});await multiListMenu(api,s,Number(page)||0);return true;
   }
   const chosen=selected.map((id:string)=>ls.find(l=>l.id===id));
   if(chosen.some((x:R|undefined)=>!x))throw new Review("Liste indisponible.");
   const config=combinePublicationLists(chosen,await channels(),uid);
   if(p.campaign_intent&&config.mode!=="simple")throw new Review("Campagne : listes simples uniquement.");
   s=await change(s,"collect",{list:config,items:[],campaign_intent:!!p.campaign_intent},true);
   await say(api,uid,"✅ "+chosen.length+" listes · "+config.targets.length+" canaux uniques.\nEnvoie les contenus, puis termine.",kb([[btn("✅ Terminer",action(s,"finish"))],[btn("Annuler","pub:cancel")]]));return true;
  }
  if(op==="savedraft"&&(["collect","preview","schedule","draft_targets","smart_collect","smart_choose","mass_review"].includes(s.state)||["edit","name","channel_search","signatures"].includes(s.state)&&p.content_first_items?.length)){
   if(!(p.items||p.content_first_items||[]).length)throw new Review("Ajoute au moins un contenu.");
   await workspaceRpc("cinex_save_draft_v16",{p_owner:uid,p_nonce:s.nonce,p_revision:s.revision});await say(api,uid,"✅ Brouillon sauvegardé. Tu peux en commencer un autre.");await showDrafts(api,uid);return true;
  }
  if(op==="draftsuggest"&&s.state==="preview"){
   if(inferContentCategory(p.items||[])!==v)throw new Review("Suggestion devenue invalide.");
   const all=await channels(),targets=suggestedDraftTargets(p.list,all,await channelHealthRows(),v);
   if(!targets.length)throw new Review("Aucune destination admissible.");
   const list={...p.list,targets};
   if(list.film_entry&&!filmConfigAllowed(list,await listBy(uid,list.id),all,uid))throw new Review("Profil cinéma incompatible avec cette catégorie.");
   if(list.source_list_ids&&!snapshotTargetsAllowed(list,await selectedSourceLists(uid,list),all,uid))throw new Review("Sélection hors des listes autorisées.");
   preflightTargets(list);
   s=await change(s,"preview",{...p,list,mass_confirmed:false},true);await preview(api,s);return true;
  }
  if(op==="draftdest"&&s.state==="preview"){s=await change(s,"draft_targets",{...p,target_edit:[...p.list.targets]},true);await draftTargets(api,s);return true;}
  if(s.state==="draft_targets"){
   if(op==="draftpage"){await draftTargets(api,s,Number(v)||0);return true;}
   if(op==="drafttoggle"){const [chat,page]=v.split(",");s=await change(s,"draft_targets",{...p,target_edit:changeTargets(p.target_edit,chat,await draftDestinationInventory(s))});await draftTargets(api,s,Number(page)||0);return true;}
   if(op==="draftdestok"||op==="draftdestcancel"){
    if(p.film_start&&op==="draftdestcancel"){
     await change(s,"idle",{},true);await say(api,uid,"Relais annulé. Aucun envoi.");return true;
    }
    const targets=op==="draftdestok"?p.target_edit:p.list.targets;
    if(!targets?.length)throw new Review("Sélectionne au moins un canal.");
    const permitted=new Set((await draftDestinationInventory(s)).map(c=>String(c.chat_id)));if(targets.some((id:unknown)=>!permitted.has(String(id))))throw new Review("Destinations devenues indisponibles ; corrige la sélection.");
    const list={...p.list,targets};if(list.film_entry&&!filmConfigAllowed(list,await listBy(uid,list.id),await channels(),uid))throw new Review("Destinations hors du profil cinéma.");if(list.source_list_ids&&!snapshotTargetsAllowed(list,await selectedSourceLists(uid,list),await channels(),uid))throw new Review("Destination hors des listes sélectionnées.");preflightTargets(list);const next:R={...p,list,mass_confirmed:false};
    if(list.film_relay&&!validFilmRelay(list,await channels(),uid))throw new Review("Vérifie la sélection des canaux.");
    if(p.film_start&&list.film_relay){
     s=await change(s,"collect",{list,items:[]},true);
     await promptFilm(api,s);return true;
    }
    if(op==="draftdestok"&&!list.film_relay&&!list.film_entry&&!list.source_list_ids&&!list.category_rule){
     const base=await listBy(uid,list.id);if(!base)throw new Review("Liste indisponible.");
     next.explicit_extra_targets=targets.map(String).filter((id:string)=>!base.targets.some((x:unknown)=>eq(x,id)));
    }
    delete next.target_edit;
    s=await change(s,"preview",next,true);await preview(api,s);return true;
   }
  }
  if(op==="discard"&&s.state!=="idle"){await change(s,"idle",{},true);await say(api,uid,"Brouillon abandonné.");await showLists(api,uid);return true;}
  if(op==="fastdone"&&s.state==="collect"&&bundleDraft(p.list)){
   if(p.list.film_relay){s=await change(s,"preview",p,true);await preview(api,s);return true;}
   try{assertContent(p.items||[],p.list);}catch{ s=await change(s,"preview",p);await preview(api,s);return true; }
   return queueDraft(api,uid,s,true);
  }
  if(op==="finish"&&s.state==="collect"){if(p.campaign_intent){await campaignEngine.start(api,s);return true;}s=await change(s,"preview",p);await preview(api,s);return true;}
  if(op==="makepermanent"&&s.state==="preview"&&p.list.mode==="smart"&&p.list.hours&&!p.list.source_list_ids){
   const config={...p.list,hours:null};assertContent(p.items,config);preflightTargets(config);
   s=await change(s,"preview",{...p,list:config,mass_confirmed:false},true);await preview(api,s);return true;
  }
  if(op==="campaignstart"&&["preview","campaign_review"].includes(s.state)){await campaignEngine.start(api,s);return true;}
  if(op==="campaignok"&&s.state==="campaign_review"){await campaignEngine.confirm(api,uid,s);return true;}
  if(op==="resume"&&s.state==="preview"){s=await change(s,"collect",p);await say(api,uid,"Tu peux ajouter du contenu.",kb([...(bundleDraft(p.list)&&!p.list.film_relay?[[btn("✅ Terminer et publier (droits confirmés)",action(s,"fastdone"))]]:[]),[btn("Prévisualiser",action(s,"finish"))],[btn("Sauver le brouillon",action(s,"savedraft")),btn("Annuler","pub:cancel")]]));return true;}
  if(["draftclean","draftstyle"].includes(op)&&s.state==="preview"){const k=op==="draftclean"?"clean":"style";s=await change(s,"preview",{...p,list:{...p.list,[k]:!p.list[k]},mass_confirmed:false});await preview(api,s);return true;}
  if(op==="inspect"&&s.state==="preview"&&p.relay_card_id){const item=p.items[0];if(!validRelayItem(item,p.list))throw new Review("Fiche de relais invalide.");await sendItem(api,uid,item,p.list,simpleMarkup(item,p.list));await preview(api,s);return true;}
   if(op==="inspect"&&s.state==="preview"){const ix=Math.max(0,Math.min(p.items.length-1,Number(v)||0)),item=p.items[ix];await say(api,uid,"Contenu "+(ix+1)+"/"+p.items.length,kb([[btn("◀",action(s,"inspect",String(Math.max(0,ix-1)))),btn("▶",action(s,"inspect",String(Math.min(p.items.length-1,ix+1))))],[btn("Retirer ce contenu",action(s,"removeitem",String(item.id))),btn("Modifier son texte",action(s,"edittext",String(item.id)))],...(p.list.mode==="smart"&&item.kind==="poster"?[[btn("Nombre attendu d’épisodes/parties",action(s,"expected",String(item.id)))],[btn("Associer manuellement",action(s,"manualgroup",String(item.id)))]]:[]),[btn("Retour à l’aperçu",action(s,"preview"))]]));await sendItem(api,uid,item,p.list,item.custom_buttons?.length?kb(item.custom_buttons.map((b:R)=>[b])):undefined);return true;}
  if(op==="manualgroups"&&s.state==="preview"&&p.list.mode==="smart"){
   let gs:R[];try{gs=group(p.items,true);}catch(e){await say(api,uid,e instanceof Review?e.message:"Ordre des contenus invalide.",kb([[btn("Retour",action(s,"preview"))]]));return true;}
   const pg=paginate(gs,Number(v)||0,10);
   await say(api,uid,"Choisis l’affiche dont tu as vérifié toutes les vidéos.",kb([...pg.rows.map(g=>[btn(shorten(g.poster.raw||"Affiche",45)+" · "+g.videos.length+" vidéo(s)",action(s,"manualgroup",String(g.poster.id)))]),[...(pg.page>0?[btn("◀",action(s,"manualgroups",String(pg.page-1)))]:[]),...(pg.page+1<pg.pages?[btn("▶",action(s,"manualgroups",String(pg.page+1)))]:[]),btn("Retour",action(s,"preview"))]]));return true;
  }
  if(op==="manualgroup"&&s.state==="preview"&&p.list.mode==="smart"){
   const g=group(p.items,true).find(x=>String(x.poster.id)===v);if(!g||!g.videos.length)throw new Review("Ajoute les vidéos de cette affiche.");
   const lines=g.videos.map((x:R,i:number)=>(i+1)+". "+shorten(x.raw?.split("\n")[0]||x.name||"Sans titre",70));
   s=await change(s,"manual_labels",{...p,manual_id:v},true);
   await say(api,uid,"Affiche : "+shorten(g.poster.raw||"Sans titre",100)+"\n"+lines.join("\n")+"\nAprès vérification, envoie un libellé par vidéo dans cet ordre : Film, ou Partie 1, Partie 2, ou S01E01, S01E02. /annuler pour revenir.",kb([[btn("Retour",action(s,"manualback"))]]));return true;
  }
  if(op==="manualback"&&s.state==="manual_labels"){s=await change(s,"preview",p,true);await preview(api,s);return true;}
  if(op==="preview"&&s.state==="preview"){await preview(api,s);return true;}
  if(op==="removeitem"&&s.state==="preview"){const items=p.items.filter((i:R)=>String(i.id)!==v);s=await change(s,"collect",{...p,items,mass_confirmed:false});await say(api,uid,"Contenu retiré du brouillon.",kb([[btn("Prévisualiser",action(s,"finish"))]]));return true;}
  if(op==="expected"&&s.state==="preview"){if(p.list.mode!=="smart"||!p.items.some((i:R)=>i.kind==="poster"&&String(i.id)===v))throw new Review("Affiche introuvable.");await change(s,"expected_count",{...p,expected_id:v});await say(api,uid,"Combien d’épisodes ou parties sont attendus au total ? 0 = non renseigné.",kb([[btn("Retour",action(s,"backpreview"))]]));return true;}
  if(op==="backpreview"&&s.state==="expected_count"){s=await change(s,"preview",p);await preview(api,s);return true;}
  if(op==="edittext"&&s.state==="preview"){if(!p.items.some((i:R)=>String(i.id)===v))throw new Review("Contenu introuvable.");await change(s,"edit_text",{...p,edit_id:v});await say(api,uid,"Envoie le nouveau texte (ou /annuler pour revenir).");return true;}
  if(op==="schedule"&&s.state==="preview"){
   s=await change(s,"schedule",p,true);await showSchedule(api,s);return true;
  }
  if(op==="scheduleat"&&s.state==="schedule"){
   const at=parseFutureUtc(v.slice(0,16).replace("T"," "));
   if(!at||at!==v)throw new Review("Créneau dépassé ou invalide. Reviens à la programmation.");
   s=await change(s,"preview",{...p,run_at:at},true);
   await say(api,uid,"Programmé pour "+at,kb([[btn(bundleDraft(s.payload.list)||s.payload.list.mode==="simple"?"✅ Programmer (droits confirmés)":"✅ Vérifier la programmation",action(s,bundleDraft(s.payload.list)||s.payload.list.mode==="simple"?"quickconfirm":"confirm"))],[btn("Retour à l’aperçu",action(s,"preview"))],[btn("Annuler","pub:cancel")]]));return true;
  }
  if(op==="scheduleclear"&&s.state==="schedule"){
   s=await change(s,"preview",{...p,run_at:null},true);await preview(api,s);return true;
  }
  if(op==="massok"&&s.state==="mass_review")return queueDraft(api,uid,s,p.mass_auto===true,true);
  if(op==="massback"&&s.state==="mass_review"){s=await change(s,"preview",{...p,mass_auto:undefined,mass_confirmed:false},true);await preview(api,s);return true;}
  if(["confirm","quickconfirm"].includes(op)&&s.state==="preview")return queueDraft(api,uid,s,op==="quickconfirm"&&(bundleDraft(p.list)||p.list.mode==="simple"));
  if(!["edit","name"].includes(s.state)){await say(api,uid,"Action indisponible.");return true;}
  if(op==="signatures"){await change(s,"signatures",p);await say(api,uid,"Signatures actuelles : "+(normalizeSignatures(p.cleanup_signatures).join("\n")||"aucune")+"\nEnvoie une signature exacte par ligne ; - pour vider ; /annuler pour conserver. Les crédits restent protégés.");return true;}
  if(op==="name"){await change(s,"name",p);await say(api,uid,"Envoie le nouveau nom.");return true;}
  if(op==="type"){await say(api,uid,"Choisis le type de liste",kb([[btn("Simple",action(s,"mode","simple"))],[btn("Intelligente",action(s,"mode","smart"))]]));return true;}
  if(op==="mode"&&["simple","smart"].includes(v)){if(p.campaign_create&&v!=="simple")throw new Review("Les campagnes utilisent une liste simple.");s=await change(s,"edit",{...p,mode:v,clean:v==="smart",style:v==="smart",archive_chat:v==="simple"?null:p.archive_chat,hours:v==="smart"?(p.mode==="smart"?p.hours||null:null):null});await editPanel(api,s);return true;}
  if(op==="autoname"){
   const name=suggestedListName(p.targets,await channels(),await lists(uid));s=await change(s,"edit",{...p,name});await editPanel(api,s);return true;
  }
  if(op==="bulkadd"||op==="bulkremove"){
   const all=await channels(),matched=matchingDistributionChannels(all,p).map(c=>String(c.chat_id));
   const targets=op==="bulkadd"?mergeDistributionTargets(p.targets||[],matched,all):(p.targets||[]).map(String).filter((id:string)=>!matched.includes(id));
   s=await change(s,"edit",{...p,targets});await selectChannels(api,s,Number(v)||0);return true;
  }
  if(op==="mergelist"){
   const ls=sortFavorites(await lists(uid)).filter(l=>l.id!==p.id),pg=paginate(ls,Number(v)||0,10);
   await say(api,uid,"Importer les canaux d’une liste sans modifier ses réglages.",kb([...pg.rows.map(l=>[btn(shorten(l.name,40)+" · "+l.targets.length,action(s,"mergefrom",l.id))]),[...(pg.page>0?[btn("◀",action(s,"mergelist",String(pg.page-1)))]:[]),...(pg.page+1<pg.pages?[btn("▶",action(s,"mergelist",String(pg.page+1)))]:[]),btn("Retour",action(s,"back"))]]));return true;
  }
  if(op==="mergefrom"){
   const l=await listBy(uid,v);if(!l)throw new Review("Liste indisponible.");
   const targets=mergeDistributionTargets(p.targets||[],l.targets,await channels());
   s=await change(s,"edit",{...p,targets});await editPanel(api,s);return true;
  }
  if(op==="channels"){await selectChannels(api,s,Number(v)||0);return true;}
  if(op==="search"){await change(s,"channel_search",p);await say(api,uid,"Envoie une partie du nom du canal.");return true;}
  if(op==="clearsearch"){s=await change(s,"edit",{...p,search:"",channel_theme:null,channel_visibility:null});await selectChannels(api,s,0);return true;}
  if(op==="theme"){await say(api,uid,"Filtrer par thème (classification indicative)",kb([...[["films","Films"],["series","Séries"],["anime","Animés"],["sport","Sport"],["crypto","Crypto"],["autre","Autres"]].map(([k,l])=>[btn(l,action(s,"settheme",k))]),[btn("Tous",action(s,"settheme","all")),btn("Retour",action(s,"channels","0"))]]));return true;}
  if(op==="settheme"&&["all","films","series","anime","sport","crypto","autre"].includes(v)){s=await change(s,"edit",{...p,channel_theme:v==="all"?null:v});await selectChannels(api,s,0);return true;}
  if(op==="visibility"){await say(api,uid,"Filtrer les canaux",kb([[btn("Publics",action(s,"setvis","public")),btn("Privés",action(s,"setvis","private"))],[btn("Tous",action(s,"setvis","all")),btn("Retour",action(s,"channels","0"))]]));return true;}
  if(op==="setvis"&&["all","public","private"].includes(v)){s=await change(s,"edit",{...p,channel_visibility:v==="all"?null:v});await selectChannels(api,s,0);return true;}
  if(op==="toggle"){
   const [chat,page]=v.split(",");if(!(await channels()).some(c=>eq(c.chat_id,chat)&&c.role==="distribution"))throw new Review("Canal non autorisé.");
   const ids=new Set((p.targets||[]).map(String));ids.has(chat)?ids.delete(chat):ids.add(chat);
   if(ids.size>100)throw new Review("Maximum 100 canaux.");s=await change(s,"edit",{...p,targets:[...ids]});await selectChannels(api,s,Number(page)||0);return true;
  }
  if(op==="none"){s=await change(s,"edit",{...p,targets:[]});await selectChannels(api,s,0);return true;}
  if(op==="archive"){const cs=(await channels()).filter(c=>c.role==="archive");await say(api,uid,"Vidéothèque permanente",kb(cs.map(c=>[btn(c.title,action(s,"dest",String(c.chat_id)))])));return true;}
  if(op==="dest"){if(!(await channels()).some(c=>eq(c.chat_id,v)&&c.role==="archive"))throw new Review("Vidéothèque non autorisée.");s=await change(s,"edit",{...p,archive_chat:v});await editPanel(api,s);return true;}
  if(op==="hours"){await say(api,uid,"Durée de disponibilité (48 h maximum Bot API)",kb([[btn("6 h",action(s,"duration","6")),btn("12 h",action(s,"duration","12"))],[btn("24 h",action(s,"duration","24")),btn("36 h",action(s,"duration","36"))],[btn("47 h",action(s,"duration","47")),btn("Permanente",action(s,"duration","0"))]]));return true;}
  if(op==="duration"&&["0","6","12","24","36","47"].includes(v)){s=await change(s,"edit",{...p,hours:Number(v)||null});await editPanel(api,s);return true;}
  if(["clean","style","silent"].includes(op)){s=await change(s,"edit",{...p,[op]:!p[op]});await editPanel(api,s);return true;}
  if(op==="back"){if(p.quick_create&&!p.name&&p.targets?.length){s=await change(s,"edit",{...p,name:suggestedListName(p.targets,await channels(),await lists(uid))});}await editPanel(api,s);return true;}
  if(op==="save"){
   if(!p.name||!p.targets?.length||p.mode==="smart"&&!p.archive_chat)throw new Review("Nom, canaux et vidéothèque requis.");
   const all=await channels();if(!p.targets.every((id:any)=>all.some(c=>eq(c.chat_id,id)&&c.role==="distribution")))throw new Review("Canal invalide.");
   if(p.mode==="smart"&&!all.some(c=>eq(c.chat_id,p.archive_chat)&&c.role==="archive"))throw new Review("Vidéothèque invalide.");
   const data={owner_id:uid,name:p.name,mode:p.mode,targets:p.targets,archive_chat:p.mode==="smart"?p.archive_chat:null,hours:p.mode==="smart"?p.hours:null,clean:!!p.clean,style:!!p.style,silent:!!p.silent,cleanup_signatures:normalizeSignatures(p.cleanup_signatures),...(!p.id?{favorite:false,protected:false}:{}),updated_at:now()};
   if(p.content_first_items){
    if(p.id||!Array.isArray(p.content_first_items)||!p.content_first_items.length)throw new Review("Brouillon de contenu invalide.");
    if(p.mode==="smart"&&p.hours)throw new Review("Ce parcours utilise une vidéothèque permanente ; sélectionne Permanente.");
    const candidate={...data,id:s.nonce,active:true};
    const config=p.mode==="smart"?filmPublicationConfig(candidate,all,uid):candidate;
    assertContent(p.content_first_items,config);preflightTargets(config);
    if(!suggestedContentLists([candidate],all,await channelHealthRows(),inferContentCategory(p.content_first_items),uid).length)throw new Review("Une destination est inaccessible ou non autorisée.");
    const written=await db("lists",{on_conflict:"id"},"POST",{...data,id:s.nonce},"resolution=ignore-duplicates,return=representation");
    const saved=written[0]||await listBy(uid,s.nonce);
    if(!saved||!eq(saved.owner_id,uid)||saved.mode!==candidate.mode||saved.name!==candidate.name||!eq(saved.archive_chat,candidate.archive_chat)||Number(saved.hours||0)!==Number(candidate.hours||0)||JSON.stringify(saved.targets.map(String).sort())!==JSON.stringify(candidate.targets.map(String).sort()))throw new Review("Liste non confirmée ; contenu conservé.");
    const checked=saved.mode==="smart"?filmPublicationConfig(saved,all,uid):saved;
    s=await change(s,"preview",{list:checked,items:p.content_first_items},true);await preview(api,s);return true;
   }
   if(p.campaign_create){
     if(p.id||p.mode!=="simple")throw new Review("Une campagne nécessite une nouvelle liste simple.");
     const result=await db("lists",{on_conflict:"id"},"POST",{...data,id:s.nonce},"resolution=ignore-duplicates,return=representation");
     const l=result[0]||await listBy(uid,s.nonce);
     if(!l||l.mode!=="simple"||!eq(l.owner_id,uid)||JSON.stringify(l.targets.map(String).sort())!==JSON.stringify(p.targets.map(String).sort()))throw new Review("Liste non confirmée.");
     s=await change(s,"collect",{list:l,items:[],campaign_intent:true},true);
     await say(api,uid,"✅ Liste créée : "+l.name+"\nEnvoie maintenant les publicités à programmer.",kb([[btn("✅ Terminer",action(s,"finish"))],[btn("Annuler","pub:cancel")]]));return true;
    }
    if(p.id)await db("lists",{id:"eq."+p.id,owner_id:"eq."+uid},"PATCH",data);else await db("lists",{},"POST",data);
   await change(s,"idle",{});await say(api,uid,"✅ Liste enregistrée.");await showLists(api,uid);return true;
  }
  return true;
 }
 if(s.state==="smart_collect"&&!cb){
  if(cmd==="/annuler"||cmd==="/annuler_archivage"||txt==="❌ Annuler"){await say(api,uid,"Abandonner ce lot ?",kb([[btn("Confirmer",action(s,"discard")),btn("Conserver","pub:keepdraft")]]));return true;}
  if(cmd==="/terminer"||txt==="✅ Terminer et archiver"){if(!s.payload.items?.length)throw new Review("Aucun contenu reçu.");s=await change(s,"smart_choose",s.payload,true);await contentListMenu(api,s);return true;}
  if(cmd.startsWith("/"))return false;
  const i=normalizedItem(m);if(!i){await say(api,uid,archiveMediaDiagnostic(m,false)||"Message non pris en charge.");return true;}
  const items=s.payload.items||[];if(items.some((x:R)=>x.id===i.id))return true;
  if(items.length>=160){await say(api,uid,"160 messages maximum. Termine le lot.");return true;}
  s=await change(s,"smart_collect",{...s.payload,items:[...items,i]});
  if(!items.length)await say(api,uid,"Contenu reçu. Continue ou choisis la destination.",kb([[btn("✅ Choisir la destination",action(s,"cfdone"))],[btn("Sauver le brouillon",action(s,"savedraft")),btn("Annuler","pub:cancel")]]));return true;
 }
 if(s.state==="collect"&&!cb){
  if(cmd==="/annuler"||cmd==="/annuler_archivage"||txt==="❌ Annuler"){await say(api,uid,"Abandonner le brouillon ?",kb([[btn("Confirmer",action(s,"discard")),btn("Conserver","pub:keepdraft")]]));return true;}
  if(cmd.startsWith("/bouton ")){const parts=cmd.slice(8).split("|").map(x=>x.trim());if(parts.length!==2||!parts[0]||parts[0].length>60||!/^https:\/\/[^\s]+$/.test(parts[1]))throw new Review("Format : /bouton Nom | https://adresse");const items=s.payload.items||[];if(s.payload.list.mode!=="simple"||!items.length)throw new Review("Ajoute un contenu dans une liste simple avant le bouton.");const i=items[items.length-1],buttons=i.custom_buttons||[];if(buttons.length>=8)throw new Review("Maximum 8 boutons personnalisés.");await change(s,"collect",{...s.payload,items:[...items.slice(0,-1),{...i,custom_buttons:[...buttons,{text:parts[0],url:parts[1]}]}]});await say(api,uid,"Bouton ajouté au dernier message.");return true;}
  if(cmd==="/terminer"||txt==="✅ Terminer et archiver"){if(s.payload.list?.film_relay){s=await change(s,"preview",s.payload,true);await preview(api,s);return true;}if(s.payload.campaign_intent){await campaignEngine.start(api,s);return true;}if(bundleDraft(s.payload.list)){try{assertContent(s.payload.items||[],s.payload.list);}catch{s=await change(s,"preview",s.payload);await preview(api,s);return true;}return queueDraft(api,uid,s,true);}s=await change(s,"preview",s.payload);await preview(api,s);return true;}
  if(cmd.startsWith("/"))return false;
  const i=normalizedItem(m);if(!i){await say(api,uid,archiveMediaDiagnostic(m,false)||"Message non pris en charge.");return true;}
  const items=s.payload.items||[];if(items.some((x:R)=>x.id===i.id))return true;
  if(items.length>=160){await say(api,uid,"160 messages maximum par lot. Termine ou annule.");return true;}
  s=await change(s,"collect",{...s.payload,items:[...items,i]});
  if(s.payload.list.film_relay){
   if(i.kind==="poster"||items.length===0||items.at(-1)?.kind==="poster")
    await say(api,uid,i.kind==="poster"?"Affiche reçue. Ajoute maintenant la vidéo ou le fichier du film.":"Contenu reçu. Vérifie le relais avant de publier.",kb([[btn("Vérifier le relais",action(s,"finish"))],[btn("Annuler","pub:cancel")]]));
   return true;
  }
  if(items.length===0)await say(api,uid,"Contenu reçu. Continue ou termine.",kb(bundleDraft(s.payload.list)?[[btn("✅ Terminer et publier (droits confirmés)",action(s,"fastdone"))],[btn("Aperçu facultatif",action(s,"finish")),btn("Annuler","pub:cancel")]]:[[btn("✅ Prévisualiser / terminer",action(s,"finish"))],[btn("Annuler","pub:cancel")]]));
  return true;
 }
 return false;
}

// Old film posts only. No caller-supplied chat, text, link, file or message ID.
const folderLabelCutoff=Date.parse("2026-12-28T01:07:28Z");
const oldFolderLabel="📁 Rejoindre le dossier";
function rolloutPost(r:R){
 const p=r?.proof;
 return r?.stage==="confirmed"&&Number.isSafeInteger(r.message_id)&&r.message_id>0&&
  Number.isSafeInteger(p?.date)&&p.date>0&&p.date*1000<folderLabelCutoff&&!p.withdrawn_at&&
  !p.film_click&&(p.film_links==null||p.film_links===2)&&Array.isArray(p.urls)&&p.urls.length===2&&p.urls[1]===FOLDER;
}
export function existingFilmPlan(r:R,j:R,proofs:R[],hub:string,stock:string,ownerId:number,registry:R|undefined){
 const m=/^g(\d+):main$/.exec(String(r.item_key)),url=r.proof?.urls?.[0];
 if(!m||!registry||!verifiedFilmPost(r,hub,r.message_id,registry.token)||!rolloutPost(r)||
    !j||!eq(j.id,r.job_id)||!eq(j.owner_id,ownerId)||!["complete","partial"].includes(j.state)||
    j.config?.film_relay!==true||j.config.bundle_v2!==true||j.config.mode!=="smart"||!filmHandle(j.config)||
    !eq(j.config.film_main,hub)||!eq(j.config.archive_chat,stock)||eq(hub,stock))return null;
 const g=smartGroups(j.items)[Number(m[1])];
 if(!g||g.poster.unique!==r.proof.unique)return null;
 const {cover,records}=verifiedBundleRecords(g,proofs.filter(p=>eq(p.job_id,j.id)&&!p.proof?.withdrawn_at),"g"+m[1]+":",stock);
 if(registry.source_key!==stock+":"+cover.message_id||!registryManifestMatches(registry,JSON.stringify(bundleManifest(records))))return null;
 return {chat_id:hub,message_id:r.message_id,reply_markup:kb(filmDownloadButtons(url,filmLabel(g)))};
}
export function existingRelayPlan(r:R,main:R,j:R,dest:R){
 const p=r.proof,copy=p?.public_copy,m=/^g(\d+):main$/.exec(String(main.item_key));
 if(!m||!dest||!rolloutPost(r)||!eq(dest.chat_id,r.chat_id)||!j.config?.film_relay||
    !filmAnnex(dest,j.config)||!eq(j.id,main.job_id)||!eq(j.id,r.job_id)||!eq(main.chat_id,j.config.film_main)||
    !verifiedFilmPost(main,j.config.film_main,main.message_id)||!Array.isArray(j.config.targets)||
    !j.config.targets.map(String).includes(String(r.chat_id))||eq(r.chat_id,main.chat_id)||eq(r.chat_id,j.config.archive_chat)||
    r.item_key!=="g"+m[1]+":poster"||p.unique!==main.proof.unique||copy?.version!==1||copy.kind!=="poster"||
    copy.unique!==p.unique||copy.created_at!==p.date)return null;
 const g=smartGroups(j.items)[Number(m[1])];
 if(!g||g.poster.unique!==p.unique)return null;
 const buttons=filmViewButtons(main.message_id,filmLabel(g),filmHandle(j.config));
 const expected=[[buttons[0][0]],[{...buttons[1][0],text:p.film_cta==="confirmed"?FILM_FOLDER_LABEL:oldFolderLabel}]];
 if(p.urls[0]!==buttons[0][0].url||!verifiedUrlButtons(kb(expected),{inline_keyboard:copy.buttons}))return null;
 return {chat_id:String(r.chat_id),message_id:r.message_id,reply_markup:kb(buttons)};
}

export async function updateFilmKeyboard(api:Api,r:R,plan:R){
 const buttons=plan.reply_markup.inline_keyboard;
 if(!rolloutPost(r)||r.proof.film_cta||!eq(r.chat_id,plan.chat_id)||plan.message_id!==r.message_id||
    buttons.length!==2||buttons.some((row:R[],i:number)=>row.length!==1||row[0].url!==r.proof.urls[i])||
    buttons[0][0].style!=="success"||buttons[1][0].style!=="primary"||buttons[1][0].text!==FILM_FOLDER_LABEL)
  throw new Review("Clavier hors périmètre.");
 const changed=await api("editMessageReplyMarkup",plan);
 if(!eq(changed?.chat?.id,r.chat_id)||changed.message_id!==r.message_id||!posterMatches(changed,r.proof.unique)||
    !verifiedUrlButtons(plan.reply_markup,changed.reply_markup))throw new Review("Boutons non confirmés.");
 return {...r.proof,film_cta:"confirmed",...(r.proof.public_copy?{public_copy:{...r.proof.public_copy,buttons}}:{})};
}

// Re-read durable receipts at each pass. At most 14 in-place edits per request.
// Known Telegram rate limits release the reservation; uncertain writes do not.
export async function upgradeFilmButtons(api:Api,apply:boolean){
 const result={mrx_main:0,mrx_annex:0,actu_main:0,actu_annex:0,pending:0,changed:0,skipped:0,unconfirmed:0,denied:0,limited:0};
 const ownerId=Number(await setting("manager_owner_id")),inventory=await channels();
 if(!await owner(api,ownerId))throw new Review("Propriétaire non confirmé.");
 const loadAll=async(table:string,query:R)=>{
  const all:R[]=[];
  for(let offset=0;;offset+=250){
   const page=await db(table,{...query,offset,limit:250});all.push(...page);
   if(page.length<250)return all;
  }
 };
 const rows=await loadAll("receipts",{stage:"eq.confirmed",item_key:"like.g*:main",order:"job_id.asc,item_key.asc,chat_id.asc"});
 const candidates=rows.filter(r=>!r.proof?.withdrawn_at&&Number(r.proof?.date)*1000<folderLabelCutoff);
 if(!candidates.length)return result;
 const stock=String(await radarStock(api)),jobs=new Map<string,R>(),groups=new Map<string,R[]>();
 const ids=[...new Set(candidates.map(x=>String(x.job_id)))];
 for(let n=0;n<ids.length;n+=30){
  const batch=ids.slice(n,n+30);
  if(batch.some(id=>!/^[0-9a-f-]{36}$/i.test(id)))throw new Review("Identifiant de lot invalide.");
  const match="in.("+batch.join(",")+")";
  const [plans,proofs]=await Promise.all([
   db("jobs",{id:match,owner_id:"eq."+ownerId,limit:30}),
   loadAll("receipts",{job_id:match,stage:"eq.confirmed",item_key:"like.g*:*",order:"job_id.asc,item_key.asc,chat_id.asc"})
  ]);
  for(const j of plans)jobs.set(j.id,j);
  for(const p of proofs){
   if(!groups.has(p.job_id))groups.set(p.job_id,[]);
   groups.get(p.job_id)!.push(p);
  }
 }
 const registry=new Map<string,R>(),tokens=candidates.map(r=>String(r.proof?.urls?.[0]||"").split("?start=ab_")[1]).filter(t=>/^[a-zA-Z0-9_-]{24}$/.test(t));
 for(let n=0;n<tokens.length;n+=60){
  const values=tokens.slice(n,n+60);
  const found=await d1("SELECT token,source_key,items_json,rights_attested,status FROM cine_archive_bundles WHERE token IN ("+values.map(()=>"?").join(",")+")",values);
  for(const record of found)registry.set(record.token,record);
 }
 const seen=new Set<string>(),live=new Map<string,R>(),until=Date.now()+50000;
 const channel=async(c:R)=>{
  const id=String(c.chat_id);
  if(!live.has(id))live.set(id,await checkChannel(api,c,"distribution"));
  return live.get(id)!;
 };
 const visit=async(r:R,plan:R,kind:"mrx_main"|"mrx_annex"|"actu_main"|"actu_annex",dest:R,j:R)=>{
  const key=r.chat_id+":"+r.message_id;
  if(seen.has(key)){result.skipped++;return;}
  seen.add(key);
  if(r.proof.film_cta==="confirmed"){result[kind]++;return;}
  if(r.proof.film_cta==="rejected"){result.denied++;return;}
  if(r.proof.film_cta){result.unconfirmed++;return;}
  result.pending++;
  if(!apply||result.changed>=14||result.limited||Date.now()>until)return;
  const match={job_id:"eq."+r.job_id,chat_id:"eq."+r.chat_id,item_key:"eq."+r.item_key,message_id:"eq."+r.message_id,stage:"eq.confirmed","proof->>withdrawn_at":"is.null","proof->>unique":"eq."+r.proof.unique};
  const save=async(from:string,proof:R)=>{
   const saved=await db("receipts",{...match,"proof->>film_cta":from},"PATCH",{proof});
   if(saved.length!==1)throw new Review("Reçu modifié.");
  };
  try{
   const current=await channel(dest);
   if(kind.endsWith("annex")&&!filmAnnex({...dest,username:current.username},j.config)){result.skipped++;return;}
   if(!await ready()){result.limited++;return;}
   await save("is.null",{...r.proof,film_cta:"updating"});
   try{
    const proof=await updateFilmKeyboard(api,r,plan);
    await save("eq.updating",proof);
    result.changed++;result[kind]++;result.pending--;
    await new Promise(resolve=>setTimeout(resolve,1100));
   }catch(e){
    const type=classifyFailure(e);
    if(type==="rate_limit"||type==="hold"){
     await save("eq.updating",r.proof);result.limited++;return;
    }
    if(type==="rejected"){
     await save("eq.updating",{...r.proof,film_cta:"rejected"});result.denied++;return;
    }
    result.unconfirmed++;
   }
  }catch{result.unconfirmed++;}
 };
 for(const r of candidates){
  try{
   const j=jobs.get(r.job_id),proofs=groups.get(r.job_id)||[];
   if(!j||!j.config?.film_relay||!await relayEngine.pinned(ownerId,j.config)){result.skipped++;continue;}
   const hub=filmHub(j.config,inventory),actu=j.config.film_hub===ACTU;
   if(!hub||rows.filter(x=>eq(x.chat_id,r.chat_id)&&x.message_id===r.message_id).length!==1){result.skipped++;continue;}
   const token=String(r.proof.urls?.[0]||"").split("?start=ab_")[1];
   const plan=existingFilmPlan(r,j,proofs,String(hub.chat_id),stock,ownerId,registry.get(token));
   if(!plan){result.skipped++;continue;}
   const info=await channel(hub);
   if(!filmHub(j.config,[{...hub,username:info.username}])){result.skipped++;continue;}
   await visit(r,plan,actu?"actu_main":"mrx_main",hub,j);
   const copies=proofs.filter(p=>p.item_key===r.item_key.replace(/:main$/,":poster")&&!eq(p.chat_id,stock)&&!p.proof?.withdrawn_at);
   for(const relay of copies){
    const dest=inventory.find(c=>eq(c.chat_id,relay.chat_id));
    const view=dest&&existingRelayPlan(relay,r,j,dest);
    if(!view||!dest||copies.filter(x=>eq(x.chat_id,relay.chat_id)).length!==1){result.skipped++;continue;}
    await visit(relay,view,actu?"actu_annex":"mrx_annex",dest,j);
   }
  }catch{result.unconfirmed++;}
 }
 return result;
}
export async function publishPreflight(api:Api){
 const cs=await channels();
 const ready=!!await schedulerKey()&&await bootstrapOwner(api);
 let radar=false;try{radar=!!await radarStock(api);}catch{}
 return {publish_ready:ready&&cs.some(x=>x.role==="distribution")&&cs.some(x=>x.role==="archive"),
  publish_channel_count:cs.filter(x=>x.role==="distribution").length,
  publish_archive_count:cs.filter(x=>x.role==="archive").length,
  publish_protected_count:cs.filter(x=>x.role==="protected").length,
  scheduler_configured:ready,radar_stock_ready:radar};
}

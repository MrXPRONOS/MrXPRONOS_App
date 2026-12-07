import {stateLabel,missingArchiveLabels,archivePhaseLabel,interruptedArchive,archiveReviewPatch} from "./cinex-manager-ui.ts";
import {cleanTextDetailed,remapFormatting,styledEntities,normalizeSignatures,mergeSourceSignatures} from "./cinex-text.ts";
import { managerMenu, isOwner, ready, takeLease, releaseLease, setting, Hold, TelegramFailure, classifyFailure, durableNotice } from "./cinex-control.ts";
// CinéX owner archive: Bot API only; subscriber downloads are delegated to CineRadar.
type Row = Record<string, any>;
type Api = (method: string, data: Row) => Promise<any>;
const BOT_ID=8586885516;
const BOT_NAME="mrxpronos_canal_bot";
const FOLDER="https://t.me/addlist/ZmW4vfwcrMAwNzJk";
const MAIN="@CineXFilms_vf";
const CF=Deno.env.get("CINEX_CF_API_TOKEN")||"";
const DB_URL=Deno.env.get("SUPABASE_URL")||"";
const DB_KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const MENU={...managerMenu,keyboard:[...managerMenu.keyboard,[{text:"✅ Terminer et archiver"},{text:"❌ Annuler"}]]};
const TABLES=new Set(["sources","destinations","sessions","receipts","keyboard_snapshots","events","settings"]);
const now=()=>new Date().toISOString();
const id=(x:any)=>String(x??"");
const eq=(a:any,b:any)=>id(a)===id(b);
const channel=(x:any)=>/^-100\d{6,}$/.test(id(x));
const rows=(r:any)=>Array.isArray(r)?r:[];
export class Review extends Error {}
async function db(table:string, query:Row={}, method="GET", data?:any, prefer="return=representation"):Promise<Row[]>{
 if(!TABLES.has(table)||!DB_URL||!DB_KEY)throw new Error("archive_database_unavailable");
 const u=new URL(DB_URL+"/rest/v1/"+(table==="events"?"cinex_manager_events":table==="settings"?"cinex_publish_settings":"cinex_archive_"+table));
 for(const [k,v] of Object.entries(query))u.searchParams.set(k,String(v));
 const r=await fetch(u,{method,headers:{apikey:DB_KEY,Authorization:"Bearer "+DB_KEY,"Content-Type":"application/json",Prefer:prefer},body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(9000)});
 if(!r.ok)throw new Error("archive_db_"+r.status);
 return r.status===204||prefer.split(',').some(x=>x.trim()==='return=minimal')?[]:rows(await r.json());
}
async function send(api:Api,owner:any,text:string,markup?:Row,noticeKey?:string){
 if(noticeKey)return durableNotice(api,noticeKey,Number(owner),text,markup);
 return await api("sendMessage",{chat_id:owner,text:text.slice(0,3900),disable_web_page_preview:true,...(markup?{reply_markup:markup}:{})});
}
let identityVerified=false;
async function owner(api:Api,user:any){return isOwner(api,user);}

async function session(ownerId:number){return (await db("sessions",{owner_id:"eq."+ownerId,limit:1}))[0];}
async function cas(s:Row,change:Row){
 const next=await db("sessions",{owner_id:"eq."+s.owner_id,batch_id:"eq."+s.batch_id,revision:"eq."+s.revision},"PATCH",{...change,revision:Number(s.revision)+1,updated_at:now()});
 return next[0]||null;
}
async function routes(){return await db("sources",{order:"code.asc"});}
async function destinations(){return await db("destinations",{order:"code.asc"});}
// Only unambiguous source aliases. Mixed catalogues and unspecified K-drama
// content require an owner choice; an existing explicit route always wins.
export function archiveSuggestedDestination(source:Row,available:Row[]):string|null{
 const code=source.destination_code||({anime_zone:"anime",hollywood_fr:"films"} as Record<string,string>)[source.code];
 return typeof code==="string"&&available.some(d=>d.code===code&&channel(d.chat_id)&&!eq(d.chat_id,source.chat_id))?code:null;
}
async function ensureArchiveRoutes(api:Api,sources:Row[],codes:Set<string>){
 const available=await destinations();
 for(const source of sources){
  if(source.destination_code||!codes.has(source.code))continue;
  const code=archiveSuggestedDestination(source,available),dest=available.find(d=>d.code===code);
  if(!dest)continue;
  try{await verifyChannel(api,source,true);await verifyChannel(api,dest,false);}
  catch{continue;}
  const updated=await db("sources",{code:"eq."+source.code,destination_code:"is.null"},"PATCH",{destination_code:code});
  if(updated.length===1)source.destination_code=code;
 }
 return await routes();
}
// Owner-selected attachments are grouped by forwarding order, not by MIME.
 // Keep kind="video" as the internal compatibility tag for downloadable items.
 // A document is copied as its original Telegram media, never unpacked or executed.
const BLOCKED_FILE_EXT=/\.(exe|msi|msp|apk|apks|xapk|bat|cmd|com|scr|dll|ps1|vbs|vbe|js|jse|wsf|wsh|hta|sh|bash|jar|appimage|deb|rpm|dmg|pkg|lnk|reg|pif|cpl|sys|iso)$/i;
const BLOCKED_MIME=new Set(["application/x-msdownload","application/x-msdos-program","application/x-dosexec","application/x-executable","application/x-sharedlib","application/x-msi","application/vnd.android.package-archive","application/x-shellscript","application/javascript","text/javascript","application/java-archive","application/x-apple-diskimage"]);
const normalizedMime=(v:Row)=>String(v.mime_type||"").split(";")[0].trim().toLowerCase();
// Photos and ordinary raster images sent as files are both covers.
export function imageDocument(m:Row):boolean{
 const d=m?.document;if(!d)return false;
 const mime=normalizedMime(d),name=String(d.file_name||"").trim();
 if(BLOCKED_FILE_EXT.test(name)||BLOCKED_MIME.has(mime))return false;
 return /^image\/(?:jpeg|jpg|png|webp|bmp|tiff|avif|heic|heif)$/.test(mime)||(!mime||mime==="application/octet-stream")&&/\.(?:jpe?g|png|webp|bmp|tiff?|avif|heic|heif)$/i.test(name);
}
export function posterMatches(m:Row,unique:unknown){
 return !!unique&&(m?.photo?.some((p:Row)=>p.file_unique_id===unique)||imageDocument(m)&&m.document.file_unique_id===unique);
}
export function media(m:Row):Row|null{
 if(m.photo?.length){const p=m.photo[m.photo.length-1];return {kind:"poster",unique:p.file_unique_id,file:p.file_id};}
 if(imageDocument(m)){const p=m.document;return {kind:"poster",unique:p.file_unique_id,file:p.file_id,media_type:"document",name:p.file_name||"",size:p.file_size||0};}
 const mediaType=["video","animation","document","audio","video_note"].find(k=>!!m[k]);
 if(!mediaType)return null;
 const v=m[mediaType],mime=normalizedMime(v),name=String(v.file_name||"").trim();
 if(BLOCKED_FILE_EXT.test(name)||BLOCKED_MIME.has(mime))return null;
 return {kind:"video",unique:v.file_unique_id,file:v.file_id,name:v.file_name||"",size:v.file_size||0,media_type:mediaType,mime_type:mime};
}
export function unsupportedArchiveMedia(m:Row):string|null{
 if(media(m))return null;
 const type=["document","animation","video_note","audio","voice","sticker"].find(k=>!!m[k]);
 if(!type)return null;
 const v=m[type],mime=normalizedMime(v).replace(/[^a-z0-9/+.\-]/g,"").slice(0,100);
 const ext=String(v.file_name||"").trim().match(/\.([a-z0-9]{1,12})$/i)?.[1]?.toLowerCase();
 return type+(ext?" · ."+ext:"")+(mime?" · "+mime:"");
}
export function groupItems(items:Row[]){
 const groups:Row[]=[],orphans:Row[]=[];let current:Row|null=null;
 const seen=new Set<string>();
 for(const r of [...items].sort((a,b)=>a.owner_message-b.owner_message)){
  const k=r.source_chat+":"+r.source_message;if(seen.has(k))continue;seen.add(k);
  if(r.kind==="poster"){current={poster:r,videos:[]};groups.push(current);}
  else if(r.kind==="video"&&current&&eq(current.poster.source_chat,r.source_chat))current.videos.push(r);
  else {orphans.push(r);current=null;}
 }
 return {groups,orphans};
}
function clean(s:string){
 return String(s||"").normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/\.(mp4|mkv|avi|mov|webm|m4v)$/i,"").replace(/(^|\s)@[a-z0-9_]{3,32}\b/g,"$1")
 .replace(/\b(?:19|20)\d{2}\b/g," ").replace(/\b(?:vf|vostfr|french|multi|1080p|720p|480p|x264|x265|h264|h265|webdl|webrip|bluray|hdrip)\b/g," ")
 .replace(/[^a-z0-9]+/g," ").trim().replace(/\s+/g," ").replace(/\s+fr$/,"").trim();
}
function first(s:any){return String(s||"").split("\n").map(x=>x.trim()).find(Boolean)||"";}
function episode(s:string){
 const m=s.match(/\bs\s*(\d{1,2})\s*e\s*(\d{1,3})\b/i)||s.match(/\bsaison\s*(\d{1,2})\s*(?:episode|ep)\s*(\d{1,3})\b/i);
 return m?{season:Number(m[1]),ep:Number(m[2]),base:s.slice(0,m.index).trim()}:null;
}
function part(s:string){
 const m=s.match(/\b(?:partie|part|film|volume|pt|chapitre|chap)\s*(\d{1,3})(?:\s*(?:sur|of)\s*\d+)?$/i);
 return m?{n:Number(m[1]),base:s.slice(0,m.index).trim()}:null;
}
export function manualArchiveLabels(group:Row,raw:string):{kind:string,label:string}[]{
 const vs=group.videos as Row[],p=group.poster;
 const labels=raw.split(/[,;\n]/).map(x=>x.trim()).filter(Boolean);
 if(!vs.length||labels.length!==vs.length||vs.length>40)throw new Review("Donne exactement un libellé par vidéo, dans l’ordre affiché.");
 if(new Set(vs.map(v=>v.unique)).size!==vs.length||vs.some(v=>!v.unique||!eq(v.source_chat,p.source_chat)||Number(v.source_message)<=Number(p.source_message)))throw new Review("Vidéos dupliquées ou origine incompatible.");
 const out=labels.map(x=>{
  if(/^film$/i.test(x))return {kind:"film",label:"Film"};
  let m=x.match(/^partie\s+([1-9]\d{0,2})$/i);if(m)return {kind:"part",label:"Partie "+Number(m[1])};
  m=x.match(/^s(\d{1,2})e([1-9]\d{0,2}|0[1-9])$/i);if(m)return {kind:"episode",label:"S"+String(Number(m[1])).padStart(2,"0")+"E"+String(Number(m[2])).padStart(2,"0")};
  throw new Review("Format attendu : Film, Partie 1, ou S01E01.");
 });
 if(new Set(out.map(x=>x.label)).size!==out.length||new Set(out.map(x=>x.kind)).size!==1||(out.length>1&&out[0].kind==="film"))throw new Review("Libellés dupliqués ou types mélangés.");
 return out;
}
// Historical task order compatibility only: never used to validate a new owner-selected group.
export function historicalPublicationLabels(group:Row):{kind:string,label:string}[]{
 const p=group.poster,vs=group.videos as Row[];
 if(p.manual_labels&&Array.isArray(p.manual_labels)){if(p.manual_labels.length!==vs.length||p.manual_labels.some((x:Row,i:number)=>x.unique!==vs[i].unique||!eq(x.message,vs[i].source_message)))throw new Review("La composition du lot a changé ; nouvelle confirmation requise.");return manualArchiveLabels(group,p.manual_labels.map((x:Row)=>x.label).join(","));}
 if(!vs.length)throw new Review("Aucun fichier associé à cette affiche. Vérifie les fichiers transférés.");
 if(vs.length>40)throw new Review("Une affiche peut avoir au maximum 40 fichiers.");
 const heading=clean(first(p.caption));
 if(heading.length<3)throw new Review("Titre de l’affiche non identifiable.");
 const range=heading.match(/\s+(?:(?:films|parties|volumes|chapitres?|chap)\s+)?1\s+(?:a|au|to)\s+(\d{1,3})$/)||heading.match(/\s+(?:films|parties|volumes|chapitres?|chap)\s+1\s+(\d{1,3})$/);
 const season=heading.match(/\s+(?:saison|season|s)\s*(\d{1,2})$/);
 const pPart=part(heading),pEpisode=episode(heading);
 const base=(range?heading.slice(0,range.index):season?heading.slice(0,season.index):pPart?.base||pEpisode?.base||heading).trim();
 // A release suffix is ignorable only when an explicit numbered range, exact
 // base and the same suffix on every distinct filename corroborate it.
 const chapterEvidence=vs.map((v:Row)=>{
  const t=clean(v.name||""),m=t.match(/^(.*?)\s+(?:chapitre|chap|partie|part|volume|pt)\s+([1-9]\d{0,2})\s+(.+)$/);
  return m&&m[1]===base&&range&&Number(m[2])<=Number(range[1])?{n:Number(m[2]),suffix:m[3]}:null;
 });
 const consistentRelease=!!range&&vs.length>=2&&chapterEvidence.every(Boolean)&&new Set(chapterEvidence.map(x=>x?.suffix)).size===1&&new Set(chapterEvidence.map(x=>x?.n)).size===vs.length;
 const seen=new Set<string>(),fileSeen=new Set<string>(),kinds=new Set<string>();
 const out=vs.map((v:Row,index:number)=>{
  if(fileSeen.has(v.unique))throw new Review("Deux vidéos identiques dans le même lot.");
  fileSeen.add(v.unique);
  const evidence=[clean(first(v.caption)),clean(v.name||"")].filter(x=>x.length>2&&!/^(?:video|film|document|file|fichier|movie|upload)\s*\d*$/.test(x));
  const ids=evidence.map(x=>{
   const ep=episode(x);
   if(ep&&ep.base===base&&(!season||ep.season===Number(season[1])))return {kind:"episode",label:"S"+String(ep.season).padStart(2,"0")+"E"+String(ep.ep).padStart(2,"0")};
   const epShort=x.match(/^(.*) (?:episode|ep) (\d{1,3})$/);
   if(season&&epShort&&epShort[1]===base)return {kind:"episode",label:"S"+String(Number(season[1])).padStart(2,"0")+"E"+String(Number(epShort[2])).padStart(2,"0")};
   const pt=part(x);
   if(pt&&pt.base===base&&(!range||pt.n<=Number(range[1])))return {kind:"part",label:"Partie "+pt.n};
   const n=x.match(/^(.*) (\d{1,3})$/);
   if((range||vs.length>1)&&n&&n[1]===base&&Number(n[2])>=1&&Number(n[2])<=(range?Number(range[1]):40))return {kind:"part",label:"Partie "+Number(n[2])};
   return x===heading||x===base?{kind:"film",label:"Film"}:null;
  }).filter(Boolean) as {kind:string,label:string}[];
  if(consistentRelease&&chapterEvidence[index])ids.push({kind:"part",label:"Partie "+chapterEvidence[index]!.n});
  const numbered=ids.filter(i=>i.kind!=="film");
  if(new Set(numbered.map(x=>x.label)).size>1)throw new Review("Numéros contradictoires dans le titre et le fichier.");
  const result=numbered[0]||ids[0];
  if(!result){
   if(vs.length===1&&!evidence.length&&v.source_message-p.source_message<=3){kinds.add("film");return {kind:"film",label:"Film"};}
   throw new Review("Titre vidéo/affiche non concordant.");
  }
  if(pPart&&result.label!=="Partie "+pPart.n)throw new Review("Partie différente de l’affiche.");
  if(pEpisode&&result.label!=="S"+String(pEpisode.season).padStart(2,"0")+"E"+String(pEpisode.ep).padStart(2,"0"))throw new Review("Épisode différent de l’affiche.");
  if(vs.length>1&&result.kind==="film")throw new Review("Numéro de partie ou d’épisode manquant.");
  if(seen.has(result.label))throw new Review("Numéro d’épisode ou de partie dupliqué.");
  seen.add(result.label);kinds.add(result.kind);return result;
 });
 if(kinds.size!==1)throw new Review("Films et épisodes mélangés sous une affiche.");
 return out;
}
// Manual archive: the verified owner's forwarding order is the association.
// Titles are hints for numbering, never a reason to reject the association.
export function sequentialArchiveLabels(group:Row):{kind:string,label:string}[]{
 const p=group.poster,vs=group.videos as Row[];
 // An optional numbering override is not a second association confirmation.
 if(Array.isArray(p.manual_labels)&&p.manual_labels.length===vs.length&&p.manual_labels.every((x:Row,i:number)=>x.unique===vs[i].unique&&eq(x.message,vs[i].source_message))){
  try{return manualArchiveLabels(group,p.manual_labels.map((x:Row)=>x.label).join(","));}catch{/* Stale or invalid numbering: use the owner's send order. */}
 }
 if(!vs.length)throw new Review("Aucun fichier associé à cette affiche. Vérifie les fichiers transférés.");
 if(vs.length>40)throw new Review("Une affiche peut avoir au maximum 40 fichiers.");
 if(new Set(vs.map(v=>v.unique)).size!==vs.length||vs.some(v=>!v.unique||!eq(v.source_chat,p.source_chat)))throw new Review("Fichier dupliqué ou canal d’origine différent.");
 const normalize=(x:unknown)=>String(x||"").normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/[._-]+/g," ");
 const signals=(x:unknown)=>{
  const t=normalize(x);
  const pair=t.match(/\bs\s*(\d{1,2})\s*e(?:p)?\s*0*(\d{1,3})\b/);
  const season=pair?.[1]??t.match(/\b(?:saison|season|s)\s*0*(\d{1,2})\b/)?.[1];
  const ep=pair?.[2]??t.match(/\b(?:episodes?|ep|e)\s*0*(\d{1,3})\b/)?.[1];
  const part=t.match(/\b(?:partie|part|pt|chapitre|chap|volume)\s*0*(\d{1,3})\b/)?.[1];
  return {series:!!(season||ep)||/\b(?:saisons?|seasons?|episodes?)\b/.test(t),season:Number(season)||0,ep:Number(ep)||0,part:Number(part)||0};
 };
 const head=signals(p.caption), hints=vs.map(v=>{
  const a=signals(v.caption),b=signals(v.name);
  return {series:a.series||b.series,season:a.season||b.season,ep:a.ep||b.ep,part:a.part||b.part};
 });
 const series=head.series||hints.some(h=>h.series);
 if(!series&&vs.length===1)return [{kind:"film",label:"Film"}];
 const used=new Set<string>();let season=head.season||1,next=1;
 return hints.map((h,i)=>{
  if(series&&h.season&&h.season!==season){season=h.season;next=1;}
  let n=series?(h.ep||(vs.length===1?head.ep:0)||next):i+1;
  const key=(number:number)=>series?"S"+String(season).padStart(2,"0")+"E"+String(number).padStart(2,"0"):"Partie "+number;
  while(used.has(key(n)))n++;
  const label=key(n);used.add(label);next=n+1;
  return {kind:series?"episode":"part",label};
 });
}
// Public entry point for all new owner-selected associations.
export function labelsFor(group:Row){return sequentialArchiveLabels(group);}
export function archivePermissions(member:Row){
 const admin=["administrator","creator"].includes(member?.status),creator=member?.status==="creator";
 return {admin,post:admin&&(creator||member.can_post_messages===true),edit:admin&&(creator||member.can_edit_messages===true),remove:admin&&(creator||member.can_delete_messages===true)};
}
export async function verifyChannel(api:Api,r:Row,source:boolean){
 const chat=await api("getChat",{chat_id:r.chat_id});
 if(!eq(chat.id,r.chat_id)||chat.type!=="channel"||chat.has_protected_content)throw new Review("Canal inaccessible ou contenu protégé.");
 if(source){
  if(r.is_private?!!chat.username:String(chat.username||"").toLowerCase()!==String(r.username||"").toLowerCase())throw new Review("Identité du canal source modifiée.");
 }else if(chat.username)throw new Review("La vidéothèque doit rester privée.");
 const member=await api("getChatMember",{chat_id:r.chat_id,user_id:BOT_ID});
 if(member?.user?.id!==BOT_ID||member.user.is_bot!==true)throw new Review("Identité du bot non confirmée.");
 const rights=archivePermissions(member);
 const role=source?"Canal source":"Vidéothèque";
 if(!rights.admin)throw new Review(role+" « "+r.title+" » : bot non administrateur. Ajoute le bot principal comme administrateur.");
 if(!source&&!rights.post)throw new Review(role+" « "+r.title+" » : autorisation Publier des messages manquante.");
 return {chat,member,rights};
}
function messageUrl(r:Row,mid:number){
 return r.username?"https://t.me/"+r.username+"/"+mid:"https://t.me/c/"+id(r.chat_id).slice(4)+"/"+mid;
}
function privateUrl(chat:any,mid:any){return "https://t.me/c/"+id(chat).slice(4)+"/"+mid;}
function archiveLink(token:string){return "https://t.me/"+BOT_NAME+"?start=arc_"+token.replaceAll("-","");}
const RADAR="https://t.me/CineRadarFr_Bot?start=ab_";
export function bundleManifest(records:Row[]){
 if(!records.length||records.length>48)throw new Review("Ensemble vide ou trop volumineux.");
 const items=records.map(r=>({chat:id(r.destination_chat),message:Number(r.archive_video),label:String(r.label||"Film")}));
 if(items.some(x=>!channel(x.chat)||!Number.isSafeInteger(x.message)||x.message<=0)||new Set(items.map(x=>x.chat+":"+x.message)).size!==items.length)throw new Review("Références privées non valides.");
 return items;
}
async function radarDb(sql:string,params:any[]=[]):Promise<Row[]>{
 if(!CF)throw new Review("Registre CinéRadar non configuré.");
 let r:Response,p:Row;
 try{r=await fetch("https://api.cloudflare.com/client/v4/accounts/9c86118191b804d91b5f5b2c89114999/d1/database/fa8b5009-bc1a-4a6e-b143-7a487c7297a5/query",{method:"POST",headers:{Authorization:"Bearer "+CF,"Content-Type":"application/json"},body:JSON.stringify({sql,params:params.map(String)}),signal:AbortSignal.timeout(12000)});p=await r.json();}
 catch(e){if(/^SELECT\s/i.test(sql))throw new Review(RADAR_REGISTRY_OUTAGE);throw e;}
 if(!r.ok||!p.success||!p.result?.[0]?.success){
  const quota=Array.isArray(p.errors)&&p.errors.some((x:Row)=>Number(x.code)===7500);
  if(/^SELECT\s/i.test(sql)||quota)throw new Review(RADAR_REGISTRY_OUTAGE);
  // A failed write response can be ambiguous; do not enqueue it for automatic replay.
  throw new Error("archive_registry_write_unconfirmed");
 }
 return p.result[0].results||[];
}
export async function checkBundleAccess(api:Api,chats:string[]){
 let health:Response,deployed:Row;
 try{health=await fetch("https://cinecanaux-bot.cinecanaux-xpronos.workers.dev/health",{signal:AbortSignal.timeout(7000)});deployed=await health.json();}
 catch{throw new Review(RADAR_OUTAGE);}
 if(!health.ok||deployed?.archiveBundles!==true||deployed?.database!==true)throw new Review("La livraison groupée CinéRadar n’est pas encore active.");
 const config=(await radarDb("SELECT radar_bot_id FROM cine_private_stock_config WHERE singleton=1 AND ready=1"))[0];
 if(!Number.isSafeInteger(Number(config?.radar_bot_id))||Number(config.radar_bot_id)<=0)throw new Review("Identité CinéRadar non vérifiée.");
 const gate=(await radarDb("SELECT value FROM bot_settings WHERE setting_key='cine_delivery_enabled'"))[0];
 if(gate?.value!=="1")throw new Review("Téléchargements CinéRadar suspendus.");
 for(const chat of new Set(chats)){
  const c=await api("getChat",{chat_id:chat}),m=await api("getChatMember",{chat_id:chat,user_id:Number(config.radar_bot_id)});
  if(!eq(c.id,chat)||c.type!=="channel"||c.username||c.has_protected_content||m?.user?.id!==Number(config.radar_bot_id)||m.user.is_bot!==true||!["member","administrator","creator"].includes(m?.status))throw new Review("CinéRadar doit être membre de la vidéothèque privée avant la publication des liens.");
 }
}
export function registryManifestMatches(row:Row|undefined,manifest:string):boolean{
 return !!row&&/^[A-Za-z0-9_-]{24}$/.test(row.token||"")&&row.status==="published"&&Number(row.rights_attested)===1&&row.items_json===manifest;
}
export function registryManifestExtension(prior:Row,next:Row[]){
 if(!registryManifestMatches(prior,prior?.items_json)||!Array.isArray(next))return false;
 try{
  const old=JSON.parse(prior.items_json);
  return Array.isArray(old)&&old.length>0&&old.length<=next.length&&new Set(old.map(x=>String(x.chat)+":"+x.message)).size===old.length&&old.every(x=>next.some(y=>String(x.chat)===String(y.chat)&&x.message===y.message&&x.label===y.label));
 }catch{return false;}
}
export async function registerBundle(api:Api,source:Row,poster:Row,records:Row[],single=false,deps={radarDb,checkBundleAccess}){
 const items=bundleManifest(records);
 await deps.checkBundleAccess(api,items.map(x=>x.chat));
 const key=id(source.chat_id)+":"+id(poster.source_message)+(single?":video:"+id(records[0].source_message):"");
 const token=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18)))).replace(/\+/g,"-").replace(/\//g,"_");
 const manifest=JSON.stringify(items);
 const read=async()=>(await deps.radarDb("SELECT token,items_json,status,rights_attested FROM cine_archive_bundles WHERE source_key=?",[key]))[0];
 const prior=await read();
 if(prior&&registryManifestMatches(prior,manifest))return RADAR+prior.token;
 if(prior&&!registryManifestExtension(prior,items))throw new Review("Registre existant différent ou non autorisé ; aucune substitution.");
 try{
  if(prior)await deps.radarDb("UPDATE cine_archive_bundles SET items_json=?,updated_at=CURRENT_TIMESTAMP WHERE source_key=? AND token=? AND items_json=? AND status='published' AND rights_attested=1",[manifest,key,prior.token,prior.items_json]);
  else await deps.radarDb("INSERT INTO cine_archive_bundles(token,source_key,title,items_json,rights_attested,status) VALUES(?,?,?,?,1,'published') ON CONFLICT(source_key) DO NOTHING",[token,key,first(poster.caption).slice(0,180)||"Archive CinéX",manifest]);
 }
 catch(e){
  // Never repeat an ambiguous write. A timeout can follow a committed write.
  const observed=await read().catch(()=>undefined);
  if(observed&&registryManifestMatches(observed,manifest))return RADAR+observed.token;
  if(e instanceof Review&&archiveRadarUnavailable(e.message))throw e;
  throw new Review("Écriture CinéRadar incertaine ; contrôle manuel nécessaire.");
 }
 const row=await read();
 if(!row||!registryManifestMatches(row,manifest))throw new Review("Ensemble CinéRadar non confirmé.");
 return RADAR+row.token;
}
export function archiveButtons(records:Row[],source:Row,poster:number,publicPost:boolean,rescue?:string,download?:string,cover?:number):Row[][]{
 if(!download||!/^https:\/\/t\.me\/CineRadarFr_Bot\?start=ab_[A-Za-z0-9_-]{24}$/.test(download))throw new Review("Lien CinéRadar non confirmé.");
 const series=records.some(r=>/^S\d+E\d+$/i.test(String(r.label))),multiple=records.length>1;
 const label=series?"LA SÉRIE":multiple?"LES FILMS":"LE FILM";
 const result:Row[][]=[];
 if(publicPost)result.push([{text:"🎬 VOIR "+label,url:privateUrl(records[0].destination_chat,cover||records[0].archive_photo),style:"success"}]);
 else if(multiple)for(const r of records)result.push([{text:"🎬 "+String(r.label||"Vidéo"),url:privateUrl(r.destination_chat,r.archive_video),style:"success"}]);
 result.push([{text:"⬇️ TÉLÉCHARGER "+label,url:download,style:"success"}]);
 if(!publicPost)result.push([{text:"📢 Canal d’origine",url:messageUrl(source,poster),style:"primary"}]);
 if(rescue)result.push([{text:"🛟 Rejoindre le canal secours",url:rescue,style:"danger"}]);
 result.push([{text:"📁 Rejoindre le dossier",url:FOLDER,style:"primary"}]);
 return result;
}
export function replaceArchiveMarkup(old:Row,additional:Row[][],records:Row[]){
 const legacy=new Set(records.flatMap(r=>[archiveLink(r.token),privateUrl(r.destination_chat,r.archive_video),privateUrl(r.destination_chat,r.archive_photo)]));
 const next=new Set(additional.flat().map(b=>b.url));
 const rows=(old?.inline_keyboard||[]).map((row:Row[])=>row.filter(b=>!legacy.has(b.url)&&!next.has(b.url)));
 return canonicalArchiveMarkup({inline_keyboard:rows},additional);
}
export function safeMarkup(old:Row,additional:Row[][]){
 const rows:Row[][]=[],seen=new Set<string>();
 for(const row of old?.inline_keyboard||[]){
  if(!Array.isArray(row))throw new Review("Clavier historique non reconnu.");
  // Preserve visible URL/callback buttons exactly; unknown structures are not silently erased.
  const keep=row.filter((b:Row)=>{if(!b?.text||(!b.url&&!b.callback_data&&!b.switch_inline_query&&!b.web_app&&!b.login_url))throw new Review("Ancien bouton non pris en charge.");if(b.url)seen.add(b.url);return true;});
  if(keep.length)rows.push(keep);
 }
 for(const row of additional){const keep=row.filter(b=>!seen.has(b.url)&&(seen.add(b.url),true));if(keep.length)rows.push(keep);}
 if(rows.reduce((n,r)=>n+r.length,0)>100)throw new Review("Trop de boutons pour une seule affiche.");
 return {inline_keyboard:rows};
}
async function verifiedRescue(api:Api,source:Row){
 if(!source.username)return undefined;
 try{
  const map=JSON.parse(await setting("archive_rescue_routes")||"{}"),route=map["@"+String(source.username).replace(/^@/,"").toLowerCase()];
  if(!route||!channel(route.chat_id)||eq(route.chat_id,source.chat_id))return undefined;
  const c=await api("getChat",{chat_id:route.chat_id});
  if(!eq(c.id,route.chat_id)||c.type!=="channel"||c.username||c.title!==route.title)return undefined;
  const m=await api("getChatMember",{chat_id:route.chat_id,user_id:BOT_ID});
  if(!["administrator","creator"].includes(m.status))return undefined;
  const link=String(c.invite_link||"");
  if(/^https:\/\/t\.me\/(?:\+|joinchat\/)[A-Za-z0-9_-]{12,}\/?$/.test(link))return link;
 }catch(e){if(e instanceof Hold||classifyFailure(e)==="rate_limit")throw e;}
 return undefined;
}
export function canonicalArchiveMarkup(old:Row,additional:Row[][]){
 const canonical=new Map(additional.flat().map(b=>[b.url,b]));
 const rows=(old?.inline_keyboard||[]).map((row:Row[])=>row.map(b=>{
  if(canonical.has(b.url))return {...b,...canonical.get(b.url)};
  if(typeof b.url==="string"&&/^https:\/\/t\.me\/(?:\+|joinchat\/)[A-Za-z0-9_-]+\/?$/.test(b.url)&&/secours/i.test(b.text||""))return {...b,style:"danger"};
  return b;
 }));
 return safeMarkup({inline_keyboard:rows},additional);
}
export function preservesKeyboard(actual:Row,expected:Row){
 const canonical=(v:any):any=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 return JSON.stringify(canonical(actual?.inline_keyboard))===JSON.stringify(canonical(expected?.inline_keyboard));
}
function hasUrls(m:Row,urls:string[]){const actual=new Set((m?.reply_markup?.inline_keyboard||[]).flat().map((b:Row)=>b.url));return urls.every(u=>actual.has(u));}
async function receiptPatch(source:any,mid:any,stage:string,data:Row){
 const r=await db("receipts",{source_chat:"eq."+source,source_message:"eq."+mid,stage:"eq."+stage},"PATCH",{...data,updated_at:now()});
 if(r.length!==1)throw new Review("Reçu d’archive modifié ou introuvable.");
 return r[0];
}
// A saved receipt is not publication proof. Only exact copies from the
// currently owner-authorized group can be re-read and reconciled.
export function recoverableArchiveCopy(r:Row,poster:Row,videos:Row[],destination:any){
 const positive=(x:unknown)=>Number.isSafeInteger(x)&&Number(x)>0;
 return r.stage==="saved"&&r.proof?.private_ready!==true&&r.proof?.video_attempt==="confirmed"&&r.proof?.media_unique===r.source_unique&&!!r.proof?.batch_id&&!!r.source_unique&&!!r.token&&eq(r.source_chat,poster.source_chat)&&eq(r.source_poster,poster.source_message)&&eq(r.destination_chat,destination)&&positive(r.archive_photo)&&positive(r.archive_video)&&r.archive_video>r.archive_photo&&videos.some(v=>eq(v.source_message,r.source_message)&&eq(v.source_chat,r.source_chat)&&v.unique===r.source_unique);
}
export function planArchiveAdditions(previous:Row[],videos:Row[],destination:any){
 const reusable=previous.filter(r=>["published","deleted"].includes(r.stage)||(r.stage==="saved"&&r.proof?.private_ready===true));
 if(reusable.length!==previous.length||reusable.some(r=>!eq(r.destination_chat,destination)||!r.archive_photo||!r.archive_video||!r.token))throw new Review("Archive antérieure incertaine ou destination différente : réconciliation nécessaire.");
 const already:Row[]=[],pending:Row[]=[];
 for(const v of videos){
  const old=reusable.find(r=>eq(r.source_message,v.source_message));
  if(old){if(old.source_unique!==v.unique)throw new Review("Le fichier original a changé.");already.push(old);}
  else{
   if(reusable.some(r=>r.source_unique===v.unique))throw new Review("Vidéo déjà archivée sous un autre message.");
   if(v.label&&reusable.some(r=>r.label===v.label))throw new Review("Numéro déjà archivé avec un autre fichier ; vérifie la version.");
   pending.push(v);
  }
 }
 return {already,pending};
}
export function freshKeyboard(snapshot:Row|undefined,poster:Row,clock=Date.now()){
 if(!snapshot||snapshot.photo_unique!==poster.unique||!Array.isArray(snapshot.markup?.inline_keyboard))return false;
 const t=Date.parse(snapshot.observed_at||"");
 return Number.isFinite(t)&&t<=clock+5000&&clock-t<=5*60*1000;
}
async function rememberKeyboard(m:Row){
 const p=media(m);
 if(m?.chat?.type!=="channel"||p?.kind!=="poster"||!p.unique||!m.message_id)return;
 const ts=Number(m.edit_date||m.date)*1000;if(!Number.isFinite(ts)||ts<=0||ts>Date.now()+30000)return;
 const r=await fetch(DB_URL+"/rest/v1/rpc/cinex_archive_observe_keyboard",{method:"POST",headers:{apikey:DB_KEY,Authorization:"Bearer "+DB_KEY,"Content-Type":"application/json"},body:JSON.stringify({p_chat:m.chat.id,p_message:m.message_id,p_photo:p.unique,p_markup:m.reply_markup||{inline_keyboard:[]},p_observed:new Date(ts).toISOString()}),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error("archive_keyboard_snapshot_failed");
}
function privateCaption(raw:string,entities:Row[],signatures:string[]){
 const original=String(raw||""),m=cleanTextDetailed(original,entities||[],true,signatures);
 if(m.text.length>1024)return {caption:original||undefined,caption_entities:entities||[]};
 return {caption:m.text||undefined,caption_entities:styledEntities(m.text,remapFormatting(original,m.text,entities||[],m.offsets))};
}
// A group is a durable state machine. Exactly one media copy per invocation.
// Only an already-authorized, pre-button archive with a known Radar outage
// is eligible for scheduled resumption. Never replay inflight Telegram writes.
const RADAR_OUTAGE="La livraison groupée CinéRadar n’est pas encore active.";
const RADAR_REGISTRY_OUTAGE="Registre CinéRadar indisponible.";
export function archiveRadarUnavailable(message:unknown){return message===RADAR_OUTAGE||message===RADAR_REGISTRY_OUTAGE;}
export function obsoleteArchiveKeyboard(markup:Row|undefined):boolean{
 const rows=markup?.inline_keyboard;
 if(!Array.isArray(rows)||!rows.length||!rows.every(Array.isArray))return false;
 const buttons=rows.flat();
 return buttons.length>0&&buttons.every((b:Row)=>typeof b?.callback_data==="string"&&/^(?:arc:retry:[a-f0-9]{8}|arc:status|arc:rights|arc:reviewgroup|arc:restart)$/.test(b.callback_data));
}
// Persist only checkpoints before the first uncertain external write.
export function safeRadarCheckpoint(work:Row|undefined){
 return !!work&&["finish","refresh_private","public"].includes(work.phase)&&!work.radar_url;
}
export function archiveDeferredEligible(entry:Row){
 return entry?.kind==="manual"?entry.manual_ready===true&&!!entry.work&&archivePhaseRetryable(entry.work):safeRadarCheckpoint(entry?.work);
}
export function archiveDeferredNext(payload:Row,clock=Date.now(),dueOnly=false):Row|undefined{
 if(payload?.rights_ack!==true||payload.work||!Array.isArray(payload.deferred))return undefined;
 const total=groupItems(payload.items||[]).groups.length;
 return payload.deferred.filter((x:Row)=>Number.isInteger(x.cursor)&&x.cursor>=0&&x.cursor<total&&archiveDeferredEligible(x)&&Number.isInteger(x.attempts)&&x.attempts>=1&&x.attempts<16&&Number.isFinite(x.next_at)&&(!dueOnly||x.next_at<=clock)).sort((a:Row,b:Row)=>a.next_at-b.next_at||a.cursor-b.cursor)[0];
}
export function archiveAutomaticRetryAt(s:Row,clock=Date.now()):number|null{
 const p=s.payload,w=p?.work,n=Number(p?.radar_retry_count||0);
 if(s.state==="review"&&p?.rights_ack===true&&!w){
  const candidate=archiveDeferredNext(p,clock);
  if(candidate)return candidate.next_at;
 }
 if(s.state!=="review"||p?.rights_ack!==true||!w||!["finish","refresh_private","public"].includes(w.phase)||w.radar_url||!Number.isInteger(n)||n<0||n>=16||!archiveRadarUnavailable(p.result?.notes?.at(-1)))return null;
 const since=Date.parse(s.updated_at||"");
 if(!Number.isFinite(since)||since>clock+5000)return null;
 return since+30*60000;
}
export function archivePhaseRetryable(work:Row|undefined){
 return !work||["cover","video","finish","confirm","refresh_private","public","delete"].includes(work.phase);
}
export function archiveVideoRetryable(r:Row,batch:string,v:Row,dest:any,cover:number){
 return r.stage==="photo_saved"&&r.proof?.batch_id===batch&&r.proof?.video_attempt==="not_sent"&&eq(r.destination_chat,dest)&&eq(r.archive_photo,cover)&&r.source_unique===v.unique;
}
async function canRetryArchive(s:Row){
 const w=s.payload?.work;
 if(!archivePhaseRetryable(w))return false;
 if(w?.phase==="video"){
  const mid=w.pending?.[Number(w.index)];
  if(mid!==undefined){
   const r=(await db("receipts",{source_chat:"eq."+w.source,source_message:"eq."+mid,limit:1}))[0];
   if(r&&!(r.stage==="saved"&&r.proof?.batch_id===s.batch_id&&eq(r.archive_photo,w.cover)&&eq(r.destination_chat,w.dest)&&r.archive_video)&&!(r.stage==="photo_saved"&&r.proof?.batch_id===s.batch_id&&r.proof?.video_attempt==="not_sent"&&eq(r.archive_photo,w.cover)&&eq(r.destination_chat,w.dest)))return false;
  }
 }
 return true;
}
function definite(e:unknown){
 return ["rate_limit","rejected","hold"].includes(classifyFailure(e));
}
export function exactProbe(m:Row,uid:number,chat:any,mid:number,unique:string,kind:string,strictOrigin:boolean){
 const f=media(m),o=m?.forward_origin;
 return eq(m?.chat?.id,uid)&&m?.chat?.type==="private"&&Number.isSafeInteger(m?.message_id)&&f?.kind===kind&&f?.unique===unique&&(!strictOrigin||(o?.type==="channel"&&eq(o.chat?.id,chat)&&eq(o.message_id,mid)));
}
export async function probeMedia(api:Api,uid:number,chat:any,mid:number,unique:string,kind:string,strictOrigin:boolean){
 const m=await api("forwardMessage",{chat_id:uid,from_chat_id:chat,message_id:mid,disable_notification:true});
 const ok=exactProbe(m,uid,chat,mid,unique,kind,strictOrigin);
 if(eq(m?.chat?.id,uid)&&m?.chat?.type==="private"&&Number.isSafeInteger(m?.message_id)){
  const removed=await api("deleteMessage",{chat_id:uid,message_id:m.message_id});if(removed!==true)throw new Review("Copie de vérification non retirée.");
 }
 if(!ok)throw new Review("Le message relu ne correspond pas au fichier attendu.");
 return m;
}
async function archiveGroupStep(api:Api,source:Row,dest:Row,group:Row,batch:string,uid:number,work:Row|undefined,save:(w:Row)=>Promise<void>):Promise<Row|null>{
 const p=group.poster,vs=group.videos,labels=sequentialArchiveLabels(group);
 if(!eq(source.chat_id,p.source_chat)||eq(source.chat_id,dest.chat_id))throw new Review("Source et destination doivent être différentes.");
 const sourceCheck=await verifyChannel(api,source,true);await verifyChannel(api,dest,false);
 const annotated=vs.map((v:Row,i:number)=>({...v,label:work?.labels?.[String(v.source_message)]||labels[i].label}));
 const records=()=>db("receipts",{source_chat:"eq."+source.chat_id,source_poster:"eq."+p.source_message});
 if(!work){
  const previous=await records();
  // Existing exact media keep their already-issued labels. New unnumbered files
  // under the same poster get the next free number instead of colliding.
  const taken=new Set(previous.map(r=>String(r.label||"")));
  for(const v of annotated){const old=previous.find(r=>eq(r.source_message,v.source_message));if(old){v.label=old.label;continue;}
   if(taken.has(v.label)){const m=String(v.label).match(/^(S\d+E|Partie )(\d+)$/);if(m){let n=Number(m[2]);while(taken.has(m[1]+(m[1].startsWith("S")?String(n).padStart(2,"0"):n)))n++;v.label=m[1]+(m[1].startsWith("S")?String(n).padStart(2,"0"):n);}}
   taken.add(v.label);
  }
  const recovery=previous.filter(r=>r.stage==="saved"&&r.proof?.private_ready!==true);
  if(recovery.length){
   if(recovery.some(r=>!recoverableArchiveCopy(r,p,annotated,dest.chat_id))||new Set(recovery.map(r=>r.archive_photo)).size!==1||new Set(previous.map(r=>r.archive_video)).size!==previous.length||new Set(previous.map(r=>r.source_unique)).size!==previous.length)throw new Review("Archive antérieure incertaine ou destination différente : réconciliation nécessaire.");
   // Recover only exact owner-selected files; other proven files and new
   // attachments can share the group. No receipt is promoted by this read.
   await probeMedia(api,uid,dest.chat_id,recovery[0].archive_photo,p.unique,"poster",false);
   for(const r of recovery)await probeMedia(api,uid,dest.chat_id,r.archive_video,r.source_unique,"video",false);
  }
  const plan=planArchiveAdditions(previous.map(r=>recovery.includes(r)?{...r,proof:{...r.proof,private_ready:true}}:r),annotated,dest.chat_id);
  const pending=plan.pending;
  if(pending.length){
   const unique=pending.map(v=>String(v.unique||""));
   if(unique.some(x=>!/^[A-Za-z0-9_-]{3,128}$/.test(x)))throw new Review("Identifiant de fichier non vérifiable.");
   const existing=await db("receipts",{source_chat:"eq."+source.chat_id,source_unique:"in.("+unique.join(",")+")",limit:1});
   if(existing.length)throw new Review("Fichier déjà présent dans une autre archive du canal.");
  }
  if(previous.length+pending.length>48)throw new Review("Trop de liens pour une seule affiche ; divise la saison ou l’œuvre.");
  const expected=Number(p.expected_count||0),allLabels=[...new Set([...previous.map(r=>r.label).filter(Boolean),...annotated.map((v:Row)=>v.label)])] as string[];
  const absent=missingArchiveLabels(allLabels,expected);
  const notes=absent.length?["Épisodes/parties non recensés : "+absent.slice(0,20).join(", ")]:[];
  const recovered=recovery.map(r=>({source_message:r.source_message,source_unique:r.source_unique,archive_photo:r.archive_photo,archive_video:r.archive_video,batch_id:r.proof.batch_id}));
  const w={phase:recovery.length?(pending.length?"video":"finish"):pending.length?"cover":"refresh_private",source:id(source.chat_id),dest:id(dest.chat_id),poster:p.source_message,unique:p.unique,labels:Object.fromEntries(annotated.map((v:Row)=>[String(v.source_message),v.label])),pending:pending.map(v=>v.source_message),prior:previous.map(r=>r.source_message),recovered,...(recovery.length?{cover:recovery[0].archive_photo}:{}),already:plan.already.length,index:0,notes};
  await save(w);return null;
 }
 if(!eq(work.source,source.chat_id)||!eq(work.dest,dest.chat_id)||!eq(work.poster,p.source_message)||work.unique!==p.unique)throw new Review("La route d’archivage a changé ; aucun nouvel envoi.");
 if(!archivePhaseRetryable(work))throw new Review("Une écriture précédente reste incertaine ; aucun renvoi automatique.");
 let globalSignatures:string[]=[];try{globalSignatures=normalizeSignatures(JSON.parse(await setting("archive_signatures")||"[]"));}catch{}
 const signatures=mergeSourceSignatures(globalSignatures,source.cleanup_signatures);
 if(work.phase==="cover"){
  await save({...work,phase:"cover_inflight"});
  let cover:Row;
  try{const doc=p.media_type==="document";cover=await api(doc?"sendDocument":"sendPhoto",{chat_id:dest.chat_id,[doc?"document":"photo"]:p.file,...privateCaption(p.caption,p.entities,signatures),disable_notification:true});}
  catch(e){if(definite(e))await save({...work,phase:"cover"});throw e;}
  if(!eq(cover.chat?.id,dest.chat_id)||!posterMatches(cover,p.unique)||!cover.message_id)throw new Review("Copie de l’affiche non confirmée.");
  await save({...work,phase:"video",cover:cover.message_id,index:0});return null;
 }
 if(work.phase==="video"){
  const n=Number(work.index),mid=work.pending[n];
  if(mid===undefined){await save({...work,phase:"finish",index:0});return null;}
  const v=annotated.find((x:Row)=>eq(x.source_message,mid));
  if(!v||!work.cover)throw new Review("Fichier ou affiche de travail introuvable.");
  let rec=(await db("receipts",{source_chat:"eq."+source.chat_id,source_message:"eq."+mid,limit:1}))[0];
  if(rec?.stage==="saved"&&rec.proof?.batch_id===batch&&eq(rec.archive_photo,work.cover)&&eq(rec.destination_chat,dest.chat_id)&&rec.source_unique===v.unique&&rec.archive_video){
   await save({...work,index:n+1});return null;
  }
  if(rec&&!archiveVideoRetryable(rec,batch,v,dest.chat_id,work.cover))throw new Review("Reçu vidéo incertain ; intervention nécessaire.");
  const proof={batch_id:batch,video_attempt:"inflight",media_unique:v.unique};
  if(rec)rec=await receiptPatch(source.chat_id,mid,"photo_saved",{proof});
  else{
   const r=await db("receipts",{},"POST",{source_chat:source.chat_id,source_message:mid,source_unique:v.unique,source_poster:p.source_message,destination_chat:dest.chat_id,stage:"photo_saved",archive_photo:work.cover,label:v.label,proof});
   if(r.length!==1)throw new Review("Réservation de vidéo non confirmée.");rec=r[0];
  }
  let copy:Row;
  try{copy=await api("forwardMessage",{chat_id:dest.chat_id,from_chat_id:source.chat_id,message_id:mid,disable_notification:true});}
  catch(e){if(definite(e))await receiptPatch(source.chat_id,mid,"photo_saved",{proof:{...proof,video_attempt:"not_sent"}});throw e;}
  const actual=media(copy);
  if(!eq(copy.chat?.id,dest.chat_id)||copy.forward_origin?.type!=="channel"||!eq(copy.forward_origin.chat?.id,source.chat_id)||!eq(copy.forward_origin.message_id,mid)||actual?.kind!=="video"||actual.unique!==v.unique||(v.size&&actual.size!==v.size)||!copy.message_id||copy.message_id<=work.cover)throw new Review("Document archivé différent de l’original.");
  rec=await receiptPatch(source.chat_id,mid,"photo_saved",{stage:"saved",archive_video:copy.message_id,proof:{...proof,video_attempt:"confirmed",media_confirmed_at:now()}});
  const original=String(copy.caption||""),mapped=cleanTextDetailed(original,copy.caption_entities||[],true,signatures),cleaned=mapped.text;
  const notes=[...(work.notes||[])];
  if(cleaned!==original&&cleaned.length<=1024){
   try{
    const edited=await api("editMessageCaption",{chat_id:dest.chat_id,message_id:copy.message_id,caption:cleaned,caption_entities:remapFormatting(original,cleaned,copy.caption_entities||[],mapped.offsets)});
    if(!eq(edited?.chat?.id,dest.chat_id)||!eq(edited?.message_id,copy.message_id)||media(edited)?.unique!==actual.unique||String(edited.caption||"")!==cleaned)throw new Review("Nettoyage de la copie non confirmé.");
    await receiptPatch(source.chat_id,mid,"saved",{proof:{...rec.proof,caption_cleaned:true}});
   }catch{notes.push("Description vidéo non nettoyée : "+v.label);}
  }
  await save({...work,index:n+1,notes});return null;
 }
 const all=await records(),prior=(work.prior||[]) as number[],pending=(work.pending||[]) as number[];
 const selected:Row[]=[];
 for(const mid of [...prior,...pending]){
  const r=all.find(x=>eq(x.source_message,mid));
  if(!r||!eq(r.destination_chat,dest.chat_id)||!r.archive_video||!r.token)throw new Review("Reçu de bibliothèque incomplet.");
  if(pending.some(x=>eq(x,mid))){
   if(r.proof?.batch_id!==batch||!["saved","deleted"].includes(r.stage)||!eq(r.archive_photo,work.cover))throw new Review("Reçu de nouvelle vidéo incertain.");
  }else if(!(["published","deleted"].includes(r.stage)||(r.stage==="saved"&&r.proof?.private_ready===true))){
   const verified=(work.recovered||[]).find((x:Row)=>eq(x.source_message,mid));
   if(!verified||!recoverableArchiveCopy(r,p,annotated,dest.chat_id)||verified.source_unique!==r.source_unique||!eq(verified.archive_video,r.archive_video)||!eq(verified.archive_photo,r.archive_photo)||verified.batch_id!==r.proof?.batch_id)throw new Review("Ancienne archive incertaine.");
  }
  selected.push(r);
 }
 selected.sort((a,b)=>String(a.label||"Vidéo").localeCompare(String(b.label||"Vidéo"),"fr",{numeric:true}));
 if(work.phase==="confirm"&&!work.radar_url){await save({...work,phase:"finish",index:0});return null;}
 if(["finish","refresh_private","public"].includes(work.phase)&&!work.radar_url){
  const url=await registerBundle(api,source,p,selected);
  await save({...work,radar_url:url,radar_cover:work.cover||selected[0].archive_photo});return null;
 }
 if(work.phase==="refresh_private"){
  const covers=[...new Set(selected.map(x=>Number(x.archive_photo)))].filter(c=>(!pending.length&&!work.recovered?.length)||!eq(c,work.cover)),index=Number(work.index||0),cover=covers[index];
  if(cover===undefined){await save({...work,phase:"public",index:0});return null;}
  const live=await probeMedia(api,uid,dest.chat_id,cover,p.unique,"poster",false);
  const snapshot=(await db("keyboard_snapshots",{chat_id:"eq."+dest.chat_id,message_id:"eq."+cover,limit:1}))[0];
  const old=archivePosterKeyboard(live,snapshot,p.unique);
  const markup=replaceArchiveMarkup(old,archiveButtons(selected,source,p.source_message,false,await verifiedRescue(api,source),work.radar_url),selected);
  if(!preservesKeyboard(old,markup)){
   await save({...work,phase:"refresh_private_inflight"});
   let edit:Row;
   try{edit=await api("editMessageReplyMarkup",{chat_id:dest.chat_id,message_id:cover,reply_markup:markup});}
   catch(e){if(definite(e))await save({...work,phase:"refresh_private"});throw e;}
   if(!eq(edit?.chat?.id,dest.chat_id)||!eq(edit?.message_id,cover)||!posterMatches(edit,p.unique)||!preservesKeyboard(edit.reply_markup,markup))throw new Review("Actualisation de l’affiche privée non confirmée.");
   await rememberKeyboard(edit).catch(()=>console.warn("cinex_private_keyboard_snapshot_failed"));
  }
  await save({...work,phase:"refresh_private",index:index+1});return null;
 }
 if(work.phase==="finish"){
  const buttons=archiveButtons(selected,source,p.source_message,false,await verifiedRescue(api,source),work.radar_url);
  const urls=buttons.flat().map(b=>b.url);
  let markup:Row={inline_keyboard:buttons};
  if(work.recovered?.length){
   const live=await probeMedia(api,uid,dest.chat_id,work.cover,p.unique,"poster",false);
   // Newly copied private covers were created without any keyboard; an earlier
   // uncertain edit is not accepted by the recovery predicate.
   const snapshot=(await db("keyboard_snapshots",{chat_id:"eq."+dest.chat_id,message_id:"eq."+work.cover,limit:1}))[0];
   const old=archivePosterKeyboard(live,snapshot,p.unique);
   markup=replaceArchiveMarkup(old,buttons,selected);
  }
  await save({...work,phase:"finish_inflight"});
  let edit:Row;
  try{edit=await api("editMessageReplyMarkup",{chat_id:dest.chat_id,message_id:work.cover,reply_markup:markup});}
  catch(e){if(definite(e))await save({...work,phase:"finish"});throw e;}
  if(!eq(edit?.chat?.id,dest.chat_id)||!eq(edit?.message_id,work.cover)||!posterMatches(edit,p.unique)||!hasUrls(edit,urls)||!preservesKeyboard(edit.reply_markup,markup))throw new Review("Boutons privés non confirmés.");
  await rememberKeyboard(edit).catch(()=>console.warn("cinex_private_keyboard_snapshot_failed"));
  await save({...work,phase:"confirm",index:0,private_urls:urls});return null;
 }
 if(work.phase==="confirm"){
  const confirmIds=[...pending,...(work.recovered||[]).map((r:Row)=>r.source_message)];
  const n=Number(work.index),mid=confirmIds[n];
  if(mid===undefined){await save({...work,phase:"refresh_private",index:0});return null;}
  const r=selected.find(x=>eq(x.source_message,mid));
  if(!r||!work.radar_url||!Array.isArray(work.private_urls)||!work.private_urls.includes(work.radar_url))throw new Review("Preuve privée incomplète.");
  if(r.proof?.private_ready!==true)await receiptPatch(source.chat_id,mid,"saved",{proof:{...r.proof,private_ready:true,photo_unique:p.unique,private_urls:work.private_urls,private_confirmed_at:now()}});
  await save({...work,index:n+1});return null;
 }
 if(work.phase==="delete"){
  const n=Number(work.index||0),mid=work.delete_ids?.[n];
  const notes=[...(work.notes||[])],removed=Number(work.removed||0),kept=Number(work.kept||0);
  if(mid===undefined)return {saved:pending.length,removed,kept,already:work.already||0,notes};
  const v=annotated.find((x:Row)=>eq(x.source_message,mid)),rec=selected.find(x=>eq(x.source_message,mid));
  const advance=async(deleted:boolean,note?:string)=>{await save({...work,index:n+1,removed:removed+(deleted?1:0),kept:kept+(deleted?0:1),notes:note?[...notes,note]:notes,delete_mid:null});};
  if(rec?.stage==="deleted"){await advance(true);return null;}
  if(await setting("deletion_paused")!=="false"){await advance(false,"Original conservé : verrou global de suppression actif.");return null;}
  if(!v||!rec||rec.stage!=="saved"||rec.proof?.private_ready!==true||rec.source_unique!==v.unique||!sourceCheck.rights.remove){await advance(false,"Original conservé : droit de retrait ou preuve privée insuffisante.");return null;}
  const age=Date.now()-Number(v.original_date)*1000;
  if(!Number.isFinite(age)||age<0||age>=47.95*3600000){await advance(false,"Original conservé : délai Telegram de 48 heures dépassé ou date inconnue.");return null;}
  if(!Array.isArray(work.public_urls)||!work.radar_url||!work.radar_cover||!work.public_urls.includes(privateUrl(dest.chat_id,work.radar_cover))||!work.public_urls.includes(work.radar_url)){await advance(false,"Original conservé : boutons publics non confirmés.");return null;}
  try{
   // Both exact messages must still exist at withdrawal time. A temporary,
   // silent forward to the already-authenticated owner is removed immediately.
   await probeMedia(api,uid,dest.chat_id,rec.archive_video,v.unique,"video",false);
   const live=await probeMedia(api,uid,source.chat_id,mid,v.unique,"video",true);
   const date=Number(live.forward_origin?.date);
   if(!date||date!==Number(v.original_date))throw new Review("Date de l’original différente.");
   // Re-read the public poster and the live links before every deletion.
   const livePoster=await probeMedia(api,uid,source.chat_id,p.source_message,p.unique,"poster",true);
   if(!hasUrls(livePoster,[privateUrl(dest.chat_id,work.radar_cover),work.radar_url]))throw new Review("Boutons publics non visibles lors du contrôle final.");
   Object.assign(rec,await receiptPatch(source.chat_id,mid,"saved",{proof:{...rec.proof,manual_delete:{batch_id:batch,source_date:date,source_unique:v.unique,archive_unique:v.unique,public_verified:true,verified_at:now()}}}));
  }catch(e){
   if(e instanceof Hold||classifyFailure(e)==="rate_limit")throw e;
   await advance(false,"Original conservé : vérification directe impossible ("+v.label+").");return null;
  }
  await save({...work,phase:"delete_inflight",delete_mid:mid});
  try{
   const ok=await api("cinexDeleteArchivedOriginal",{chat_id:source.chat_id,message_id:mid,batch_id:batch,owner_id:uid});
   if(ok!==true)throw new Review("Retrait non confirmé.");
  }catch(e){
   if(definite(e)){
    if(e instanceof Hold||classifyFailure(e)==="rate_limit"){await save({...work,phase:"delete",delete_mid:null});throw e;}
    await save({...work,phase:"delete",index:n+1,delete_mid:null,kept:kept+1,notes:[...notes,"Original conservé : retrait refusé par Telegram."]});return null;
   }
   throw e;
  }
  await receiptPatch(source.chat_id,mid,"saved",{stage:"deleted",proof:{...rec.proof,manual_deleted_at:now()}});
  await save({...work,phase:"delete",index:n+1,delete_mid:null,removed:removed+1});return null;
 }
 if(work.phase!=="public")throw new Review("Étape d’archive inconnue.");
 const notes=[...(work.notes||[])];
 if(pending.length&&selected.some(r=>pending.some(x=>eq(x,r.source_message))&&r.proof?.private_ready!==true))throw new Review("Des fichiers ne sont pas certifiés en bibliothèque.");
 const snapshot=(await db("keyboard_snapshots",{chat_id:"eq."+source.chat_id,message_id:"eq."+p.source_message,limit:1}))[0];
 if(!sourceCheck.rights.edit){
  notes.push("Archive privée conservée ; droit Modifier les messages manquant dans le canal source.");
 }else{
  try{
   const live=await probeMedia(api,uid,source.chat_id,p.source_message,p.unique,"poster",true);
   const old=archivePosterKeyboard(live,snapshot,p.unique);
   if(!Array.isArray(live.reply_markup?.inline_keyboard)&&!(snapshot?.photo_unique===p.unique&&Array.isArray(snapshot?.markup?.inline_keyboard)))notes.push("Boutons historiques indisponibles : nouveaux boutons d’archive appliqués.");
   const publicButtons=archiveButtons(selected,source,p.source_message,true,await verifiedRescue(api,source),work.radar_url,work.radar_cover);
   const markup=replaceArchiveMarkup(old,publicButtons,selected),urls=publicButtons.flat().map(b=>b.url);
   if(!preservesKeyboard(old,markup)){
    await save({...work,phase:"public_inflight"});
    let edit:Row;
    try{edit=await api("editMessageReplyMarkup",{chat_id:source.chat_id,message_id:p.source_message,reply_markup:markup});}
    catch(e){if(definite(e))await save({...work,phase:"public"});throw e;}
    if(!eq(edit?.chat?.id,source.chat_id)||!eq(edit?.message_id,p.source_message)||!posterMatches(edit,p.unique)||String(edit.caption||"")!==String(live.caption||"")||!hasUrls(edit,urls)||!preservesKeyboard(edit.reply_markup,markup))throw new Review("Affiche originale ou boutons non confirmés.");
    await rememberKeyboard(edit);
   }
   const recoveredCount=(work.recovered||[]).length;
   const currentIds=annotated.map((v:Row)=>v.source_message).filter((mid:any)=>selected.some(r=>eq(r.source_message,mid))&&!(work.recovered||[]).some((r:Row)=>eq(r.source_message,mid)));
   await save({...work,phase:"delete",index:0,delete_ids:currentIds,public_urls:urls,removed:0,kept:recoveredCount,notes:recoveredCount?[...notes,"Copies anciennes réconciliées ; originaux conservés."]:notes});return null;
  }catch(e){
   if(e instanceof Hold||classifyFailure(e)==="rate_limit")throw e;
   // Do not move past an uncertain mutation; no original is removed.
   if(!definite(e)||e instanceof Review)throw e;
   notes.push("Archive privée conservée ; modification publique refusée.");
  }
 }
 return {saved:pending.length,removed:0,kept:annotated.length,already:work.already||0,notes};
}

// Older posters can be reconciled without forwarding the original films again.
 // An existing published, rights-attested manifest is required. Never infer rights
 // from an old file or a receipt alone, and never delete anything in this route.
export function legacyPosterPlan(records:Row[],sourceChat:unknown,posterId:number){
 if(!channel(sourceChat)||!Number.isSafeInteger(posterId)||posterId<=0||!records.length||records.length>48)return null;
 const first=records[0],dest=first.destination_chat,unique=first.proof?.photo_unique;
 if(!channel(dest)||eq(dest,sourceChat)||typeof unique!=="string"||!unique)return null;
 const positive=(x:unknown)=>Number.isSafeInteger(x)&&Number(x)>0;
 if(records.some(r=>!eq(r.source_chat,sourceChat)||!eq(r.source_poster,posterId)||!eq(r.destination_chat,dest)||!["saved","published","deleted"].includes(r.stage)||r.proof?.private_ready!==true||r.proof.photo_unique!==unique||!positive(r.source_message)||!positive(r.archive_video)||!positive(r.archive_photo)||!r.source_unique||!r.token))return null;
 if(new Set(records.map(r=>r.source_unique)).size!==records.length||new Set(records.map(r=>r.source_message)).size!==records.length||new Set(records.map(r=>r.archive_video)).size!==records.length)return null;
 return {destination:String(dest),unique,records:[...records].sort((a,b)=>Number(a.source_message)-Number(b.source_message)),covers:[...new Set(records.map(r=>Number(r.archive_photo)))].sort((a,b)=>a-b)};
}
export function matchLegacyManifest(plan:Row,registered:Row|undefined){
 if(!registered||registered.status!=="published"||Number(registered.rights_attested)!==1||!/^[A-Za-z0-9_-]{24}$/.test(registered.token||""))return null;
 let items:Row[];try{items=JSON.parse(registered.items_json);}catch{return null;}
 if(!Array.isArray(items)||items.length!==plan.records.length)return null;
 const ordered=items.map(i=>plan.records.find((r:Row)=>eq(r.destination_chat,i.chat)&&eq(r.archive_video,i.message)&&String(r.label||"Film")===i.label));
 if(ordered.some(r=>!r)||new Set(ordered.map(r=>r.archive_video)).size!==ordered.length)return null;
 return ordered;
}
// Verify every archived file before exposing a historical download link.
export async function verifyLegacyFiles(api:Api,uid:number,plan:Row){
 for(const r of plan.records){
  if(!eq(r.destination_chat,plan.destination)||!r.source_unique||!Number.isSafeInteger(r.archive_video)||r.archive_video<=0)throw new Review("Référence de vidéo privée invalide.");
  await probeMedia(api,uid,plan.destination,r.archive_video,r.source_unique,"video",false);
 }
}
export function sameLegacyManifest(plan:Row,expected:Row,actual:Row|undefined){
 if(!actual||actual.token!==expected.token)return false;
 const before=matchLegacyManifest(plan,expected),after=matchLegacyManifest(plan,actual);
 return !!before&&!!after&&JSON.stringify(before.map(r=>r.archive_video))===JSON.stringify(after.map(r=>r.archive_video));
}
// During an owner-confirmed archive, never require a five-minute keyboard
// observation. Telegram forwards may omit buttons. Prefer live markup, then
// the last exact-photo snapshot without an age limit, then the archive buttons.
// The owner explicitly accepts replacement if historical markup is unavailable.
// Exact media/receipt checks and the deletion interlock remain unchanged.
export function archivePosterKeyboard(live:Row,snapshot:Row|undefined,unique:string){
 if(Array.isArray(live.reply_markup?.inline_keyboard))return live.reply_markup;
 if(snapshot?.photo_unique===unique&&Array.isArray(snapshot.markup?.inline_keyboard))return snapshot.markup;
 return {inline_keyboard:[]};
}
export function legacyPosterKeyboard(live:Row,snapshot:Row|undefined,unique:string){
 // A forward can omit the original keyboard. No empty fallback for history.
 if(Array.isArray(live.reply_markup?.inline_keyboard))return live.reply_markup;
 if(freshKeyboard(snapshot,{unique}))return snapshot!.markup;
 return null;
}
async function legacyRecords(chat:string,poster:number){
 return db("receipts",{source_chat:"eq."+chat,source_poster:"eq."+poster,order:"source_message.asc",limit:49});
}
// Read-only reconciliation: compare exact manifests and recorded proofs, not
// live availability. A missing proof is not proof of a broken Telegram link.
export function legacyRecordedLink(r:Row,url:string){
 return Array.isArray(r.proof?.private_urls)&&r.proof.private_urls.includes(url)&&!r.proof.private_urls.some((u:unknown)=>typeof u==="string"&&u.startsWith(RADAR)&&u!==url);
}
export function legacyAuditEntry(records:Row[],registered:Row|undefined){
 const first=records[0],plan=first&&legacyPosterPlan(records,first.source_chat,Number(first.source_poster));
 if(!plan)return {status:"receipt_uncertain",missing:records.length};
 if(!registered)return {status:"registry_missing",missing:records.length};
 if(registered.status!=="published"||Number(registered.rights_attested)!==1)return {status:"rights_unconfirmed",missing:records.length};
 if(!matchLegacyManifest(plan,registered))return {status:"manifest_mismatch",missing:records.length};
 const url=RADAR+registered.token;
 const missing=records.filter(r=>!legacyRecordedLink(r,url)).length;
 return {status:missing?"proof_missing":"recorded",missing};
}
async function legacyInventory(){
 const all:Row[]=[];
 for(let offset=0;offset<5000;offset+=500){
  const batch=await db("receipts",{order:"source_chat.asc,source_poster.asc,source_message.asc",offset,limit:500});
  all.push(...batch);if(batch.length<500)break;
  if(offset===4500)throw new Review("Inventaire trop volumineux ; aucun résultat tronqué.");
 }
 const groups=new Map<string,Row[]>();
 for(const r of all){const key=r.source_chat+":"+r.source_poster;if(!/^[-]100\d+:\d+$/.test(key))throw new Review("Référence d’archive invalide.");const g=groups.get(key)||[];g.push(r);groups.set(key,g);}
 const keys=[...groups.keys()],registry=new Map<string,Row>();
 for(let i=0;i<keys.length;i+=40){
  const chunk=keys.slice(i,i+40);
  const found=await radarDb("SELECT source_key,token,items_json,status,rights_attested FROM cine_archive_bundles WHERE source_key IN ("+chunk.map(()=>"?").join(",")+")",chunk);
  for(const r of found){if(!chunk.includes(r.source_key)||registry.has(r.source_key))throw new Review("Registre ambigu.");registry.set(r.source_key,r);}
 }
 return [...groups.entries()].map(([key,records])=>({key,records,...legacyAuditEntry(records,registry.get(key))}));
}
const LEGACY_STATUS:Record<string,string>={recorded:"Preuves enregistrées",proof_missing:"Preuve de lien à compléter",receipt_uncertain:"Reçus incertains",registry_missing:"Registre absent",rights_unconfirmed:"Droits non confirmés",manifest_mismatch:"Registre différent"};
async function legacyAuditMenu(api:Api,uid:number,page=0){
 const entries=await legacyInventory(),issues=entries.filter(x=>x.status!=="recorded"),at=Math.max(0,Math.min(Math.max(0,Math.ceil(issues.length/8)-1),page||0));
 await send(api,uid,"🔎 Audit des archives (registre et reçus, sans mutation)\nAffiches : "+entries.length+" · fichiers : "+entries.reduce((n,x)=>n+x.records.length,0)+"\nConformes en base : "+(entries.length-issues.length)+"\nÀ contrôler : "+issues.length+" · preuves de lien incomplètes : "+issues.filter(x=>x.status==="proof_missing").reduce((n,x)=>n+x.missing,0)+"\nLa présence réelle des boutons et fichiers doit être relue dans Telegram.",{inline_keyboard:[...issues.slice(at*8,at*8+8).map(x=>[{text:"#"+x.records[0].source_poster+" · "+LEGACY_STATUS[x.status],callback_data:"arc:old:"+x.key}]),[...(at>0?[{text:"◀",callback_data:"arc:auditpage:"+(at-1)}]:[]),...(at*8+8<issues.length?[{text:"▶",callback_data:"arc:auditpage:"+(at+1)}]:[]),{text:"Toutes les affiches",callback_data:"arc:oldpage:0"}],...(issues.some(x=>x.status==="proof_missing")?[[{text:"🔎 Compléter les preuves automatiquement",callback_data:"arc:proofqueue"}]]:[]),[{text:"Suivi de la vérification",callback_data:"arc:proofstatus"}]]});
}
// Add only the exact attested URL; never remove or rewrite unrelated buttons.
export function legacyLinkMarkup(old:Row|undefined,url:string){
 if(!Array.isArray(old?.inline_keyboard)||!/^https:\/\/t\.me\/CineRadarFr_Bot\?start=ab_[A-Za-z0-9_-]{24}$/.test(url))return null;
 const buttons=old.inline_keyboard;
 if(!buttons.every((row:unknown)=>Array.isArray(row)))return null;
 // A different Radar bundle is not replaced on the basis of a guess.
 if(buttons.flat().some((b:Row)=>typeof b?.url==="string"&&b.url.startsWith(RADAR)&&b.url!==url))return null;
 if(buttons.flat().some((b:Row)=>b?.url===url))return old;
 if(buttons.flat().length>=100)return null;
 return {inline_keyboard:[...buttons,[{text:"⬇️ Télécharger dans CinéRadar",url}]]};
}
export function legacyProofUpdate(r:Row,cover:Row,url:string,at:string){
 if(r.proof?.private_ready!==true||!["saved","published","deleted"].includes(r.stage)||cover?.forward_origin?.type!=="channel"||!eq(cover?.forward_origin?.chat?.id,r.destination_chat)||!eq(cover?.forward_origin?.message_id,r.archive_photo)||media(cover)?.kind!=="poster"||media(cover)?.unique!==r.proof?.photo_unique||!legacyLinkMarkup(cover.reply_markup,url)||!hasUrls(cover,[url])||!Number.isFinite(Date.parse(at)))return null;
 const observed=cover.reply_markup.inline_keyboard.flat().map((b:Row)=>b.url).filter((u:unknown)=>typeof u==="string");
 // Record observed URLs, without rewriting the historical receipt or its rights.
 return {...r.proof,private_urls:[...new Set(observed)],legacy_link_verified_at:at};
}
async function legacyMenu(api:Api,uid:number,page:number){
 const sources=await routes(),all:Row[]=[];
 // Bounded pages of receipts, without loading a user's media or secrets.
 for(let offset=0;offset<5000;offset+=500){
  const batch=await db("receipts",{select:"source_chat,source_poster,source_message",order:"source_chat.asc,source_poster.asc,source_message.asc",offset,limit:500});
  all.push(...batch);if(batch.length<500)break;
  if(offset===4500)throw new Review("Inventaire trop volumineux ; aucun résultat tronqué.");
 }
 const groups=[...new Map(all.map(r=>[r.source_chat+":"+r.source_poster,r])).values()].filter(r=>sources.some(s=>eq(s.chat_id,r.source_chat)));
 const at=Math.max(0,Math.min(Math.max(0,Math.ceil(groups.length/8)-1),page||0)),subset=groups.slice(at*8,at*8+8);
 await send(api,uid,"🗂 Anciennes affiches — "+groups.length+" recensées\nSélectionne une affiche pour vérifier le rapprochement. Aucun fichier ne sera supprimé.",{inline_keyboard:[...subset.map(r=>[{text:(sources.find(s=>eq(s.chat_id,r.source_chat))?.title||"Canal").slice(0,36)+" · #"+r.source_poster,callback_data:"arc:old:"+r.source_chat+":"+r.source_poster}]),[{text:"🔎 Audit des liens",callback_data:"arc:auditpage:0"}],[...(at>0?[{text:"◀",callback_data:"arc:oldpage:"+(at-1)}]:[]),...(at*8+8<groups.length?[{text:"▶",callback_data:"arc:oldpage:"+(at+1)}]:[]),{text:"Retour",callback_data:"arc:status"}]]});
}
async function legacyPoster(api:Api,uid:number,chat:string,poster:number,apply:boolean,proofOnly=false,heldLease?:string){
 const source=(await routes()).find(r=>eq(r.chat_id,chat));
 const plan=legacyPosterPlan(await legacyRecords(chat,poster),chat,poster);
 if(!source||!plan)throw new Review("Rapprochement incomplet ; aucun changement.");
 const dest=(await destinations()).find(r=>eq(r.chat_id,plan.destination)&&r.code===source.destination_code);
 if(!dest)throw new Review("Vidéothèque différente de la route autorisée.");
 const readManifest=async()=>(await radarDb("SELECT token,items_json,status,rights_attested FROM cine_archive_bundles WHERE source_key=? LIMIT 1",[chat+":"+poster]))[0];
 const registered=await readManifest(),ordered=matchLegacyManifest(plan,registered);
 if(!ordered){if(proofOnly)throw new Review("Registre différent ; aucune modification.");await send(api,uid,"Aucun ensemble CinéRadar déjà autorisé ne correspond exactement aux fichiers. Aucun changement.",{inline_keyboard:[[{text:"Retour",callback_data:"arc:auditpage:0"}]]});return;}
 if(!apply){await send(api,uid,"Affiche #"+poster+" · "+ordered.length+" fichier(s) · "+LEGACY_STATUS[legacyAuditEntry(plan.records,registered).status]+".\nLe contrôle relit tous les fichiers et affiches privées. Les preuves sont complétées uniquement si les liens sont effectivement visibles. Les corrections de boutons restent soumises aux verrous.",{inline_keyboard:[[{text:"Vérifier et réparer si possible",callback_data:"arc:oldapply:"+chat+":"+poster}],[{text:"Retour",callback_data:"arc:auditpage:0"}]]});return;}
 const lease=heldLease||await takeLease();if(!lease)throw new Review("Gestionnaire occupé.");
 try{
  const current=legacyPosterPlan(await legacyRecords(chat,poster),chat,poster);
  if(!current||JSON.stringify(current)!==JSON.stringify(plan))throw new Review("Les reçus ont changé ; recommence.");
  const sourceRights=await verifyChannel(api,source,true),destRights=await verifyChannel(api,dest,false);
  await checkBundleAccess(api,[plan.destination]);
  const url=RADAR+registered.token,verified=new Map<number,Row>();
  await verifyLegacyFiles(api,uid,plan);
  // Read every distinct private cover, not only the first one.
  for(const cover of plan.covers){
   let live=await probeMedia(api,uid,plan.destination,cover,plan.unique,"poster",true);
   if(!Array.isArray(live.reply_markup?.inline_keyboard)){
    const snapshot=(await db("keyboard_snapshots",{chat_id:"eq."+plan.destination,message_id:"eq."+cover,limit:1}))[0];
    if(freshKeyboard(snapshot,{unique:plan.unique}))live={...live,reply_markup:snapshot.markup};
   }
   if(!hasUrls(live,[url])){
    if(proofOnly||await setting("legacy_mutation_paused")!=="false"||!destRights.rights.edit)continue;
    const markup=legacyLinkMarkup(live.reply_markup,url);
    if(!markup||!sameLegacyManifest(plan,registered,await readManifest()))continue;
    if(await setting("legacy_mutation_paused")!=="false")continue;
    const edit=await api("editMessageReplyMarkup",{chat_id:plan.destination,message_id:cover,reply_markup:markup});
    if(!eq(edit?.chat?.id,plan.destination)||!eq(edit?.message_id,cover)||media(edit)?.unique!==plan.unique||String(edit.caption||"")!==String(live.caption||"")||!preservesKeyboard(edit.reply_markup,markup))throw new Review("Modification privée non confirmée ; aucun renvoi automatique.");
    // Re-read, do not manufacture the forward origin or the proof.
    await rememberKeyboard(edit);
    live=await probeMedia(api,uid,plan.destination,cover,plan.unique,"poster",true);
    if(!Array.isArray(live.reply_markup?.inline_keyboard)){const snapshot=(await db("keyboard_snapshots",{chat_id:"eq."+plan.destination,message_id:"eq."+cover,limit:1}))[0];if(freshKeyboard(snapshot,{unique:plan.unique}))live={...live,reply_markup:snapshot.markup};}
   }
   if(hasUrls(live,[url])&&legacyLinkMarkup(live.reply_markup,url))verified.set(cover,live);
  }
  if(!sameLegacyManifest(plan,registered,await readManifest()))throw new Review("Le registre a changé ; aucune modification de preuve.");
  const latest=legacyPosterPlan(await legacyRecords(chat,poster),chat,poster);
  if(!latest||JSON.stringify(latest)!==JSON.stringify(plan))throw new Review("Les reçus ont changé ; aucune modification de preuve.");
  let fixed=0;
  for(const r of plan.records){
   const live=verified.get(r.archive_photo);
   if(!live||legacyRecordedLink(r,url))continue;
   const proof=legacyProofUpdate(r,live,url,now());if(!proof)continue;
   const changed=await db("receipts",{source_chat:"eq."+r.source_chat,source_message:"eq."+r.source_message,stage:"eq."+r.stage,updated_at:"eq."+r.updated_at},"PATCH",{proof,updated_at:now()});
   if(changed.length!==1)throw new Review("Reçu modifié pendant le contrôle ; arrêt.");
   fixed++;
  }
  let publicState="Non vérifié";
  if(verified.size===plan.covers.length){
   const live=await probeMedia(api,uid,chat,poster,plan.unique,"poster",true);
   const snapshot=(await db("keyboard_snapshots",{chat_id:"eq."+chat,message_id:"eq."+poster,limit:1}))[0];
   const observed=legacyPosterKeyboard(live,snapshot,plan.unique);
   if(observed&&hasUrls({reply_markup:observed},[url])&&legacyLinkMarkup(observed,url))publicState="Lien confirmé";
   else if(proofOnly||await setting("legacy_mutation_paused")!=="false")publicState="Modification suspendue";
   else if(!sourceRights.rights.edit)publicState="Droit de modification absent";
   else{
    const markup=legacyLinkMarkup(observed||undefined,url);
    if(!markup)publicState="Clavier inconnu ou lien concurrent ; conservé";
    else if(!sameLegacyManifest(plan,registered,await readManifest()))throw new Review("Le registre a changé ; aucune modification publique.");
    else{
     if(await setting("legacy_mutation_paused")!=="false")throw new Review("Modification historique suspendue.");
     const edit=await api("editMessageReplyMarkup",{chat_id:chat,message_id:poster,reply_markup:markup});
     if(!eq(edit?.chat?.id,chat)||!eq(edit.message_id,poster)||media(edit)?.unique!==plan.unique||String(edit.caption||"")!==String(live.caption||"")||!preservesKeyboard(edit.reply_markup,markup))throw new Review("Modification publique non confirmée ; aucun renvoi automatique.");
     await rememberKeyboard(edit);publicState="Lien confirmé après actualisation";
    }
   }
  }
  if(!proofOnly)await send(api,uid,"🔎 Affiche #"+poster+"\nFichiers privés vérifiés : "+plan.records.length+"/"+plan.records.length+"\nAffiches privées avec lien relu : "+verified.size+"/"+plan.covers.length+"\nPreuves complétées : "+fixed+"\nAffiche publique : "+publicState+"\nAucun fichier supprimé.",{inline_keyboard:[[{text:"Retour à l’audit",callback_data:"arc:auditpage:0"}]]});
  return {fixed,files:plan.records.length,covers:plan.covers.length,verified:verified.size,publicState};
 }finally{if(!heldLease)await releaseLease(lease);}
}

// Durable, owner-triggered proof-only queue. No channel writes, no new
// publication, no original deletion. At most one poster per scheduler tick.
const LEGACY_QUEUE="cinex_legacy_proof_queue_v1";
export function parseLegacyProofQueue(raw:unknown):Row|null{
 try{
  if(typeof raw!=="string")return null;
  const q=JSON.parse(raw);
  if(!q||!Number.isSafeInteger(q.owner)||q.owner<=0||!["queued","checking","done","review"].includes(q.state)||!Array.isArray(q.keys)||!q.keys.length||q.keys.length>20||new Set(q.keys).size!==q.keys.length||q.keys.some((k:unknown)=>typeof k!=="string"||!/^[-]100\d+:\d+$/.test(k))||!Number.isInteger(q.cursor)||q.cursor<0||q.cursor>q.keys.length||!Number.isInteger(q.fixed)||q.fixed<0)return null;
  return q;
 }catch{return null;}
}
function legacyQueueText(q:Row|null){
 if(!q)return "Aucune vérification automatique enregistrée.";
 const label=({queued:"En attente",checking:"Contrôle en cours ou interrompu",done:"Terminée",review:"Arrêt prudent — contrôle requis"} as Row)[q.state];
 return "🔎 Vérification des preuves\n"+label+"\nAffiches contrôlées : "+q.cursor+"/"+q.keys.length+"\nPreuves complétées : "+q.fixed+(q.state==="checking"?"\nAucun renvoi automatique après une interruption.":"");
}
async function legacyQueueCas(raw:string,q:Row){
 const r=await db("settings",{key:"eq."+LEGACY_QUEUE,value:"eq."+raw},"PATCH",{value:JSON.stringify(q)});
 return r.length===1;
}
async function startLegacyProofQueue(api:Api,uid:number){
 const lease=await takeLease();if(!lease)throw new Review("Gestionnaire occupé.");
 try{
  const raw=await setting(LEGACY_QUEUE),old=parseLegacyProofQueue(raw);
  if(raw!==undefined&&!old)throw new Review("État de vérification inconnu ; arrêt.");
  if(old&&["queued","checking"].includes(old.state)){await send(api,uid,legacyQueueText(old),MENU);return;}
  const keys=(await legacyInventory()).filter(x=>x.status==="proof_missing").slice(0,20).map(x=>x.key);
  if(!keys.length){await send(api,uid,"Aucune preuve de lien manquante pour un registre exact.",MENU);return;}
  const q={owner:uid,state:"queued",keys,cursor:0,fixed:0};
  const r=raw===undefined?await db("settings",{on_conflict:"key"},"POST",{key:LEGACY_QUEUE,value:JSON.stringify(q)},"resolution=ignore-duplicates,return=representation"):await legacyQueueCas(raw,q);
  if(raw===undefined?!(r as Row[]).length:!r)throw new Review("Vérification déjà modifiée.");
  await send(api,uid,legacyQueueText(q)+"\nLes liens sont relus ; seuls les reçus prouvés sont complétés. Aucun bouton ni original n’est modifié.",MENU);
 }finally{await releaseLease(lease);}
}
export async function legacyProofTick(api:Api):Promise<boolean>{
 const raw=await setting(LEGACY_QUEUE),q=parseLegacyProofQueue(raw);
 if(!raw||!q||q.state!=="queued"||q.cursor>=q.keys.length||!await ready()||!await owner(api,q.owner))return false;
 const lease=await takeLease();if(!lease)return false;
 try{
  const s=await session(q.owner);
  if(active(s)||s?.payload?.work||s?.payload?.deferred?.length)return false;
  const checking={...q,state:"checking"};
  if(!await legacyQueueCas(raw,checking))return false;
  const checkpoint=JSON.stringify(checking);
  try{
   const [chat,poster]=q.keys[q.cursor].split(":");
   const result=await legacyPoster(api,q.owner,chat,Number(poster),true,true,lease);
   if(!result)throw new Review("Contrôle non confirmé.");
   const next={...q,cursor:q.cursor+1,fixed:q.fixed+result.fixed,state:q.cursor+1===q.keys.length?"done":"queued"};
   if(!await legacyQueueCas(checkpoint,next))throw new Review("État de vérification modifié.");
   if(next.state==="done")await send(api,q.owner,legacyQueueText(next)+"\nRelance /audit_archives pour voir les preuves restant sans relecture.",MENU).catch(()=>{});
  }catch{
   // A timeout can leave a temporary verification forward. Never replay it
   // automatically, even though no original or publication can be modified.
   const stop={...q,state:"review"};
   if(await legacyQueueCas(checkpoint,stop))await send(api,q.owner,legacyQueueText(stop)+"\nAucun nouvel envoi automatique.",MENU).catch(()=>{});
  }
  return true;
 }finally{await releaseLease(lease);}
}
async function answer(api:Api,cb:any){if(cb)try{await api("answerCallbackQuery",{callback_query_id:cb.id});}catch{}}
function active(s:Row){return s&&["collecting","choosing","running"].includes(s.state);}
export function archiveBatchFinished(s:Row|undefined){
 if(!s||!["partial","complete"].includes(s.state)||s.payload?.work||s.payload?.deferred?.length)return false;
 const p=s.payload||{},g=groupItems(p.items||[]),count=g.groups.reduce((n,x)=>n+x.videos.length,0);
 return count>0&&g.orphans.length===0&&Number(p.cursor)>=g.groups.length&&Number(p.result?.saved||0)+Number(p.result?.already||0)===count;
}
export function archiveReviewActions(s:Row|undefined){
 const buttons:Row[][]=[];
 if(!s)return [[{text:"📦 Nouveau lot",callback_data:"arc:open"}]];
 if(s.state==="review"||s.state==="partial"){
  if(s.state==="review"&&s.payload?.rights_ack===true&&
   (s.payload.work?archivePhaseRetryable(s.payload.work):(s.payload.deferred||[]).some((x:Row)=>x.kind==="manual"?!!x.work&&archivePhaseRetryable(x.work):safeRadarCheckpoint(x.work))))
   buttons.push([{text:"▶️ Continuer l’archivage",callback_data:"arc:continue:"+s.batch_id.slice(0,8)}]);
  buttons.push([{text:"🆕 Arrêter ce lot et en ouvrir un nouveau",callback_data:"arc:new:"+s.batch_id.slice(0,8)}]);
 }else if(s.state==="collecting"){
  buttons.push([{text:"✅ Terminer et archiver",callback_data:"arc:finish:"+s.batch_id.slice(0,8)}],[{text:"❌ Annuler le lot",callback_data:"arc:stop:"+s.batch_id.slice(0,8)}]);
 }else if(["complete","cancelled"].includes(s.state))buttons.push([{text:"🆕 Nouveau lot",callback_data:"arc:open"}]);
 return buttons;
}
function archiveStatusMarkup(s:Row|undefined){
 return {inline_keyboard:[...archiveReviewActions(s),[{text:"Actualiser",callback_data:"arc:status"},{text:"Journal",callback_data:"arc:journal:0"}],[{text:"Accueil",callback_data:"pub:menu"}]]};
}
function stateText(s:Row){
 if(!s)return "Aucun lot. Utilise /archivage.";
 const items=s.payload?.items||[],r=s.payload?.result||{},groups=groupItems(items).groups,w=s.payload?.work;
 return "📦 "+stateLabel(s.state)+(w?"\nÉtape : "+archivePhaseLabel(w.phase):"")+(s.state==="running"?"\nAffiche "+Math.min(groups.length,Number(s.payload.cursor||0)+1)+"/"+groups.length+(w?.phase==="video"?" · vidéo "+Math.min(w.pending?.length||0,Number(w.index||0)+1)+"/"+(w.pending?.length||0):""):"")+"\nAffiches : "+items.filter((x:Row)=>x.kind==="poster").length+"\nFichiers associés : "+groups.reduce((n,g)=>n+g.videos.length,0)+" (dont documents : "+groups.reduce((n,g)=>n+g.videos.filter((x:Row)=>x.media_type==="document").length,0)+")"+
 "\nFichiers finalisés : "+((r.saved||0)+(r.already||0))+" (dont "+(r.already||0)+" déjà copiés)\nOriginaux conservés : "+(r.kept||0)+" · retirés : "+(r.removed||0)+(s.payload?.deferred?.length?"\nAffiches en attente : "+s.payload.deferred.length+(s.payload.deferred.some((x:Row)=>x.kind==="manual")?"\nÀ vérifier : "+s.payload.deferred.filter((x:Row)=>x.kind==="manual").map((x:Row)=>"affiche "+(x.cursor+1)+" — "+String(x.reason||"contrôle requis")).slice(0,4).join("; "):""):"")+(r.notes?.length?"\n"+[...new Set<string>(r.notes)].slice(0,12).join("\n"):"");
}
async function nextChoice(api:Api,s:Row){
 const missing=(s.payload.missing||[])[0];
 if(!missing)return false;
 const src=(await routes()).find(x=>x.code===missing);
 const dest=await destinations();
 await send(api,s.owner_id,"📂 Choisis la vidéothèque privée pour "+src?.title+". Le choix sera mémorisé.",{inline_keyboard:dest.map(d=>[{text:d.title,callback_data:"arc:dest:"+s.batch_id.slice(0,8)+":"+missing+":"+d.code}])});
 return true;
}
function wait(p:Promise<any>){const runtime=(globalThis as any).EdgeRuntime;if(runtime?.waitUntil)runtime.waitUntil(p);else p.catch(()=>{});}
async function launch(api:Api,s:Row){
 wait(drainArchive(api,s.owner_id).catch(()=>console.error("cinex_archive_processing_interrupted")));
 await send(api,s.owner_id,"▶️ Archivage lancé. Vérifications, copies et boutons automatiques ; retrait uniquement si toutes les preuves sont validées. Tu recevras le bilan.",MENU);
}
async function closeBatch(api:Api,s:Row){
 const plan=groupItems(s.payload.items||[]);
 if(!plan.groups.some(g=>g.videos.length)){await send(api,s.owner_id,"Aucune paire affiche/fichier reçue.",MENU);return;}
 const codes=new Set<string>(plan.groups.filter(g=>g.videos.length).map(g=>String(g.poster.category)));
 const sourceList=await ensureArchiveRoutes(api,await routes(),codes);
 const missing=[...codes].filter(c=>!sourceList.find(r=>r.code===c)?.destination_code);
 const payload={...s.payload,rights_ack:true,work:null,missing,deferred:[],deferred_notice_sent:false,radar_retry_count:0,reconciliation_targets:undefined,radar_resume:undefined,result:{saved:0,removed:0,kept:0,already:0,notes:plan.orphans.length?["Vidéos sans affiche : "+plan.orphans.length]:[]},cursor:0,continuation:missing.length?null:crypto.randomUUID()};
 const n=await cas(s,{state:missing.length?"choosing":"running",payload});
 if(!n){await send(api,s.owner_id,"Le lot a changé. Réessaie /terminer.",MENU);return;}
 if(missing.length)await nextChoice(api,n);else await launch(api,n);
}
// One bounded reconciliation pass, only for groups skipped for the exact
// confirmed-copy condition. Never restart a completed group or replay inflight writes.
export function archiveReconciliationTargets(notes:unknown,groupCount:number):number[]{
 if(!Array.isArray(notes)||!Number.isSafeInteger(groupCount)||groupCount<1)return [];
 return [...new Set(notes.flatMap((n:unknown)=>{
  const m=typeof n==="string"?/^Affiche (\d+) : Archive antérieure incertaine ou destination différente : réconciliation nécessaire\.$/.exec(n):null;
  const i=m?Number(m[1])-1:-1;
  return Number.isSafeInteger(i)&&i>=0&&i<groupCount?[i]:[];
 }))].sort((a,b)=>a-b);
}
export function nextArchiveCursor(payload:Row,i:number,total:number){
 const targets=payload.reconciliation_targets;
 return payload.radar_resume===true?total:Array.isArray(targets)?targets.find((n:number)=>n>i)??total:i+1;
}
// Dependencies are injectable for offline end-to-end orchestration tests.
const archiveBatchDeps={owner,cas,routes,destinations,archiveGroupStep,canRetryArchive,send,clock:()=>Date.now()};
export async function processBatch(api:Api,s:Row,d=archiveBatchDeps):Promise<Row|undefined>{
 const plan=groupItems(s.payload.items||[]);
 let current=s,result={...s.payload.result,notes:[...(s.payload.result?.notes||[])]},authorized=false;
 const save=async(w:Row)=>{
  const n=await d.cas(current,{payload:{...current.payload,work:w,result,continuation:null}});
  if(!n)throw new Review("Session modifiée pendant traitement.");
  current=n;
 };
 const handoff=async():Promise<Row|undefined>=>{
  const n=await d.cas(current,{payload:{...current.payload,result,continuation:crypto.randomUUID()}});
  if(!n)throw new Review("Relais du traitement impossible.");return n;
 };
 try{
  if(!await d.owner(api,s.owner_id))throw new Review("Propriétaire non confirmé.");
  if(current.payload.rights_ack!==true)throw new Review("Confirme les droits de republication avant archivage.");
  authorized=true;
  const i=Number(current.payload.cursor||0);
  if(i>=plan.groups.length){
   const targets=current.payload.reconciliation_targets===undefined?archiveReconciliationTargets(result.notes,plan.groups.length):[];
   if(targets.length){
    const n=await d.cas(current,{payload:{...current.payload,reconciliation_targets:targets,cursor:targets[0],work:null,result,continuation:crypto.randomUUID()}});
    if(!n)throw new Review("Relais de réconciliation impossible.");
    return n;
   }
   const deferred=archiveDeferredNext(current.payload,d.clock(),true);
   if(deferred){
    if(!await d.canRetryArchive({...current,payload:{...current.payload,work:deferred.work}})){
     const parked=current.payload.deferred.map((x:Row)=>x.cursor===deferred.cursor?{...x,kind:"manual",manual_ready:false,reason:"Reçu incertain ; reprise bloquée."}:x);
     const n=await d.cas(current,{payload:{...current.payload,deferred:parked,result,continuation:crypto.randomUUID()}});
     if(!n)throw new Review("Relais de finalisation impossible.");
     return n;
    }
    const n=await d.cas(current,{payload:{...current.payload,cursor:deferred.cursor,work:deferred.work,radar_resume:true,continuation:crypto.randomUUID()}});
    if(!n)throw new Review("Relais de finalisation impossible.");
    return n;
   }
   const remaining=Array.isArray(current.payload.deferred)?current.payload.deferred.length:0;
   const final=await d.cas(current,{state:remaining?"review":result.notes.length||result.kept?"partial":"complete",payload:{...current.payload,result,work:null,radar_resume:false,continuation:null}});
   if(final&&(!remaining||!current.payload.deferred_notice_sent||archiveAutomaticRetryAt(final,d.clock())===null)){
    if(remaining)await d.cas(final,{payload:{...final.payload,deferred_notice_sent:true}});
    await d.send(api,s.owner_id,(remaining?(archiveAutomaticRetryAt(final,d.clock())!==null?"⏳ Copies conservées — reprise automatique en attente.":"⚠️ Copies conservées — vérification nécessaire avant reprise."):"✅ Traitement terminé.")+"\n"+stateText(final),archiveStatusMarkup(final),"archive:"+s.batch_id+":final:"+final.revision).catch(()=>console.warn("cinex_archive_notice_not_persisted"));
   }return;
  }
  const g=plan.groups[i],source=(await d.routes()).find(x=>x.code===g.poster.category),dest=(await d.destinations()).find(x=>x.code===source?.destination_code);
  if(!source||!dest)throw new Review("Destination privée manquante.");
  const r=await d.archiveGroupStep(api,source,dest,g,s.batch_id,s.owner_id,current.payload.work,save);
  if(r){
   for(const k of ["saved","removed","kept","already"])result[k]=(result[k]||0)+r[k];
   if(Array.isArray(current.payload.reconciliation_targets))result.notes=result.notes.filter((x:string)=>x!=="Affiche "+(i+1)+" : Archive antérieure incertaine ou destination différente : réconciliation nécessaire.");
   if(Array.isArray(r.notes))result.notes.push(...r.notes);
   const n=await d.cas(current,{payload:{...current.payload,result,cursor:nextArchiveCursor(current.payload,i,plan.groups.length),work:null,radar_resume:false,deferred:(current.payload.deferred||[]).filter((x:Row)=>x.cursor!==i)}});
   if(!n)throw new Review("Session modifiée pendant traitement.");current=n;
  }
  return await handoff();
 }catch(e){
  if(e instanceof Hold||classifyFailure(e)==="rate_limit"){
   if(archivePhaseRetryable(current.payload.work))return await handoff();
  }
  if(authorized&&e instanceof Review&&archiveRadarUnavailable(e.message)&&current.payload.rights_ack===true&&safeRadarCheckpoint(current.payload.work)){
   const i=Number(current.payload.cursor||0),existing=(current.payload.deferred||[]) as Row[];
   const old=existing.find(x=>x.cursor===i),attempts=Number(old?.attempts||0)+1;
   if(plan.groups[i]&&attempts<=16){
    const deferred=[...existing.filter(x=>x.cursor!==i),{cursor:i,work:current.payload.work,attempts,next_at:d.clock()+30*60000}];
    const n=await d.cas(current,{payload:{...current.payload,deferred,work:null,radar_resume:false,result,cursor:nextArchiveCursor(current.payload,i,plan.groups.length),continuation:crypto.randomUUID()}});
    if(n)return n;
   }
  }
  // A definite group-local error may be parked, but only after confirming
  // there is no in-flight or uncertain write to replay. Global holds and
  // ambiguous external outcomes still stop the whole worker.
  if(authorized&&current.payload.rights_ack===true&&current.payload.work&&(e instanceof Review||classifyFailure(e)==="rejected")&&await d.canRetryArchive(current).catch(()=>false)){
   const i=Number(current.payload.cursor||0),existing=(current.payload.deferred||[]) as Row[];
   if(plan.groups[i]){
    const message=e instanceof Review?e.message:"Telegram a refusé l’opération.";
    const deferred=[...existing.filter(x=>x.cursor!==i),{cursor:i,work:current.payload.work,kind:"manual",manual_ready:false,attempts:1,next_at:d.clock(),reason:message}];
    const n=await d.cas(current,{payload:{...current.payload,deferred,work:null,radar_resume:false,result,cursor:nextArchiveCursor(current.payload,i,plan.groups.length),continuation:crypto.randomUUID()}});
    if(n)return n;
   }
  }
  if(authorized&&e instanceof Review&&!current.payload.work&&current.payload.rights_ack===true){
   const i=Number(current.payload.cursor||0),g=plan.groups[i];
   if(g){result.notes.push("Affiche "+(i+1)+" : "+e.message);const n=await d.cas(current,{payload:{...current.payload,result,cursor:nextArchiveCursor(current.payload,i,plan.groups.length),work:null}});if(n){current=n;return await handoff();}}
  }
  const message=e instanceof Review?e.message:e instanceof TelegramFailure?"Telegram a refusé "+e.method+" (code "+e.code+"). Aucun renvoi incertain.":"Interruption : aucun renvoi automatique ni suppression non vérifiée.";
  const final=await d.cas(current,{state:"review",payload:{...current.payload,result:{...result,notes:[...result.notes.filter((x:string)=>!archiveRadarUnavailable(x)),message]},continuation:null}});
  if(final){
   const auto=archiveAutomaticRetryAt(final,d.clock());
   if(auto!==null){
    if(!Number(final.payload.radar_retry_count||0))await d.send(api,s.owner_id,"⏳ CinéRadar indisponible. Copies et originaux conservés ; reprise automatique toutes les 30 minutes lorsque le service revient. Aucun nouveau transfert nécessaire.",MENU,"archive:"+s.batch_id+":radar_wait").catch(()=>{});
   }else await d.send(api,s.owner_id,stateText(final)+"\nLes copies confirmées sont conservées. Aucun renvoi incertain.",MENU,"archive:"+s.batch_id+":review:"+final.revision).catch(()=>{});
  }
 }
}

async function serveDownload(api:Api,m:Row,key:string){
 // Historical links are redirected; the main bot never delivers subscriber copies.
 const token=key.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,"$1-$2-$3-$4-$5");
 const receipt=(await db("receipts",{token:"eq."+token,stage:"in.(saved,published,deleted)",limit:1}))[0];
 if(!receipt||!receipt.archive_video||(receipt.stage==="saved"&&receipt.proof?.private_ready!==true)){await send(api,m.chat.id,"Archive indisponible.");return true;}
 try{
  const member=await api("getChatMember",{chat_id:receipt.source_chat,user_id:m.from.id});
  if(!["member","administrator","creator"].includes(member?.status))throw new Review("not_member");
  const url=await registerBundle(api,{chat_id:receipt.source_chat},{source_message:receipt.source_poster},[receipt],true);
  await send(api,m.chat.id,"Le téléchargement se fait désormais dans CinéRadar.",{inline_keyboard:[[{text:"⬇️ Télécharger dans CinéRadar",url,style:"success"}]]});
 }catch{await send(api,m.chat.id,"Accès indisponible. Rejoins le canal d’origine ou réessaie plus tard.");}
 return true;
}
export async function handleArchive(update:Row,api:Api):Promise<boolean>{
 const post=update.channel_post||update.edited_channel_post;
 if(post?.chat?.type==="channel"&&media(post)?.kind==="poster"){
  if((await routes()).some(r=>eq(r.chat_id,post.chat.id))||(await destinations()).some(r=>eq(r.chat_id,post.chat.id))){
   await rememberKeyboard(post);
  }
  return true;
 }
 const cb=update.callback_query,m=update.message||cb?.message;
 if(m?.chat?.type!=="private"||!Number.isSafeInteger(m.chat.id))return false;
 const uid=cb?.from?.id||m.from?.id;
 if(uid!==m.chat.id)return false;
 const txt=String(m.text||"").trim();
 const download=/^\/start(?:@[A-Za-z0-9_]+)?\s+arc_([a-f0-9]{32})$/i.exec(txt);
 if(download&&!cb)return serveDownload(api,m,download[1]);
 const command=txt.replace(/^(\/[a-z_]+)@[A-Za-z0-9_]+(?=\s|$)/i,"$1");
 let action=(cb?.data==="arc:open"?"/archivage":cb?.data)||({"📦 Archivage":"/archivage","📊 Statut":"/statut_archivage","✅ Terminer et archiver":"/terminer","❌ Annuler":"/annuler_archivage","/annuler":"/annuler_archivage"} as Row)[command]||command;
 const known=/^\/(?:start|menu|archivage|terminer|statut_archivage|annuler_archivage|droits_archivage|reprendre_archivage|journal_archivage|signatures_source|actualiser_archives|audit_archives)$/.test(action)||String(action).startsWith("arc:")||/^\/(?:episodes|associer|signature_source)(?:\s|$)/.test(action);
 const f=media(m),unsupported=cb?null:unsupportedArchiveMedia(m);
 if(!known&&!f&&!unsupported)return false;
 if(!await owner(api,uid)){if(cb)await answer(api,cb);return false;}
 await answer(api,cb);
 // Remove obsolete diagnostic keyboards only on the bot's own private messages.
 if(cb&&Number.isSafeInteger(m.message_id)&&m.from?.id===BOT_ID&&m.from?.is_bot===true&&obsoleteArchiveKeyboard(m.reply_markup)){
  try{await api("editMessageReplyMarkup",{chat_id:uid,message_id:m.message_id,reply_markup:{inline_keyboard:[]}});}catch{/* old message may already be cleared */}
 }
 let s=await session(uid);
 if(/^arc:(continue|finish|stop):[a-f0-9]{8}$/.test(action)){
  const [,op,tag]=action.split(":");
  if(!s||s.batch_id.slice(0,8)!==tag||op==="continue"&&s.state!=="review"||op==="finish"&&s.state!=="collecting"||op==="stop"&&s.state!=="collecting"){await send(api,uid,"Ce menu a expiré.",archiveStatusMarkup(s));return true;}
  action=op==="stop"?"/annuler_archivage":"/terminer";
 }
 if(action==="arc:proofqueue"||action==="arc:proofstatus"){try{if(action==="arc:proofstatus")await send(api,uid,legacyQueueText(parseLegacyProofQueue(await setting(LEGACY_QUEUE))),MENU);else if(active(s)||s?.payload?.work||s?.payload?.deferred?.length)throw new Review("Termine le lot actif avant ce contrôle.");else await startLegacyProofQueue(api,uid);}catch(e){await send(api,uid,e instanceof Review?e.message:"Vérification indisponible ; aucun envoi.",MENU);}return true;}
 if(action==="/audit_archives"||/^arc:auditpage:\d+$/.test(String(action))){try{if(active(s))throw new Review("Termine le lot d’archivage avant cet audit.");await legacyAuditMenu(api,uid,Number(String(action).split(":")[2])||0);}catch(e){await send(api,uid,e instanceof Review?e.message:"Audit indisponible ; aucune modification.",MENU);}return true;}
 if(action==="/actualiser_archives"||/^arc:oldpage:\d+$/.test(String(action))||/^arc:old(?:apply)?:-100\d+:\d+$/.test(String(action))){
  try{
   if(active(s))throw new Review("Termine le lot d’archivage avant cette opération.");
   if(action==="/actualiser_archives"||String(action).startsWith("arc:oldpage:"))await legacyMenu(api,uid,Number(String(action).split(":")[2])||0);
   else{const [,op,chat,mid]=String(action).split(":");await legacyPoster(api,uid,chat,Number(mid),op==="oldapply");}
  }catch(e){await send(api,uid,e instanceof Review?e.message:"Contrôle indisponible ou résultat incertain ; aucune relance automatique.",MENU);}
  return true;
 }
 if(unsupported&&!f&&!known){
  if(s?.state!=="collecting"||m.message_id<=s.payload.opened)return false;
  // No file IDs, filenames, captions or chat identifiers in diagnostic logs.
  console.warn("cinex_archive_unsupported_media",unsupported);
  await send(api,uid,"⚠️ Pièce jointe non prise en charge ou potentiellement exécutable : "+unsupported+". Aucun archivage de ce fichier.",MENU);
  return true;
 }
 if(action==="/signatures_source"||action==="arc:sigmenu"){
  const list=await routes();
  await send(api,uid,"Signatures promotionnelles par canal. Elles s’ajoutent aux règles globales ; les crédits sont conservés.",{inline_keyboard:[...list.map(x=>[{text:x.title+" ("+normalizeSignatures(x.cleanup_signatures).length+")",callback_data:"arc:sig:"+x.code}]),[{text:"Retour",callback_data:"arc:status"}]]});return true;
 }
 if(String(action).startsWith("arc:sig:")){
  const code=String(action).split(":")[2],source=(await routes()).find(r=>r.code===code);
  if(!source){await send(api,uid,"Canal introuvable.",MENU);return true;}
  const lines=normalizeSignatures(source.cleanup_signatures);
  await send(api,uid,source.title+"\n"+(lines.join("\n")||"Aucune signature locale.")+"\nPour remplacer ces règles, envoie /signature_source "+code+" | première signature puis une signature exacte par ligne. Utilise - après | pour vider.",{inline_keyboard:[[{text:"Retour",callback_data:"arc:sigmenu"}]]});return true;
 }
 if(/^\/signature_source(?:\s|$)/.test(action)&&!cb){
  const match=String(action).match(/^\/signature_source\s+([a-zA-Z0-9_-]+)\s*\|\s*([\s\S]*)$/);
  if(!match){await send(api,uid,"Format : /signature_source code | signature exacte",MENU);return true;}
  const source=(await routes()).find(r=>r.code===match[1]);
  if(!source){await send(api,uid,"Canal introuvable.",MENU);return true;}
  if(s?.state==="running"){await send(api,uid,"Termine l’archivage en cours avant de modifier les règles.",MENU);return true;}
  const lines=match[2].trim()==="-"?[]:match[2].split("\n").map(x=>x.trim()).filter(Boolean);
  if(lines.length>30||lines.some(x=>x.length>200)){await send(api,uid,"Maximum 30 signatures de 200 caractères par canal.",MENU);return true;}
  const patched=await db("sources",{code:"eq."+source.code},"PATCH",{cleanup_signatures:normalizeSignatures(lines)});
  await send(api,uid,patched.length===1?"✅ Signatures enregistrées pour "+source.title+".":"Configuration non confirmée.",MENU);return true;
 }
 if(action==="/journal_archivage"||/^arc:journal:\d+$/.test(String(action))){
  const page=Math.min(10000,Math.max(0,Number(String(action).split(":")[2])||0)),size=10;
  const src=await routes();
  const rows=await db("events",{scope:"in.(archive_session,archive_receipt)",or:"(owner_id.eq."+uid+",and(scope.eq.archive_receipt,owner_id.is.null))",select:"id,occurred_at,scope,event,owner_id,current_state,detail",order:"id.desc",offset:page*size,limit:size+1});
  const lines=rows.slice(0,size).map(x=>{
   const channel=src.find(r=>eq(r.chat_id,x.detail?.source_chat));
   return new Date(x.occurred_at).toISOString().slice(0,19).replace("T"," ")+" · "+(x.scope==="archive_receipt"?"Reçu vidéo":"Lot")+" · "+stateLabel(x.current_state)+(channel?" · "+channel.title.slice(0,45):"")+(Number.isInteger(x.detail?.cursor)?" · étape "+x.detail.cursor:"");
  });
  await send(api,uid,"📒 Journal des archives — page "+(page+1)+"\n"+(lines.join("\n")||"Aucun événement.")+"\nLes références privées et les clés d’accès ne sont pas affichées.",{inline_keyboard:[[...(page>0?[{text:"◀",callback_data:"arc:journal:"+(page-1)}]:[]),...(rows.length>size?[{text:"▶",callback_data:"arc:journal:"+(page+1)}]:[]),{text:"Retour",callback_data:"arc:status"}]]});return true;
 }
 if(action==="/droits_archivage"||action==="arc:rights"){
  const src=await routes(),ds=await destinations(),codes=new Set((s?.payload?.items||[]).map((i:Row)=>i.category));
  const relevant=src.filter(x=>codes.size?codes.has(x.code):x.code==="films");
  const lines:string[]=[];
  for(const r of relevant.slice(0,3)){
   for(const [route,isSource] of [[r,true],[ds.find(d=>d.code===r.destination_code),false]] as [Row|undefined,boolean][]){
    if(!route){lines.push("Vidéothèque non associée.");continue;}
    try{const c=await verifyChannel(api,route,isSource);lines.push((isSource?"Source : ":"Vidéothèque : ")+route.title+"\nAdministration : oui · Publier : "+(c.rights.post?"oui":"non")+" · Modifier : "+(c.rights.edit?"oui":"non")+" · Supprimer : "+(c.rights.remove?"oui":"non"));}catch(e){lines.push(e instanceof Review?e.message:"Contrôle Telegram indisponible pour "+route.title);}
   }
  }
  await send(api,uid,"🔎 Droits d’archivage (lecture seule)\n"+lines.join("\n\n")+(relevant.length>3?"\nTrois sources affichées.":"")+"\nLe retrait des originaux reste suspendu.",MENU);return true;
 }
 if(["/start","/menu"].includes(action)){await send(api,uid,"🎬 CINÉX — MENU PRINCIPAL\n📦 Archivage : transfère une affiche puis le ou les fichiers associés.\nTermine le lot pour le traiter.",MENU);return true;}
 if(/^arc:new(?:ok)?:/.test(action)){
  const [,op,tag,rev]=action.split(":");
  if(!s||!["partial","review"].includes(s.state)||s.batch_id.slice(0,8)!==tag){await send(api,uid,"Ce menu a expiré.",archiveStatusMarkup(s));return true;}
  if(op==="new"){
   await send(api,uid,"Arrêter ce lot et commencer un nouveau ? Les copies, reçus, liens et le dossier de reprise seront conservés. Les boutons non finalisés resteront en attente ; aucune suppression ni relance automatique.",{inline_keyboard:[[{text:"✅ Confirmer le nouveau lot",callback_data:"arc:newok:"+tag+":"+s.revision}],[{text:"↩ Conserver le lot",callback_data:"arc:status"}]]});return true;
  }
  if(String(s.revision)!==rev){await send(api,uid,"Le lot a changé. Actualise son état.",archiveStatusMarkup(s));return true;}
  const lock=await takeLease();if(!lock){await send(api,uid,"Traitement en cours. Réessaie après son arrêt.",archiveStatusMarkup(s));return true;}
  try{
   const current=await session(uid);
   if(!current||current.batch_id!==s.batch_id||current.revision!==s.revision||!["partial","review"].includes(current.state)){await send(api,uid,"Le lot a changé. Actualise son état.",archiveStatusMarkup(current));return true;}
   const key="cinex_closed_archive:"+uid+":"+current.batch_id+":"+current.revision,value=JSON.stringify(current);
   const written=await db("settings",{on_conflict:"key"},"POST",{key,value},"resolution=ignore-duplicates,return=representation");
   const stored=written[0]||(await db("settings",{key:"eq."+key,limit:1}))[0];
   if(stored?.value!==value)throw new Review("Sauvegarde du lot non confirmée ; aucun remplacement.");
   const n=await cas(current,{batch_id:crypto.randomUUID(),state:"collecting",payload:{items:[],opened:m.message_id,result:{},rights_ack:false}});
   if(!n)throw new Review("Le lot a changé ; aucun remplacement.");
   await send(api,uid,"✅ Ancien lot conservé. Nouveau lot ouvert : envoie une affiche puis ses vidéos.",MENU);
  }finally{await releaseLease(lock);}
  return true;
 }
 if(action==="/archivage"){
  if(active(s)){await send(api,uid,stateText(s),archiveStatusMarkup(s));if(s.state==="choosing")await nextChoice(api,s);return true;}
  if(s?.state==="review"&&(archiveAutomaticRetryAt(s)!==null||s.payload.deferred?.length||s.payload.work)){await send(api,uid,"Lot conservé. Aucun nouveau transfert nécessaire. Choisis de continuer ou de commencer un nouveau lot.\n"+stateText(s),archiveStatusMarkup(s));return true;}
  if((s?.state==="partial"||s?.state==="review")&&!archiveBatchFinished(s)){await send(api,uid,"Ton ancien lot est conservé. Choisis une action.",archiveStatusMarkup(s));return true;}
  const payload={items:[],opened:m.message_id,result:{},rights_ack:false};
  const n={owner_id:uid,batch_id:crypto.randomUUID(),state:"collecting",payload,revision:0,updated_at:now()};
  if(s){const ok=await cas(s,n);if(!ok)throw new Review("session_conflict");}
  else await db("sessions",{},"POST",n);
  await send(api,uid,"📦 Mode archivage ouvert. Transfère les messages ORIGINAUX : affiche, puis vidéo(s), puis nouvelle affiche.\nPour indiquer le nombre attendu, utilise /episodes 8 après une affiche.\n✅ Terminer et archiver confirme que tu as les droits sur les médias. Les vidéos qui suivent une affiche lui sont associées dans l’ordre. Le bot vérifie les copies et ajoute les boutons à l’affiche originale ; il ne retire que les vidéos vérifiées que Telegram autorise à supprimer (moins de 48 h). Les boutons connus sont conservés. Si Telegram ne les restitue pas, les boutons d’archive les remplacent. Les contrôles peuvent créer de brefs transferts silencieux dans cette conversation.",MENU);
  return true;
 }
 if(/^\/episodes(?:\s|$)/.test(action)&&!cb){
  if(s?.state!=="collecting"){await send(api,uid,"Ouvre /archivage et transfère une affiche avant d’indiquer le nombre d’épisodes.",MENU);return true;}
  const count=Number(String(action).split(/\s+/)[1]);
  if(!Number.isInteger(count)||count<0||count>120){await send(api,uid,"Format : /episodes 8 (0 pour retirer le total).",MENU);return true;}
  const items=[...(s.payload.items||[])],poster=items.filter(x=>x.kind==="poster").sort((a,b)=>b.owner_message-a.owner_message)[0];
  if(!poster)throw new Review("Transfère une affiche avant d’indiquer le total.");
  const n=await cas(s,{payload:{...s.payload,items:items.map(x=>eq(x.owner_message,poster.owner_message)?{...x,expected_count:count||null}:x)}});
  await send(api,uid,n?"Total attendu enregistré pour la dernière affiche : "+(count||"non renseigné"):"Lot modifié, réessaie.",MENU);return true;
 }
 if(action==="/reprendre_archivage"||action==="arc:restart"){
  if(!s||!["partial","complete"].includes(s.state)||s.payload.work){await send(api,uid,"Aucun ancien lot terminé ou partiel à reprendre. Consulte /statut_archivage.",MENU);return true;}
  await send(api,uid,"Reprendre le lot conservé ("+s.payload.items.length+" messages) ? Les reçus existants seront contrôlés. Confirme que tu disposes des droits de republication ; les originaux admissibles seront retirés seulement après vérification.",{inline_keyboard:[[{text:"Confirmer la reprise",callback_data:"arc:restartok:"+s.batch_id.slice(0,8)}],[{text:"Retour",callback_data:"arc:status"}]]});return true;
 }
 if(String(action).startsWith("arc:restartok:")){
  if(!s||!["partial","complete"].includes(s.state)||s.payload.work||String(action).split(":")[2]!==s.batch_id.slice(0,8)){await send(api,uid,"Lot modifié ; reprise refusée.",MENU);return true;}
  const plan=groupItems(s.payload.items||[]);
  for(const g of plan.groups){
   const records=await db("receipts",{source_chat:"eq."+g.poster.source_chat,source_poster:"eq."+g.poster.source_message});
   if(records.some(r=>!(["published","deleted"].includes(r.stage)||(r.stage==="saved"&&r.proof?.private_ready===true)))){await send(api,uid,"Reçu incertain : reprise automatique refusée.",MENU);return true;}
  }
  const n=await cas(s,{state:"collecting",payload:{...s.payload,work:null,continuation:null,rights_ack:false}});
  if(n)await closeBatch(api,n);return true;
 }
 if(action==="arc:reviewgroup"){
  if(!s||s.state!=="review"||s.payload.work){await send(api,uid,"Association modifiable uniquement avant toute écriture du groupe.",MENU);return true;}
  const g=groupItems(s.payload.items||[]).groups[Number(s.payload.cursor||0)];
  if(!g){await send(api,uid,"Groupe introuvable.",MENU);return true;}
  const head=first(g.poster.caption).slice(0,150)||"Affiche sans titre";
  const lines=g.videos.map((v:Row,i:number)=>(i+1)+". "+(first(v.caption)||v.name||"Sans titre").slice(0,100));
  await send(api,uid,"Affiche : "+head+"\nVidéos dans l’ordre :\n"+lines.join("\n")+"\nSi tu as vérifié personnellement cette association et les droits : /associer Film ou /associer Partie 1, Partie 2 ou /associer S01E01, S01E02. Un libellé par vidéo.",{inline_keyboard:[[{text:"Retour",callback_data:"arc:status"}]]});return true;
 }
 if(/^\/associer(?:\s|$)/.test(action)&&!cb){
  if(!s||s.state!=="review"||s.payload.work){await send(api,uid,"Association modifiable uniquement avant toute écriture.",MENU);return true;}
  const g=groupItems(s.payload.items||[]).groups[Number(s.payload.cursor||0)];
  if(!g){await send(api,uid,"Groupe introuvable.",MENU);return true;}
  let labels;try{labels=manualArchiveLabels(g,String(action).replace(/^\/associer\s*/,""));}catch(e){await send(api,uid,e instanceof Review?e.message:"Association invalide.",MENU);return true;}
  const manual_labels=labels.map((l,i)=>({label:l.label,unique:g.videos[i].unique,message:g.videos[i].source_message}));
  const items=s.payload.items.map((x:Row)=>eq(x.owner_message,g.poster.owner_message)?{...x,manual_labels}:x);
  const n=await cas(s,{payload:{...s.payload,items}});
  if(n)await send(api,uid,"Association enregistrée : "+labels.map(l=>l.label).join(", ")+". Clique sur Terminer et archiver.",MENU);return true;
 }
 if(String(action).startsWith("arc:retry:")){
  if(!s||s.state!=="review"||s.payload.rights_ack!==true||String(action).split(":")[2]!==s.batch_id.slice(0,8)||!await canRetryArchive(s)){await send(api,uid,"Reprise refusée : écriture incertaine ou lot modifié.",MENU);return true;}
  const n=await cas(s,{state:"running",payload:{...s.payload,result:{...s.payload.result,notes:(s.payload.result?.notes||[]).filter((x:string)=>!archiveRadarUnavailable(x))},continuation:crypto.randomUUID()}});
  if(n)await launch(api,n);return true;
 }
 if(action==="/statut_archivage"||action==="arc:status"){
  if(s&&interruptedArchive(s)){
   const lock=await takeLease();
   if(lock)try{const fresh=await session(uid);if(fresh&&interruptedArchive(fresh))s=await cas(fresh,archiveReviewPatch(fresh))||fresh;}finally{await releaseLease(lock);}
  }
  const waiting=s&&archiveAutomaticRetryAt(s)!==null;
  await send(api,uid,stateText(s)+(waiting?"\nReprise automatique en attente de CinéRadar.":""),archiveStatusMarkup(s));if(s?.state==="choosing")await nextChoice(api,s);return true;
 }
 if(action==="/annuler_archivage"){
  if(s&&["review","partial"].includes(s.state)){await send(api,uid,"Tu peux arrêter ce lot sans effacer les fichiers ni les reçus.",archiveStatusMarkup(s));return true;}
  if(s&&["collecting","choosing"].includes(s.state)){
   await send(api,uid,"Abandonner ce lot d’archivage ? Aucun message des canaux ne sera supprimé.",{inline_keyboard:[[{text:"Confirmer",callback_data:"arc:cancel:"+s.batch_id.slice(0,8)},{text:"Conserver",callback_data:"arc:keep:"+s.batch_id.slice(0,8)}]]});return true;
  }
  await send(api,uid,s?.state==="running"?"Traitement déjà lancé ; impossible d’annuler une opération en cours.":"Aucun lot actif.",MENU);return true;
 }
 if(String(action).startsWith("arc:cancel:")||String(action).startsWith("arc:keep:")){
  const [,op,tag]=String(action).split(":");
  if(!s||s.batch_id.slice(0,8)!==tag||!["collecting","choosing"].includes(s.state)){await send(api,uid,"Ce menu a expiré.",MENU);return true;}
  if(op==="cancel"){const n=await cas(s,{state:"cancelled"});await send(api,uid,n?"Lot annulé.":"État modifié.",MENU);}
  else{await send(api,uid,stateText(s),MENU);if(s.state==="choosing")await nextChoice(api,s);}
  return true;
 }
 if(action==="/terminer"){
  if(s?.state==="review"&&s.payload.rights_ack===true&&!s.payload.work&&s.payload.deferred?.length){
   const deferred=s.payload.deferred.map((x:Row)=>x.kind==="manual"&&x.work&&archivePhaseRetryable(x.work)?{...x,manual_ready:true,attempts:1,next_at:Date.now()}:safeRadarCheckpoint(x.work)?{...x,attempts:Math.min(Number(x.attempts)||1,15),next_at:Date.now()}:x);
   const n=await cas(s,{state:"running",payload:{...s.payload,deferred,continuation:crypto.randomUUID()}});
   if(n)await launch(api,n);return true;
  }
  if(s?.state==="review"&&s.payload.rights_ack===true&&await canRetryArchive(s)){
   if(archiveAutomaticRetryAt(s)!==null){await send(api,uid,"⏳ CinéRadar indisponible ; reprise automatique, sans retransfert.",MENU);return true;}
   const n=await cas(s,{state:"running",payload:{...s.payload,continuation:crypto.randomUUID()}});
   if(n)await launch(api,n);return true;
  }
  if(s?.state!=="collecting"){await send(api,uid,stateText(s),archiveStatusMarkup(s));return true;}
  await closeBatch(api,s);return true;
 }
 if(String(action).startsWith("arc:dest:")){
  if(s?.state!=="choosing"){await send(api,uid,"Choix expiré.",MENU);return true;}
  const [, ,tag,selectedSource,code]=String(action).split(":");
  const missing=s.payload.missing?.[0];
  if(tag!==s.batch_id.slice(0,8)||!missing||selectedSource!==missing){await send(api,uid,"Choix expiré.",MENU);return true;}
  const source=(await routes()).find(x=>x.code===missing),dest=(await destinations()).find(x=>x.code===code);
  if(!source||!dest||eq(source.chat_id,dest.chat_id))throw new Review("Destination invalide.");
  await verifyChannel(api,dest,false);
  const selected=await db("sources",{code:"eq."+missing,destination_code:"is.null"},"PATCH",{destination_code:code});
  if(!selected.length&&!(await routes()).some(r=>r.code===missing&&r.destination_code===code))throw new Review("Destination modifiée.");
  const rest=s.payload.missing.slice(1);
  const n=await cas(s,{state:rest.length?"choosing":"running",payload:{...s.payload,missing:rest,continuation:rest.length?null:crypto.randomUUID()}});
  if(!n)return true;
  if(rest.length)await nextChoice(api,n);else await launch(api,n);
  return true;
 }
 if(f&&!cb&&s?.state==="review"){await send(api,uid,"Un lot est conservé. Continue-le ou ouvre un nouveau lot ; ce transfert n’a pas été ajouté.",archiveStatusMarkup(s));return true;}
 if(f&&!cb&&s?.state==="collecting"){
  if(m.message_id<=s.payload.opened)return true;
  const o=m.forward_origin;
  if(o?.type!=="channel"||o.chat?.type!=="channel"||!channel(o.chat.id)||!Number.isSafeInteger(o.message_id)||!f.unique||!f.file||m.has_protected_content){await send(api,uid,"⚠️ Transfère le message original avec son canal d’origine visible.",MENU);return true;}
  const source=(await routes()).find(r=>eq(r.chat_id,o.chat.id));
  if(!source){await send(api,uid,"⚠️ Ce canal est exclu ou non autorisé.",MENU);return true;}
  for(let attempts=0;attempts<6;attempts++){
   if(!s||s.state!=="collecting")return true;
   const items=s.payload.items||[];
   if(items.some((x:Row)=>eq(x.source_chat,o.chat.id)&&x.source_message===o.message_id))return true;
   if(items.length>=160){await send(api,uid,"Lot limité à 160 messages. Termine-le avant de continuer.",MENU);return true;}
   const item={...f,owner_message:m.message_id,source_chat:id(o.chat.id),source_message:o.message_id,original_date:o.date,category:source.code,caption:m.caption||"",entities:m.caption_entities||[],markup:m.reply_markup||null};
   if(await cas(s,{payload:{...s.payload,items:[...items,item]}}))return true;
   s=await session(uid);
  }
  throw new Error("archive_concurrent_intake");
 }
 return known;
}

export async function drainArchive(api:Api,uid?:number):Promise<boolean>{
 if(!await ready())return false;
 const lock=await takeLease();if(!lock)return false;
 let next:Row|undefined;
 try{
  const q:Row={state:"eq.running","payload->>continuation":"not.is.null",order:"updated_at.asc",limit:1};
  if(uid!==undefined)q.owner_id="eq."+uid;
  let s:Row|null|undefined=(await db("sessions",q))[0];
  if(!s&&uid===undefined){
   const stale=await db("sessions",{state:"eq.running","payload->>continuation":"is.null",updated_at:"lt."+new Date(Date.now()-15*60000).toISOString(),order:"updated_at.asc",limit:1});
   const abandoned=stale[0];
   if(abandoned&&interruptedArchive(abandoned)&&await owner(api,abandoned.owner_id)){
    const reviewed=await cas(abandoned,archiveReviewPatch(abandoned));
    if(reviewed)await send(api,reviewed.owner_id,"⚠️ Archivage interrompu. Reçus conservés ; consulte /statut_archivage. Aucun renvoi automatique.",managerMenu,"archive:"+reviewed.batch_id+":interrupted:"+reviewed.revision).catch(()=>{});
    return !!reviewed;
   }
   const waiting=await db("sessions",{state:"eq.review","payload->>rights_ack":"eq.true",order:"updated_at.asc",limit:20});
   const candidate=waiting.find(x=>{const at=archiveAutomaticRetryAt(x);return at!==null&&at<=Date.now();});
   if(candidate&&await owner(api,candidate.owner_id)&&await canRetryArchive(candidate)){
    const payload=candidate.payload;
    s=await cas(candidate,{state:"running",payload:{...payload,radar_retry_count:payload.work?Number(payload.radar_retry_count||0)+1:Number(payload.radar_retry_count||0),result:{...payload.result,notes:payload.result.notes.filter((x:string)=>!archiveRadarUnavailable(x))},continuation:crypto.randomUUID()}});
   }
  }
  if(!s||typeof s.payload?.continuation!=="string")return false;
  const n=await cas(s,{payload:{...s.payload,continuation:null}});
  if(!n)return false;
  next=await processBatch(api,n);
  try{
   const observed=next||await session(n.owner_id);
   if(observed&&eq(observed.batch_id,n.batch_id))await db("settings",{on_conflict:"key"},"POST",{key:"cinex_last_archive_progress_v21",value:JSON.stringify({at:now(),state:observed.state,cursor:observed.payload?.cursor||0,phase:observed.payload?.work?.phase||null})},"resolution=merge-duplicates,return=minimal");
  }catch{console.warn("cinex_archive_progress_telemetry_failed");}
 }finally{await releaseLease(lock);}
 if(next){
  const key=await setting("scheduler_key");if(!key)return true;
  const response=await fetch(DB_URL+"/functions/v1/telegram-membership",{method:"POST",headers:{"Content-Type":"application/json","x-cinex-archive-internal":key},body:JSON.stringify({owner:next.owner_id,batch:next.batch_id,nonce:next.payload.continuation}),signal:AbortSignal.timeout(10000)});
  if(!response.ok)console.error("cinex_archive_handoff_deferred");
 }
 return true;
}
export async function archiveContinuation(req:Request,api:Api):Promise<Response|null>{
 const key=req.headers.get("x-cinex-archive-internal");
 if(key===null)return null;
 const reply=(status:number)=>new Response(JSON.stringify({ok:status===200}),{status,headers:{"Content-Type":"application/json"}});
 if(req.method!=="POST"||key!==await setting("scheduler_key"))return reply(401);
 try{
  const {owner:uid,batch,nonce}=await req.json();
  if(!Number.isSafeInteger(uid)||typeof batch!=="string"||typeof nonce!=="string")return reply(400);
  const s=await session(uid);
  if(!s||s.state!=="running"||s.batch_id!==batch||s.payload.continuation!==nonce)return reply(200);
  wait(drainArchive(api,uid).catch(()=>console.error("cinex_archive_continuation_interrupted")));
  return reply(200);
 }catch{return reply(503);}
}

export async function archivePreflight(api:Api){
 const me=await api("getMe",{});
 const src=await routes(),dest=await destinations();
 let films_permissions:Row={available:false};
 try{const f=src.find(r=>r.code==="films"),d=dest.find(r=>r.code===f?.destination_code);if(f&&d){const a=await api("getChatMember",{chat_id:f.chat_id,user_id:BOT_ID}),b=await api("getChatMember",{chat_id:d.chat_id,user_id:BOT_ID});films_permissions={available:true,source:archivePermissions(a),destination:archivePermissions(b)};}}catch{/* diagnostic only */}
 return {films_permissions,ok:me?.id===BOT_ID&&String(me?.username||"").toLowerCase()===BOT_NAME&&src.length===12&&dest.length>=6,
  bot:me?.username,source_count:src.length,configured_count:src.filter(r=>r.destination_code).length,destination_count:dest.length};
}

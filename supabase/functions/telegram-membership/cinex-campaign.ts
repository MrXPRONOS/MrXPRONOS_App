// Pure campaign scheduling primitives. UTC matches Togo; no implicit local-time shifts.
type R=Record<string,any>;
export type Schedule={frequency:"daily"|"weekly"|"monthly"|"interval";days:number[];interval?:number;times:string[];start:string;end:string|null;rotation:"fixed"|"sequence"|"random";dynamicTargets?:boolean;visibilityHours?:number};
const DAY=86400000,DAY_NAMES=["dim","lun","mar","mer","jeu","ven","sam"];
const DATE=/^\d{4}-\d{2}-\d{2}$/;
const TIME=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
const dateOnly=(n:number)=>new Date(n).toISOString().slice(0,10);
function validDate(s:string){return DATE.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"))&&dateOnly(Date.parse(s+"T00:00:00Z"))===s;}
export function parseCampaignSchedule(raw:string,clock=Date.now()):Schedule|null{
 const parts=raw.trim().toLowerCase().split(/\s+/),frequency=parts.shift(),today=dateOnly(clock);
 let f:Schedule["frequency"],days:number[]=[];
 if(frequency==="quotidien"||frequency==="daily"){f="daily";}
 else if(frequency==="hebdo"||frequency==="weekly"){
  f="weekly";const tokens=(parts.shift()||"").split(",");
  days=[...new Set(tokens.map(x=>DAY_NAMES.indexOf(x)))].sort((a,b)=>a-b);
  if(!days.length||days.some(x=>x<0))return null;
 }else if(frequency==="mensuel"||frequency==="monthly"){
  f="monthly";const tokens=(parts.shift()||"").split(",");
  if(tokens.some(x=>!/^(?:[1-9]|[12]\d|3[01])$/.test(x)))return null;
  days=[...new Set(tokens.map(Number))].sort((a,b)=>a-b);
 }else if(frequency==="intervalle"){
  f="interval";const n=parts.shift()||"";if(!/^(?:[2-9]|[1-8]\d|90)$/.test(n))return null;days=[Number(n)];
 }else return null;
 const rawTimes=(parts.shift()||"").split(",");
 if(rawTimes.length>4||rawTimes.some(x=>!TIME.test(x)))return null;
 const times=[...new Set(rawTimes)].sort();
 const mins=times.map(x=>Number(x.slice(0,2))*60+Number(x.slice(3)));
 // Keep recurring campaigns spaced at least one hour apart.
 if(mins.some((n,i)=>i>0&&n-mins[i-1]<60)||(mins.length>1&&1440+mins[0]-mins.at(-1)!<60))return null;
 let start=today,end:string|null=null,rotation:Schedule["rotation"]="fixed",dynamicTargets=false,visibilityHours=0;
 const used=new Set<string>();
 for(const part of parts){
  const [key,value,...extra]=part.split("=");if(!value||extra.length||used.has(key))return null;used.add(key);
  if(key==="debut"&&validDate(value))start=value;
  else if(key==="fin"&&validDate(value))end=value;
  else if(key==="rotation"&&["fixe","sequence","aleatoire"].includes(value))rotation=value==="fixe"?"fixed":value==="sequence"?"sequence":"random";
  else if(key==="destinations"&&["fixes","dynamiques"].includes(value))dynamicTargets=value==="dynamiques";
  else if(key==="duree"&&(value==="permanente"||/^(?:[1-9]|[1-3]\d|4[0-7])$/.test(value)))visibilityHours=value==="permanente"?0:Number(value);
  else return null;
 }
 if(start<today||start>dateOnly(clock+365*DAY)||end!==null&&(end<start||end>dateOnly(clock+366*DAY)))return null;
 const s:Schedule={frequency:f,days,times,start,end,rotation,...(dynamicTargets?{dynamicTargets:true}:{}),...(visibilityHours?{visibilityHours}:{}),...(f==="interval"?{interval:days[0]}:{})};
 return nextCampaignOccurrence(s,clock+60000)!==null?s:null;
}
export function campaignVisibilityHours(s:unknown):number|null{
 const n=(s as R|undefined)?.visibilityHours;
 return n===undefined||n===0?0:typeof n==="number"&&Number.isInteger(n)&&n>=1&&n<=47?n:null;
}
export function validCampaignSchedule(s:Schedule|undefined){
 if(!s||!["daily","weekly","monthly","interval"].includes(s.frequency)||!["fixed","sequence","random"].includes(s.rotation)||!validDate(s.start)||s.end!==null&&(!validDate(s.end)||s.end<s.start)||!Array.isArray(s.days)||!Array.isArray(s.times)||!s.times.length||s.times.length>4||s.times.some(t=>typeof t!=="string"||!TIME.test(t))||new Set(s.times).size!==s.times.length||campaignVisibilityHours(s)===null)return false;
 if(s.dynamicTargets!==undefined&&typeof s.dynamicTargets!=="boolean")return false;
 const mins=s.times.map(t=>Number(t.slice(0,2))*60+Number(t.slice(3))).sort((a,b)=>a-b);
 if(mins.some((n,i)=>i>0&&n-mins[i-1]<60)||mins.length>1&&1440+mins[0]-mins.at(-1)!<60)return false;
 if(s.frequency==="weekly"&&(!s.days.length||s.days.some(d=>!Number.isInteger(d)||d<0||d>6)))return false;
 if(s.frequency==="monthly"&&(!s.days.length||s.days.some(d=>!Number.isInteger(d)||d<1||d>31)))return false;
 if(s.frequency==="interval"&&(!Number.isInteger(s.interval)||Number(s.interval)<2||Number(s.interval)>90))return false;
 return true;
}
export function nextCampaignOccurrence(s:Schedule,after:number):string|null{
 if(!validCampaignSchedule(s))return null;
 if(campaignVisibilityHours(s)===null||!["daily","weekly","monthly","interval"].includes(s.frequency)||s.frequency==="interval"&&(!Number.isInteger(s.interval)||Number(s.interval)<2||Number(s.interval)>90)||!Array.isArray(s.days)||s.frequency==="weekly"&&!s.days.some(d=>Number.isInteger(d)&&d>=0&&d<=6)||s.frequency==="monthly"&&!s.days.some(d=>Number.isInteger(d)&&d>=1&&d<=31)||!Number.isFinite(after)||!validDate(s.start)||s.end!==null&&!validDate(s.end)||!s.times.length||s.times.some(t=>!TIME.test(t)))return null;
 const first=Math.max(Date.parse(s.start+"T00:00:00Z"),Math.floor(after/DAY)*DAY);
 for(let i=0;i<=367;i++){
  const day=first+i*DAY,date=dateOnly(day),d=new Date(day);
  if(s.end!==null&&date>s.end)return null;
  if(s.frequency==="interval"&&Math.round((day-Date.parse(s.start+"T00:00:00Z"))/DAY)%s.interval! !==0)continue;
  if(s.frequency==="weekly"&&!s.days.includes(d.getUTCDay()))continue;
  if(s.frequency==="monthly"&&!s.days.includes(d.getUTCDate()))continue;
  for(const t of [...s.times].sort()){
   const at=Date.parse(date+"T"+t+":00Z");
   if(at>after)return new Date(at).toISOString();
  }
 }
 return null;
}
export function scheduleText(s:Schedule){
 const label=s.frequency==="daily"?"Tous les jours":s.frequency==="weekly"?"Chaque "+s.days.map(x=>DAY_NAMES[x]).join(", "):s.frequency==="interval"?"Tous les "+s.interval+" jours":"Les "+s.days.join(", ")+" du mois";
 return label+" · "+s.times.join(", ")+" UTC\nDébut : "+s.start+" · Fin : "+(s.end||"manuelle")+"\nContenu : "+(s.rotation==="fixed"?"identique à chaque fois":s.rotation==="sequence"?"rotation séquentielle":"rotation aléatoire déterministe")+"\nDestinations : "+(s.dynamicTargets?"listes dynamiques autorisées":"fixes")+"\nVisibilité : "+(s.visibilityHours?s.visibilityHours+" h (retrait des copies autorisées)":"permanente");
}
export function campaignSlot(c:R,clock=Date.now()){
 if(c.status!=="active")return "inactive";
 if(c.rights_ack!==true||!c.next_at||!validCampaignSchedule(c.schedule))return "invalid";
 const due=Date.parse(c.next_at);
 if(!Number.isFinite(due))return "invalid";
 if(due>clock)return "future";
 return clock-due>15*60000?"missed":"due";
}
export async function campaignJobId(id:string,slot:string){
 const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode("cinex-campaign-v1:"+id+":"+slot)));
 const hex=[...bytes.slice(0,16)].map(b=>b.toString(16).padStart(2,"0")).join("");
 return hex.slice(0,8)+"-"+hex.slice(8,12)+"-5"+hex.slice(13,16)+"-a"+hex.slice(17,20)+"-"+hex.slice(20,32);
}
export function campaignItems(items:R[],rotation:Schedule["rotation"],runs:number,slot:string){
 if(rotation==="fixed")return structuredClone(items);
 if(!items.length)return [];
 let index=Math.max(0,Math.trunc(runs)||0)%items.length;
 if(rotation==="random"){let hash=2166136261;for(const ch of slot){hash=Math.imul(hash^ch.charCodeAt(0),16777619);}index=(hash>>>0)%items.length;}
 return [structuredClone(items[index])];
}
export function campaignTargetsValid(config:R,list:R|R[]|undefined,inventory:R[]){
 if(!list||config.mode!=="simple")return false;
 if(!Array.isArray(list)&&!config.source_list_ids){
  if(list.active!==true||list.mode!=="simple"||String(config.id)!==String(list.id)||String(config.owner_id)!==String(list.owner_id)||!Array.isArray(config.targets)||!config.targets.length||config.targets.length>100||!Array.isArray(list.targets))return false;
  const targets=config.targets.map(String),current=new Set(list.targets.map(String));
  return new Set(targets).size===targets.length&&targets.every((id:string)=>current.has(id)&&inventory.some(c=>String(c.chat_id)===id&&c.role==="distribution"));
 }
 return snapshotTargetsAllowed(config,Array.isArray(list)?list:[list],inventory,config.owner_id);
}


import {paginate,compactJobDashboard,stateLabel,combinePublicationLists,publicationListIds,snapshotTargetsAllowed} from "./cinex-manager-ui.ts";
type Api=(method:string,data:R)=>Promise<any>;
type DB=(table:string,query?:R,method?:string,data?:any,prefer?:string)=>Promise<R[]>;
type Dependencies={
 db:DB; channels:()=>Promise<R[]>; listBy:(uid:number,id:string)=>Promise<R|undefined>;
 setting:(key:string)=>Promise<string|undefined>; expiryEnabled?:()=>Promise<boolean>;
 channelTotals?:(uid:number,id:string,from:string|null,to:string|null)=>Promise<R[]>;
 lists?:(uid:number)=>Promise<R[]>; totals?:(uid:number,id:string|null,from:string|null,to:string|null)=>Promise<R>; profileSnapshot?:(uid:number,config:R)=>Promise<R>; wake?:(id:string)=>void; previewItem?:(api:Api,uid:number,item:R,config:R)=>Promise<any>; takeLease:()=>Promise<string|null>; releaseLease:(lease:string)=>Promise<any>;
 assertContent:(items:R[],config:R)=>void; preflightTargets:(config:R)=>unknown;
 begin:(uid:number,state:string,payload:R)=>Promise<R>; change:(s:R,state:string,payload:R,renew?:boolean)=>Promise<R>;
 notify?:(api:Api,key:string,uid:number,text:string,markup?:R)=>Promise<any>;
 say:(api:Api,uid:number,text:string,markup?:R)=>Promise<any>; btn:(text:string,callback_data:string)=>R;
 kb:(rows:R[][])=>R; action:(s:R,op:string,v?:string)=>string; Review:new(message:string)=>Error;
};
const META="campaign_meta:",PAYLOAD="campaign_payload:",uuid=(x:unknown)=>/^[a-f0-9-]{36}$/.test(String(x));
const now=()=>new Date().toISOString(),eq=(a:unknown,b:unknown)=>String(a)===String(b);
const cut=(x:unknown,n=40)=>[...String(x||"")].slice(0,n).join("");
const HELP="Indique la fréquence et les heures UTC (Togo).\nquotidien 08:00,18:00\nhebdo lun,mer,ven 12:00\nmensuel 1,15 09:00\nintervalle 3 09:00 (tous les 3 jours)\nOptions : debut=AAAA-MM-JJ fin=AAAA-MM-JJ rotation=fixe|sequence|aleatoire destinations=fixes|dynamiques duree=permanente|1..47\nDurées temporaires uniquement si le retrait sécurisé est activé.\n4 horaires maximum par jour, espacés d’au moins 1 h. En rotation, chaque message doit être une publicité autonome. /annuler pour quitter.";
export function effectiveCampaignConfig(config:R,current:R|R[]|undefined,inventory:R[],dynamic=false){
 if(!dynamic)return campaignTargetsValid(config,current,inventory)?config:null;
 if(!current)return null;
 try{
  const ls=Array.isArray(current)?current:[current],union=combinePublicationLists(ls,inventory,config.owner_id);
  const ids=publicationListIds(config);
  if(ids.length!==ls.length||ids.some((id,i)=>id!==String(ls[i].id))||union.mode!=="simple"||config.mode!=="simple")return null;
  return {...config,targets:union.targets,source_list_ids:ids};
 }catch{return null;}
}
export function appendCampaignAudit(c:R,previous:R|undefined,at:string){
 const fields=["name","status","schedule","activated_at","target_ids","content_revision"];
 const changes=previous?fields.filter(k=>JSON.stringify(c[k])!==JSON.stringify(previous[k])):["creation"];
 return [...(Array.isArray(previous?.audit)?previous.audit:[]),...(changes.length?[{at,changes}]:[])].slice(-100);
}
export function sharedCampaignTargets(a:unknown,b:unknown){
 return Array.isArray(a)&&Array.isArray(b)&&a.some(x=>b.some(y=>eq(x,y)));
}
export function campaignJobConflict(config:R,job:R,slot:string,clock=Date.now()){
 if(job.state==="cancelled"||!job.stats?.campaign_id||!sharedCampaignTargets(config.targets,job.config?.targets))return false;
 if(["queued","running"].includes(job.state))return true;
 const at=Date.parse(job.stats.campaign_slot),due=Date.parse(slot);
 return Number.isFinite(at)&&Number.isFinite(due)&&Math.abs(at-due)<15*60000&&Math.abs(clock-at)<30*60000;
}
export function campaignConflict(a:R,b:R,clock=Date.now()){
 if(b.status!=="active"||a.id===b.id||!Array.isArray(a.target_ids)||!Array.isArray(b.target_ids)||!a.target_ids.some((id:unknown)=>b.target_ids.some((x:unknown)=>eq(x,id))))return false;
 // Compare the next 31 days, not just the first occurrence.
 const horizon=clock+31*DAY;let x=nextCampaignOccurrence(a.schedule,clock-15*60000),y=nextCampaignOccurrence(b.schedule,clock-15*60000);
 for(let i=0;i<260&&x&&y;i++){
  const n=Date.parse(x),m=Date.parse(y);if(Math.min(n,m)>horizon)return false;
  if(Math.abs(n-m)<15*60000)return true;
  if(n<m)x=nextCampaignOccurrence(a.schedule,n);else y=nextCampaignOccurrence(b.schedule,m);
 }
 return false;
}
// Count intended deliveries, confirmed receipts and uncertainty separately.
export function campaignDeliveryCounts(job:R,receipts:R[]){
 const targets=Array.isArray(job.config?.targets)?[...new Set(job.config.targets.map(String))]:[];
 const items=Array.isArray(job.items)?job.items:[];
 const keys=new Set(items.map((i:R)=>"item:"+i.id));
 const relevant=new Map<string,R>();
 for(const r of receipts){
  if(!eq(r.job_id,job.id)||!targets.includes(String(r.chat_id))||!keys.has(String(r.item_key)))continue;
  const k=String(r.chat_id)+":"+r.item_key,old=relevant.get(k);
  if(!old||r.stage==="confirmed"&&Number(r.message_id)>0)relevant.set(k,r);
 }
 let confirmed=0,uncertain=0;
 for(const r of relevant.values()){if(r.stage==="confirmed"&&Number(r.message_id)>0)confirmed++;else uncertain++;}
 const planned=targets.length*keys.size;
 const remaining=Math.max(0,planned-confirmed-uncertain);
 const terminal=["complete","partial","review","cancelled"].includes(job.state);
 return {planned,confirmed,uncertain,pending:terminal?0:remaining,not_sent:terminal?remaining:0,failed_steps:new Set(Array.isArray(job.stats?.failed_tasks)?job.stats.failed_tasks:[]).size};
}
export function campaignReportPeriod(days:number,clock=Date.now()){
 if(![0,1,7,30].includes(days)||!Number.isFinite(clock))throw Error("Période invalide.");
 const midnight=Math.floor(clock/DAY)*DAY;
 return {from:days?new Date(midnight-(days-1)*DAY).toISOString():null,to:new Date(clock).toISOString(),label:days===0?"Toutes les occurrences":days===1?"Aujourd’hui (UTC)":days+" jours calendaires UTC"};
}
export function validChannelReport(rows:unknown):rows is R[]{
 if(!Array.isArray(rows))return false;
 const keys=new Set<string>();
 for(const r of rows){
  if(!r||typeof r.chat_id!=="string"||keys.has(r.chat_id)||!["planned","confirmed","uncertain","pending","not_sent"].every(k=>Number.isSafeInteger(r[k])&&r[k]>=0)||r.confirmed+r.uncertain+r.pending+r.not_sent!==r.planned)return false;
  keys.add(r.chat_id);
 }
 return true;
}
export function reportCountsText(n:R){
 const fields=["jobs","completed_jobs","partial_jobs","review_jobs","planned","confirmed","uncertain","pending","not_sent","failed_steps"];
 if(fields.some(k=>!Number.isSafeInteger(n[k])||n[k]<0)||n.confirmed+n.uncertain+n.pending+n.not_sent!==n.planned)throw Error("Rapport incohérent.");
 return n.jobs+" occurrences · "+n.completed_jobs+" terminées · "+n.partial_jobs+" partielles · "+n.review_jobs+" à vérifier\n"+n.confirmed+"/"+n.planned+" envois confirmés\n"+n.uncertain+" incertains · "+n.pending+" en attente · "+n.not_sent+" non envoyés\nÉtapes signalées en échec : "+n.failed_steps;
}
export function closedReportPeriod(kind:"daily"|"weekly",clock=Date.now()){
 const midnight=Math.floor(clock/DAY)*DAY;
 const monday=midnight-((new Date(midnight).getUTCDay()+6)%7)*DAY;
 const end=kind==="weekly"?monday:midnight,start=end-(kind==="weekly"?7:1)*DAY;
 return {from:new Date(start).toISOString(),to:new Date(end).toISOString(),slot:new Date(end).toISOString().slice(0,10)};
}
export function dueReportKinds(clock:number,config:R,seen:R){
 const d=new Date(clock);
 if(d.getUTCHours()!==8)return [];
 return (["daily","weekly"] as const).filter(kind=>config[kind]===true&&(kind==="daily"||d.getUTCDay()===1)&&seen[kind]!==closedReportPeriod(kind,clock).slot);
}
export function reportCsv(n:R,from:string|null,to:string|null){
 reportCountsText(n);
 const fields=["jobs","completed_jobs","partial_jobs","review_jobs","planned","confirmed","uncertain","pending","not_sent","failed_steps"];
 const range=(x:string|null)=>x===null?"":new Date(x).toISOString();
 return "\uFEFFdebut_utc;fin_utc;"+fields.join(";")+"\r\n"+[range(from),range(to),...fields.map(k=>n[k])].join(";")+"\r\n";
}
export function extraRunAllowed(c:R,clock=Date.now()){
 const next=Date.parse(c.next_at||"");
 return c.status==="active"&&c.rights_ack===true&&Number.isFinite(next)&&next-clock>=3600000;
}
export function campaignNoticeText(job:R,successNotices=false){
 if(job.state==="complete"&&!successNotices||!["complete","partial","review"].includes(job.state))return null;
 const stats=job.stats||{},notes=[...new Set((Array.isArray(stats.notes)?stats.notes:[]).filter((x:unknown)=>typeof x==="string").map((x:string)=>cut(x,240)))];
 const confirmed=new Set(Array.isArray(stats.completed)?stats.completed:[]).size,failed=new Set(Array.isArray(stats.failed_tasks)?stats.failed_tasks:[]).size;
 return (job.state==="complete"?"✅ Campagne terminée":"⚠️ Campagne à vérifier")+"\n"+cut(job.config?.name||"Campagne",60)+"\nÉtapes confirmées : "+confirmed+" · étapes signalées en échec : "+failed+(notes.length?"\n"+notes.slice(0,8).join("\n")+(notes.length>8?"\nAutres anomalies : "+(notes.length-8):""):"")+(job.state!=="complete"?"\nAucun renvoi incertain n’est automatique. Consulte le lot.":"");
}
export function createCampaignEngine(d:Dependencies){
 const {db,channels,listBy,setting,takeLease,releaseLease,assertContent,preflightTargets,begin,change,say,btn,kb,action,Review}=d;
 async function sourceLists(uid:number,config:R){
  if(!config.source_list_ids)return listBy(uid,config.id);
  const ids=publicationListIds(config),ls=await Promise.all(ids.map(id=>listBy(uid,id)));
  if(ls.some(l=>!l))return undefined;return ls as R[];
 }
 async function sourceUnion(uid:number,config:R){
  const current=await sourceLists(uid,config);
  if(!current)throw new Review("Liste ou listes indisponibles.");
  return combinePublicationLists(Array.isArray(current)?current:[current],await channels(),uid);
 }
 const REPORT="campaign_reports:";
 async function readReport(uid:number){
  const r=(await db("settings",{key:"eq."+REPORT+uid,limit:1}))[0];
  if(!r)return {daily:false,weekly:false,success:false,seen:{},enabled:false};
  const p=JSON.parse(r.value);if(!eq(p.owner_id,uid))throw new Review("Rapports non autorisés.");
  return p;
 }
 async function saveReport(uid:number,p:R){
  const row={...p,owner_id:uid,enabled:p.daily===true||p.weekly===true};
  const rs=await db("settings",{on_conflict:"key"},"POST",{key:REPORT+uid,value:JSON.stringify(row)},"resolution=merge-duplicates,return=representation");
  if(rs.length!==1)throw new Review("Réglage des rapports non confirmé.");
 }
 async function reportMenu(api:Api,uid:number){
  const p=await readReport(uid);
  await say(api,uid,"📊 Rapports automatiques privés\nQuotidien : "+(p.daily?"activé":"désactivé")+"\nHebdomadaire : "+(p.weekly?"activé":"désactivé")+"\nNotifications de réussite : "+(p.success===true?"activées":"désactivées (anomalies uniquement)")+"\nÀ 08 h UTC, le bilan porte sur la journée précédente ou la semaine lundi–dimanche précédente. Aucun envoi dans les canaux."+ (p.last_error?"\nDernière anomalie : "+p.last_error:""),kb([[btn("Quotidien : "+(p.daily?"désactiver":"activer"),"pub:reportdaily:"+(p.daily?"0":"1"))],[btn("Hebdomadaire : "+(p.weekly?"désactiver":"activer"),"pub:reportweekly:"+(p.weekly?"0":"1"))],[btn("Réussites : "+(p.success===true?"désactiver":"activer"),"pub:reportsuccess:"+(p.success===true?"0":"1"))],[btn("Bilan global","pub:reportglobal:0"),btn("Exporter CSV","pub:reportexport:0")],[btn("Retour","pub:campaigns:0")]]));
 }
 async function reportTick(api:Api){
  if(!d.totals)return false;
  const uid=Number(await setting("manager_owner_id"));if(!Number.isSafeInteger(uid)||uid<=0)return false;
  const p=await readReport(uid),clock=Date.now(),kind=dueReportKinds(clock,p,p.seen||{})[0];
  if(!kind)return false;
  const period=closedReportPeriod(kind,clock);
  const n=await d.totals(uid,null,period.from,period.to),msg="📊 Rapport "+(kind==="daily"?"quotidien":"hebdomadaire")+" — campagnes\n"+period.from.slice(0,10)+" → "+period.to.slice(0,10)+" (fin exclue)\n"+reportCountsText(n);
  // Reserve before Telegram write. An ambiguous response never causes automatic duplicate.
  const reserved={...p,seen:{...p.seen,[kind]:period.slot},last_error:"Envoi non confirmé"};
  await saveReport(uid,reserved);
  try{const sent=await api("sendMessage",{chat_id:uid,text:msg,disable_web_page_preview:true});if(!eq(sent?.chat?.id,uid)||!Number.isSafeInteger(sent?.message_id))throw Error("Reçu absent");await saveReport(uid,{...reserved,last_error:null});}
  catch{console.warn("cinex_private_report_uncertain");}
  return true;
 }
 async function rows(uid?:number){
  const records:R[]=[];
  for(let offset=0;;offset+=100){
   const page=await db("settings",{key:"like."+META+"*",order:"key.asc",offset,limit:100});
   records.push(...page);
   if(page.length<100)break;
   if(offset>=4900)throw new Review("Inventaire campagnes trop volumineux ; aucun résultat tronqué.");
  }
  const out:R[]=[];for(const row of records){try{const c=JSON.parse(row.value);if(uuid(c.id)&&row.key===META+c.id&&(uid===undefined||eq(c.owner_id,uid)))out.push(c);}catch{/* invalid record is not scheduled */}}
  return out;
 }
 async function read(id:string,uid?:number){
  if(!uuid(id))return undefined;
  const row=(await db("settings",{key:"eq."+META+id,limit:1}))[0];if(!row)return undefined;
  try{const c=JSON.parse(row.value);return c.id===id&&(uid===undefined||eq(c.owner_id,uid))?c:undefined;}catch{return undefined;}
 }
 async function payload(c:R){
  const row=(await db("settings",{key:"eq."+PAYLOAD+c.id,limit:1}))[0];
  if(!row)throw new Review("Contenu de campagne indisponible.");
  const p=JSON.parse(row.value);
  if(p.id!==c.id||!eq(p.owner_id,c.owner_id)||!Array.isArray(p.items)||!p.items.length||p.items.length>20||p.config?.mode!=="simple")throw new Review("Contenu de campagne invalide.");
  return p;
 }
 async function save(c:R){
  const previous=await read(c.id,Number(c.owner_id)),at=now();
  const rs=await db("settings",{key:"eq."+META+c.id},"PATCH",{value:JSON.stringify({...c,audit:appendCampaignAudit(c,previous,at),updated_at:at})});
  if(rs.length!==1)throw new Review("Campagne modifiée ou indisponible.");
 }
 async function saveWithContent(c:R,p:R,create:boolean){
  const previous=create?undefined:await read(c.id,Number(c.owner_id));
  const next={...c,audit:appendCampaignAudit(c,previous,now())};
  const rs=await db("settings",{on_conflict:"key"},"POST",[{key:META+c.id,value:JSON.stringify(next)},{key:PAYLOAD+c.id,value:JSON.stringify({id:c.id,owner_id:c.owner_id,config:p.list,items:p.items})}],(create?"resolution=ignore-duplicates":"resolution=merge-duplicates")+",return=representation");
  if(rs.length!==2)throw new Review("Campagne déjà enregistrée ou écriture non confirmée.");
 }
 async function locked<T>(f:()=>Promise<T>){
  const lease=await takeLease();if(!lease)throw new Review("Le gestionnaire traite déjà une opération ; réessaie depuis le menu.");
  try{return await f();}finally{await releaseLease(lease);}
 }
 const status=(c:R)=>({active:"🟢 Active",paused:"⏸ Suspendue",finished:"✅ Terminée",stopped:"⏹ Arrêtée",review:"⚠️ À vérifier"} as R)[c.status]||"À vérifier";
 async function show(api:Api,uid:number,page=0){
  const cs=(await rows(uid)).sort((a,b)=>Number(b.status==="active")-Number(a.status==="active")||String(a.name).localeCompare(String(b.name),"fr")),p=paginate(cs,page,8);
  await say(api,uid,"📢 Campagnes automatiques — "+cs.length+"\nPour créer : choisis une liste SIMPLE, puis « Créer une campagne ». Les contenus doivent être autorisés pour les publications récurrentes.",kb([...p.rows.map(c=>[btn(status(c)+" · "+cut(c.name,35),"pub:campinfo:"+c.id)]),[...(p.page>0?[btn("◀","pub:campaigns:"+(p.page-1))]:[]),...(p.page+1<p.pages?[btn("▶","pub:campaigns:"+(p.page+1))]:[]),btn("Mes listes","pub:lists")],[btn("➕ Nouvelle campagne","pub:campnew:0"),btn("📚 Bibliothèque","pub:camplibrary:0")],[btn("📊 Rapports automatiques","pub:reportmenu")],[btn("⏸ Suspendre toutes","pub:campall"),btn("Menu","pub:menu")]]));
 }
 async function detail(api:Api,uid:number,c:R){
  const p=await payload(c),label=c.status==="active"?"Suspendre":"Reprendre";
  const jobs=await db("jobs",{owner_id:"eq."+uid,"stats->>campaign_id":"eq."+c.id,select:"id,state,paused,run_at,stats",order:"created_at.desc",limit:200});
  const totals=compactJobDashboard(jobs);
  await say(api,uid,"📢 "+c.name+"\n"+status(c)+" · "+p.config.targets.length+" canaux · "+p.items.length+" messages\n"+scheduleText(c.schedule)+"\nProchain envoi : "+(c.next_at||"aucun")+"\nOccurrences créées : "+(c.runs||0)+" · créneaux ignorés : "+(c.skipped||0)+"\nLots récents (200 max) : "+totals.complete+" terminés, "+totals.partial+" partiels, "+totals.review+" à vérifier."+(c.last_error?"\n⚠️ "+cut(c.last_error,180):"")+"\n"+(c.schedule.visibilityHours?"Seules les copies de cette campagne dont le reçu est confirmé peuvent être retirées à échéance.":"Les messages restent permanents."),kb([
   ...(["active","paused","review"].includes(c.status)?[[btn(label,"pub:camptoggle:"+c.id)]]:[]),
   ...(c.status==="active"?[[btn("⚡ Publication exceptionnelle","pub:campnow:"+c.id)]]:[]),
   [btn("🗓 Horaires","pub:campedit:"+c.id),btn("✏️ Nom","pub:camprename:"+c.id)],
   [btn("Remplacer le contenu","pub:campreplace:"+c.id),btn("Dupliquer","pub:campduplicate:"+c.id)],
   [btn("Destinations","pub:campdest:"+c.id),btn("Journal","pub:campaudit:"+c.id)],
   [btn("📊 Bilan global","pub:campstat:"+c.id+":0"),btn("Aperçu du contenu","pub:camppreview:"+c.id+":0")],[btn("Bilan par occurrence","pub:campcounts:"+c.id+":0")],
   [btn("Rapports","pub:campreport:"+c.id+":0"),...(c.last_job?[btn("Dernier lot","pub:job:"+c.last_job)]:[])],
   ...(c.status!=="stopped"?[[btn("⏹ Arrêter","pub:campstop:"+c.id)]]:[]),
   [btn("Actualiser","pub:campinfo:"+c.id),btn("Retour","pub:campaigns:0")]
  ]));
 }
 async function currentConflict(candidate:R,uid:number){
  const inventory=await channels();
  for(const other of await rows(uid)){
   if(other.id===candidate.id||other.status!=="active")continue;
   const stored=await payload(other),actual=effectiveCampaignConfig(stored.config,await sourceLists(uid,stored.config),inventory,other.schedule.dynamicTargets===true);
   if(!actual)throw new Review("Destinations d’une autre campagne active non confirmées.");
   if(campaignConflict(candidate,{...other,target_ids:actual.targets.map(String)}))return true;
  }
  return false;
 }
 async function conflictingJob(uid:number,config:R,slot:string,id:string,clock:number){
  // Active jobs are checked even if their planned slot is old.
  const active=await db("jobs",{owner_id:"eq."+uid,id:"neq."+id,"stats->>campaign_id":"not.is.null",state:"in.(queued,running)",limit:101});
  if(active.length>100)throw new Review("Trop de lots actifs ; contrôle de conflit incomplet.");
  const recent=await db("jobs",{owner_id:"eq."+uid,id:"neq."+id,"stats->>campaign_slot":"gte."+new Date(Date.parse(slot)-15*60000).toISOString(),limit:101});
  if(recent.length>100)throw new Review("Trop de créneaux voisins ; contrôle incomplet.");
  return [...active,...recent].some(j=>campaignJobConflict(config,j,slot,clock));
 }
 async function advance(c:R,slot:string,clock:number,job?:string,reason?:string){
  const next=nextCampaignOccurrence(c.schedule,Math.max(clock,Date.parse(slot)));
  await save({...c,next_at:next,status:next?"active":"finished",last_slot:slot,...(job?{last_job:job,runs:(c.runs||0)+1,last_error:null}:{skipped:(c.skipped||0)+1,last_skip:reason||"Créneau dépassé"})});
 }
 // Called under the existing manager lease: never creates a second sending engine.
 // A terminal job is persisted before notification. A failed Telegram response is
 // never replayed blindly: receipts and the dashboard remain authoritative.
 async function notice(api:Api,j:R){
  if(!j.stats?.campaign_id)return;
  try{
   const uid=Number(await setting("manager_owner_id"));if(!Number.isSafeInteger(uid)||uid<=0||!eq(uid,j.owner_id))return;
   const success=j.state==="complete"&&(await readReport(uid)).success===true;
   const msg=campaignNoticeText(j,success);if(!msg)return;
   const markup=kb([[btn("Voir le lot","pub:job:"+j.id)],[btn("Campagne","pub:campinfo:"+j.stats.campaign_id)]]);
   if(d.notify)await d.notify(api,"campaign_job:"+j.id+":"+j.state,uid,msg,markup);else await say(api,uid,msg,markup);
  }catch{console.warn("cinex_campaign_notice_uncertain");}
 }
 async function markReview(c:R,reason:string,api?:Api){
  await save({...c,status:"review",next_at:null,last_error:reason});
  if(!api)return;
  try{
   const uid=Number(await setting("manager_owner_id"));if(!Number.isSafeInteger(uid)||uid<=0||!eq(uid,c.owner_id))return;
   const msg="⚠️ Campagne suspendue pour vérification\n"+cut(c.name,60)+"\n"+reason+"\nAucune nouvelle occurrence avant validation.",markup=kb([[btn("Voir la campagne","pub:campinfo:"+c.id)]]);
   if(d.notify)await d.notify(api,"campaign_review:"+c.id+":"+String(c.updated_at||"").replace(/[^a-z0-9]/gi,""),uid,msg,markup);else await say(api,uid,msg,markup);
  }catch{console.warn("cinex_campaign_review_notice_uncertain");}
 }
 async function tick(api?:Api){
  const clock=Date.now(),cs=await rows();
  const c=cs.filter(c=>["due","missed","invalid"].includes(campaignSlot(c,clock))).sort((a,b)=>String(a.next_at).localeCompare(String(b.next_at)))[0];
  if(!c)return;
  const uid=Number(await setting("manager_owner_id"));
  if(!Number.isSafeInteger(uid)||uid<=0||!eq(uid,c.owner_id)||c.rights_ack!==true){await markReview(c,"Propriétaire ou droits non confirmés.",api);return;}
  const slot=String(c.next_at),state=campaignSlot(c,clock);
  if(state==="invalid"){await markReview(c,"Horaire invalide.",api);return;}
  const id=await campaignJobId(c.id,slot);
  const existing=(await db("jobs",{id:"eq."+id,owner_id:"eq."+uid,limit:1}))[0];
  if(existing){
   if(existing.stats?.campaign_id!==c.id||existing.stats?.campaign_slot!==slot)throw new Review("Identité d’occurrence incohérente.");
   await advance(c,slot,clock,id);return;
  }
  if(state==="missed"){await advance(c,slot,clock,undefined,"Créneau dépassé : aucun rattrapage en rafale.");return;}
  const activeJobs=await db("jobs",{owner_id:"eq."+uid,"stats->>campaign_id":"eq."+c.id,state:"in.(queued,running)",limit:1});
  if(activeJobs.length){await advance(c,slot,clock,undefined,"Lot précédent encore actif.");return;}
  if(c.last_job){
   const prev=(await db("jobs",{id:"eq."+c.last_job,owner_id:"eq."+uid,limit:1}))[0];
   if(prev&&["queued","running"].includes(prev.state)){await advance(c,slot,clock,undefined,"Lot précédent encore actif.");return;}
   if(prev&&["partial","review"].includes(prev.state)&&c.review_ack_job!==prev.id){await markReview(c,"Lot précédent à vérifier.",api);return;}
  }
  const p=await payload(c),l=await sourceLists(uid,p.config),config=effectiveCampaignConfig(p.config,l,await channels(),c.schedule.dynamicTargets===true);
  if(!config){
   await markReview(c,"Liste ou destinations modifiées.",api);return;
  }
  if(await conflictingJob(uid,config,slot,id,clock)){await markReview(c,"Conflit réel avec une autre campagne : lot actif ou créneau voisin sur les mêmes canaux.",api);return;}
  const visibility=campaignVisibilityHours(c.schedule);
  if(visibility===null||visibility>0&&(!d.expiryEnabled||!await d.expiryEnabled())){await markReview(c,"Retrait sécurisé indisponible : aucune nouvelle diffusion temporaire.",api);return;}
  const items=campaignItems(p.items,c.schedule.rotation,c.runs||0,slot);assertContent(items,config);preflightTargets(config);
  const result=await db("jobs",{on_conflict:"id"},"POST",{id,owner_id:uid,list_id:config.id,config:{...config,campaign_expiry_hours:visibility},items,state:"queued",run_at:now(),stats:{phase:"preflight",preflight_cursor:0,campaign_id:c.id,campaign_slot:slot,campaign_revision:c.content_revision||null}},"resolution=ignore-duplicates,return=representation");
  if(!result.length){const j=(await db("jobs",{id:"eq."+id,owner_id:"eq."+uid,limit:1}))[0];if(!j||j.stats?.campaign_id!==c.id||j.stats?.campaign_slot!==slot)throw new Review("Occurrence non confirmée.");}
  await advance({...c,target_ids:config.targets.map(String)},slot,clock,id);
 }
 async function allowed(j:R){
  if(!j.stats?.campaign_id)return true;
  const c=await read(j.stats.campaign_id,j.owner_id);
  if(!c||c.rights_ack!==true||!(c.status==="active"||c.status==="finished"&&c.last_job===j.id)||!Number.isFinite(Date.parse(j.stats.campaign_slot))||Date.parse(j.stats.campaign_slot)<Date.parse(c.activated_at||c.created_at))return false;
  if(!validCampaignSchedule(c.schedule)||j.stats.campaign_revision!==undefined&&j.stats.campaign_revision!==(c.content_revision||null))return false;
  const visibility=campaignVisibilityHours(c.schedule);
  if(visibility===null||Number(j.config.campaign_expiry_hours||0)!==visibility||visibility>0&&(!d.expiryEnabled||!await d.expiryEnabled()))return false;
  return campaignTargetsValid(j.config,await sourceLists(j.owner_id,j.config),await channels());
 }
 async function start(api:Api,s:R){
  if(s.payload.list?.mode!=="simple")throw new Review("Les campagnes récurrentes V1 sont réservées aux listes simples.");
  assertContent(s.payload.items||[],s.payload.list);
  if(s.payload.items.length>20)throw new Review("20 messages maximum par campagne.");
  const n=await change(s,"campaign_schedule",s.payload,true);await say(api,n.owner_id,HELP,kb([[btn("Annuler","pub:cancel")]]));
 }
 async function textInput(api:Api,uid:number,s:R,txt:string){
  if(s.state==="campaign_name"){
   if(txt==="/annuler"){await change(s,"idle",{},true);await say(api,uid,"Nom conservé.");return true;}
   if(!txt||txt.length>60||txt.startsWith("/"))throw new Review("Nom de 1 à 60 caractères.");
   const id=s.payload.campaign_id;
   await locked(async()=>{const c=await read(id,uid);if(!c)throw new Review("Campagne indisponible.");await save({...c,name:txt});});
   await change(s,"idle",{},true);const c=await read(id,uid);if(c)await detail(api,uid,c);return true;
  }
  if(s.state!=="campaign_schedule")return false;
  if(txt==="/annuler"){await change(s,"idle",{},true);await say(api,uid,"Campagne non modifiée.");return true;}
  const schedule=parseCampaignSchedule(txt);
  if(schedule&&s.payload.items?.some((i:R)=>i.relay_source)&&(schedule.dynamicTargets||schedule.visibilityHours)){await say(api,uid,"Les relais utilisent uniquement les destinations fixes validées et une durée permanente. Exemple : quotidien 08:00,18:00.");return true;}
  if(!schedule){await say(api,uid,"Horaire invalide.\n"+HELP);return true;}
  if(schedule.visibilityHours&&(!d.expiryEnabled||!await d.expiryEnabled())){await say(api,uid,"La suppression sécurisée est suspendue. Choisis duree=permanente ou conserve ton brouillon ; aucun envoi temporaire ne sera activé.");return true;}
  if(schedule.rotation!=="fixed"&&s.payload.items.length<2)throw new Review("Rotation : ajoute au moins deux messages publicitaires autonomes.");
  const config=effectiveCampaignConfig(s.payload.list,await sourceLists(uid,s.payload.list),await channels(),schedule.dynamicTargets===true);
  if(!config)throw new Review("Liste ou destinations indisponibles.");
  const snapshot=d.profileSnapshot?await d.profileSnapshot(uid,config):config;assertContent(s.payload.items,snapshot);
  const p={...s.payload,list:snapshot,schedule};s=await change(s,"campaign_review",p,true);
  await showReview(api,uid,s);return true;
 }
 async function showReview(api:Api,uid:number,s:R){
  const p=s.payload,schedule=p.schedule;
  if(s.state!=="campaign_review"||!validCampaignSchedule(schedule)||!Array.isArray(p.items)||!p.items.length||!Array.isArray(p.list?.targets))throw new Review("Brouillon de campagne invalide.");
  const cs=await channels(),names=p.list.targets.map((id:unknown)=>cs.find(c=>eq(c.chat_id,id))?.title||"Canal");
  await say(api,uid,"📢 Confirmation de campagne\n"+(p.campaign_name||p.list.name)+"\n"+p.list.targets.length+" canaux ("+(schedule.dynamicTargets?"listes dynamiques":"liste fixe")+") · "+Object.keys(p.list.channel_profiles||{}).length+" profils personnalisés · "+p.items.length+" messages\n"+names.slice(0,20).join(", ")+(names.length>20?" …":"")+"\n"+scheduleText(schedule)+"\nPremière occurrence : "+nextCampaignOccurrence(schedule,Date.now()+60000)+"\nEn confirmant, tu attestes les droits de republication et autorises les envois récurrents dans ces destinations."+(schedule.dynamicTargets?" Les canaux de diffusion ajoutés à ces listes seront également inclus lors des prochaines occurrences.":"")+(schedule.visibilityHours?" Tu autorises le retrait à échéance de ces seules copies publicitaires ; aucun original ni fichier privé ne sera supprimé.":" Aucune suppression automatique."),kb([[btn("✅ Activer la campagne",action(s,"campaignok"))],[btn("👁 Aperçu facultatif",action(s,"camppreview","0"))],[btn("Modifier les horaires",action(s,"campaignstart")),btn("Annuler","pub:cancel")]]));return true;
 }
 async function confirm(api:Api,uid:number,s:R){
  const p=s.payload;assertContent(p.items,p.list);if(p.items.length>20||p.list.mode!=="simple"||!p.schedule)throw new Review("Campagne invalide.");
  const next=nextCampaignOccurrence(p.schedule,Date.now()+60000);if(!next)throw new Review("Aucune occurrence future.");
  if(p.schedule.visibilityHours&&(!d.expiryEnabled||!await d.expiryEnabled()))throw new Review("Suppression sécurisée suspendue ; aucune activation temporaire.");
  const id=p.campaign_edit||s.nonce;
  await locked(async()=>{
   const l=await sourceLists(uid,p.list),current=effectiveCampaignConfig(p.list,l,await channels(),p.schedule.dynamicTargets===true);
   if(!current||JSON.stringify(current.targets.map(String).sort())!==JSON.stringify(p.list.targets.map(String).sort()))throw new Review("Destinations modifiées, recommence la confirmation.");
   if(d.profileSnapshot){const fresh=await d.profileSnapshot(uid,current);if(JSON.stringify(fresh.channel_profiles||{})!==JSON.stringify(p.list.channel_profiles||{}))throw new Review("Profils modifiés, recommence la confirmation.");}
   const old=p.campaign_edit?await read(id,uid):undefined;if(p.campaign_edit&&!old)throw new Review("Campagne introuvable.");
   if(old&&p.campaign_base_revision!==undefined&&p.campaign_base_revision!==(old.content_revision||null))throw new Review("Campagne modifiée depuis l’ouverture du brouillon.");
   if(!old&&(await rows(uid)).length>=50)throw new Review("Maximum 50 campagnes enregistrées.");
   if(old?.last_job){const last=(await db("jobs",{id:"eq."+old.last_job,owner_id:"eq."+uid,limit:1}))[0];if(last&&["queued","running"].includes(last.state))throw new Review("Un lot de cette campagne est encore actif.");}
   const c={id,owner_id:uid,name:cut(p.campaign_name||p.list.name,60),schedule:p.schedule,target_ids:p.list.targets.map(String),content_revision:s.nonce,status:"active",next_at:next,rights_ack:true,activated_at:now(),review_ack_job:old?.last_job||null,runs:old?.runs||0,skipped:old?.skipped||0,last_job:old?.last_job||null,created_at:old?.created_at||now(),updated_at:now()};
   if(await currentConflict(c,uid))throw new Review("Horaire en conflit avec une autre campagne sur les mêmes canaux (15 min minimum). Modifie les horaires.");
   await saveWithContent(c,p,!old);
  });
  await change(s,"idle",{},true);await say(api,uid,"✅ Campagne activée. Prochaine occurrence : "+next,kb([[btn("Voir la campagne","pub:campinfo:"+id)]]));return true;
 }
 async function destinations(api:Api,uid:number,s:R,page:number){
  const l=await sourceUnion(uid,s.payload.list);if(!l||l.mode!=="simple")throw new Review("Liste indisponible.");
  const available=(await channels()).filter(c=>c.role==="distribution"&&l.targets.some((id:unknown)=>eq(id,c.chat_id)));
  const p=paginate(available,page,10),selected=s.payload.list.targets.map(String);
  await say(api,uid,"Destinations de la campagne · "+selected.length+" sélectionnées\nSeuls les canaux autorisés de la liste sont proposés.",kb([...p.rows.map(c=>[btn((selected.includes(String(c.chat_id))?"✅ ":"▫️ ")+cut(c.title,38),action(s,"campdesttoggle",String(c.chat_id)+","+p.page))]),[...(p.page>0?[btn("◀",action(s,"campdestpage",String(p.page-1)))]:[]),...(p.page+1<p.pages?[btn("▶",action(s,"campdestpage",String(p.page+1)))]:[])],[btn("Tout sélectionner",action(s,"campdestall")),btn("Vider",action(s,"campdestnone"))],[btn("✅ Valider les destinations",action(s,"campdestdone"))],[btn("Annuler","pub:cancel")]]));
 }
 async function destinationAction(api:Api,uid:number,s:R,op:string,v:string){
  if(s.state==="campaign_extra"&&op==="campextraok"){
   const p=s.payload,id=await campaignJobId(p.campaign_id,"manual:"+s.nonce);
   await locked(async()=>{
    const existing=(await db("jobs",{id:"eq."+id,owner_id:"eq."+uid,limit:1}))[0];
    if(existing){if(existing.stats?.campaign_id!==p.campaign_id||existing.stats?.campaign_extra!==true)throw new Review("Identité de lot non confirmée.");return;}
    const c=await read(p.campaign_id,uid),clock=Date.now();
    if(!c||!extraRunAllowed(c,clock)||(c.content_revision||null)!==p.content_revision)throw new Review("Campagne modifiée ou prochaine occurrence trop proche.");
    const recent=await db("jobs",{owner_id:"eq."+uid,"stats->>campaign_id":"eq."+c.id,created_at:"gte."+new Date(clock-3600000).toISOString(),limit:1});
    const active=await db("jobs",{owner_id:"eq."+uid,"stats->>campaign_id":"eq."+c.id,state:"in.(queued,running)",limit:1});
    if(recent.length||active.length)throw new Review("Une occurrence récente ou active existe déjà.");
    const stored=await payload(c),config=effectiveCampaignConfig(stored.config,await sourceLists(uid,stored.config),await channels(),c.schedule.dynamicTargets===true);
    if(!config||JSON.stringify(config.targets.map(String).sort())!==JSON.stringify(p.targets.map(String).sort()))throw new Review("Destinations modifiées.");
    const visibility=campaignVisibilityHours(c.schedule);if(visibility===null||visibility>0&&(!d.expiryEnabled||!await d.expiryEnabled()))throw new Review("Retrait sécurisé indisponible.");
    const slot=new Date(clock).toISOString();
    if(await conflictingJob(uid,config,slot,id,clock))throw new Review("Un autre lot publicitaire utilise ces canaux.");
    const items=campaignItems(stored.items,c.schedule.rotation,c.runs||0,slot);
    assertContent(items,config);preflightTargets(config);
    const result=await db("jobs",{on_conflict:"id"},"POST",{id,owner_id:uid,list_id:config.id,config:{...config,campaign_expiry_hours:visibility},items,state:"queued",run_at:slot,stats:{phase:"preflight",preflight_cursor:0,campaign_id:c.id,campaign_slot:slot,campaign_extra:true,campaign_revision:c.content_revision||null}},"resolution=ignore-duplicates,return=representation");
    if(result.length!==1)throw new Review("Lot exceptionnel non confirmé.");
    // Keep the next regular slot and sequence rotation unchanged.
    await save({...c,last_job:id,extra_runs:(c.extra_runs||0)+1});
   });
   await change(s,"idle",{},true);await say(api,uid,"✅ Publication exceptionnelle mise en file. Horaires réguliers inchangés.",kb([[btn("Suivre le lot","pub:job:"+id)]]));d.wake?.(id);return true;
  }
  if(s.state==="campaign_review"&&op==="camppreview"){
   const p=s.payload,n=Math.max(0,Math.min(p.items.length-1,Number(v)||0));
   if(!d.previewItem||!p.items[n])throw new Review("Aperçu indisponible.");
   await say(api,uid,"Aperçu privé "+(n+1)+"/"+p.items.length,kb([
    [...(n>0?[btn("◀",action(s,"camppreview",String(n-1)))]:[]),...(n+1<p.items.length?[btn("▶",action(s,"camppreview",String(n+1)))]:[])],
    [btn("✅ Activer la campagne",action(s,"campaignok"))],[btn("Modifier les horaires",action(s,"campaignstart")),btn("Annuler","pub:cancel")]
   ].filter(row=>row.length)));
   await d.previewItem(api,uid,p.items[n],p.list);return true;
  }
  if(s.state!=="campaign_dest"||!["campdestpage","campdesttoggle","campdestall","campdestnone","campdestdone"].includes(op))return false;
  const p=s.payload,l=await sourceUnion(uid,p.list),inventory=await channels();
  if(!l||l.mode!=="simple"||!l.active)throw new Review("Liste indisponible.");
  const allowed=inventory.filter(c=>c.role==="distribution"&&l.targets.some((id:unknown)=>eq(id,c.chat_id))).map(c=>String(c.chat_id));
  let selected=p.list.targets.map(String).filter((id:string)=>allowed.includes(id)),page=0;
  if(op==="campdestpage"){await destinations(api,uid,s,Number(v)||0);return true;}
  if(op==="campdesttoggle"){const [id,pg]=v.split(",");if(!allowed.includes(id))throw new Review("Canal non autorisé.");selected=selected.includes(id)?selected.filter((x:string)=>x!==id):[...selected,id];page=Number(pg)||0;}
  if(op==="campdestall")selected=allowed;if(op==="campdestnone")selected=[];
  if(op==="campdestdone"){
   if(!selected.length)throw new Review("Sélectionne au moins un canal.");
   const n=await change(s,"campaign_schedule",{...p,list:{...l,targets:selected}},true);
   await say(api,uid,"Destinations sélectionnées. Confirme les horaires avant l’activation.\n"+scheduleText(p.schedule)+"\n"+HELP);return true;
  }
  const n=await change(s,"campaign_dest",{...p,list:{...l,targets:selected}});await destinations(api,uid,n,page);return true;
 }
 async function handle(api:Api,uid:number,s:R|undefined,raw:string){
  if(raw==="pub:reportmenu"){await reportMenu(api,uid);return true;}
  const toggle=raw.match(/^pub:report(daily|weekly|success):([01])$/);
  if(toggle){await locked(async()=>{const p=await readReport(uid);await saveReport(uid,{...p,[toggle[1]]:toggle[2]==="1"});});await reportMenu(api,uid);return true;}
  const global=raw.match(/^pub:report(global|export):(\d+)$/);
  if(global){
   if(!d.totals)throw new Review("Rapport indisponible.");
   const period=campaignReportPeriod(Number(global[2])),n=await d.totals(uid,null,period.from,period.to);
   if(global[1]==="export"){await api("cinexReportDocument",{chat_id:uid,csv:reportCsv(n,period.from,period.to)});return true;}
   const days=Number(global[2]);
   await say(api,uid,"📊 Toutes les campagnes — "+period.label+"\n"+reportCountsText(n),kb([[btn("Aujourd’hui","pub:reportglobal:1"),btn("7 jours","pub:reportglobal:7")],[btn("30 jours","pub:reportglobal:30"),btn("Tout","pub:reportglobal:0")],[btn("Exporter CSV","pub:reportexport:"+days)],[btn("Retour","pub:reportmenu")]]));return true;
  }
  const chooser=raw.match(/^pub:(campnew|camplibrary):(\d+)$/);
  if(chooser){
   const page=Number(chooser[2]),kind=chooser[1];
   const entries=kind==="campnew"?(await (d.lists?.(uid)||Promise.resolve([]))).filter(l=>l.active&&l.mode==="simple"):await rows(uid);
   const p=paginate(entries,page,8);
   await say(api,uid,kind==="campnew"?"📢 Choisis une liste de diffusion simple.":"📚 Bibliothèque des contenus de campagnes — "+entries.length,kb([
    ...p.rows.map(l=>[btn(cut(l.name,42),kind==="campnew"?"pub:campsend:"+l.id:"pub:camppreview:"+l.id+":0")]),
    [...(p.page>0?[btn("◀","pub:"+kind+":"+(p.page-1))]:[]),...(p.page+1<p.pages?[btn("▶","pub:"+kind+":"+(p.page+1))]:[])],
    ...(kind==="campnew"?[[btn("➕ Créer une liste","pub:campquick"),btn("Plusieurs listes","pub:campmulti")]]:[]),
    [btn("Retour","pub:campaigns:0")]
   ].filter(row=>row.length)));return true;
  }
  const page=raw.match(/^pub:campaigns:(\d+)$/);
  if(page){await show(api,uid,Number(page[1]));return true;}
  if(raw==="pub:campall"){await say(api,uid,"Suspendre toutes les campagnes actives ? Aucun message publié ne sera supprimé.",kb([[btn("Confirmer","pub:campallok"),btn("Retour","pub:campaigns:0")]]));return true;}
  if(raw==="pub:campallok"){
   let count=0;await locked(async()=>{for(const c of await rows(uid)){if(c.status==="active"){await save({...c,status:"paused",next_at:null});count++;}}});
   await say(api,uid,count+" campagne(s) suspendue(s).",kb([[btn("Mes campagnes","pub:campaigns:0")]]));return true;
  }
  const m=raw.match(/^pub:(campinfo|camptoggle|campstop|campstopok|campedit|camprename|campreplace|campduplicate|campreport|campdest|campaudit|campcounts|camppreview|campstat|campnow|campchannels):([a-f0-9-]{36})(?::(\d+))?$/);
  if(!m)return false;
  const [,op,id]=m,c=await read(id,uid);if(!c){await say(api,uid,"Campagne introuvable.");return true;}
  if(op==="campinfo"){await detail(api,uid,c);return true;}
  if(op==="campnow"){
   if(s&&s.state!=="idle")throw new Review("Termine ou annule ton brouillon actif.");
   if(!extraRunAllowed(c))throw new Review("La campagne doit être active et son prochain créneau à au moins une heure.");
   const p=await payload(c),config=effectiveCampaignConfig(p.config,await sourceLists(uid,p.config),await channels(),c.schedule.dynamicTargets===true);
   if(!config)throw new Review("Destinations non confirmées.");
   const n=await begin(uid,"campaign_extra",{campaign_id:id,content_revision:c.content_revision||null,targets:config.targets});
   await say(api,uid,"Publier exceptionnellement maintenant dans "+config.targets.length+" canaux ? Le prévol sera effectué et les horaires réguliers resteront inchangés.",kb([[btn("Confirmer cet envoi",action(n,"campextraok"))],[btn("Annuler","pub:cancel")]]));return true;
  }
  if(op==="camppreview"){
   const p=await payload(c),n=Math.max(0,Math.min(p.items.length-1,Number(m[3])||0));
   if(!d.previewItem)throw new Review("Aperçu indisponible.");
   await say(api,uid,"📚 "+c.name+" — contenu "+(n+1)+"/"+p.items.length+" (aperçu privé)",kb([
    [...(n>0?[btn("◀","pub:camppreview:"+id+":"+(n-1))]:[]),...(n+1<p.items.length?[btn("▶","pub:camppreview:"+id+":"+(n+1))]:[])],
    [btn("Dupliquer","pub:campduplicate:"+id),btn("Campagne","pub:campinfo:"+id)],[btn("Bibliothèque","pub:camplibrary:0")]
   ].filter(row=>row.length)));
   await d.previewItem(api,uid,p.items[n],p.config);return true;
  }
  if(op==="campchannels"){
   if(!d.channelTotals)throw new Review("Statistiques par canal indisponibles.");
   const rows=await d.channelTotals(uid,id,null,null);
   if(!validChannelReport(rows))throw new Review("Rapport par canal incohérent.");
   const inventory=await channels(),pg=paginate(rows,Number(m[3])||0,8);
   await say(api,uid,"📊 "+c.name+" — par canal, toutes les occurrences\n"+(pg.rows.map(r=>cut(inventory.find(x=>eq(x.chat_id,r.chat_id))?.title||"Canal "+r.chat_id,50)+"\n"+r.confirmed+"/"+r.planned+" confirmés · "+r.uncertain+" incertains · "+r.pending+" en attente · "+r.not_sent+" non envoyés").join("\n\n")||"Aucun envoi enregistré."),kb([[...(pg.page>0?[btn("◀","pub:campchannels:"+id+":"+(pg.page-1))]:[]),...(pg.page+1<pg.pages?[btn("▶","pub:campchannels:"+id+":"+(pg.page+1))]:[]),btn("Retour","pub:campstat:"+id+":0")]]));return true;
  }
  if(op==="campstat"){
   if(!d.totals)throw new Review("Statistiques globales indisponibles.");
   const period=campaignReportPeriod(Number(m[3])||0);
   const n=await d.totals(uid,id,period.from,period.to);
   await say(api,uid,"📊 "+c.name+"\n"+period.label+" (lots créés pendant la période)\n"+reportCountsText(n)+"\nAucun échantillonnage ; les envois incertains restent séparés.",kb([
    [btn("Aujourd’hui","pub:campstat:"+id+":1"),btn("7 jours","pub:campstat:"+id+":7")],
    [btn("30 jours","pub:campstat:"+id+":30"),btn("Tout","pub:campstat:"+id+":0")],
    [btn("Par occurrence","pub:campcounts:"+id+":0"),btn("Par canal","pub:campchannels:"+id+":0")],[btn("Retour","pub:campinfo:"+id)]
   ]));return true;
  }
  if(op==="campcounts"){
   // Read a stable page of five occurrences; page-by-page receipts, never a truncated global total.
   const page=Math.min(10000,Number(m[3])||0),size=5;
   const jobs=await db("jobs",{owner_id:"eq."+uid,"stats->>campaign_id":"eq."+id,order:"created_at.desc,id.desc",offset:page*size,limit:size+1});
   const lines:string[]=[];
   for(const j of jobs.slice(0,size)){
    const receipts:R[]=[];
    for(let offset=0;;offset+=500){
     const batch=await db("receipts",{job_id:"eq."+j.id,order:"chat_id.asc,item_key.asc",offset,limit:500});
     receipts.push(...batch);if(batch.length<500)break;
     if(offset>=2000)throw new Review("Trop de reçus pour ce lot : consulter le journal.");
    }
    const n=campaignDeliveryCounts(j,receipts);
    lines.push(String(j.stats?.campaign_slot||j.created_at).slice(0,16).replace("T"," ")+" UTC — "+stateLabel(j.state,j.paused)+"\n"+n.confirmed+"/"+n.planned+" confirmés · "+n.uncertain+" incertains · "+n.pending+" en attente · "+n.not_sent+" non envoyés\nÉtapes signalées en échec : "+n.failed_steps);
   }
   await say(api,uid,"📊 Bilan par occurrence — "+c.name+"\n"+(lines.join("\n\n")||"Aucun envoi enregistré.")+"\nUn envoi incertain n’est jamais compté comme réussi.",kb([
    ...jobs.slice(0,size).map(j=>[btn("Détail "+String(j.stats?.campaign_slot||j.created_at).slice(0,16),"pub:report:"+j.id+":0")]),
    [...(page>0?[btn("◀","pub:campcounts:"+id+":"+(page-1))]:[]),...(jobs.length>size?[btn("▶","pub:campcounts:"+id+":"+(page+1))]:[]),btn("Retour","pub:campinfo:"+id)]
   ]));return true;
  }
  if(op==="campstop"){await say(api,uid,"Arrêter cette campagne ? Les publications existantes restent intactes.",kb([[btn("Confirmer l’arrêt","pub:campstopok:"+id),btn("Retour","pub:campinfo:"+id)]]));return true;}
  if(op==="camptoggle"||op==="campstopok"){
   await locked(async()=>{
    const fresh=await read(id,uid);if(!fresh)throw new Review("Campagne indisponible.");
    if(op==="campstopok"){await save({...fresh,status:"stopped",next_at:null});return;}
    if(fresh.status==="active"){await save({...fresh,status:"paused",next_at:null});return;}
    if(!["paused","review"].includes(fresh.status))throw new Review("Campagne terminée ou arrêtée.");
    const p=await payload(fresh),config=effectiveCampaignConfig(p.config,await sourceLists(uid,p.config),await channels(),fresh.schedule.dynamicTargets===true);if(!config)throw new Review("Vérifie les destinations avant la reprise.");
    const next=nextCampaignOccurrence(fresh.schedule,Date.now()+60000);if(!next)throw new Review("Aucune occurrence future ; modifie les horaires.");
    const candidate={...fresh,target_ids:config.targets.map(String)};if(await currentConflict(candidate,uid))throw new Review("Conflit d’horaires avec une autre campagne.");
    if(fresh.schedule.visibilityHours&&(!d.expiryEnabled||!await d.expiryEnabled()))throw new Review("Retrait sécurisé suspendu ; reprise temporaire refusée.");
    await save({...candidate,status:"active",next_at:next,activated_at:now(),review_ack_job:fresh.last_job||null,last_error:null});
   });
   const fresh=await read(id,uid);if(fresh)await detail(api,uid,fresh);return true;
  }
  if(op==="campaudit"){
   const p=paginate([...(c.audit||[])].reverse(),Number(m[3])||0,10);
   const labels:Record<string,string>={creation:"Création",name:"Nom",status:"État",schedule:"Horaires",activated_at:"Activation",target_ids:"Destinations",content_revision:"Contenu"};
   await say(api,uid,"📒 Journal des modifications (100 dernières)\n"+(p.rows.map((a:R)=>String(a.at).slice(0,16).replace("T"," ")+" UTC · "+a.changes.map((k:string)=>labels[k]||k).join(", ")).join("\n")||"Aucune modification enregistrée."),kb([[...(p.page>0?[btn("◀","pub:campaudit:"+id+":"+(p.page-1))]:[]),...(p.page+1<p.pages?[btn("▶","pub:campaudit:"+id+":"+(p.page+1))]:[]),btn("Retour","pub:campinfo:"+id)]]));return true;
  }
  if(op==="campreport"){
   const at=Math.min(10000,Number(m[3])||0),size=10;
   const jobs=await db("jobs",{owner_id:"eq."+uid,"stats->>campaign_id":"eq."+id,order:"created_at.desc,id.desc",offset:at*size,limit:size+1});
   await say(api,uid,"📊 Occurrences — "+c.name+"\n"+(jobs.length?"Sélectionne un lot pour voir les reçus par canal.":"Aucune occurrence."),kb([...jobs.slice(0,size).map(j=>[btn(String(j.stats?.campaign_slot||j.created_at).slice(0,16).replace("T"," ")+" · "+stateLabel(j.state,j.paused),"pub:job:"+j.id)]),[...(at>0?[btn("◀","pub:campreport:"+id+":"+(at-1))]:[]),...(jobs.length>size?[btn("▶","pub:campreport:"+id+":"+(at+1))]:[]),btn("Retour","pub:campinfo:"+id)]]));return true;
  }
  if(s&&s.state!=="idle"){await say(api,uid,"Termine ou annule ton brouillon actif avant de modifier une campagne.");return true;}
  if(op==="camprename"){await begin(uid,"campaign_name",{campaign_id:id});await say(api,uid,"Envoie le nouveau nom (1 à 60 caractères). /annuler pour conserver.");return true;}
  const p=await payload(c),l=await sourceUnion(uid,p.config);
  if(op==="campdest"){
   if(!l||l.mode!=="simple"||!l.active)throw new Review("Liste indisponible.");
   const n=await begin(uid,"campaign_dest",{campaign_edit:id,campaign_base_revision:c.content_revision||null,campaign_name:c.name,list:{...l,targets:p.config.targets.filter((id:unknown)=>l.targets.some((x:unknown)=>eq(x,id)))},items:p.items,schedule:c.schedule});
   await destinations(api,uid,n,0);return true;
  }
  if(!effectiveCampaignConfig(p.config,await sourceLists(uid,p.config),await channels(),c.schedule.dynamicTargets===true))throw new Review("Liste ou destinations indisponibles ; aucune modification.");
  if(op==="campedit"){await begin(uid,"campaign_schedule",{list:p.config,items:p.items,campaign_edit:id,campaign_base_revision:c.content_revision||null,campaign_name:c.name});await say(api,uid,scheduleText(c.schedule)+"\n\n"+HELP);return true;}
  if(op==="campreplace"||op==="campduplicate"){
   const n=await begin(uid,"collect",{list:p.config,items:op==="campduplicate"?p.items:[],campaign_intent:true,...(op==="campreplace"?{campaign_edit:id,campaign_base_revision:c.content_revision||null,campaign_name:c.name}:{campaign_name:cut(c.name,50)+" copie"})});
   await say(api,uid,op==="campreplace"?"Envoie le nouveau contenu. L’ancienne campagne reste inchangée jusqu’à confirmation.":"Contenu dupliqué dans un brouillon. Termine pour choisir les horaires.",kb([[btn("✅ Terminer",action(n,"finish")),btn("Annuler","pub:cancel")]]));return true;
  }
  return false;
 }
 async function resume(api:Api,uid:number,s:R){
  if(s.state==="campaign_dest"){await destinations(api,uid,s,0);return true;}
  if(s.state==="campaign_extra"){await say(api,uid,"Publier exceptionnellement maintenant dans "+s.payload.targets.length+" canaux ? Les horaires réguliers restent inchangés.",kb([[btn("Confirmer cet envoi",action(s,"campextraok"))],[btn("Annuler","pub:cancel")]]));return true;}
  if(s.state==="campaign_schedule"){await say(api,uid,HELP,kb([[btn("Annuler","pub:cancel")]]));return true;}
  return false;
 }
 return {tick,allowed,start,textInput,showReview,confirm,handle,destinationAction,reportTick,notice,resume};
}

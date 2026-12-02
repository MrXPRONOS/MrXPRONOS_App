// Pure campaign scheduling primitives. UTC matches Togo; no implicit local-time shifts.
type R=Record<string,any>;
export type Schedule={frequency:"daily"|"weekly"|"monthly";days:number[];times:string[];start:string;end:string|null;rotation:"fixed"|"sequence"|"random"};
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
 }else return null;
 const rawTimes=(parts.shift()||"").split(",");
 if(rawTimes.length>4||rawTimes.some(x=>!TIME.test(x)))return null;
 const times=[...new Set(rawTimes)].sort();
 const mins=times.map(x=>Number(x.slice(0,2))*60+Number(x.slice(3)));
 // Keep recurring campaigns spaced at least one hour apart.
 if(mins.some((n,i)=>i>0&&n-mins[i-1]<60)||(mins.length>1&&1440+mins[0]-mins.at(-1)!<60))return null;
 let start=today,end:string|null=null,rotation:Schedule["rotation"]="fixed";
 const used=new Set<string>();
 for(const part of parts){
  const [key,value,...extra]=part.split("=");if(!value||extra.length||used.has(key))return null;used.add(key);
  if(key==="debut"&&validDate(value))start=value;
  else if(key==="fin"&&validDate(value))end=value;
  else if(key==="rotation"&&["fixe","sequence","aleatoire"].includes(value))rotation=value==="fixe"?"fixed":value==="sequence"?"sequence":"random";
  else return null;
 }
 if(start<today||start>dateOnly(clock+365*DAY)||end!==null&&(end<start||end>dateOnly(clock+366*DAY)))return null;
 const s:Schedule={frequency:f,days,times,start,end,rotation};
 return nextCampaignOccurrence(s,clock+60000)!==null?s:null;
}
export function nextCampaignOccurrence(s:Schedule,after:number):string|null{
 if(!Number.isFinite(after)||!validDate(s.start)||s.end!==null&&!validDate(s.end)||!s.times.length||s.times.some(t=>!TIME.test(t)))return null;
 const first=Math.max(Date.parse(s.start+"T00:00:00Z"),Math.floor(after/DAY)*DAY);
 for(let i=0;i<=367;i++){
  const day=first+i*DAY,date=dateOnly(day),d=new Date(day);
  if(s.end!==null&&date>s.end)return null;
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
 const label=s.frequency==="daily"?"Tous les jours":s.frequency==="weekly"?"Chaque "+s.days.map(x=>DAY_NAMES[x]).join(", "):"Les "+s.days.join(", ")+" du mois";
 return label+" · "+s.times.join(", ")+" UTC\nDébut : "+s.start+" · Fin : "+(s.end||"manuelle")+"\nContenu : "+(s.rotation==="fixed"?"identique à chaque fois":s.rotation==="sequence"?"rotation séquentielle":"rotation aléatoire déterministe");
}
export function campaignSlot(c:R,clock=Date.now()){
 if(c.status!=="active"||c.rights_ack!==true||!c.next_at)return "inactive";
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
export function campaignTargetsValid(config:R,list:R|undefined,inventory:R[]){
 if(!list||list.active!==true||config.mode!=="simple"||list.mode!=="simple"||String(config.id)!==String(list.id)||String(config.owner_id)!==String(list.owner_id)||!Array.isArray(config.targets)||!config.targets.length||config.targets.length>100||!Array.isArray(list.targets))return false;
 const targets=config.targets.map(String),current=new Set(list.targets.map(String));
 return new Set(targets).size===targets.length&&targets.every((id:string)=>current.has(id)&&inventory.some(c=>String(c.chat_id)===id&&c.role==="distribution"));
}

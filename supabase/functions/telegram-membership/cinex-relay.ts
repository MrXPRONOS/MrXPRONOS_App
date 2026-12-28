// Owner-only permanent link cards and reusable film routes. Neither stores a recurring job.
import {ACTU,FILM_FOLDER_LABEL,filmHandle,filmHub,filmMain,filmAnnex,validFilmRelay} from "./cinex-film-relay.ts";
import {paginate} from "./cinex-manager-ui.ts";
type R=Record<string,any>;
type Api=(method:string,data:R)=>Promise<any>;
type DB=(table:string,query?:R,method?:string,data?:any,prefer?:string)=>Promise<R[]>;
type Deps={
 verifyActu:(api:Api,uid:number,inventory:R[])=>Promise<{status:string,id?:string}>;
 db:DB; channels:()=>Promise<R[]>; lists:(uid:number)=>Promise<R[]>; listBy:(uid:number,id:string)=>Promise<R|undefined>;
 begin:(uid:number,state:string,payload:R)=>Promise<R>; change:(s:R,state:string,payload:R,renew?:boolean)=>Promise<R>;
 say:(api:Api,uid:number,text:string,markup?:R)=>Promise<any>; btn:(text:string,callback_data:string)=>R; kb:(rows:R[][])=>R;
 preview:(api:Api,s:R)=>Promise<any>; promptFilm:(api:Api,s:R)=>Promise<void>; Review:new(message:string)=>Error;
};
const uuid=(v:unknown)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(v));
const chatId=(v:unknown)=>/^-100[0-9]{6,}$/.test(String(v))&&Number.isSafeInteger(Number(v));
const mid=(v:unknown)=>Number.isSafeInteger(Number(v))&&Number(v)>0&&/^[0-9]+$/.test(String(v));
const validHandle=(v:unknown)=>/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(String(v));
const cut=(v:unknown,n:number)=>[...String(v??"")].slice(0,n).join("");
const eq=(a:unknown,b:unknown)=>String(a)===String(b);
const key=(uid:number,id="")=>"relay_card_v1:"+uid+":"+id;
// A dynamic relay stores routing only. Never hydrate a draft from a prior film or job.
const dynamicKey=(uid:number,id="")=>id==="actu"?"relay_actu_v1:"+uid:"relay_dynamic_v1:"+uid+":"+id;
function dynamicList(c:R){
 return {film_relay:true,film_main:c.film_main,...(c.id==="actu"?{film_hub:ACTU}:{}),owner_id:c.owner_id,name:"Relais dynamique · "+c.name,
  mode:"smart",hours:null,targets:[...(c.targets||[])],clean:false,style:false,silent:false};
}
function dynamicRecord(value:unknown,uid:number,id?:string):R|null{
 let c:R;
 try{c=JSON.parse(String(value));}catch{return null;}
 if(!c||c.type!=="film_dynamic"||!(uuid(c.id)||id==="actu"&&c.id===id)||id&&id!==c.id||!eq(c.owner_id,uid)||!chatId(c.film_main)||
    typeof c.name!=="string"||!c.name.trim()||c.name.length>40||!Array.isArray(c.targets)||(!c.targets.length&&id!=="actu")||
    c.targets.length>100||!c.targets.every(chatId)||new Set(c.targets.map(String)).size!==c.targets.length)return null;
 return {type:"film_dynamic",id:c.id,owner_id:uid,name:c.name,film_main:String(c.film_main),targets:c.targets.map(String)};
}
const exactTargets=(a:unknown,b:unknown)=>Array.isArray(a)&&Array.isArray(b)&&JSON.stringify(a.map(String).sort())===JSON.stringify(b.map(String).sort());

export function parseRelayLink(raw:unknown):R|null{
 const t=String(raw??"").trim();
 const m=t.match(/^https:\/\/t\.me\/(?:c\/([0-9]{6,})|([a-zA-Z][a-zA-Z0-9_]{3,31}))\/([1-9][0-9]{0,15})\/?$/i);
 if(!m||!mid(m[3]))return null;
 if(m[1]){const chat="-100"+m[1];return chatId(chat)?{chat_id:chat,message_id:Number(m[3])}:null;}
 return {username:m[2].toLowerCase(),message_id:Number(m[3])};
}
export function relaySourceUrl(source:R):string|null{
 if(!chatId(source?.chat_id)||!mid(source?.message_id))return null;
 if(source.username!==null&&source.username!==undefined&&source.username!==""){
  if(!validHandle(source.username))return null;
  return "https://t.me/"+String(source.username).toLowerCase()+"/"+source.message_id;
 }
 return "https://t.me/c/"+String(source.chat_id).slice(4)+"/"+source.message_id;
}
export function relaySourceMatches(source:R,info:R){
 return !!info&&info.type==="channel"&&eq(info.id,source.chat_id)&&String(info.username||"").toLowerCase()===String(source.username||"").toLowerCase();
}
export function relayEligible(inventory:R[],source?:unknown){
 return inventory.filter(c=>c.role==="distribution"&&chatId(c.chat_id)&&!eq(c.chat_id,source));
}
// Relay captions remain plain text. Only explicitly supplied Telegram emphasis
// is forwarded, never link targets, HTML, or formatting from a channel profile.
export function relayCaptionEntities(text:string, spans?:unknown):R[]{
 if(!Array.isArray(spans)||spans.length>100)return [];
 const boundary=(n:number)=>Number.isInteger(n)&&n>=0&&n<=text.length&&
  !(n>0&&n<text.length&&/[\uD800-\uDBFF]/.test(text[n-1])&&/[\uDC00-\uDFFF]/.test(text[n]));
 const valid:R[]=[];
 for(const e of spans){
  if(!e||!["bold","italic","blockquote"].includes(e.type))continue;
  const {type,offset,length}=e,end=offset+length;
  if(!boundary(offset)||!Number.isInteger(length)||length<1||!boundary(end))continue;
  const conflict=valid.some(v=>{
   const stop=v.offset+v.length;
   if(stop<=offset||end<=v.offset)return false;
   if(type===v.type)return true;
   return !(v.offset<=offset&&end<=stop||offset<=v.offset&&stop<=end);
  });
  if(!conflict)valid.push({type,offset,length});
 }
 return valid.sort((a,b)=>a.offset-b.offset||b.length-a.length);
}
function relayButton(card:R){
 return {text:card.button,url:relaySourceUrl(card.source),...(card.button_style==="primary"?{style:"primary"}:{})};
}
export function relayItem(card:R):R{
 return {id:1,kind:"poster",file:card.photo.file,unique:card.photo.unique,raw:card.caption,entities:[],caption_entities:relayCaptionEntities(card.caption,card.caption_entities),markup:null,custom_buttons:[relayButton(card)],relay_source:card.source,relay_card_id:card.id};
}
export function validRelayCard(c:R,uid:number){
 return !!c&&uuid(c.id)&&eq(c.owner_id,uid)&&typeof c.name==="string"&&c.name.trim().length>0&&c.name.length<=60&&typeof c.button==="string"&&c.button.trim().length>0&&c.button.length<=60&&typeof c.caption==="string"&&c.caption.trim().length>0&&c.caption.length<=1024&&!!relaySourceUrl(c.source)&&["forward","link"].includes(c.source.proof)&&typeof c.photo?.file==="string"&&!!c.photo.file&&typeof c.photo?.unique==="string"&&!!c.photo.unique;
}
export function validRelayItem(i:R,config:R){
 if(!i.relay_source&&!i.relay_card_id)return true;
 const url=relaySourceUrl(i.relay_source||{}),b=i.custom_buttons;
 return !!url&&uuid(i.relay_card_id)&&i.kind==="poster"&&typeof i.file==="string"&&!!i.file&&typeof i.unique==="string"&&!!i.unique&&typeof i.raw==="string"&&i.raw.trim().length>0&&i.raw.length<=1024&&config.mode==="simple"&&!config.hours&&!config.campaign_expiry_hours&&Array.isArray(config.targets)&&!config.targets.some((x:unknown)=>eq(x,i.relay_source.chat_id))&&Array.isArray(b)&&b.length===1&&typeof b[0].text==="string"&&b[0].text.trim().length>0&&b[0].text.length<=60&&b[0].url===url&&!i.markup;
}
export function createRelayEngine(d:Deps){
 const {db,channels,lists,listBy,begin,change,say,btn,kb,preview,Review}=d;
 const home="pub:relay:home:0",back=()=>btn("Mes relais",home),cancel=()=>btn("Annuler","pub:cancel");
 const action=(s:R,op:string,v="")=>"pub:relay:"+s.nonce.slice(0,8)+":"+op+(v?":"+v:"");
 const reject:(msg:string)=>never=(msg:string):never=>{throw new Review(msg);};
 const idle=(s:R|undefined)=>{if(s&&s.state!=="idle")reject("Un brouillon est actif. Reprends-le ou annule-le explicitement.");};
 const next=(s:R,state:string,payload:R)=>change(s,state,payload,true);
 async function read(uid:number,id:string){
  if(!uuid(id))return undefined;
  const row=(await db("settings",{key:"eq."+key(uid,id),limit:1}))[0];
  if(!row)return undefined;
  let c:R;try{c=JSON.parse(row.value);}catch{return undefined;}
  return validRelayCard(c,uid)&&eq(c.id,id)?c:undefined;
 }
 async function library(api:Api,uid:number,page=0){
  page=Math.max(0,Math.min(100000,Math.trunc(page)||0));const size=10;
  const rows=await db("settings",{key:"like."+key(uid)+"*",order:"key.asc",offset:page*size,limit:size+1});
  const cards=rows.slice(0,size).map(r=>{try{return JSON.parse(r.value);}catch{return null;}}).filter(c=>validRelayCard(c,uid));
  await say(api,uid,"🔗 Mes relais\n\n📌 Permanent\nRéutilise la même affiche et le même lien.\n\n🎬 Dynamique\nGarde les canaux et ajoute un nouveau film à chaque fois.\n\n📌 Fiches permanentes · page "+(page+1),kb([
   [btn("➕ Nouveau relais permanent","pub:relay:new")],[btn("🎬 Relais dynamiques","pub:relay:dynamic:0")],...cards.map(c=>[btn(cut(c.name,44),"pub:relay:card:"+c.id)]),
   [...(page>0?[btn("◀","pub:relay:home:"+(page-1))]:[]),...(rows.length>size?[btn("▶","pub:relay:home:"+(page+1))]:[])],[btn("Campagnes","pub:campaigns:0"),btn("Accueil","pub:menu")]
  ]));
 }
 async function dynamicLibrary(api:Api,uid:number,page:number){
  const size=9;
  page=Math.min(100000,Math.max(0,Math.trunc(page)||0));
  const rows=await db("settings",{key:"like."+dynamicKey(uid)+"*",order:"key.asc",offset:page*size,limit:size+1});
  const profiles=rows.slice(0,size).flatMap(r=>{
   const c=dynamicRecord(r.value,uid);
   return c&&dynamicKey(uid,c.id)===r.key?[[btn("🎬 "+c.name,"pub:relay:profile:"+c.id)]]:[];
  });
  await say(api,uid,"🎬 Relais dynamiques · Films\n\nChaque relais garde ses propres canaux annexes. Choisis ton relais, puis envoie l’affiche avec sa description et le fichier du film.",kb([
   [btn("🎬 Films · @ActuCrypto24H","pub:relay:profile:actu")],
   [btn("➕ Nouveau groupe · @mrxpronosfr","pub:relay:dynamicnew")],...profiles,
   [...(page?[btn("◀","pub:relay:dynamic:"+(page-1))]:[]),...(rows.length>size?[btn("▶","pub:relay:dynamic:"+(page+1))]:[])],
   [btn("Film unique · @mrxpronosfr","pub:filmrelay")],[back()]
  ]));
 }
 async function readDynamic(uid:number,id:string){
  const row=(await db("settings",{key:"eq."+dynamicKey(uid,id),limit:1}))[0];
  return dynamicRecord(row?.value,uid,id);
 }
 // A fixed settings key is separate from the original UUID-based profiles.
 // Re-running setup only reads an existing selection, never replaces it.
 async function ensureActu(api:Api,uid:number){
  const inventory=await channels();
  const verified=await d.verifyActu(api,uid,inventory);
  if(!verified.id)return {status:verified.status};
  const card={type:"film_dynamic",id:"actu",owner_id:uid,name:"Films · @"+ACTU,film_main:String(verified.id),targets:[]};
  const key=dynamicKey(uid,"actu");
  if(!filmHub(dynamicList(card),inventory))return {status:"inventory_conflict"};
  const old=await readDynamic(uid,"actu");
  if(!old)await db("settings",{on_conflict:"key"},"POST",{key,value:JSON.stringify(card)},"resolution=ignore-duplicates,return=representation");
  const c=await readDynamic(uid,"actu");
  if(!c||c.film_main!==card.film_main)return {status:"identity_conflict"};
  const eligible=inventory.filter(x=>filmAnnex(x,dynamicList(c))).length;
  return {status:"ready",created:!old,annexes:c.targets.length,eligible};
 }
 async function pinned(uid:number,list:R){
  if(list.film_hub===undefined)return true;
  const c=await readDynamic(uid,"actu");
  return list.film_hub===ACTU&&!!c&&eq(c.film_main,list.film_main);
 }
 async function dynamicDetail(api:Api,uid:number,c:R,inventory:R[]){
  const list=dynamicList(c),ready=validFilmRelay(list,inventory,uid),actu=c.id==="actu";
  const names=inventory.filter(x=>filmAnnex(x,list)&&c.targets.includes(String(x.chat_id))).map(x=>cut(x.title,32));
  await say(api,uid,"🎬 "+c.name+" · Relais dynamique\n\nCanal principal · @"+filmHandle(list)+
   "\nCanaux annexes ("+c.targets.length+")\n"+(c.targets.length?names.slice(0,25).join(", ")+(names.length>25?" …":""):"Aucun canal sélectionné.")+
   "\n\n🎬 Voir le film → @"+filmHandle(list)+"\n⬇️ Télécharger le film → @CineRadarFr_Bot\n"+FILM_FOLDER_LABEL+" → dossier Telegram\n\n"+
   (ready?"Chaque nouveau film commence par un brouillon vide. Tu confirmes avant la diffusion.":actu?"Choisis les annexes pour commencer.":"Vérifie les canaux de ton relais."),kb([
    ...(ready?[[btn("🎬 Nouveau film","pub:relay:movie:"+c.id)]]:[]),
    ...(actu?[[btn(c.targets.length?"⚙️ Modifier les annexes":"➕ Ajouter les annexes","pub:relay:annexes:actu")]]:
     ready?[]:[[btn("➕ Créer un relais dynamique","pub:relay:dynamicnew")]]),
    [btn("Mes relais dynamiques","pub:relay:dynamic:0")],[back()]
   ]));
 }
 async function saveDynamic(api:Api,s:R,inventory:R[]){
  const uid=s.owner_id,p=s.payload,actu=p.card?.id==="actu";
  const c=dynamicRecord(JSON.stringify({...p.card,targets:p.targets}),uid,actu?"actu":undefined);
  if(!c||!filmHub(dynamicList(c),inventory)||(!(actu&&!c.targets.length)&&!validFilmRelay(dynamicList(c),inventory,uid)))return reject("Sélection invalide. Vérifie les canaux du relais dynamique.");
  if(actu){
   const current=await readDynamic(uid,"actu");
   if(!current||JSON.stringify(current)!==JSON.stringify(dynamicRecord(JSON.stringify(p.card),uid,"actu")))return reject("Les annexes ont changé. Rouvre /relais_actu avant d’enregistrer.");
   const written=await db("settings",{key:"eq."+dynamicKey(uid,"actu"),value:"eq."+JSON.stringify(current)},"PATCH",{value:JSON.stringify(c)});
   if(written.length!==1)return reject("La sélection a changé. Aucune modification confirmée.");
  }else{
   await db("settings",{on_conflict:"key"},"POST",{key:dynamicKey(uid,c.id),value:JSON.stringify(c)},"resolution=ignore-duplicates,return=representation");
  }
  const saved=await readDynamic(uid,c.id);
  if(!saved||JSON.stringify(saved)!==JSON.stringify(c))return reject("Enregistrement non confirmé. Ta sélection est conservée.");
  await next(s,"idle",{});
  await dynamicDetail(api,uid,saved,inventory);
 }
 async function photo(api:Api,uid:number,c:R){
  await api("sendPhoto",{chat_id:uid,photo:c.photo.file,caption:c.caption,caption_entities:relayCaptionEntities(c.caption,c.caption_entities),reply_markup:{inline_keyboard:[[relayButton(c)]]}});
 }
 async function detail(api:Api,uid:number,c:R){
  await say(api,uid,"🔗 "+c.name+"\nSource : "+c.source.title+"\n"+relaySourceUrl(c.source)+"\nBouton : "+c.button+"\n"+(c.source.username?"Lien public.":"Lien privé : réservé aux membres du canal source.")+"\n"+(c.source.proof==="link"?"Lien fourni par toi ; Telegram ne permet pas au bot de lire arbitrairement le message.":"Référence issue d’un message transféré.")+"\nRelais permanent enregistré. Tu peux réutiliser cette fiche à tout moment.",kb([[btn("👁 Aperçu privé","pub:relay:see:"+c.id)],[btn("📤 Diffuser / programmer","pub:relay:use:"+c.id)],[btn("Dupliquer et modifier","pub:relay:clone:"+c.id)],[back()]]));
 }
 async function sources(api:Api,s:R,page=0){
  const p=paginate(relayEligible(await channels()),page,10);
  await say(api,s.owner_id,"1/5 — Choisis le canal qui contient déjà le message. Tu peux aussi transférer le message original ou coller son lien t.me exact.",kb([...p.rows.map(c=>[btn(cut(c.title,40)+(c.username?"":" 🔒"),action(s,"source",String(c.chat_id)))]),[...(p.page>0?[btn("◀",action(s,"sources",String(p.page-1)))]:[]),...(p.page+1<p.pages?[btn("▶",action(s,"sources",String(p.page+1)))]:[])],[cancel()]]));
 }
 async function acceptSource(api:Api,s:R,m:R){
  const p=s.payload,forward=m.forward_origin?.type==="channel"?{chat_id:String(m.forward_origin.chat?.id),message_id:m.forward_origin.message_id}:null;
  const ref:R|null=forward||parseRelayLink(m.text);if(!ref||!mid(ref.message_id))reject("Transfère le message depuis le canal ou colle son lien exact https://t.me/canal/123 (ou t.me/c/…/123).");
  const all=relayEligible(await channels()),selected=all.find(c=>eq(c.chat_id,p.source_chat));
  const known=ref.chat_id?all.find(c=>eq(c.chat_id,ref.chat_id)):all.find(c=>String(c.username||"").replace(/^@/,"").toLowerCase()===ref.username);
  if(!known||p.source_chat&&!selected||selected&&!eq(selected.chat_id,known.chat_id))reject("Le message ne correspond pas au canal source autorisé.");
  const info=await api("getChat",{chat_id:known.chat_id});
  if(info?.type!=="channel"||!eq(info.id,known.chat_id)||info.username&&!validHandle(info.username)||ref.username&&String(info.username||"").toLowerCase()!==ref.username)reject("Le canal source ou son adresse a changé.");
  const source={chat_id:String(known.chat_id),username:info.username?String(info.username).toLowerCase():null,message_id:Number(ref.message_id),title:cut(info.title||known.title,120),proof:forward?"forward":"link"};
  if(!relaySourceUrl(source))reject("Lien source invalide.");
  s=await next(s,"relay_button",{...p,card:{...p.card,source}});await resume(api,s);
 }
 async function targets(api:Api,s:R,page=0){
  const c=s.payload.card,dynamic=s.state==="relay_dynamic_targets",inventory=await channels();
  const all=dynamic?inventory.filter(x=>filmAnnex(x,dynamicList(c))):relayEligible(inventory,c.source.chat_id),p=paginate(all,page,10),selected=s.payload.targets||[];
  await say(api,s.owner_id,dynamic?"🎬 "+c.name+" · "+selected.length+(selected.length===1?" canal sélectionné":" canaux sélectionnés")+"\nCanal principal · @"+filmHandle(dynamicList(c))+"\nChoisis les annexes. Enregistrer les canaux ne publie rien.":"Destinations de « "+c.name+" » — "+selected.length+" sélectionnée(s)\nLe canal source, les vidéothèques et les canaux protégés sont exclus. Vérifie les destinataires avant d’autoriser une diffusion.",kb([
   ...p.rows.map(x=>[btn((selected.includes(String(x.chat_id))?"✅ ":"☐ ")+cut(x.title,42),action(s,"toggle",String(x.chat_id)+","+p.page))]),
   [...(p.page>0?[btn("◀",action(s,"targets",String(p.page-1)))]:[]),...(p.page+1<p.pages?[btn("▶",action(s,"targets",String(p.page+1)))]:[])],
   [btn("Tous les canaux éligibles",action(s,"all")),btn("Vider",action(s,"none"))],[btn(dynamic?(c.id==="actu"?"💾 Enregistrer les annexes":"💾 Enregistrer le relais"):"Valider la sélection",action(s,"done"))],[cancel()]
  ]));
 }
 async function resume(api:Api,s:R){
  const c=s.payload.card||{},uid=s.owner_id;
  if(s.state==="relay_source"){await sources(api,s);return;}
  if(s.state==="relay_dynamic_name"){
   await say(api,uid,"🎬 Nouveau relais dynamique\nDonne un nom à ce groupe de canaux, par exemple « Films VF ». 40 caractères maximum.",kb([[cancel()]]));return;
  }
  if(s.state==="relay_targets"||s.state==="relay_dynamic_targets"){await targets(api,s);return;}
  if(s.state==="relay_review"){
   await say(api,uid,"✅ Fiche prête : "+c.name+"\n"+relaySourceUrl(c.source)+"\nBouton : "+c.button+"\nEnregistre-la pour la réutiliser. Aucun envoi public.",kb([[btn("👁 Aperçu privé",action(s,"preview"))],[btn("✅ Enregistrer la fiche",action(s,"save"))],[cancel()]]));return;
  }
  const prompts:R={relay_link:"Transfère le message du canal choisi ou colle son lien t.me exact.",relay_button:"2/5 — Quel texte veux-tu afficher sur le bouton ? (1 à 60 caractères)",relay_caption:"3/5 — Envoie la description de l’affiche (1 à 1024 caractères).",relay_photo:"4/5 — Envoie l’image sous forme de photo Telegram, pas de document.",relay_name:"5/5 — Donne un nom à cette fiche pour la retrouver (1 à 60 caractères)."};
  await say(api,uid,(prompts[s.state]||"Reprends la fiche.")+(s.state==="relay_button"&&!c.source?.username?"\n⚠️ Le lien privé ne sera accessible qu’aux membres du canal source.":""),kb([[cancel()],[btn("Accueil","pub:menu")]]));
 }
 async function handle(api:Api,uid:number,s:R|undefined,raw:string,m:R,cmd:string){
  const active=!!s&&String(s.state).startsWith("relay_");
  const cb=raw.match(/^pub:relay:([a-f0-9]{8}):([a-z]+)(?::(.*))?$/);
  if(raw==="pub:keepdraft"&&active){await resume(api,s!);return true;}
  if(active&&(raw==="pub:cancel"||!raw&&["/annuler","❌ Annuler","/annuler_archivage"].includes(cmd))){
   await say(api,uid,"Abandonner cette préparation ? Une fiche déjà enregistrée restera disponible.",kb([[btn("Confirmer l’abandon",action(s!,"discard")),btn("Conserver","pub:keepdraft")]]));return true;
  }
  const dynamicPage=raw.match(/^pub:relay:dynamic:(\d+)$/);
  if(dynamicPage){await dynamicLibrary(api,uid,Number(dynamicPage[1]));return true;}
  if(raw==="pub:relay:dynamicnew"){
   idle(s);
   const hubs=(await channels()).filter(filmMain);
   if(hubs.length!==1)return reject("Canal principal @mrxpronosfr non confirmé.");
   s=await begin(uid,"relay_dynamic_name",{card:{type:"film_dynamic",owner_id:uid,id:crypto.randomUUID(),film_main:String(hubs[0].chat_id)}});
   await resume(api,s);return true;
  }
  const dynamicOpen=raw.match(/^pub:relay:(profile|movie|annexes):(actu|[a-f0-9-]{36})$/);
  if(dynamicOpen&&(dynamicOpen[2]==="actu"||uuid(dynamicOpen[2]))){
   if(dynamicOpen[2]==="actu"&&dynamicOpen[1]==="profile"){
    const check=await ensureActu(api,uid);
    if(check.status!=="ready")return reject("Accès à @ActuCrypto24H non confirmé. Vérifie le nom du canal et les droits de publication de @mrxpronos_canal_bot, puis rouvre /relais_actu.");
   }
   const c=await readDynamic(uid,dynamicOpen[2]);
   if(!c)return reject("Relais dynamique indisponible.");
   const inventory=await channels();
   if(dynamicOpen[1]==="profile"){await dynamicDetail(api,uid,c,inventory);return true;}
   idle(s);
   const list=dynamicList(c);
   if(dynamicOpen[1]==="annexes"){
    if(c.id!=="actu"||!filmHub(list,inventory))return reject("Canal principal non confirmé.");
    const selected=c.targets.filter((id:string)=>inventory.some(x=>eq(x.chat_id,id)&&filmAnnex(x,list)));
    s=await begin(uid,"relay_dynamic_targets",{card:c,targets:selected});
    await targets(api,s);return true;
   }
   if(!validFilmRelay(list,inventory,uid))return reject("Canaux du relais modifiés. Vérifie les destinations.");
   s=await begin(uid,"collect",{list,items:[]});
   await d.promptFilm(api,s);return true;
  }
  const homeMatch=raw.match(/^pub:relay:home:(\d+)$/);
  if(homeMatch){await library(api,uid,Number(homeMatch[1]));return true;}
  if(raw==="pub:relay:new"){idle(s);s=await begin(uid,"relay_source",{card:{id:crypto.randomUUID(),owner_id:uid}});await resume(api,s);return true;}
  const open=raw.match(/^pub:relay:(card|see|use|clone):([a-f0-9-]{36})$/);
  if(open){
   const c=await read(uid,open[2]);if(!c)reject("Fiche indisponible.");
   if(open[1]==="card"){await detail(api,uid,c!);return true;}
   if(open[1]==="see"){await photo(api,uid,c!);await detail(api,uid,c!);return true;}
   idle(s);
   if(open[1]==="clone"){s=await begin(uid,"relay_button",{card:{...c,id:crypto.randomUUID(),name:"",button:"",caption:"",caption_entities:[],photo:null}});await resume(api,s);return true;}
   s=await begin(uid,"relay_targets",{card:c,targets:[]});await targets(api,s);return true;
  }
  if(cb){
   if(!active||cb[1]!==s!.nonce.slice(0,8)){await say(api,uid,"Ce menu a expiré.",kb([[back()]]));return true;}
   const op=cb[2],v=cb[3]||"",p=s!.payload,c=p.card;
   if(op==="discard"){await next(s!,"idle",{});await library(api,uid);return true;}
   if(s!.state==="relay_source"&&op==="sources"){await sources(api,s!,Number(v)||0);return true;}
   if(s!.state==="relay_source"&&op==="source"){
    if(!relayEligible(await channels()).some(x=>eq(x.chat_id,v)))reject("Canal non autorisé.");
    s=await next(s!,"relay_link",{...p,source_chat:v});await resume(api,s);return true;
   }
   if(s!.state==="relay_review"&&op==="preview"){await photo(api,uid,c);await resume(api,s!);return true;}
   if(s!.state==="relay_review"&&op==="save"){
    if(!validRelayCard(c,uid))reject("Fiche incomplète.");
    const saved={...c,created_at:new Date().toISOString()};
    const written=await db("settings",{on_conflict:"key"},"POST",{key:key(uid,c.id),value:JSON.stringify(saved)},"resolution=ignore-duplicates,return=representation");
    const stored=await read(uid,c.id);
    if(!stored||JSON.stringify({...stored,created_at:undefined})!==JSON.stringify({...c,created_at:undefined}))reject("Sauvegarde non confirmée ; préparation conservée.");
    if(written.length>1)reject("Sauvegarde incohérente.");
    await next(s!,"idle",{});await detail(api,uid,stored!);return true;
   }
   if(s!.state==="relay_targets"||s!.state==="relay_dynamic_targets"){
    const dynamic=s!.state==="relay_dynamic_targets",inventory=await channels();
    const eligible=(dynamic?inventory.filter(x=>filmAnnex(x,dynamicList(c))):relayEligible(inventory,c.source.chat_id)).map(x=>String(x.chat_id));
    if(op==="targets"){await targets(api,s!,Number(v)||0);return true;}
    if(["toggle","all","none"].includes(op)){
     let ids=(p.targets||[]).filter((x:string)=>eligible.includes(x)),page=0;
     if(op==="toggle"){const [id,pg]=v.split(",");if(!eligible.includes(id))reject("Canal non autorisé.");ids=ids.includes(id)?ids.filter((x:string)=>x!==id):[...ids,id];page=Number(pg)||0;}
     if(op==="all")ids=eligible;if(op==="none")ids=[];
     if(ids.length>100)reject("Maximum 100 canaux par diffusion.");
     s=await next(s!,s!.state,{...p,targets:ids});await targets(api,s,page);return true;
    }
    if(op==="done"&&dynamic){await saveDynamic(api,s!,inventory);return true;}
    if(op==="done"){
     const selected=p.targets||[];
     if(!validRelayCard(c,uid)||!selected.length||selected.length>100||new Set(selected).size!==selected.length||selected.some((x:string)=>!eligible.includes(x)))reject("Sélection invalide ou devenue indisponible.");
     const stored=await read(uid,c.id);if(!stored||!validRelayCard(stored,uid))reject("Fiche non enregistrée.");
     const info=await api("getChat",{chat_id:c.source.chat_id});if(!relaySourceMatches(c.source,info))reject("Le canal source a changé : recrée la fiche.");
     let l=(await lists(uid)).find(x=>x.mode==="simple"&&x.active===true&&!x.category_rule&&x.protected===true&&String(x.name).startsWith("Relais · ")&&exactTargets(x.targets,selected));
     if(!l){
      const data={id:s!.nonce,owner_id:uid,name:cut("Relais · "+c.name+" · "+s!.nonce.slice(0,8),60),mode:"simple",targets:selected,archive_chat:null,hours:null,clean:false,style:false,silent:false,favorite:false,protected:true,updated_at:new Date().toISOString()};
      const rows=await db("lists",{on_conflict:"id"},"POST",data,"resolution=ignore-duplicates,return=representation");
      l=rows[0]||await listBy(uid,s!.nonce);
     }
     if(!l||!eq(l.owner_id,uid)||l.mode!=="simple"||!exactTargets(l.targets,selected))reject("Liste de diffusion non confirmée.");
     const config={...l,clean:false,style:false,footer:"",relay_card_id:c.id};
     s=await next(s!,"preview",{list:config,items:[relayItem(c)],relay_card_id:c.id,campaign_name:c.name});await preview(api,s);return true;
    }
   }
   await say(api,uid,"Action indisponible. Reprends la fiche.",kb([[btn("Reprendre","pub:keepdraft")]]));return true;
  }
  if(!active||raw)return false;
  if(cmd.startsWith("/")&&!m.forward_origin)return false;
  const p=s!.payload,c=p.card,txt=String(m.text||"").trim();
  if(s!.state==="relay_dynamic_name"){
   if(!txt||txt.length>40||/[\r\n]/.test(txt))return reject("Choisis un nom de 1 à 40 caractères sur une ligne.");
   s=await next(s!,"relay_dynamic_targets",{card:{...c,name:txt},targets:[]});await targets(api,s);return true;
  }
  if(s!.state==="relay_source"||s!.state==="relay_link"){await acceptSource(api,s!,m);return true;}
  if(s!.state==="relay_button"||s!.state==="relay_caption"||s!.state==="relay_name"){
   const field=s!.state==="relay_button"?"button":s!.state==="relay_caption"?"caption":"name",limit=field==="caption"?1024:60;
   if(!txt||txt.length>limit)reject("Texte attendu : 1 à "+limit+" caractères.");
   const state=field==="button"?"relay_caption":field==="caption"?"relay_photo":"relay_review";
   s=await next(s!,state,{...p,card:{...c,[field]:txt}});await resume(api,s);return true;
  }
  if(s!.state==="relay_photo"){
   const f=Array.isArray(m.photo)?m.photo.at(-1):null;
   if(!f?.file_id||!f.file_unique_id||m.has_protected_content||m.forward_origin?.chat?.has_protected_content)reject("Envoie une photo autorisée, non protégée.");
   s=await next(s!,"relay_name",{...p,card:{...c,photo:{file:f.file_id,unique:f.file_unique_id}}});await resume(api,s);return true;
  }
  await resume(api,s!);return true;
 }
 return {handle,resume,ensureActu,pinned};
}

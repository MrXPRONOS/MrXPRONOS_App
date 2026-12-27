// Opt-in film relay. Each group has one private source and one public landing post.
// The stock ID is resolved by the existing CineRadar access check, never chosen by a viewer.
type Row=Record<string,any>;
const MAIN="mrxpronosfr";
const handle=(c:Row)=>String(c?.username||"").replace(/^@/,"").toLowerCase();
const channel=(x:unknown)=>/^-100\d{10,}$/.test(String(x));
const download=(s:unknown)=>typeof s==="string"&&/^https:\/\/t\.me\/CineRadarFr_Bot\?start=ab_[A-Za-z0-9_-]{24}$/.test(s);

const CALLBACK="cinex:film:";
const RADAR_CLICK="https://cinecanaux-bot.cinecanaux-xpronos.workers.dev/internal/film-click";
type BotApi=(method:string,data:Row)=>Promise<any>;
export function filmDownloadButtons(url:string,label:string):Row[][]{
 if(!download(url))throw Error("invalid_radar_url");
 return [[{text:"⬇️ Télécharger "+label,callback_data:CALLBACK+url.split("?start=ab_")[1],style:"success"}],
  [{text:"Première visite ? Démarrer CinéRadar",url}]];
}

// Signed server-to-server request. No bot token is transmitted to the Worker.
// A new click cannot choose a private chat, media source, or URL of its own.
export async function requestRadar(secret:string,payload:Row){
 if(!secret)throw Error("radar_not_configured");
 const raw=JSON.stringify({...payload,at:Date.now()}),enc=new TextEncoder();
 const key=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const sig=await crypto.subtle.sign("HMAC",key,enc.encode("cinex/film-click/v1\n"+raw));
 const signature=Array.from(new Uint8Array(sig),n=>n.toString(16).padStart(2,"0")).join("");
 const r=await fetch(RADAR_CLICK,{method:"POST",redirect:"error",headers:{"Content-Type":"application/json","X-CineX-Signature":signature},
  body:raw,signal:AbortSignal.timeout(5600)});
 if(!r.ok)throw Error("radar_click_unavailable");
 return String((await r.json())?.result||"");
}

export function verifiedFilmPost(row:Row|undefined,chat:unknown,message:unknown,token:string){
 return !!row&&row.stage==="confirmed"&&String(row.chat_id)===String(chat)&&row.message_id===message&&
  /^g\d+:main$/.test(String(row.item_key))&&!!row.proof?.unique&&!row.proof.withdrawn_at&&
  Array.isArray(row.proof.urls)&&row.proof.urls.length===1&&download(row.proof.urls[0])&&
  row.proof.urls[0].endsWith("?start=ab_"+token);
}

export async function handleFilmClick(update:Row,api:BotApi,lookup:(chat:string,message:number)=>Promise<Row[]>,send:(p:Row)=>Promise<string>){
 const cb=update?.callback_query,data=cb?.data;
 if(typeof data!=="string"||!data.startsWith(CALLBACK))return false;
 const viewer=cb.from?.id,m=cb.message,event=update.update_id,token=data.slice(CALLBACK.length);
 const valid=typeof cb.id==="string"&&cb.id&&cb.from?.is_bot===false&&Number.isSafeInteger(viewer)&&viewer>0&&
  Number.isSafeInteger(event)&&event>=0&&m?.chat?.type==="channel"&&channel(m.chat.id)&&handle(m.chat)===MAIN&&
  Number.isSafeInteger(m.message_id)&&m.message_id>0&&/^[A-Za-z0-9_-]{24}$/.test(token);
 let status="unavailable";
 try{
  if(valid){
   const rows=await lookup(String(m.chat.id),m.message_id);
   if(rows.length===1&&verifiedFilmPost(rows[0],m.chat.id,m.message_id,token)){
    status=await send({event,viewer,token});
   }
  }
 }catch{status="busy"}
 const messages:Record<string,string>={
  queued:"✅ Demande reçue. Retrouve ton film dans @CineRadarFr_Bot.",
  duplicate:"Déjà demandé. Ouvre @CineRadarFr_Bot pour voir ton téléchargement.",
  start:"Appuie sur « Première visite ? Démarrer CinéRadar », puis sur « Démarrer ». Si le bot est bloqué, débloque-le d’abord.",
  paused:"Téléchargements temporairement suspendus.",
  unavailable:"Cette fiche est indisponible. Vérifie le message original sur @mrxpronosfr.",
  review:"Livraison à vérifier. Vérifie ta conversation avec @CineRadarFr_Bot avant de réessayer."
 };
 const text=messages[status]||"Vérifie @CineRadarFr_Bot. Si rien n’arrive, utilise le bouton « Première visite ».";
 try{await api("answerCallbackQuery",{callback_query_id:cb.id,text,show_alert:!["queued","duplicate"].includes(status),cache_time:0});}
 catch{console.warn("cine_click_feedback_expired")}
 return true;
}

export function filmMain(c:Row){
 return c?.role==="distribution"&&channel(c.chat_id)&&handle(c)===MAIN;
}
export function filmDestination(c:Row){
 return c?.role==="distribution"&&channel(c.chat_id)&&handle(c)!==MAIN&&
  handle(c)!=="fastdealexchange"&&String(c.chat_id)!=="-1002657182249";
}
export function validFilmRelay(l:Row,inventory:Row[],owner:unknown,queued=false){
 if(l.film_relay!==true||l.mode!=="smart"||l.hours||l.film_entry||l.id!=null||l.source_list_ids||l.category_rule||
    l.campaign_expiry_hours||String(l.owner_id)!==String(owner)||!Array.isArray(l.targets)||!l.targets.length||l.targets.length>100)return false;
 const hub=inventory.filter(filmMain);
 if(hub.length!==1||String(hub[0].chat_id)!==String(l.film_main))return false;
 const ids=l.targets.map(String),routes=new Set(inventory.filter(filmDestination).map(c=>String(c.chat_id)));
 return ids.length===new Set(ids).size&&ids.every((id:string)=>routes.has(id))&&
  (!queued||l.bundle_v2===true&&channel(l.archive_chat)&&!ids.includes(String(l.archive_chat))&&String(l.archive_chat)!==String(l.film_main));
}

export function filmCaptionSafe(item:Row){
 const privateUrl=/(?:t\.me|telegram\.(?:me|dog))\/(?:c\/|joinchat\/|\+)|tg:\/\/(?:privatepost|join)\b/i;
 return !privateUrl.test(String(item.raw||""))&&!(item.entities||[]).some((e:Row)=>privateUrl.test(String(e.url||"")));
}

export function filmRelaySteps(l:Row,groups:Row[]){
 return groups.flatMap((g,i)=>[
  {kind:"archive_cover",g,i,chat:l.archive_chat},
  ...g.videos.map((_:Row,n:number)=>({kind:"archive_video",g,i,n,chat:l.archive_chat})),
  {kind:"film_main",g,i,chat:l.film_main},
  ...l.targets.map((chat:string)=>({kind:"smart_poster",g,i,chat}))
 ]);
}

type Operations={
 stop:(message:string)=>never;
 stock:()=>Promise<unknown>;
 check:(channel:Row)=>Promise<Row>;
 save:(key:string,item:Row,buttons?:Row[][])=>Promise<unknown>;
 reuse:(key:string,item:Row)=>Promise<boolean>;
 confirmed:(chat:string)=>Promise<Row[]>;
 register:(proofs:Row[],prefix:string)=>Promise<string>;
};
export async function deliverFilmStep(job:Row,t:Row,inventory:Row[],ops:Operations){
 const l=job.config,poster=t.g.poster,prefix="g"+t.i+":",key=prefix+"main";
 const {stop}=ops;
 if(!validFilmRelay(l,inventory,job.owner_id,true)||poster.kind!=="poster"||!poster.unique||!filmCaptionSafe(poster))
  stop("Relais films invalide. Vérifie les destinations et la légende.");
 if(t.kind==="archive_cover"||t.kind==="archive_video"){
  if(String(t.chat)!==String(l.archive_chat)||String(await ops.stock())!==String(t.chat))
   stop("Le stock privé a changé. Aucune copie envoyée.");
  if(t.kind==="archive_cover"){await ops.save(prefix+"poster",poster);return;}
  const v=t.g.videos[t.n],k=prefix+"v"+t.n;
  const cover=(await ops.confirmed(t.chat)).find(r=>r.item_key===prefix+"poster");
  if(!cover||cover.proof?.unique!==poster.unique||!v||!["video","document"].includes(v.kind)||!filmCaptionSafe(v))
   stop("Affiche ou fichier privé non confirmé.");
  if(!await ops.reuse(k,v))await ops.save(k,v);
  return;
 }
 const main=inventory.find(filmMain)!;
 const live=await ops.check(main);
 if(handle(live)!==MAIN||String(live.id)!==String(l.film_main))stop("Le canal principal a changé. Relais suspendu.");
 const label=t.g.videos.some((v:Row)=>/^S\d+E\d+$/i.test(v.verified_label||""))?"la série":"le film";
 if(t.kind==="film_main"&&String(t.chat)===String(l.film_main)){
  if(String(await ops.stock())!==String(l.archive_chat))stop("Stock non confirmé.");
  const url=await ops.register(await ops.confirmed(l.archive_chat),prefix);
  if(!download(url))stop("Lien de téléchargement CinéRadar non confirmé.");
  await ops.save(key,poster,filmDownloadButtons(url,label));
  return;
 }
 const dest=inventory.find(c=>String(c.chat_id)===String(t.chat));
 if(t.kind!=="smart_poster"||!dest||!filmDestination(dest)||!l.targets.map(String).includes(String(t.chat)))
  return stop("Destination du relais invalide.");
 const receipt=(await ops.confirmed(l.film_main)).find(r=>r.item_key===key);
 if(!receipt||String(receipt.job_id)!==String(job.id)||receipt.stage!=="confirmed"||
    String(receipt.chat_id)!==String(l.film_main)||!Number.isSafeInteger(receipt.message_id)||receipt.message_id<=0||
    receipt.proof?.unique!==poster.unique||receipt.proof?.withdrawn_at||receipt.proof?.urls?.length!==1||
    !download(receipt.proof.urls[0]))stop("Fiche principale non confirmée. Aucun relais envoyé.");
 const current=await ops.check(dest);
 if(!filmDestination({...dest,username:current.username}))stop("Canal réservé. Aucun relais envoyé.");
 const url="https://t.me/"+MAIN+"/"+receipt!.message_id;
 await ops.save(prefix+"poster",poster,[[{text:"🎬 Voir "+label,url,style:"success"}]]);
}

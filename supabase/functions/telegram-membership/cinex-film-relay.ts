// Opt-in film relay. Each group has one private source and one public landing post.
// The stock ID is resolved by the existing CineRadar access check, never chosen by a viewer.
type Row=Record<string,any>;
const MAIN="mrxpronosfr";
const handle=(c:Row)=>String(c?.username||"").replace(/^@/,"").toLowerCase();
const channel=(x:unknown)=>/^-100\d{10,}$/.test(String(x));
const download=(s:unknown)=>typeof s==="string"&&/^https:\/\/t\.me\/CineRadarFr_Bot\?start=ab_[A-Za-z0-9_-]{24}$/.test(s);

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
  await ops.save(key,poster,[[{text:"⬇️ Télécharger "+label,url,style:"success"}]]);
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

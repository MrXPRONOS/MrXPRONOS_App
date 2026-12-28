// Opt-in film relay. Each group has one private source and one public landing post.
// The stock ID is resolved by the existing CineRadar access check, never chosen by a viewer.
type Row=Record<string,any>;
const MAIN="mrxpronosfr";
export const ACTU="ActuCrypto24H";
// Saved jobs from the first relay predate film_hub. Never infer a new
// destination for them from a username change in the inventory.
export function filmHandle(route:Row){
 return route.film_hub===undefined?MAIN:route.film_hub===ACTU?ACTU:"";
}
const handle=(c:Row)=>String(c?.username||"").replace(/^@/,"").toLowerCase();
const channel=(x:unknown)=>/^-100\d{10,}$/.test(String(x));
const download=(s:unknown)=>typeof s==="string"&&/^https:\/\/t\.me\/CineRadarFr_Bot\?start=ab_[A-Za-z0-9_-]{24}$/.test(s);

// Native Telegram links keep the viewer in the bot conversation when downloading.
export const FILM_FOLDER_LABEL="🍿 Voir plus de films";
export const FILM_FOLDER="https://t.me/addlist/ZmW4vfwcrMAwNzJk";
function filmButtons(text:string,url:string):Row[][]{
 return [[{text,url,style:"success"}],[{text:FILM_FOLDER_LABEL,url:FILM_FOLDER,style:"primary"}]];
}
export function filmDownloadButtons(url:string,label:string):Row[][]{
 if(!download(url))throw Error("invalid_radar_url");
 return filmButtons("⬇️ Télécharger "+label,url);
}
export function filmViewButtons(mainId:number,label:string,hub=MAIN):Row[][]{
 if(hub!==MAIN&&hub!==ACTU)throw Error("invalid_film_channel");
 if(!Number.isSafeInteger(mainId)||mainId<=0)throw Error("invalid_main_post");
 return filmButtons("🎬 Voir "+label,"https://t.me/"+hub+"/"+mainId);
}
export function filmLabel(group:Row){
 return group.videos.some((v:Row)=>/^S\d+E\d+$/i.test(v.verified_label||""))?"la série":"le film";
}
// A job may already have its main card when this version starts processing its relays.
export function verifiedFilmPost(row:Row|undefined,chat:unknown,message:unknown,token?:string){
 const urls=row?.proof?.urls;
 return !!row&&row.stage==="confirmed"&&String(row.chat_id)===String(chat)&&row.message_id===message&&
  Number.isSafeInteger(row.message_id)&&row.message_id>0&&/^g\d+:main$/.test(String(row.item_key))&&
  !!row.proof?.unique&&!row.proof.withdrawn_at&&Array.isArray(urls)&&download(urls[0])&&
  (urls.length===1||urls.length===2&&urls[1]===FILM_FOLDER)&&
  (token===undefined||urls[0]==="https://t.me/CineRadarFr_Bot?start=ab_"+token);
}

export function filmMain(c:Row){
 return c?.role==="distribution"&&channel(c.chat_id)&&handle(c)===MAIN;
}
function allowedPublic(c:Row){
 return c?.role==="distribution"&&channel(c.chat_id)&&handle(c)!=="fastdealexchange"&&String(c.chat_id)!=="-1002657182249";
}
export function filmAnnex(c:Row,route:Row){
 const username=filmHandle(route);
 return !!username&&allowedPublic(c)&&String(c.chat_id)!==String(route.film_main)&&handle(c)!==username.toLowerCase();
}
export function filmDestination(c:Row){return filmAnnex(c,{});}
export function filmHub(route:Row,inventory:Row[]):Row|undefined{
 const username=filmHandle(route);
 if(!username||!channel(route.film_main))return;
 const matches=inventory.filter(c=>String(c.chat_id)===String(route.film_main)||handle(c)===username.toLowerCase());
 // The secondary hub is pinned by its owner-only profile. It can be used
 // without enrolling it in global lists or automatic campaigns.
 const hub=matches.length===0&&username===ACTU?
  {chat_id:route.film_main,username:ACTU,title:ACTU,role:"distribution"}:matches.length===1?matches[0]:undefined;
 if(hub&&allowedPublic(hub)&&handle(hub)===username.toLowerCase()&&String(hub.chat_id)===String(route.film_main))return hub;
}
export function validFilmRelay(l:Row,inventory:Row[],owner:unknown,queued=false){
 if(l.film_relay!==true||l.mode!=="smart"||l.hours||l.film_entry||l.id!=null||l.source_list_ids||l.category_rule||
    l.campaign_expiry_hours||String(l.owner_id)!==String(owner)||!Array.isArray(l.targets)||!l.targets.length||l.targets.length>100)return false;
 if(!filmHub(l,inventory))return false;
 const ids=l.targets.map(String),routes=new Set(inventory.filter(c=>filmAnnex(c,l)).map(c=>String(c.chat_id)));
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
 const main=filmHub(l,inventory)!;
 const live=await ops.check(main);
 if(handle(live)!==filmHandle(l).toLowerCase()||String(live.id)!==String(l.film_main))stop("Le canal principal a changé. Relais suspendu.");
 const label=filmLabel(t.g);
 if(t.kind==="film_main"&&String(t.chat)===String(l.film_main)){
  if(String(await ops.stock())!==String(l.archive_chat))stop("Stock non confirmé.");
  const url=await ops.register(await ops.confirmed(l.archive_chat),prefix);
  if(!download(url))stop("Lien de téléchargement CinéRadar non confirmé.");
  await ops.save(key,poster,filmDownloadButtons(url,label));
  return;
 }
 const dest=inventory.find(c=>String(c.chat_id)===String(t.chat));
 if(t.kind!=="smart_poster"||!dest||!filmAnnex(dest,l)||!l.targets.map(String).includes(String(t.chat)))
  return stop("Destination du relais invalide.");
 const receipt=(await ops.confirmed(l.film_main)).find(r=>r.item_key===key);
 if(!receipt||String(receipt.job_id)!==String(job.id)||receipt.proof?.unique!==poster.unique||
    !verifiedFilmPost(receipt,l.film_main,receipt.message_id))stop("Fiche principale non confirmée. Aucun relais envoyé.");
 const current=await ops.check(dest);
 if(String(current.id)!==String(t.chat)||!filmAnnex({...dest,username:current.username},l))stop("Canal réservé. Aucun relais envoyé.");
 await ops.save(prefix+"poster",poster,filmViewButtons(receipt!.message_id,label,filmHandle(l)));
}

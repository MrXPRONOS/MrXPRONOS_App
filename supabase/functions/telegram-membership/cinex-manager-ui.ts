// Pure helpers for owner-only management screens.
type R=Record<string,any>;
export function fold(value:unknown){return String(value??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();}
export function searchLists<T extends R>(lists:T[],query:string){const q=fold(query);return lists.filter(l=>!q||fold(l.name).includes(q));}
export function paginate<T>(rows:T[],page:number,size=12){
 const pages=Math.max(1,Math.ceil(rows.length/size));
 const at=Math.max(0,Math.min(pages-1,Number.isFinite(page)?Math.floor(page):0));
 return {page:at,pages,rows:rows.slice(at*size,(at+1)*size)};
}
export const FR:Record<string,string>={queued:"En attente",running:"En cours",complete:"Terminé",partial:"Partiellement terminé",review:"À vérifier",cancelled:"Annulé",pending:"En attente",deleted:"Supprimé",expired:"Délai dépassé",collecting:"Collecte",choosing:"Choix de destination",saved:"Sauvegardé",published:"Publié",reserved:"Réservé",confirmed:"Confirmé",photo_saved:"Affiche sauvegardée",idle:"Inactif",edit:"Configuration",preview:"Aperçu",schedule:"Programmation",retry:"À relancer",uncertain:"Résultat incertain",deleting:"Retrait en cours",already_gone:"Déjà absent",failed:"Échec",not_sent:"Non envoyé",inflight:"Écriture en cours"};
export function stateLabel(state:string,paused=false){return paused?"Suspendu":FR[state]||"État à vérifier";}
export function theme(title:unknown,username:unknown=""){
 const s=fold(String(title??"")+" "+String(username??""));
 if(/\b(?:crypto|bitcoin|usdt|blockchain|fast deal)\b/.test(s))return "crypto";
 if(/\b(?:football|foot|pronos?|sport|match|xpronos)\b/.test(s)&&!/(?:cine|film|anime|serie)/.test(s))return "sport";
 if(/(?:anime|manga|anim[eé]s|animation)/.test(s))return "anime";
 if(/(?:k.drama|series?|episodes?)/.test(s))return "series";
 if(/(?:film|cine|hollywood|cinema|movie|action|comedie)/.test(s))return "films";
 return "autre";
}
export function expectedRange(labels:string[],expected:number){
 if(!Number.isInteger(expected)||expected<1||expected>120||!labels.length)return [];
 const parsed=labels.map(l=>l.match(/^(S\d+E|Partie )(\d+)$/));
 if(parsed.some(x=>!x))return [];
 const prefix=parsed[0]![1];if(parsed.some(x=>x![1]!==prefix))return [];
 const seen=new Set(parsed.map(x=>Number(x![2])));
 return Array.from({length:expected},(_,i)=>i+1).filter(n=>!seen.has(n)).map(n=>prefix+(prefix.startsWith("S")?String(n).padStart(2,"0"):String(n)));
}
export function preflightTargets(config:R){
 const targets=Array.isArray(config.targets)?config.targets.map(String):[];
 if(!targets.length||new Set(targets).size!==targets.length)throw Error("Destinations manquantes ou dupliquées.");
 const plan=targets.map(chat=>({chat,role:"distribution"}));
 if(config.film_relay===true){
  const main=String(config.film_main);
  if(config.mode!=="smart"||!/^-100\d{10,}$/.test(main)||targets.includes(main))throw Error("Canal principal invalide.");
  // Private stock is verified separately against the approved CineRadar registry.
  return [{chat:main,role:"distribution"},...plan];
 }
 if(config.mode==="smart"){
  if(!config.archive_chat||targets.includes(String(config.archive_chat)))throw Error("Vidéothèque invalide.");
  plan.unshift({chat:String(config.archive_chat),role:"archive"});
 }
 return plan;
}
export function shouldRunTask(stats:R,index:number,chat:unknown){
 if((stats.completed||[]).includes(index))return false;
 if(stats.retry_chat!==undefined&&stats.retry_chat!==null)return String(stats.retry_chat)===String(chat)&&(stats.failed_tasks||[]).includes(index);
 return true;
}
export function confirmationAvailable(job:R){
 return job.state==="queued"&&job.paused===true&&job.cursor===0&&job.stats?.phase==="preflight_ready";
}

export const themes=["films","series","anime","sport","crypto","autre"];
export function channelTheme(c:R){return themes.includes(c.category_override)?c.category_override:theme(c.title,c.username);}
export function sortFavorites<T extends R>(rows:T[]){return [...rows].sort((a,b)=>Number(!!b.favorite)-Number(!!a.favorite)||String(a.name).localeCompare(String(b.name),"fr",{sensitivity:"base"}));}
export function changeTargets(targets:unknown,chat:string,inventory:R[]){
 if(!Array.isArray(targets)||!inventory.some(c=>String(c.chat_id)===chat&&c.role==="distribution"))throw Error("Destination non autorisée.");
 const next=new Set(targets.map(String));if(next.has(chat))next.delete(chat);else next.add(chat);
 if(next.size>100)throw Error("Maximum 100 canaux.");
 return [...next];
}
export function copyPublication(j:R,l:R){
 if(!Array.isArray(j.items)||!j.items.length||!l.active||String(j.list_id)!==String(l.id)||String(j.owner_id)!==String(l.owner_id))throw Error("Publication ou liste indisponible.");
 // Copy content only. Never inherit previous delivery receipts, timestamps or permissions.
 return {list:structuredClone(l),items:structuredClone(j.items)};
}

export function missingArchiveLabels(labels:string[],expected=0){
 const groups=new Map<string,Set<number>>();
 for(const label of labels){const m=label.match(/^(S\d+E|Partie )(\d+)$/);if(!m)continue;const seen=groups.get(m[1])||new Set<number>();const n=Number(m[2]);if(n>=1&&n<=999){seen.add(n);groups.set(m[1],seen);}}
 const out:string[]=[];
 for(const [prefix,seen] of groups){
  const lo=groups.size===1&&expected>0?1:Math.min(...seen);
  const hi=groups.size===1&&expected>0?Math.max(expected,...seen):Math.max(...seen);
  for(let n=lo;n<=hi;n++)if(!seen.has(n))out.push(prefix+(prefix.startsWith("S")?String(n).padStart(2,"0"):String(n)));
 }
 return out;
}

export function archivePhaseLabel(phase:string){const phases:Record<string,string>={cover:"Préparation de l’affiche",cover_inflight:"Envoi de l’affiche à vérifier",video:"Sauvegarde d’une vidéo",finish:"Création des boutons privés",finish_inflight:"Boutons privés à vérifier",confirm:"Validation des reçus",public:"Contrôle de l’affiche originale",public_inflight:"Modification originale à vérifier",refresh_private:"Actualisation des boutons privés",refresh_private_inflight:"Actualisation privée à vérifier",delete:"Vérification et retrait des vidéos",delete_inflight:"Retrait original à vérifier"};return phases[phase]||"Étape à vérifier";}


// Explicit selection only; never convert archives or protected channels into targets.
export function matchingDistributionChannels(inventory:R[],filter:R={}){
 return inventory.filter(c=>c.role==="distribution"&&(!filter.channel_theme||channelTheme(c)===filter.channel_theme)&&(!filter.channel_visibility||(filter.channel_visibility==="private")===c.is_private)&&(!filter.search||fold(c.title).includes(fold(filter.search))||fold(c.username).includes(fold(filter.search))));
}
export function mergeDistributionTargets(existing:unknown,selected:unknown,inventory:R[],replace=false){
 if(!Array.isArray(existing)||!Array.isArray(selected))throw Error("Sélection invalide.");
 const ids=[...new Set((replace?selected:[...existing,...selected]).map(String))];
 if(ids.length>100||ids.some(id=>!inventory.some(c=>String(c.chat_id)===id&&c.role==="distribution")))throw Error("Maximum 100 canaux de diffusion autorisés.");
 return ids;
}
export function suggestedListName(targets:unknown,inventory:R[],existing:R[]){
 const cs=Array.isArray(targets)?inventory.filter(c=>targets.some(id=>String(id)===String(c.chat_id))&&c.role==="distribution"):[];
 const tags=[...new Set(cs.map(channelTheme))];
 const names:Record<string,string>={films:"Films",series:"Séries",anime:"Animés",sport:"Sport",crypto:"Crypto",autre:"Diffusion"};
 const base=cs.length===1?String(cs[0].title||"Diffusion").slice(0,48):tags.length===1?names[tags[0]]||"Diffusion":"Multicanal";
 let name=base,n=2;const taken=new Set(existing.map(l=>fold(l.name)));
 while(taken.has(fold(name)))name=base+" "+n++;
 return name;
}
export function parseFutureUtc(raw:string,clock=Date.now()){
 const m=raw.trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/);
 if(!m)return null;
 const iso=m[1]+"T"+m[2]+":00.000Z",time=Date.parse(iso);
 if(!Number.isFinite(time)||new Date(time).toISOString()!==iso||time<clock+60000||time>clock+30*86400000)return null;
 return iso;
}
export function canRescheduleJob(j:R,clock=Date.now()){
 if(j.stats?.campaign_id||j.cursor!==0||!Number.isFinite(Date.parse(j.stats?.scheduled_at||""))||(j.stats?.completed||[]).length||(j.stats?.failed_tasks||[]).length)return false;
 return j.state==="queued"&&j.stats?.phase==="publish"&&Date.parse(j.run_at)>clock||
        j.state==="queued"&&j.paused===true&&j.stats?.phase==="preflight_ready"||
        j.state==="review"&&j.stats?.schedule_late===true&&j.stats?.phase==="preflight";
}
export function reschedulePatch(j:R,raw:string,clock=Date.now()){
 const at=parseFutureUtc(raw,clock);if(!at||!canRescheduleJob(j,clock))return null;
 if(j.stats?.phase==="publish")return {run_at:at,stats:{...j.stats,scheduled_at:at,due_rechecked:false}};
 // Any missed or unconfirmed time requires another explicit confirmation.
 const stats={...j.stats,scheduled_at:at,phase:"preflight",preflight_cursor:0,due_rechecked:false,auto_confirm:false,schedule_late:false,notes:[]};
 return {state:"queued",paused:false,run_at:new Date(clock).toISOString(),stats};
}
export function jobChannelSummary(targets:unknown,receipts:R[],inventory:R[]){
 if(!Array.isArray(targets))return [];
 return [...new Set(targets.map(String))].map(id=>{
  const rows=receipts.filter(r=>String(r.chat_id)===id);
  return {id,title:String(inventory.find(c=>String(c.chat_id)===id)?.title||"Canal"),confirmed:rows.filter(r=>r.stage==="confirmed").length,unconfirmed:rows.filter(r=>r.stage!=="confirmed").length};
 });
}
export function compactJobDashboard(jobs:R[]){
 const counts:Record<string,number>={queued:0,running:0,complete:0,partial:0,review:0,cancelled:0,paused:0};
 for(const j of jobs){if(Object.hasOwn(counts,j.state)&&j.state!=="paused")counts[j.state]++;if(j.paused===true&&["queued","running"].includes(j.state))counts.paused++;}
 return counts;
}


// Combine selected list destinations without changing any stored list.
// The first list supplies the publishing profile; incompatible modes/archives are rejected.
export function combinePublicationLists(selected:R[],inventory:R[],owner:unknown):R&{targets:string[];source_list_ids:string[];name:string}{
 if(!selected.length||selected.length>20)throw Error("Sélectionne de 1 à 20 listes.");
 const base=selected[0],ids=selected.map(l=>String(l.id));
 if(new Set(ids).size!==ids.length||selected.some(l=>!l.active||String(l.owner_id)!==String(owner)||!["simple","smart"].includes(l.mode)||l.mode!==base.mode||!Array.isArray(l.targets)))throw Error("Listes incompatibles ou non autorisées.");
 if(base.mode==="smart"&&selected.some(l=>String(l.archive_chat)!==String(base.archive_chat)||Number(l.hours||0)!==Number(base.hours||0)))throw Error("Les listes intelligentes doivent partager la même vidéothèque et la même durée.");
 const targets=mergeDistributionTargets([],selected.flatMap(l=>l.targets),inventory);
 if(!targets.length)throw Error("Aucune destination.");
 return {...base,targets,source_list_ids:ids,name:ids.length===1?base.name:[...String(base.name)].slice(0,44).join("")+" + "+(ids.length-1)+" liste(s)"};
}
export function publicationListIds(config:R){
 const ids=Array.isArray(config.source_list_ids)?config.source_list_ids.map(String):[String(config.id)];
 if(!ids.length||ids.length>20||ids[0]!==String(config.id)||new Set(ids).size!==ids.length||ids.some(id=>!/^[a-f0-9-]{36}$/.test(id)))throw Error("Références de listes invalides.");
 return ids;
}
export function snapshotTargetsAllowed(config:R,current:R[],inventory:R[],owner:unknown){
 try{
  const expected=publicationListIds(config);
  if(current.length!==expected.length||current.some((l,i)=>String(l.id)!==expected[i]))return false;
  const union=combinePublicationLists(current,inventory,owner);
  if(config.mode!==union.mode||config.mode==="smart"&&(String(config.archive_chat)!==String(union.archive_chat)||Number(config.hours||0)!==Number(union.hours||0)))return false;
  const targets=Array.isArray(config.targets)?config.targets.map(String):[];
  return targets.length>0&&targets.length<=100&&new Set(targets).size===targets.length&&targets.every((id:string)=>union.targets.includes(id));
 }catch{return false;}
}


// One-time film publication uses the authorized smart list's library/profile,
// but never changes the saved list's temporary/permanent setting.
export function filmPublicationConfig(list:R,inventory:R[],owner:unknown,target?:string):R&{targets:string[];hours:null;film_entry:true}{
 if(!list.active||String(list.owner_id)!==String(owner)||list.mode!=="smart"||!Array.isArray(list.targets)||!inventory.some(c=>c.role==="archive"&&String(c.chat_id)===String(list.archive_chat)))throw Error("Vidéothèque ou profil non autorisé.");
 const targets=target===undefined?list.targets.map(String):[String(target)];
 if(targets.some((id:string)=>!list.targets.some((x:unknown)=>String(x)===id)))throw Error("Canal absent du profil.");
 const unique=mergeDistributionTargets([],targets,inventory);
 if(!unique.length||!unique.some((id:string)=>inventory.some(c=>String(c.chat_id)===id&&c.username)))throw Error("Choisis un canal public de diffusion.");
 return {...list,targets:unique,hours:null,film_entry:true};
}
export function filmRouteCandidates(lists:R[],inventory:R[],owner:unknown){
 const profiles=sortFavorites(lists).filter(l=>l.active&&l.mode==="smart"&&String(l.owner_id)===String(owner));
 const out:R[]=[];
 for(const c of inventory.filter(c=>c.role==="distribution"&&c.username)){
  const matching:R[]=[];
  for(const l of profiles){try{matching.push(filmPublicationConfig(l,inventory,owner,String(c.chat_id)));}catch{/* not an authorized route */}}
  const archives=new Set(matching.map(l=>String(l.archive_chat)));
  if(archives.size===1)out.push({channel:c,config:matching[0]});
 }
 return out;
}
export function filmConfigAllowed(config:R,current:R|undefined,inventory:R[],owner:unknown){
 if(!current||config.film_entry!==true||config.hours||config.mode!=="smart"||String(current.id)!==String(config.id)||String(config.archive_chat)!==String(current.archive_chat))return false;
 try{
  const expected=filmPublicationConfig(current,inventory,owner);
  return Array.isArray(config.targets)&&config.targets.length>0&&new Set(config.targets.map(String)).size===config.targets.length&&config.targets.every((id:unknown)=>expected.targets.includes(String(id)))&&config.targets.some((id:unknown)=>inventory.some(c=>String(c.chat_id)===String(id)&&c.username));
 }catch{return false;}
}


// Optional channel-specific presentation: only style, notification and a short
// plain-text footer. Never override destinations, rights, buttons or archive.
export function parseChannelProfile(raw:string):R|null{
 const [line,...tail]=raw.trim().split(/\r?\n/),profile:R={};
 const entries=line.trim().split(/\s+/);
 if(entries.length!==2)return null;
 const seen=new Set<string>();
 for(const entry of entries){
  const m=entry.match(/^(style|silence)=(oui|non|liste)$/i);if(!m)return null;
  const name=m[1].toLowerCase(),value=m[2].toLowerCase();
  if(seen.has(name))return null;seen.add(name);
  if(value!=="liste")profile[name==="style"?"style":"silent"]=value==="oui";
 }
 const footer=tail.join("\n").trim();
 if(footer.length>160||/[\u0000-\u0008\u000b-\u001f\u007f]/.test(footer))return null;
 if(footer&&footer!=="-")profile.footer=footer;
 return profile;
}
export function cleanChannelProfile(p:unknown):R{
 if(!p||typeof p!=="object"||Array.isArray(p))throw Error("Profil invalide.");
 const x=p as R,out:R={};
 if(Object.keys(x).some(k=>!["style","silent","footer"].includes(k)))throw Error("Réglage de profil non autorisé.");
 for(const key of ["style","silent"]){if(x[key]!==undefined){if(typeof x[key]!=="boolean")throw Error("Réglage invalide.");out[key]=x[key];}}
 if(x.footer!==undefined){
  if(typeof x.footer!=="string"||x.footer.length>160||/[\u0000-\u0008\u000b-\u001f\u007f]/.test(x.footer))throw Error("Pied de texte invalide.");
  out.footer=x.footer;
 }
 return out;
}
export function channelProfileConfig(config:R,chat:unknown):R{
 const id=String(chat);
 if(!Array.isArray(config.targets)||!config.targets.some((x:unknown)=>String(x)===id)||String(config.archive_chat)===id||config.mode!=="simple"&&(config.mode!=="smart"||config.hours))return config;
 const p=config.channel_profiles?.[id];
 if(p===undefined)return config;
 return {...config,...cleanChannelProfile(p)};
}


export const themeNames:Record<string,string>={films:"Films",series:"Séries",anime:"Animés",sport:"Sport",crypto:"Crypto",autre:"Autres"};
// A category is a suggestion, never authority to publish. Protected and archive
// channels are excluded, as are channels with confirmed inadequate permissions.
export function categoryTargets(inventory:R[],category:string,health:Map<string,R>){
 if(!themes.includes(category))throw Error("Catégorie invalide.");
 return [...new Set(inventory.filter(c=>c.role==="distribution"&&channelTheme(c)===category&&!["limited","inaccessible"].includes(health.get(String(c.chat_id))?.status)).map(c=>String(c.chat_id)))].sort();
}
export function listUsage(previous:R|undefined,clock=Date.now()){
 const old=Number(previous?.count);
 return {count:Math.min(Number.MAX_SAFE_INTEGER,(Number.isSafeInteger(old)&&old>=0?old:0)+1),last_at:new Date(clock).toISOString()};
}
export function rankPublicationLists<T extends R>(ls:T[],usage:Map<string,R>,last?:string,category?:string,inventory:R[]=[]){
 const matching=category&&themes.includes(category)?new Set(inventory.filter(c=>c.role==="distribution"&&channelTheme(c)===category).map(c=>String(c.chat_id))):null;
 const score=(l:R)=>matching&&Array.isArray(l.targets)&&l.targets.length?l.targets.filter((x:unknown)=>matching.has(String(x))).length/l.targets.length:0;
 const count=(l:R)=>{const v=Number(usage.get(String(l.id))?.count);return Number.isSafeInteger(v)&&v>=0?v:0;};
 return [...ls].sort((a,b)=>score(b)-score(a)||Number(String(b.id)===last)-Number(String(a.id)===last)||Number(!!b.favorite)-Number(!!a.favorite)||count(b)-count(a)||String(a.name).localeCompare(String(b.name),"fr",{sensitivity:"base"}));
}


// Infer only from explicit text/metadata; ambiguous or unlabelled media stays unknown.
// A suggestion never modifies a selected destination or supplies a rights attestation.
// Prefer explicit media type, then episode/part evidence. Do not let
// repetitive filenames outvote contradictory works in a mixed batch.
export function classifyContentCategory(item:R):string|null{
 const text=fold(String(item.raw||"").slice(0,4096)+" "+String(item.name||"").slice(0,250)).replace(/[_]/g," ");
 const anime=/\b(?:animes?|mangas?|animation|shonen|seinen)\b/.test(text);
 const series=/\b(?:series?|saison\s*\d+|episodes?|s\d{1,2}[ ._-]*e\d{1,3}|k.drama)\b/.test(text);
 const film=/\b(?:films?|cinema|movies?|long.metrage|saga)\b/.test(text);
 const sport=/\b(?:football|matchs?|ligue\s+1|champions league|basketball|scores?|sport|pronos?)\b/.test(text);
 const crypto=/\b(?:crypto(?:monnaies?)?|bitcoin|ethereum|usdt|blockchain|btc)\b/.test(text);
 const candidates=[...(anime?["anime"]:series?["series"]:film?["films"]:[]),...(sport?["sport"]:[]),...(crypto?["crypto"]:[])];
 // "film" and explicit series evidence without animation are conflicting.
 if(film&&series&&!anime)return null;
 return candidates.length===1?candidates[0]:null;
}
export function inferContentCategory(items:R[]){
 const posters=items.filter(i=>i.kind==="poster");
 // A caption with both anime and episode evidence is anime, not a tie.
 const explicit=items.slice(0,160).map(classifyContentCategory).filter((x):x is string=>x!==null);
 if(!explicit.length)return null;
 const strong=posters.map(classifyContentCategory).filter((x):x is string=>x!==null);
 if(new Set(strong).size>1)return null;
 const unique=new Set(explicit);
 if(unique.size===1)return explicit[0];
 if(strong.length&&strong.every(x=>x==="anime")&&[...unique].every(x=>x==="anime"||x==="series"))return "anime";
 return null;
}
export function suggestedContentLists<T extends R>(ls:T[],inventory:R[],health:Map<string,R>,category:string|null,owner:unknown){
 const eligible=ls.filter(l=>l.active&&String(l.owner_id)===String(owner)&&Array.isArray(l.targets)&&l.targets.length>0&&l.targets.every((id:unknown)=>inventory.some(c=>String(c.chat_id)===String(id)&&c.role==="distribution"&&!["limited","inaccessible"].includes(health.get(String(id))?.status))));
 return rankPublicationLists(eligible,new Map(),undefined,category||undefined,inventory);
}
export function canRestartPreflight(j:R,receipts:R[]){
 return j.state==="running"&&j.cursor===0&&j.stats?.phase==="preflight"&&!j.paused&&receipts.length===0&&safePreflightCount(j.stats?.interrupted_preflight)<3;
}
function safePreflightCount(value:unknown){return value===undefined?0:typeof value==="number"&&Number.isInteger(value)&&value>=0?value:Infinity;}
export function scheduledPreflightNeeded(j:R,clock=Date.now()){
 const at=Date.parse(j.stats?.scheduled_at||"");
 return j.cursor===0&&j.stats?.phase==="publish"&&!j.stats?.campaign_id&&!j.stats?.due_rechecked&&Number.isFinite(at)&&at<=clock&&!(j.stats?.completed||[]).length&&!(j.stats?.failed_tasks||[]).length;
}
export function suggestedDraftTargets(config:R,inventory:R[],health:Map<string,R>,category:string){
 // A suggestion within the already authorized scope. Never add destinations or
 // replace the archive route. An empty result cannot be selected.
 if(!Array.isArray(config.targets)||!themes.includes(category))return [];
 const allowed=new Set(categoryTargets(inventory,category,health));
 return [...new Set(config.targets.map(String))].filter(id=>allowed.has(id));
}
export function nextUtcTime(time:string,clock=Date.now()){
 if(!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)||!Number.isFinite(clock))return null;
 const today=new Date(clock).toISOString().slice(0,10);
 let at=Date.parse(today+"T"+time+":00.000Z");
 if(at<clock+60000)at+=86400000;
 return new Date(at).toISOString();
}
export function schedulingChoices(last:string|undefined,clock=Date.now()){
 const times=[...new Set([...(last&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(last)?[last]:[]),"08:00","12:00","18:00","20:00"])];
 return times.map(time=>({time,at:nextUtcTime(time,clock)!}));
}
export function archiveMediaDiagnostic(m:R,recognized:boolean){
 if(m.has_protected_content||m.forward_origin?.chat?.has_protected_content)return "Contenu protégé : demande une copie autorisée au titulaire des droits. Aucun contournement.";
 if(recognized)return null;
 const kind=["document","video","audio","animation","video_note","voice","sticker","contact","location","poll","story"].find(k=>!!m[k]);
 if(!kind)return "Type de message non pris en charge. Envoie un texte, une photo ou un fichier autorisé.";
 const item=m[kind],ext=String(item?.file_name||"").match(/\.([a-z0-9]{1,12})$/i)?.[1]?.toLowerCase();
 const mime=String(item?.mime_type||"").split(";")[0].replace(/[^a-zA-Z0-9/+.-]/g,"").slice(0,100);
 return "Type refusé : "+kind+(ext?" · ."+ext:"")+(mime?" · "+mime:"")+". "+(["document","video","audio","animation","video_note"].includes(kind)?"Fichier non admissible ou potentiellement exécutable ; utilise un format multimédia autorisé.":"Envoie le contenu comme fichier ou image autorisée.");
}


export function webhookHealth(info:R|undefined,expectedUrl:string,clock=Date.now()){
 if(!info||!expectedUrl||String(info.url||"").replace(/\/$/,"")!==expectedUrl.replace(/\/$/,""))return "invalid";
 if(!Array.isArray(info.allowed_updates)||!["message","callback_query","channel_post","my_chat_member","chat_join_request"].every(x=>info.allowed_updates.includes(x)))return "limited";
 const errorAt=Number(info.last_error_date||0)*1000;
 if(Number(info.pending_update_count||0)>50||errorAt>clock-24*3600000)return "degraded";
 return "ok";
}
export function schedulerHealth(heartbeat:unknown,clock=Date.now()){
 const time=Date.parse(String(heartbeat||""));
 if(!Number.isFinite(time)||time>clock+60000)return "unknown";
 return clock-time<=12*60000?"ok":"stale";
}
export function bundleRegistryHealth(sample:R|undefined){
 if(!sample)return "unknown";
 if(sample.delivery!=="1")return "suspended";
 if(sample.sample_count===null||sample.sample_count===undefined)return "no_sample";
 return sample.rights===1&&Number.isInteger(sample.sample_count)&&sample.sample_count>=1&&sample.sample_count<=48?"ok":"invalid";
}
export function shouldRunDailyHealth(last:unknown,clock=Date.now()){
 const current=new Date(clock);
 return current.getUTCHours()===8&&String(last||"").slice(0,10)!==current.toISOString().slice(0,10);
}


// A saved draft must not silently turn a stale or malformed schedule into an
// immediate publication. The final confirmation uses the same UTC constraints.
export function validDraftSchedule(value:unknown,clock=Date.now()){
 if(value===null||value===undefined)return true;
 if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/.test(value))return false;
 return parseFutureUtc(value.slice(0,16).replace("T"," "),clock)===value;
}
export function verifiedPostingMember(member:R|undefined,botId:number,deleteNeeded=false){
 return !!member&&Number.isSafeInteger(botId)&&botId>0&&member.user?.id===botId&&member.user?.is_bot===true&&(member.status==="creator"||member.status==="administrator"&&member.can_post_messages===true&&(!deleteNeeded||member.can_delete_messages===true));
}


export function workspaceNavigation(publication:R|undefined,archive:R|undefined){
 const pub=publication&&publication.state!=="idle",ar=archive&&(["collecting","choosing","running"].includes(archive.state)||archive.state==="review"&&(!!archive.payload?.work||!!archive.payload?.deferred?.length));
 const rows:R[][]=[];
 if(ar)rows.push([{text:"📦 Reprendre l’archivage",callback_data:"arc:status"}]);
 if(pub)rows.push([{text:"📁 Reprendre le brouillon",callback_data:"pub:keepdraft"}]);
 rows.push([{text:"🔗 Mes relais",callback_data:"pub:relay:home:0"}],[{text:"📦 Archivage",callback_data:"arc:open"},{text:"📤 Publication",callback_data:"pub:publishmenu"}],[{text:"📢 Campagnes",callback_data:"pub:campaigns:0"},{text:"📋 Mes listes",callback_data:"pub:lists"}],[{text:"📊 Activité",callback_data:"pub:dashboard"},{text:"⚙️ Outils",callback_data:"pub:tools"}]);
 return {rows,publicationActive:!!pub,archiveActive:!!ar};
}
export function interruptedArchive(s:R,clock=Date.now()){
 const t=Date.parse(s.updated_at||"");
 return s.state==="running"&&!s.payload?.continuation&&Number.isFinite(t)&&clock-t>=15*60000;
}
export function archiveReviewPatch(s:R){
 const notes=Array.isArray(s.payload?.result?.notes)?s.payload.result.notes:[];
 return {state:"review",payload:{...s.payload,continuation:null,result:{...s.payload?.result,notes:[...new Set([...notes,"Traitement interrompu : reçus à réconcilier. Aucun renvoi automatique."])]}}};
}
export function publicationSnapshotStillAllowed(config:R,base:R|undefined,inventory:R[],uid:number){
 if(!base||base.active!==true||String(base.owner_id)!==String(uid)||String(config.id)!==String(base.id)||!Array.isArray(config.targets)||!config.targets.length||!Array.isArray(base.targets))return false;
 const baseIds=new Set(base.targets.map(String)),extras=new Set(Array.isArray(config.explicit_extra_targets)?config.explicit_extra_targets.map(String):[]);
 return new Set(config.targets.map(String)).size===config.targets.length&&config.targets.every((id:unknown)=>(baseIds.has(String(id))||extras.has(String(id)))&&inventory.some(c=>String(c.chat_id)===String(id)&&c.role==="distribution"));
}

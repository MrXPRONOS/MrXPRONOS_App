// Pure helpers for owner-only management screens.
type R=Record<string,any>;
export function fold(value:unknown){return String(value??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();}
export function searchLists<T extends R>(lists:T[],query:string){const q=fold(query);return lists.filter(l=>!q||fold(l.name).includes(q));}
export function paginate<T>(rows:T[],page:number,size=12){
 const pages=Math.max(1,Math.ceil(rows.length/size));
 const at=Math.max(0,Math.min(pages-1,Number.isFinite(page)?Math.floor(page):0));
 return {page:at,pages,rows:rows.slice(at*size,(at+1)*size)};
}
export const FR:Record<string,string>={queued:"En attente",running:"En cours",complete:"Terminé",partial:"Partiellement terminé",review:"À vérifier",cancelled:"Annulé",pending:"En attente",deleted:"Supprimé",expired:"Délai dépassé",collecting:"Collecte",choosing:"Choix de destination",saved:"Sauvegardé",published:"Publié",reserved:"Réservé",confirmed:"Confirmé"};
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

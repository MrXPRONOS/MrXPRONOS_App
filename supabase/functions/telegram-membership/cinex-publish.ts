// Owner-only Telegram publication editor and durable Bot API delivery engine.
type R=Record<string,any>;
type Api=(method:string,data:R)=>Promise<any>;
const URL=Deno.env.get("SUPABASE_URL")||"";
const KEY=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const BOT=8586885516;
const FOLDER="https://t.me/addlist/ZmW4vfwcrMAwNzJk";
const STOCK_HASH="57b1f0a97d7db124ab9f72f470f7d63b92960e06b876397795e5780f5c5cc2b8";
const TABLES=new Set(["channels","lists","sessions","jobs","receipts","expiry","settings"]);
const now=()=>new Date().toISOString();
const eq=(a:any,b:any)=>String(a)===String(b);
const esc=(s:string)=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
const menu={keyboard:[[{text:"📦 Archivage"},{text:"📤 Publier"}],[{text:"📋 Mes listes"},{text:"➕ Créer une liste"}],[{text:"🕘 Historique"},{text:"📊 Statut"}]],resize_keyboard:true,is_persistent:true};
export class Review extends Error{}
async function db(t:string,q:R={},method="GET",data?:any,prefer="return=representation"):Promise<R[]>{
 if(!TABLES.has(t)||!URL||!KEY)throw Error("publish_db_unavailable");
 const u=new URLSearchParams();for(const [k,v] of Object.entries(q))u.set(k,String(v));
 const r=await fetch(URL+"/rest/v1/cinex_publish_"+t+"?"+u,{method,headers:{apikey:KEY,Authorization:"Bearer "+KEY,"Content-Type":"application/json",Prefer:prefer},body:data===undefined?undefined:JSON.stringify(data),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error("publish_db_"+r.status);
 return r.status===204?[]:await r.json();
}
const btn=(text:string,callback_data:string)=>({text,callback_data});
const kb=(inline_keyboard:R[][])=>({inline_keyboard});
async function say(api:Api,uid:number,text:string,markup:R=menu){return api("sendMessage",{chat_id:uid,text:text.slice(0,3900),reply_markup:markup,disable_web_page_preview:true});}
async function owner(api:Api,uid:number){
 if(!Number.isSafeInteger(uid)||uid<=0)return false;
 const me=await api("getMe",{});
 if(me?.id!==BOT||String(me.username).toLowerCase()!=="mrxpronos_canal_bot")return false;
 const m=await api("getChatMember",{chat_id:"@CineXFilms_vf",user_id:uid});
 return m?.status==="creator";
}
async function getSession(uid:number){return (await db("sessions",{owner_id:"eq."+uid,limit:1}))[0];}
async function begin(uid:number,state:string,payload:R){
 const old=await getSession(uid);
 if(old)return change(old,state,payload,true);
 return (await db("sessions",{},"POST",{owner_id:uid,state,payload}))[0];
}
async function change(s:R,state:string,payload:R,renew=false){
 const r=await db("sessions",{owner_id:"eq."+s.owner_id,nonce:"eq."+s.nonce,revision:"eq."+s.revision},"PATCH",{state,payload,revision:s.revision+1,updated_at:now(),...(renew?{nonce:crypto.randomUUID()}:{})});
 if(r.length!==1)throw new Review("Session modifiée ; ouvre le menu à nouveau.");
 return r[0];
}
async function channels(){return db("channels",{order:"title.asc"});}
async function lists(uid:number){return db("lists",{owner_id:"eq."+uid,active:"eq.true",order:"name.asc"});}
async function listBy(uid:number,key:string){
 if(!/^[0-9a-f-]{36}$/.test(key))return undefined;
 return (await db("lists",{id:"eq."+key,owner_id:"eq."+uid,active:"eq.true",limit:1}))[0];
}
const nonce=(s:R)=>s.nonce.slice(0,8);
const action=(s:R,a:string,v="")=>"pub:"+nonce(s)+":"+a+(v?":"+v:"");
const shorten=(s:string,n=40)=>[...s].slice(0,n).join("");
async function showLists(api:Api,uid:number){
 const ls=await lists(uid);
 await say(api,uid,ls.length?"📋 Tes listes de diffusion":"Aucune liste. Crée ta première liste.",kb([...ls.slice(0,50).map(l=>[btn(l.name+" · "+l.targets.length+" canaux","pub:list:"+l.id)]),[btn("➕ Créer une liste","pub:new"),btn("🏠 Menu","pub:menu")]]));
}
async function listMenu(api:Api,uid:number,l:R){
 await say(api,uid,l.name+"\n"+(l.mode==="smart"?"Intelligente":"Simple")+" · "+l.targets.length+" canaux\nNettoyage : "+(l.clean?"oui":"non")+" · Style : "+(l.style?"oui":"non")+(l.mode==="smart"?"\nVidéos : "+(l.hours?l.hours+" h":"permanentes"):""),kb([
 [btn("📤 Publier","pub:send:"+l.id),btn("✏️ Modifier","pub:edit:"+l.id)],
 [btn("📑 Dupliquer","pub:duplicate:"+l.id),btn("🗑 Supprimer la liste","pub:remove:"+l.id)],[btn("⬅️ Mes listes","pub:lists")]]));
}
async function editPanel(api:Api,s:R){
 const p=s.payload;
 await say(api,s.owner_id,"Configuration : "+(p.name||"Nouvelle liste")+"\nMode : "+(p.mode==="smart"?"intelligent":"simple")+"\nCanaux : "+(p.targets||[]).length+"\nNettoyage : "+(p.clean?"oui":"non")+"\nStyle : "+(p.style?"oui":"non")+"\nSilencieux : "+(p.silent?"oui":"non")+(p.mode==="smart"?"\nDurée : "+(p.hours?p.hours+" h":"permanente"):""),kb([
 [btn("Nom",action(s,"name")),btn("Type",action(s,"type"))],
 [btn("Choisir les canaux",action(s,"channels","0"))],
 ...(p.mode==="smart"?[[btn("Vidéothèque",action(s,"archive")),btn("Durée",action(s,"hours"))]]:[]),
 [btn("Nettoyage "+(p.clean?"✅":"❌"),action(s,"clean")),btn("Style "+(p.style?"✅":"❌"),action(s,"style"))],
 [btn("Silencieux "+(p.silent?"✅":"❌"),action(s,"silent"))],
 [btn("✅ Enregistrer",action(s,"save")),btn("Annuler","pub:lists")]]));
}
async function selectChannels(api:Api,s:R,page:number){
 const all=(await channels()).filter(c=>c.role==="distribution"),size=12;
 page=Math.max(0,Math.min(Math.ceil(all.length/size)-1,page));
 const p=s.payload,selected=new Set((p.targets||[]).map(String));
 const opts=all.slice(page*size,(page+1)*size).map(c=>[btn((selected.has(String(c.chat_id))?"✅ ":"▫️ ")+shorten(c.title,40),action(s,"toggle",String(c.chat_id)+","+page))]);
 await say(api,s.owner_id,"Canaux : "+selected.size+" sélectionnés\nPage "+(page+1)+"/"+Math.ceil(all.length/size),kb([...opts,[btn("◀",action(s,"channels",String(Math.max(0,page-1)))),btn("▶",action(s,"channels",String(page+1)))],[btn("Tout sélectionner",action(s,"all")),btn("Vider",action(s,"none"))],[btn("✅ Valider",action(s,"back"))]]));
}
export function cleanText(raw:string,entities:R[]=[],enabled=true){
 if(!enabled)return String(raw||"");
 const source=String(raw||"");
 // Bot API offsets are UTF-16 code units, matching JS slice. Remove actual
 // URL/mention spans, but retain meaningful labels of hidden hyperlinks.
 // Legal credits/rights notices are preserved, not rewritten as our own.
 const credits=/\b(?:cr[eé]dits?|copyright|licen[cs]e|droits? d['’]auteur|source officielle|distribution autoris[eé]e|attribution|©)\b|©/i;
 const intervals:Array<[number,number]>=[];
 for(const e of entities||[]){
  if(!Number.isInteger(e.offset)||!Number.isInteger(e.length)||e.offset<0||e.length<1||e.offset+e.length>source.length)continue;
  const start=source.lastIndexOf("\n",e.offset-1)+1,end=source.indexOf("\n",e.offset),line=source.slice(start,end<0?source.length:end);
  if(credits.test(line))continue;
  if(["url","mention","text_mention"].includes(e.type))intervals.push([e.offset,e.offset+e.length]);
  else if(e.type==="text_link"&&/^(?:clique(?:z)? ici|rejoindre|t[eé]l[eé]charger|lien|canal|dossier|voir ici|join|subscribe)$/i.test(source.slice(e.offset,e.offset+e.length).trim()))intervals.push([e.offset,e.offset+e.length]);
 }
 let text=source;
 const merged:Array<[number,number]>=[];for(const span of intervals.sort((a,b)=>a[0]-b[0])){const last=merged.at(-1);if(last&&span[0]<=last[1])last[1]=Math.max(last[1],span[1]);else merged.push(span);}
 for(const [a,b] of merged.reverse())text=text.slice(0,a)+text.slice(b);
 return text.split("\n").map(l=>{
  if(credits.test(l))return l.trimEnd();
  const cleaned=l.replace(/(?:https?:\/\/|tg:\/\/|www\.|(?:t\.me|telegram\.me|telegram\.dog)\/)[^\s<>()]+/gi,"")
   .replace(/(^|[\s([{,:;])@[A-Za-z0-9_]{3,32}\b/g,"$1").replace(/[ \t]{2,}/g," ").trim();
  if(/^(?:👉|🔗|📢|➡️|⬇️|📥|📌|[-–—:| ])*$/u.test(cleaned))return "";
  if(/^(?:[📢🔗👉➡️⬇️📁 ]*)?(?:rejoins?|rejoignez|abonnez-vous|abonne-toi|join|subscribe|clique(?:z)?|notre canal|notre dossier|canal telegram|lien telegram|dossier telegram)(?:\s+(?:ici|nous|sur|le|notre|pour|:|maintenant))*[.! :]*$/iu.test(cleaned))return "";
  return cleaned;
 }).join("\n").replace(/\n{3,}/g,"\n\n").trim();
}
export function styleText(raw:string){
 const lines=raw.split("\n").map(x=>x.trim());let title=false,quote=false;
 const out=lines.map(l=>{
  if(!l)return "";
  if(!title){title=true;return "<b>"+esc(l)+"</b>";}
  const meta=l.match(/^((?:🎭|🇫🇷|📅|⭐|⏱|🎬|📺|🌍|🎞️)?\s*(?:genre|langue|ann[eé]e|dur[eé]e|note|saison|[eé]pisode|qualit[eé]|pays|r[eé]alisateur|casting|titre|synopsis|r[eé]sum[eé]|description))\s*:\s*(.*)$/iu);
  if(meta){if(/synopsis|r[eé]sum[eé]|description/i.test(meta[1])){quote=true;return "<b>"+esc(meta[1])+" :</b>"+(meta[2]?"\n<blockquote>"+esc(meta[2])+"</blockquote>":"");}return "<b>"+esc(meta[1])+" :</b> <i>"+esc(meta[2])+"</i>";}
  if(/^(?:©|copyright|cr[eé]dits?|source officielle|licen[cs]e)/i.test(l))return "<i>"+esc(l)+"</i>";
  if(quote||l.length>100)return "<blockquote>"+esc(l)+"</blockquote>";
  return esc(l);
 });
 return out.join("\n");
}
function classify(m:R){
 if(m.photo?.length){const f=m.photo.at(-1);return {kind:"poster",file:f.file_id,unique:f.file_unique_id};}
 if(m.video||m.document){const f=m.video||m.document;const video=!!m.video||String(f.mime_type||"").startsWith("video/")||/\.(mp4|mkv|avi|mov|webm|m4v)$/i.test(f.file_name||"");
 return {kind:video?"video":"document",method:m.video?"sendVideo":"sendDocument",file:f.file_id,unique:f.file_unique_id,name:f.file_name||"",size:f.file_size||0};}
 if(m.text)return {kind:"text"};
 return null;
}
function normalizedItem(m:R):R|null{
 const f=classify(m);if(!f||m.has_protected_content||m.forward_origin?.chat?.has_protected_content)return null;
 return {...f,id:m.message_id,raw:m.caption??m.text??"",entities:m.caption_entities??m.entities??[],markup:m.reply_markup||null};
}
function content(i:R,l:R,limit:number){
 let t=cleanText(i.raw,i.entities,l.clean);
 // Telegram length is UTF-16. Do not silently truncate required credits.
 if(t.length>limit)throw new Review("Description trop longue ("+limit+" caractères).");
 return l.style?{text:styleText(t),parse_mode:"HTML"}:l.clean?{text:t}:{text:t,entities:i.entities||[]};
}
function assertContent(items:R[],l:R){
 if(!items.length)throw new Review("Aucun contenu reçu.");
 if(l.mode==="smart"){
  for(const g of group(items)){if(!g.videos.length)throw new Review("Affiche sans vidéo.");if(g.videos.length>20)throw new Review("Maximum 20 vidéos par affiche.");}
 }
 for(const i of items)content(i,l,i.kind==="text"?4096:1024);
}
export function group(items:R[]){
 const groups:R[]=[];let current:R|null=null;
 for(const i of [...items].sort((a,b)=>a.id-b.id)){
  if(i.kind==="poster"){current={poster:i,videos:[]};groups.push(current);}
  else if(i.kind==="video"&&current){if(current.videos.some((v:R)=>v.unique===i.unique))throw new Review("Vidéo en double dans une œuvre.");current.videos.push(i);}
  else if(i.kind==="text"&&current&&!current.videos.length&&!current.poster.raw){current.poster={...current.poster,raw:i.raw,entities:i.entities};}
  else throw new Review("Mode intelligent : commence par une affiche, puis ses vidéos.");
 }
 if(!groups.length)throw new Review("Aucune affiche.");
 return groups;
}
function label(v:R,n:number,count:number){
 const raw=String(v.name||"")+" "+String(v.raw||"");
 const ep=raw.match(/\bS(\d{1,2})[ ._-]*E(\d{1,3})\b/i);
 const part=raw.match(/\b(?:partie|part|pt|volume)[ ._-]*(\d{1,3})\b/i);
 return ep?"S"+ep[1].padStart(2,"0")+"E"+ep[2].padStart(2,"0"):part?"Partie "+part[1]:count===1?"Vidéo":"Vidéo "+(n+1);
}
async function checkChannel(api:Api,c:R,role:string,deleteNeeded=false){
 const info=await api("getChat",{chat_id:c.chat_id});
 if(!eq(info.id,c.chat_id)||info.type!=="channel"||info.has_protected_content||c.role!==role||(role==="archive"&&info.username))throw new Review("Canal invalide ou protégé.");
 const m=await api("getChatMember",{chat_id:c.chat_id,user_id:BOT});
 if(m.status!=="creator"&&(m.status!=="administrator"||!m.can_post_messages||(deleteNeeded&&!m.can_delete_messages)))throw new Review("Permissions insuffisantes : "+c.title);
 return info;
}
async function sendItem(api:Api,chat:any,i:R,l:R,markup?:R){
 const c=content(i,l,i.kind==="text"?4096:1024);
 if(i.kind==="text"){
  if(!c.text)throw new Review("Texte vide après nettoyage.");
  return api("sendMessage",{chat_id:chat,text:c.text,...(c.parse_mode?{parse_mode:c.parse_mode}:{entities:c.entities}),disable_web_page_preview:true,disable_notification:l.silent,...(markup?{reply_markup:markup}:{})});
 }
 const method=i.kind==="poster"?"sendPhoto":i.method||"sendDocument",param=method==="sendPhoto"?"photo":method==="sendVideo"?"video":"document";
 return api(method,{chat_id:chat,[param]:i.file,caption:c.text,...(c.parse_mode?{parse_mode:c.parse_mode}:{caption_entities:c.entities}),disable_notification:l.silent,...(markup?{reply_markup:markup}:{})});
}
function verifyMessage(m:R,i:R,chat:any,markup?:R){
 if(!m?.message_id||!eq(m.chat?.id,chat))throw new Review("Reçu Telegram non confirmé.");
 if(i.kind==="poster"&&!m.photo?.some((p:R)=>p.file_unique_id===i.unique))throw new Review("Affiche copiée non identique.");
 if(["video","document"].includes(i.kind)){const f=m.video||m.document;if(f?.file_unique_id!==i.unique||(i.size&&f.file_size!==i.size))throw new Review("Fichier copié non identique.");}
 if(markup){const urls=new Set((m.reply_markup?.inline_keyboard||[]).flat().map((b:R)=>b.url));if(!markup.inline_keyboard.flat().every((b:R)=>urls.has(b.url)))throw new Review("Boutons non confirmés.");}
}
function privateLink(chat:any,mid:any){return "https://t.me/c/"+String(chat).slice(4)+"/"+mid;}
async function rescueButton(api:Api,all:R[],source:R){
 const base=String(source.title||"").trim().toLocaleLowerCase();
 const candidates=all.filter(x=>x.role==="protected"&&x.is_private&&String(x.title||"").trim().toLocaleLowerCase()===base+" secours");
 if(candidates.length!==1)return null;
 try{const c=await api("getChat",{chat_id:candidates[0].chat_id});
  if(!eq(c.id,candidates[0].chat_id)||c.type!=="channel"||c.username||!/^https:\/\/t\.me\/(?:\+|joinchat\/)[A-Za-z0-9_-]{12,}$/.test(String(c.invite_link||"")))return null;
  return {text:"📢 Canal de secours",url:c.invite_link};
 }catch{return null;}
}

async function receipt(j:R,chat:any,key:string,write:()=>Promise<R>,i:R,markup?:R){
 const q={job_id:"eq."+j.id,chat_id:"eq."+chat,item_key:"eq."+key};
 const old=(await db("receipts",{...q,limit:1}))[0];
 if(old){if(old.stage==="confirmed")return old;throw new Review("Écriture précédente incertaine, aucun doublon automatique.");}
 await db("receipts",{},"POST",{job_id:j.id,chat_id:chat,item_key:key,stage:"reserved"});
 const m=await write();verifyMessage(m,i,chat,markup);
 const r=await db("receipts",{...q,stage:"eq.reserved"},"PATCH",{stage:"confirmed",message_id:m.message_id,proof:{unique:i.unique||null,date:m.date,urls:(markup?.inline_keyboard||[]).flat().map((b:R)=>b.url)}});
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
 if(m.status!=="creator"&&(m.status!=="administrator"||!m.can_post_messages))throw new Review("Bot principal non autorisé dans le stock CineRadar.");
 if(!["member","administrator","creator"].includes(radar.status))throw new Review("CineRadar ne peut pas lire le stock.");
 return s.stock_chat_id;
}
async function radarRegister(chat:any,mid:number,title:string,handle:string){
 const candidate=btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18)))).replace(/\+/g,"-").replace(/\//g,"_");
 await d1("INSERT OR IGNORE INTO cine_classic_links(token,source_chat_id,source_message_id,title,public_handle,status) VALUES(?,?,?,?,?,'published')",[candidate,String(chat),mid,title.slice(0,180),handle]);
 const r=await d1("SELECT token,status FROM cine_classic_links WHERE source_chat_id=? AND source_message_id=? LIMIT 1",[String(chat),mid]);
 if(r.length!==1||r[0].status!=="published"||!/^[A-Za-z0-9_-]{24}$/.test(r[0].token))throw new Review("Lien CineRadar non confirmé.");
 return "https://t.me/CineRadarFr_Bot?start=d_"+r[0].token;
}
function tasks(j:R){
 const l=j.config,items=j.items;
 if(l.mode==="simple")return l.targets.map((chat:any)=>({chat,kind:"simple",items}));
 const groups=group(items);
 return groups.flatMap((g:R,i:number)=>[{kind:"archive",g,i,chat:l.archive_chat},...l.targets.map((chat:any)=>({kind:"smart",g,i,chat}))]);
}
async function processTask(api:Api,j:R,t:R){
 const l=j.config,all=await channels(),c=all.find(x=>eq(x.chat_id,t.chat));
 if(!c)throw new Review("Canal absent de l’inventaire.");
 const key=(i:any)=>"g"+t.i+":"+i;
 if(t.kind==="simple"){
  await checkChannel(api,c,"distribution");
  for(const i of t.items){
   const existing=!l.clean&&i.markup?.inline_keyboard?.every((r:R[])=>r.every(b=>b.url))?i.markup.inline_keyboard:[];
   const buttons=[...existing,...(i.custom_buttons||[]).map((b:R)=>[b])];const markup=buttons.length?kb(buttons):undefined;
   await receipt(j,t.chat,"item:"+i.id,()=>sendItem(api,t.chat,i,l,markup),i,markup);
  }
  return;
 }
 const g=t.g,vs=g.videos,poster=g.poster;
 const archive=all.find(x=>eq(x.chat_id,l.archive_chat));if(!archive)throw new Review("Vidéothèque absente.");
 const publicSource=all.find(x=>l.targets.some((id:any)=>eq(id,x.chat_id))&&x.username&&x.role==="distribution");
 if(!publicSource)throw new Review("Une liste CineRadar nécessite au moins un canal public.");
 const handle="@"+publicSource.username.replace(/^@/,"");
 if(t.kind==="archive"){
  await checkChannel(api,archive,"archive");
  const stock=await radarStock(api);if(eq(stock,l.archive_chat)||l.targets.some((x:any)=>eq(x,stock)))throw new Review("Le stock doit rester distinct.");
  const ap=await receipt(j,l.archive_chat,key("poster"),()=>sendItem(api,l.archive_chat,poster,l),poster);
  const links:R[][]=[];
  for(let n=0;n<vs.length;n++){
   const v=vs[n],a=await receipt(j,l.archive_chat,key("v"+n),()=>sendItem(api,l.archive_chat,v,l),v);
   await receipt(j,stock,key("stock-p"+n),()=>sendItem(api,stock,poster,l),poster);
   const sv=await receipt(j,stock,key("stock-v"+n),()=>sendItem(api,stock,v,l),v);
   const dl=await radarRegister(stock,sv.message_id,cleanText(poster.raw,poster.entities,l.clean).split("\n")[0]||"Vidéo",handle);
   links.push([{text:"⬇️ "+label(v,n,vs.length),url:dl}]);
   await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+l.archive_chat,item_key:"eq."+key("v"+n),stage:"eq.confirmed"},"PATCH",{proof:{...a.proof,download:dl}});
  }
  links.push([{text:"📢 Canal principal",url:"https://t.me/"+handle.slice(1)},{text:"📁 Dossier",url:FOLDER}]);
  const edited=await api("editMessageReplyMarkup",{chat_id:l.archive_chat,message_id:ap.message_id,reply_markup:kb(links)});
  verifyMessage(edited,poster,l.archive_chat,kb(links));
  if(!eq(edited.message_id,ap.message_id))throw new Review("Affiche privée différente.");
  await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+l.archive_chat,item_key:"eq."+key("poster"),stage:"eq.confirmed"},"PATCH",{proof:{...ap.proof,buttons:true}});
  return;
 }
 await checkChannel(api,c,"distribution",!!l.hours);
 const proofs=await db("receipts",{job_id:"eq."+j.id,chat_id:"eq."+l.archive_chat,stage:"eq.confirmed"});
 const ap=proofs.find(x=>x.item_key===key("poster"));if(!ap?.proof?.buttons)throw new Review("Affiche privée non vérifiée.");
 const markup:R[][]=[],videos:R[]=[];
 for(let n=0;n<vs.length;n++){
  const a=proofs.find(x=>x.item_key===key("v"+n));
  if(!a||!/^https:\/\/t\.me\/CineRadarFr_Bot\?start=d_[A-Za-z0-9_-]{24}$/.test(a.proof?.download||""))throw new Review("Archive ou téléchargement manquant.");
  markup.push([{text:"▶️ "+label(vs[n],n,vs.length),url:privateLink(l.archive_chat,a.message_id)},{text:"⬇️ Télécharger",url:a.proof.download}]);videos.push(a);
 }
 const rescue=await rescueButton(api,all,c);if(rescue)markup.push([rescue]);
 markup.push([{text:"📁 Rejoindre le dossier",url:FOLDER}]);
 const pp=await receipt(j,t.chat,key("poster"),()=>sendItem(api,t.chat,poster,l,kb(markup)),poster,kb(markup));
 for(let n=0;n<vs.length;n++){
  const v=vs[n],r=await receipt(j,t.chat,key("v"+n),()=>sendItem(api,t.chat,v,l),v);
  if(l.hours){
   const sent=Number(r.proof?.date)*1000;if(!Number.isFinite(sent)||sent<=0)throw new Review("Date de publication non confirmée.");
   await db("expiry",{on_conflict:"chat_id,message_id"},"POST",{job_id:j.id,chat_id:t.chat,message_id:r.message_id,archive_chat:l.archive_chat,archive_message:videos[n].message_id,poster_message:pp.message_id,sent_at:new Date(sent).toISOString(),due_at:new Date(sent+l.hours*3600000).toISOString()},"resolution=ignore-duplicates,return=minimal");
  }
 }
}
async function updateJob(j:R,data:R){const r=await db("jobs",{id:"eq."+j.id,state:"eq.running",cursor:"eq."+j.cursor},"PATCH",{...data,updated_at:now()});if(r.length!==1)throw new Review("Lot modifié pendant traitement.");return r[0];}
async function expire(api:Api){
 const rows=await db("expiry",{state:"eq.pending",due_at:"lte."+now(),order:"due_at.asc",limit:10});
 for(const r of rows){
  const q={chat_id:"eq."+r.chat_id,message_id:"eq."+r.message_id};
  if(Date.now()-Date.parse(r.sent_at)>=47.9*3600000){await db("expiry",{...q,state:"eq.pending"},"PATCH",{state:"expired",updated_at:now()});continue;}
  const lock=await db("expiry",{...q,state:"eq.pending"},"PATCH",{state:"running",updated_at:now()});if(!lock.length)continue;
  let state="review";
  try{
   const job=(await db("jobs",{id:"eq."+r.job_id,limit:1}))[0];
   if(!job||job.config.mode!=="smart"||!eq(job.config.archive_chat,r.archive_chat)||!job.config.targets.some((x:any)=>eq(x,r.chat_id)))throw new Review("Échéance non autorisée.");
   const proofs=await db("receipts",{job_id:"eq."+r.job_id,stage:"eq.confirmed",or:"(chat_id.eq."+r.chat_id+",chat_id.eq."+r.archive_chat+")"});
   const a=proofs.find(x=>eq(x.chat_id,r.archive_chat)&&eq(x.message_id,r.archive_message)&&x.proof?.download);
   const p=proofs.find(x=>eq(x.chat_id,r.chat_id)&&eq(x.message_id,r.poster_message)&&x.proof?.urls?.includes(privateLink(r.archive_chat,r.archive_message))&&x.proof.urls.includes(a?.proof?.download));
   const v=proofs.find(x=>eq(x.chat_id,r.chat_id)&&eq(x.message_id,r.message_id)&&x.proof?.unique===a?.proof?.unique);
   if(!a||!p||!v||eq(r.chat_id,r.archive_chat))throw new Review("Preuves d’archive absentes.");
   const registered=await d1("SELECT status FROM cine_classic_links WHERE token=? LIMIT 1",[String(a.proof.download).replace(/^https:\/\/t\.me\/CineRadarFr_Bot\?start=d_/,"")]);
   if(registered.length!==1||registered[0].status!=="published")throw new Review("Téléchargement non confirmé.");
   const archive=await api("getChat",{chat_id:r.archive_chat});
   if(!eq(archive.id,r.archive_chat)||archive.username||archive.type!=="channel")throw new Review("Vidéothèque non confirmée.");
   if(await api("deleteMessage",{chat_id:r.chat_id,message_id:r.message_id})===true)state="deleted";
  }catch{/* preserve original on all unverified outcomes */}
  await db("expiry",{...q,state:"eq.running"},"PATCH",{state,updated_at:now()});
 }
}
async function tick(api:Api,exact?:string){
 // Recover interrupted executions as review, never blindly replay Telegram writes.
 await db("jobs",{state:"eq.running",updated_at:"lt."+new Date(Date.now()-15*60000).toISOString()},"PATCH",{state:"review",updated_at:now()});
 await db("expiry",{state:"eq.running",updated_at:"lt."+new Date(Date.now()-15*60000).toISOString()},"PATCH",{state:"review",updated_at:now()});
 await expire(api);
 const q:R={state:"eq.queued",run_at:"lte."+now(),order:"run_at.asc",limit:1};if(exact)q.id="eq."+exact;
 const j=(await db("jobs",q))[0];if(!j)return;
 const locked=await db("jobs",{id:"eq."+j.id,state:"eq.queued",cursor:"eq."+j.cursor},"PATCH",{state:"running",updated_at:now()});
 if(!locked.length)return;
 let stats={...j.stats,notes:[...(j.stats?.notes||[])]};
 try{
  if(!await owner(api,j.owner_id))throw new Review("Propriétaire non confirmé.");
  const ts=tasks(j);const t=ts[j.cursor];
  if(t)try{await processTask(api,j,t);stats.ok=(stats.ok||0)+1;}catch(e){stats.failed=(stats.failed||0)+1;stats.notes.push(e instanceof Review?e.message:"Envoi incertain ; aucun renvoi automatique.");if(!(e instanceof Review))throw e;}
  const done=j.cursor+1>=ts.length;
  await updateJob(j,{cursor:j.cursor+1,state:done?(stats.failed?"partial":"complete"):"queued",stats});
  if(done)await say(api,j.owner_id,"✅ Publication terminée\nÉtapes confirmées : "+(stats.ok||0)+"\nÉtapes à vérifier : "+(stats.failed||0)+(stats.notes.length?"\n"+stats.notes.slice(0,8).join("\n"):""));
  else await kick(j.id);
 }catch(e){await updateJob(j,{state:"review",stats:{...stats,notes:[...stats.notes,e instanceof Review?e.message:"Traitement interrompu. Reçus conservés."]}}).catch(()=>{});}
}
function background(p:Promise<any>){const r=(globalThis as any).EdgeRuntime;if(r?.waitUntil)r.waitUntil(p.catch(()=>console.error("publication_background_interrupted")));else p.catch(()=>{});}
async function schedulerKey(){return (await db("settings",{key:"eq.scheduler_key",limit:1}))[0]?.value;}
async function kick(job?:string){const key=await schedulerKey();if(!key)return;await fetch(URL+"/functions/v1/telegram-membership",{method:"POST",headers:{"Content-Type":"application/json","x-cinex-publish-tick":key},body:JSON.stringify({job}),signal:AbortSignal.timeout(10000)});}
export async function publishTick(req:Request,api:Api):Promise<Response|null>{
 const provided=req.headers.get("x-cinex-publish-tick");if(provided===null)return null;
 const response=(status:number)=>new Response(JSON.stringify({ok:status===200}),{status,headers:{"Content-Type":"application/json"}});
 try{const key=await schedulerKey();if(!key||provided!==key||req.method!=="POST")return response(401);
 const data=await req.json();if(data.job&&!/^[a-f0-9-]{36}$/.test(data.job))return response(400);
 background(tick(api,data.job));return response(200);}catch{return response(503);}
}
async function preview(api:Api,s:R){
 const l=s.payload.list,items=s.payload.items||[];assertContent(items,l);
 const first=items.find((x:R)=>x.kind==="poster"||x.kind==="text")||items[0];
 await say(api,s.owner_id,"Aperçu du premier contenu : "+l.name+"\n"+items.length+" messages · "+l.targets.length+" canaux\n"+(l.mode==="smart"?"Archivage permanent et boutons vérifiés ; "+(l.hours?l.hours+" h":"sans retrait"):"Copie sans mention Transféré")+"\nConfirmer implique que tu détiens les droits de republication.",kb([[btn("✅ Publier maintenant",action(s,"confirm"))],[btn("🗓 Programmer (UTC)",action(s,"schedule"))],[btn("❌ Annuler","pub:cancel")]]));
 await sendItem(api,s.owner_id,first,l,first.custom_buttons?.length?kb(first.custom_buttons.map((b:R)=>[b])):undefined);
}
export async function handlePublish(update:R,api:Api):Promise<boolean>{
 const cb=update.callback_query,m=update.message||cb?.message;
 if(m?.chat?.type!=="private")return false;
 const uid=cb?.from?.id||m.from?.id;if(uid!==m.chat.id||!Number.isSafeInteger(uid))return false;
 const txt=String(m.text||"").trim(),cmd=txt.replace(/^(\/[a-z_]+)@[A-Za-z0-9_]+(?=\s|$)/i,"$1");
 const raw=cb?.data||({"📤 Publier":"pub:lists","📋 Mes listes":"pub:lists","➕ Créer une liste":"pub:new","🕘 Historique":"pub:history","/publier":"pub:lists","/listes":"pub:lists","/creer_liste":"pub:new","/historique":"pub:history","/menu":"pub:menu","/start":"pub:menu"} as R)[cmd]||"";
 const relevant=String(raw).startsWith("pub:");const current=await getSession(uid);
 if(["/archivage","📦 Archivage"].includes(cmd)&&!cb){if(current&&current.state!=="idle"&&await owner(api,uid))await change(current,"idle",{});return false;}
 if(!relevant&&(!current||!["name","collect","schedule"].includes(current.state)||(!m.text&&!classify(m))))return false;
 if(!relevant&&cmd.startsWith("/")&&!["/terminer","/annuler","/annuler_archivage"].includes(cmd)&&!cmd.startsWith("/bouton "))return false;
 if(!await owner(api,uid))return false;
 if(relevant){const ar=await fetch(URL+"/rest/v1/cinex_archive_sessions?owner_id=eq."+uid+"&state=in.(collecting,choosing,running)&select=state",{headers:{apikey:KEY,Authorization:"Bearer "+KEY}});if(!ar.ok)throw Error("archive_session_check_failed");if((await ar.json()).length){await say(api,uid,"Un archivage est actif. Termine-le ou utilise /annuler_archivage avant de publier.");return true;}}
 if(cb)try{await api("answerCallbackQuery",{callback_query_id:cb.id});}catch{}
 let s=current;
 if(raw==="pub:menu"){await say(api,uid,"🎬 MR XPRONOS — Menu principal",menu);return true;}
 if(raw==="pub:lists"||raw==="pub:cancel"){if(s)await change(s,"idle",{});await showLists(api,uid);return true;}
 if(raw==="pub:new"){s=await begin(uid,"name",{name:"",mode:"simple",targets:[],archive_chat:null,hours:null,clean:false,style:false,silent:false});await say(api,uid,"Quel nom souhaites-tu donner à la liste ?");return true;}
 if(raw==="pub:history"){
  const jobs=await db("jobs",{owner_id:"eq."+uid,order:"created_at.desc",limit:10});
  await say(api,uid,jobs.length?jobs.map(j=>j.config.name+" · "+j.state+" · "+new Date(j.created_at).toISOString().slice(0,16)).join("\n"):"Aucune publication.",menu);return true;
 }
 const top=String(raw).match(/^pub:(list|send|edit|duplicate|remove|delete):([a-f0-9-]{36})$/);
 if(top){
  const l=await listBy(uid,top[2]);if(!l){await say(api,uid,"Liste introuvable.");return true;}
  if(top[1]==="list"){await listMenu(api,uid,l);return true;}
  if(top[1]==="remove"){await say(api,uid,"Supprimer la liste "+l.name+" ? Les publications existantes restent intactes.",kb([[btn("Confirmer","pub:delete:"+l.id),btn("Annuler","pub:list:"+l.id)]]));return true;}
  if(top[1]==="delete"){await db("lists",{id:"eq."+l.id,owner_id:"eq."+uid},"PATCH",{active:false,updated_at:now()});await showLists(api,uid);return true;}
  if(top[1]==="send"){s=await begin(uid,"collect",{list:l,items:[]});await say(api,uid,"Envoie les contenus pour "+l.name+". "+(l.mode==="smart"?"Affiche puis vidéo(s), répète pour chaque œuvre.":"Texte, photo, vidéo ou document. /bouton Nom | https://adresse pour ajouter un bouton au dernier message.")+"\nTermine lorsque tout est envoyé.",kb([[btn("✅ Prévisualiser / terminer",action(s,"finish"))],[btn("❌ Annuler","pub:cancel")]]));return true;}
  const p={...l};delete p.owner_id;delete p.updated_at;delete p.active;
  if(top[1]==="duplicate"){delete p.id;p.name=shorten(l.name,52)+" copie";}s=await begin(uid,"edit",p);await editPanel(api,s);return true;
 }
 if(!s){if(!relevant)return false;await say(api,uid,"Ouvre /listes pour commencer.");return true;}
 if(s.state==="name"&&!relevant&&m.text&&!cmd.startsWith("/")){
  const name=txt.trim();if(!name||name.length>60)throw new Review("Nom de 1 à 60 caractères.");
  s=await change(s,"edit",{...s.payload,name});await editPanel(api,s);return true;
 }
 if(s.state==="schedule"&&!relevant&&m.text&&!cmd.startsWith("/")){
  const match=txt.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})$/);const time=match?Date.parse(match[1]+"T"+match[2]+":00Z"):NaN;
  if(!Number.isFinite(time)||time<Date.now()+60000||time>Date.now()+30*86400000){await say(api,uid,"Date UTC invalide. Format : AAAA-MM-JJ HH:MM (dans les 30 prochains jours).");return true;}
  s=await change(s,"preview",{...s.payload,run_at:new Date(time).toISOString()});await say(api,uid,"Programmé pour "+s.payload.run_at,kb([[btn("✅ Confirmer la programmation",action(s,"confirm"))],[btn("Annuler","pub:cancel")]]));return true;
 }
 const a=String(raw).match(/^pub:([a-f0-9]{8}):([a-z]+)(?::(.*))?$/);
 if(a&&a[1]!==nonce(s)){await say(api,uid,"Ce menu a expiré. Ouvre /listes.");return true;}
 if(a){
  const op=a[2],v=a[3]||"",p=s.payload;
  if(op==="finish"&&s.state==="collect"){assertContent(p.items||[],p.list);s=await change(s,"preview",p);await preview(api,s);return true;}
  if(op==="schedule"&&s.state==="preview"){s=await change(s,"schedule",p);await say(api,uid,"Date et heure UTC (Togo) : AAAA-MM-JJ HH:MM");return true;}
  if(op==="confirm"&&s.state==="preview"){
   assertContent(p.items,p.list);
   // Session nonce doubles as job UUID: duplicate callback cannot create another job.
   await db("jobs",{on_conflict:"id"},"POST",{id:s.nonce,owner_id:uid,list_id:p.list.id,config:p.list,items:p.items,state:"queued",run_at:p.run_at||now(),stats:{}},"resolution=ignore-duplicates,return=representation");
   await change(s,"idle",{});await say(api,uid,p.run_at?"✅ Publication programmée.":"✅ Publication déclenchée.");
   if(!p.run_at)background(kick(s.nonce));return true;
  }
  if(!["edit","name"].includes(s.state)){await say(api,uid,"Action indisponible.");return true;}
  if(op==="name"){await change(s,"name",p);await say(api,uid,"Envoie le nouveau nom.");return true;}
  if(op==="type"){await say(api,uid,"Choisis le type de liste",kb([[btn("Simple",action(s,"mode","simple"))],[btn("Intelligente",action(s,"mode","smart"))]]));return true;}
  if(op==="mode"&&["simple","smart"].includes(v)){s=await change(s,"edit",{...p,mode:v,clean:v==="smart",style:v==="smart",archive_chat:v==="simple"?null:p.archive_chat,hours:v==="smart"?(p.hours||24):null});await editPanel(api,s);return true;}
  if(op==="channels"){await selectChannels(api,s,Number(v)||0);return true;}
  if(op==="toggle"){
   const [chat,page]=v.split(",");if(!(await channels()).some(c=>eq(c.chat_id,chat)&&c.role==="distribution"))throw new Review("Canal non autorisé.");
   const ids=new Set((p.targets||[]).map(String));ids.has(chat)?ids.delete(chat):ids.add(chat);
   s=await change(s,"edit",{...p,targets:[...ids]});await selectChannels(api,s,Number(page)||0);return true;
  }
  if(op==="all"||op==="none"){s=await change(s,"edit",{...p,targets:op==="all"?(await channels()).filter(c=>c.role==="distribution").map(c=>String(c.chat_id)):[]});await selectChannels(api,s,0);return true;}
  if(op==="archive"){const cs=(await channels()).filter(c=>c.role==="archive");await say(api,uid,"Vidéothèque permanente",kb(cs.map(c=>[btn(c.title,action(s,"dest",String(c.chat_id)))])));return true;}
  if(op==="dest"){if(!(await channels()).some(c=>eq(c.chat_id,v)&&c.role==="archive"))throw new Review("Vidéothèque non autorisée.");s=await change(s,"edit",{...p,archive_chat:v});await editPanel(api,s);return true;}
  if(op==="hours"){await say(api,uid,"Durée de disponibilité (48 h maximum Bot API)",kb([[btn("6 h",action(s,"duration","6")),btn("12 h",action(s,"duration","12"))],[btn("24 h",action(s,"duration","24")),btn("36 h",action(s,"duration","36"))],[btn("47 h",action(s,"duration","47")),btn("Permanente",action(s,"duration","0"))]]));return true;}
  if(op==="duration"&&["0","6","12","24","36","47"].includes(v)){s=await change(s,"edit",{...p,hours:Number(v)||null});await editPanel(api,s);return true;}
  if(["clean","style","silent"].includes(op)){s=await change(s,"edit",{...p,[op]:!p[op]});await editPanel(api,s);return true;}
  if(op==="back"){await editPanel(api,s);return true;}
  if(op==="save"){
   if(!p.name||!p.targets?.length||p.mode==="smart"&&!p.archive_chat)throw new Review("Nom, canaux et vidéothèque requis.");
   const all=await channels();if(!p.targets.every((id:any)=>all.some(c=>eq(c.chat_id,id)&&c.role==="distribution")))throw new Review("Canal invalide.");
   if(p.mode==="smart"&&!all.some(c=>eq(c.chat_id,p.archive_chat)&&c.role==="archive"))throw new Review("Vidéothèque invalide.");
   const data={owner_id:uid,name:p.name,mode:p.mode,targets:p.targets,archive_chat:p.mode==="smart"?p.archive_chat:null,hours:p.mode==="smart"?p.hours:null,clean:!!p.clean,style:!!p.style,silent:!!p.silent,updated_at:now()};
   if(p.id)await db("lists",{id:"eq."+p.id,owner_id:"eq."+uid},"PATCH",data);else await db("lists",{},"POST",data);
   await change(s,"idle",{});await say(api,uid,"✅ Liste enregistrée.");await showLists(api,uid);return true;
  }
  return true;
 }
 if(s.state==="collect"&&!cb){
  if(cmd==="/annuler"||cmd==="/annuler_archivage"){await change(s,"idle",{});await say(api,uid,"Brouillon annulé.");return true;}
  if(cmd.startsWith("/bouton ")){const parts=cmd.slice(8).split("|").map(x=>x.trim());if(parts.length!==2||!parts[0]||parts[0].length>60||!/^https:\/\/[^\s]+$/.test(parts[1]))throw new Review("Format : /bouton Nom | https://adresse");const items=s.payload.items||[];if(s.payload.list.mode!=="simple"||!items.length)throw new Review("Ajoute un contenu dans une liste simple avant le bouton.");const i=items[items.length-1],buttons=i.custom_buttons||[];if(buttons.length>=8)throw new Review("Maximum 8 boutons personnalisés.");await change(s,"collect",{...s.payload,items:[...items.slice(0,-1),{...i,custom_buttons:[...buttons,{text:parts[0],url:parts[1]}]}]});await say(api,uid,"Bouton ajouté au dernier message.");return true;}
  if(cmd==="/terminer"||txt==="✅ Terminer et archiver"){assertContent(s.payload.items||[],s.payload.list);s=await change(s,"preview",s.payload);await preview(api,s);return true;}
  if(cmd.startsWith("/"))return false;
  const i=normalizedItem(m);if(!i){await say(api,uid,"Message non pris en charge ou protégé.");return true;}
  const items=s.payload.items||[];if(items.some((x:R)=>x.id===i.id))return true;
  if(items.length>=40){await say(api,uid,"40 messages maximum par lot. Termine ou annule.");return true;}
  s=await change(s,"collect",{...s.payload,items:[...items,i]});
  if(items.length===0)await say(api,uid,"Contenu reçu. Continue ou termine.",kb([[btn("✅ Prévisualiser / terminer",action(s,"finish"))],[btn("Annuler","pub:cancel")]]));
  return true;
 }
 return false;
}

export async function publishPreflight(api:Api){
 const cs=await channels();
 const ready=!!await schedulerKey();
 let radar=false;try{radar=!!await radarStock(api);}catch{}
 return {publish_ready:ready&&cs.some(x=>x.role==="distribution")&&cs.some(x=>x.role==="archive"),
  publish_channel_count:cs.filter(x=>x.role==="distribution").length,
  publish_archive_count:cs.filter(x=>x.role==="archive").length,
  publish_protected_count:cs.filter(x=>x.role==="protected").length,
  scheduler_configured:ready,radar_stock_ready:radar};
}

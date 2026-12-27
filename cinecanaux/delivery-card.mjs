// A card is a separate private message, never a video receipt or a download.
// Call only under the existing job lease and after reserving the video quota.
const installed=new WeakSet();
const validId=x=>Number.isSafeInteger(Number(x))&&Number(x)>0;
const channel=x=>/^-100\d{5,}$/.test(String(x))||/^@[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(String(x));
const waitForChat=()=>new Promise(resolve=>setTimeout(resolve,1100));
const jobs={
 bundles:'cine_bundle_jobs',classics:'cine_classic_deliveries',libraries:'cine_delivery_jobs',
 series:'cine_series_jobs',franchise:'cine_franchise_jobs',
};

// Recheck publication and rights between Telegram sends, including resumed jobs.
const published={
 bundles:"JOIN cine_archive_bundles b ON b.token=j.token AND b.status='published' AND b.rights_attested=1",
 classics:"JOIN cine_classic_links l ON l.token=j.token AND l.status='published'",
 libraries:"JOIN cine_delivery_links l ON l.token=j.token AND l.enabled=1 "+
  "JOIN cine_delivery_titles t ON t.title_key=l.title_key AND t.category=l.category AND t.rights_attested=1 "+
  "JOIN cine_delivery_libraries b ON b.category=l.category AND b.rights_attested=1 AND b.bot_access='verified' AND b.owner_access='verified'",
 series:"JOIN cine_series_publications p ON p.token=j.token AND p.state='published' "+
  "JOIN cine_series_channels c ON c.chat_id=p.chat_id AND c.enabled=1 AND c.rights_attested=1",
 franchise:"JOIN cine_franchise_catalog c ON c.slug=j.slug AND c.rights_attested=1 AND "+
  "(c.status='published' OR (c.status='draft' AND EXISTS(SELECT 1 FROM admin_users a WHERE a.user_id=j.telegram_chat_id AND a.role='owner')))",
};

async function storage(db){
 if(installed.has(db))return;
 // No chat IDs, tokens, captions, or private source IDs in this journal.
 await db.prepare("CREATE TABLE IF NOT EXISTS cine_delivery_cards ("+
  "family TEXT NOT NULL,job_id INTEGER NOT NULL,part INTEGER NOT NULL,"+
  "message_id INTEGER,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,"+
  "PRIMARY KEY(family,job_id,part))").run();
 installed.add(db);
}

export async function pruneDeliveryCards(env){
 await storage(env.DB);
 // Preserve unresolved deliveries, even if they are waiting on a subscriber.
 for(const [family,table] of Object.entries(jobs)){
  await env.DB.prepare("DELETE FROM cine_delivery_cards WHERE family=? AND created_at<datetime('now','-90 days') "+
   "AND NOT EXISTS(SELECT 1 FROM "+table+" j WHERE j.id=cine_delivery_cards.job_id "+
   "AND j.status IN ('queued','sending','needs_review'))").bind(family).run();
 }
}

export function bundlePoster(sourceKey,items){
 // The optional :video: suffix picks a file. Only the second field is the cover.
 const m=/^(-100\d{5,}):([1-9]\d*)(?::video:[1-9]\d*)?$/.exec(String(sourceKey));
 if(!m||!validId(m[2])||items.some(i=>String(i.chat)===m[1]&&Number(i.message)===Number(m[2])))return null;
 return {chat:m[1],message:Number(m[2])};
}

function cardText(title,detail){
 const clean=String(title||'').replace(/(?:https?:\/\/|tg:\/\/|t\.me\/)\S+|@[\w_]+|-100\d{5,}/gi,' ')
  .replace(/[\u0000-\u001f\u007f]+/g,' ').replace(/\s+/g,' ').trim().replace(/\.(mp4|mkv|avi|webm)$/i,'');
 const escaped=Array.from(clean||'Ciné Radar').slice(0,145).join('')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
 return '🎬 <b>'+escaped+'</b>\n<i>'+detail+' · Ciné Radar</i>';
}

async function sendCard(env,telegram,{chat,title,detail,poster}){
 const text=cardText(title,detail);
 if(channel(poster?.chat)&&validId(poster?.message)){
  // Preserve the original illustration and synopsis. Discard the source keyboard.
  const card=await telegram(env,'copyMessage',{
   chat_id:chat,from_chat_id:poster.chat,message_id:Number(poster.message),
   reply_markup:{inline_keyboard:[]},
   ...(poster.customCaption?{caption:text,parse_mode:'HTML'}:{}),
  });
  // Only a definite missing source permits a text replacement. A timeout,
  // forbidden copy, or uncertain Telegram result must never lead to a second send.
  if(card?.ok||Number(card?.error_code||card?.code)!==400||
     !/message to copy not found|message_id_invalid|chat not found/i.test(card?.description||''))return card;
  await waitForChat();
 }
 return telegram(env,'sendMessage',{chat_id:chat,text,parse_mode:'HTML',link_preview_options:{is_disabled:true}});
}

function failedCard(code=0,delay=0){
 const seconds=code===429?Math.max(1,Math.min(3600,Number(delay)||5)):0;
 return {ok:false,cardOnly:true,code,error_code:code,retry:seconds,retry_after:seconds};
}

async function ensureCard(env,telegram,card){
 const {family,job,part=0,chat}=card;
 if(!Object.hasOwn(jobs,family)||!validId(job)||!validId(chat))return failedCard();
 await storage(env.DB);
 const key=[family,job,part];
 const query=" WHERE family=? AND job_id=? AND part=?";
 const prior=await env.DB.prepare("SELECT message_id FROM cine_delivery_cards"+query).bind(...key).first();
 if(prior)return validId(prior.message_id)?null:failedCard();
 const claim=await env.DB.prepare("INSERT OR IGNORE INTO cine_delivery_cards(family,job_id,part) VALUES(?,?,?)").bind(...key).run();
 if(Number(claim.meta?.changes)!==1)return failedCard();
 const answer=await sendCard(env,telegram,card);
 const id=Number(answer?.result?.message_id);
 if(!answer?.ok||!validId(id)){
  const code=Number(answer?.error_code||answer?.code||0);
  if(!answer?.ok&&code===429){
   await env.DB.prepare("DELETE FROM cine_delivery_cards"+query+" AND message_id IS NULL").bind(...key).run();
   return failedCard(429,answer.retry_after||answer.retry);
  }
  return failedCard(code);
 }
 const saved=await env.DB.prepare("UPDATE cine_delivery_cards SET message_id=?"+query+" AND message_id IS NULL").bind(id,...key).run();
 if(Number(saved.meta?.changes)!==1)return failedCard();
 await waitForChat();
 return null;
}

export async function copyAfterCard(env,telegram,card,sendVideo){
 try{
  const failure=await ensureCard(env,telegram,card);
  if(failure)return failure;
  // A pause or lost lease during the Telegram spacing delay must stop the video.
  const gate=await env.DB.prepare("SELECT value FROM bot_settings WHERE setting_key='cine_delivery_enabled' "+
   "AND EXISTS(SELECT 1 FROM "+jobs[card.family]+" j "+published[card.family]+
   " WHERE j.id=? AND j.telegram_chat_id=? AND j.status='sending' AND j.lock_until>CURRENT_TIMESTAMP)")
   .bind(card.job,card.chat).first();
  if(gate?.value!=='1')return failedCard(429,5);
 }catch{return failedCard()}
 // Preserve the original transport's handling of ambiguous VIDEO results.
 return sendVideo();
}

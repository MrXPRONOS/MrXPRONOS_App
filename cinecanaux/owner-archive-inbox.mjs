// Owner-only intake. No media is copied or deleted by this webhook.
const CMD=/^\/(archivage|terminer|statut_archivage|annuler_archivage)(?:@[A-Za-z0-9_]+)?\s*$/i;
const PUBLIC=new Map(Object.entries({cinexfilms_vf:'films',seriesvf_cinex:'series',cinexdesirfr:'desir',cinexcomediefr:'comedie',cinexanimefr:'anime',filmsaction2026vf:'action',fichiers_cloud:'fichiers_cloud'}));
const PRIVATE=new Map(Object.entries({
'390a70c6d70fc01e07c9c0725fe1063d02e742b5278dcbf1a22a8b21cda825a4':'cine_zone',
'f06b9f2b6eef692865c4a6074954c9a9fb8aee1bf2becfe2caa23f2b49c6fbaa':'hollywood_fr',
'7ff0c6d87c1d8f4c56f14a605586dba48fc43b0c60187ee98878bb81cdc8f610':'africa_cine',
'5b5b3f3902d4242f5e5d03341ab7a7d790fd6fd29a5527ce4902220a62e4be9e':'kdrama_zone',
'51e0fa571a2c070ab9b22a3815819ccb0421f7ba04762cc20d973e00b880c017':'anime_zone'}));
export const SCHEMA=[
"CREATE TABLE IF NOT EXISTS cine_owner_archive_batches(id TEXT PRIMARY KEY,owner_id INTEGER NOT NULL,opened_message INTEGER NOT NULL,closed_message INTEGER,state TEXT NOT NULL CHECK(state IN ('collecting','queued','processing','complete','partial','review','cancelled')),result TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,closed_at TEXT)",
"CREATE UNIQUE INDEX IF NOT EXISTS cine_owner_archive_active ON cine_owner_archive_batches(owner_id) WHERE state IN ('collecting','queued','processing')",
"CREATE INDEX IF NOT EXISTS cine_owner_archive_ready ON cine_owner_archive_batches(state,closed_at)",
"CREATE TABLE IF NOT EXISTS cine_owner_archive_items(batch_id TEXT NOT NULL REFERENCES cine_owner_archive_batches(id),owner_message INTEGER NOT NULL,source_chat TEXT NOT NULL,source_message INTEGER NOT NULL,category TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('poster','video')),PRIMARY KEY(batch_id,source_chat,source_message),UNIQUE(batch_id,owner_message))"];
const initialized=new WeakSet();
async function schema(env){if(initialized.has(env.DB))return;for(const sql of SCHEMA)await env.DB.prepare(sql).run();initialized.add(env.DB);}
export function archiveKind(m){return m?.photo?.length?'poster':m?.video||/^video\//i.test(String(m?.document?.mime_type||''))?'video':null;}
export async function archiveOrigin(msg){
 const o=msg?.forward_origin;
 if(o?.type!=='channel'||o.chat?.type!=='channel'||!/^\-100\d{5,}$/.test(String(o.chat.id))||!Number.isSafeInteger(o.message_id)||o.message_id<1||msg.has_protected_content)return null;
 const h=String(o.chat.username||'').toLowerCase();let category=PUBLIC.get(h);
 if(!h){const b=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(o.chat.id)));category=PRIVATE.get(Array.from(new Uint8Array(b),v=>v.toString(16).padStart(2,'0')).join(''));}
 return category?{sourceChat:String(o.chat.id),sourceMessage:o.message_id,category}:null;
}
export function planOwnerArchive(rows){
 const groups=[],orphans=[],seen=new Set();let current=null;
 for(const r of [...rows].sort((a,b)=>a.owner_message-b.owner_message)){
  const k=r.source_chat+':'+r.source_message;if(seen.has(k))continue;seen.add(k);
  if(r.kind==='poster'){current={poster:r,videos:[]};groups.push(current);}
  else if(r.kind==='video'){if(!current||current.poster.source_chat!==r.source_chat||current.poster.category!==r.category||r.source_message<=current.poster.source_message){orphans.push(r);current=null;}else current.videos.push(r);}
 }
 return {groups,orphans};
}
async function reply(env,send,chat,text){const r=await send(env,'sendMessage',{chat_id:chat,text,disable_web_page_preview:true});if(!r?.ok)throw Error('archive_reply_failed');}
export async function handleOwnerArchive(env,update,send){
 const m=update?.message;if(m?.chat?.type!=='private'||m?.from?.id!==m.chat.id||!Number.isSafeInteger(m.chat.id)||!Number.isSafeInteger(m.message_id))return false;
 const cmd=CMD.exec(String(m.text||'').trim())?.[1]?.toLowerCase(),kind=archiveKind(m);if(!cmd&&!kind)return false;
 const owner=await env.DB.prepare("SELECT role FROM admin_users WHERE user_id=?").bind(m.chat.id).first();
 if(owner?.role!=='owner'){if(cmd){await reply(env,send,m.chat.id,'Commande réservée au propriétaire.');return true;}return false;}
 await schema(env);
 const active=await env.DB.prepare("SELECT * FROM cine_owner_archive_batches WHERE owner_id=? AND state IN ('collecting','queued','processing') ORDER BY created_at DESC LIMIT 1").bind(m.chat.id).first();
 if(cmd==='archivage'){
  if(active){await reply(env,send,m.chat.id,'Lot déjà ouvert ou en cours. /statut_archivage');return true;}
  await env.DB.prepare("INSERT OR IGNORE INTO cine_owner_archive_batches(id,owner_id,opened_message,state) VALUES(?,?,?,'collecting')").bind(crypto.randomUUID(),m.chat.id,m.message_id).run();
  await reply(env,send,m.chat.id,'📦 Archivage ouvert. Transfère une affiche puis sa vidéo ou tous ses épisodes/parties, depuis le même canal. Répète pour chaque œuvre. /terminer à la fin. Uniquement les contenus que tu as le droit d’archiver et diffuser. /annuler_archivage pour annuler.');return true;
 }
 if(cmd==='statut_archivage'){
  const b=active||await env.DB.prepare("SELECT * FROM cine_owner_archive_batches WHERE owner_id=? ORDER BY created_at DESC,opened_message DESC LIMIT 1").bind(m.chat.id).first();
  if(!b){await reply(env,send,m.chat.id,'Aucun lot. /archivage');return true;}
  const q=await env.DB.prepare("SELECT kind,COUNT(*) n FROM cine_owner_archive_items WHERE batch_id=? GROUP BY kind").bind(b.id).all();
  const n=Object.fromEntries((q.results||[]).map(r=>[r.kind,r.n]));
  const label={collecting:'réception',queued:'en attente',processing:'en traitement',complete:'terminé',partial:'partiel',review:'à vérifier',cancelled:'annulé'};
  await reply(env,send,m.chat.id,'📦 Lot '+label[b.state]+'\nAffiches : '+(n.poster||0)+'\nVidéos : '+(n.video||0)+(b.result?'\n'+b.result:''));return true;
 }
 if(cmd==='annuler_archivage'){
  const r=active?await env.DB.prepare("UPDATE cine_owner_archive_batches SET state='cancelled',updated_at=CURRENT_TIMESTAMP WHERE id=? AND state IN ('collecting','queued')").bind(active.id).run():null;
  await reply(env,send,m.chat.id,r?.meta?.changes===1?'Lot annulé. Aucune suppression.':'Pas de lot annulable.');return true;
 }
 if(cmd==='terminer'){
  if(!active||active.state!=='collecting'){await reply(env,send,m.chat.id,'Aucun lot en réception. /statut_archivage');return true;}
  await env.DB.prepare("UPDATE cine_owner_archive_batches SET state='queued',closed_message=?,closed_at=CURRENT_TIMESTAMP,updated_at=CURRENT_TIMESTAMP WHERE id=? AND state='collecting'").bind(m.message_id,active.id).run();
  await reply(env,send,m.chat.id,'✅ Lot enregistré pour traitement. /statut_archivage pour suivre.');return true;
 }
 if(!active||active.state==='processing'||m.message_id<=active.opened_message||(active.state==='queued'&&m.message_id>=active.closed_message))return false;
 const o=await archiveOrigin(m);
 if(!o){await reply(env,send,m.chat.id,'⚠️ Média non retenu : transfère le message original avec son canal d’origine visible. Les canaux spécialisés et de sauvegarde sont exclus.');return true;}
 await env.DB.prepare("INSERT OR IGNORE INTO cine_owner_archive_items(batch_id,owner_message,source_chat,source_message,category,kind) SELECT id,?,?,?,?,? FROM cine_owner_archive_batches WHERE id=? AND owner_id=? AND opened_message<? AND (state='collecting' OR (state='queued' AND closed_message>?))").bind(m.message_id,o.sourceChat,o.sourceMessage,o.category,kind,active.id,m.chat.id,m.message_id,m.message_id).run();
 return true;
}

// Owner-only catalogue administration. The personal-session workflow is the sole writer of catalogue posts.
import {isOwner,setting,compareSetting,type Api,type Row} from "./cinex-control.ts";
const SNAP="catalogue_manager_snapshot_v1", INBOX="catalogue_manager_request_v1";
const BUTTON="🛍 Gestion du catalogue", PREFIX="cat:";
type Item={code:string;title:string;theme:string;status:"available"|"hidden"|"unavailable";subscribers:number|null;price:number|null};
type Snapshot={owner:string;version:string;updated:string;items:Item[]};
type Action="hide"|"restore"|"sync";
const cb=(text:string,data:string)=>({text,callback_data:PREFIX+data});
const validCode=(s:unknown)=>typeof s==="string"&&/^C-[A-F0-9]{6}$/.test(s);
export function catalogueIntent(update:Row){
 const q=update.callback_query,m=q?.message||update.message;
 const data=String(q?.data||"");
 const text=String(m?.text||"");
 if(q? !data.startsWith(PREFIX):!(text===BUTTON||/^\/catalogue(?:@mrxpronos_canal_bot)?$/i.test(text)))return null;
 const uid=Number(q?q.from?.id:m?.from?.id);
 return {uid,privateChat:m?.chat?.type==="private"&&m.chat.id===uid&&Number.isSafeInteger(uid)&&uid>0,
  data:q?data.slice(PREFIX.length):"home",qid:q?.id};
}
export function actionAllowed(s:Snapshot,action:Action,code:string){
 if(action==="sync")return !code;
 const item=s.items.find(x=>x.code===code);
 return Boolean(item&&(action==="hide"?item.status!=="hidden":item.status==="hidden"));
}
const money=(n:number|null)=>n===null?"—":n.toLocaleString("fr-FR")+" F";
const label=(x:Item)=>x.title.slice(0,48)+" · "+x.code;
const homeRows=()=>[[cb("📋 Canaux en vente","list:available:0")],[cb("🔴 Marquer comme vendu","list:hide:0")],[cb("📦 Canaux retirés / vendus","list:restore:0")],[cb("🔄 Actualiser le catalogue","sync")],[{text:"🌐 Voir le catalogue",url:"https://t.me/CanauxMrXpronos/11"}]];
const back=[cb("⬅️ Gestion du catalogue","home")];
export async function handleCatalogue(update:Row,api:Api,deps={isOwner,setting,compareSetting}){
 const i=catalogueIntent(update);
 if(!i)return false;
 if(!i.privateChat||!await deps.isOwner(api,i.uid)){
  if(i.qid)await api("answerCallbackQuery",{callback_query_id:i.qid,text:"Accès réservé au propriétaire.",show_alert:true});
  return true;
 }
 if(i.qid)await api("answerCallbackQuery",{callback_query_id:i.qid});
 const send=(text:string,rows:Row[][]=[])=>api("sendMessage",{chat_id:i.uid,text,disable_web_page_preview:true,
  ...(rows.length?{reply_markup:{inline_keyboard:rows}}:{})});
 const raw=await deps.setting(INBOX),sRaw=await deps.setting(SNAP);
 if(!raw||!sRaw){await send("Catalogue en cours d’initialisation. Réessaie après la prochaine actualisation.",[back]);return true;}
 const queue=JSON.parse(raw),s:Snapshot=JSON.parse(sRaw);
 if(s.owner!==String(i.uid)||!Array.isArray(s.items)||! /^[a-f0-9]{12}$/.test(s.version)){
  await send("Registre du catalogue indisponible.",[back]);return true;
 }
 if(queue.status==="pending"){
  await send("⏳ Une demande est enregistrée et attend la synchronisation. Le catalogue sera modifié dès que le traitement automatique sera disponible.",[back]);return true;
 }
 if(i.data==="home"){
  const n=(k:string)=>s.items.filter(x=>x.status===k).length;
  await send("🛍 GESTION DU CATALOGUE\n\n🟢 En vente : "+n("available")+"\n🔴 Retirés / vendus : "+n("hidden")+"\n⚪ Indisponibles : "+n("unavailable")+(queue.status==="done"?"\n✅ Dernière demande traitée.":"")+"\n\nDernière vérification : "+s.updated.slice(0,16).replace("T"," ")+" UTC",homeRows());return true;
 }
 const list=/^list:(available|hide|restore):(\d{1,3})$/.exec(i.data);
 if(list){
  const [,mode,pageRaw]=list,items=s.items.filter(x=>mode==="restore"?x.status==="hidden":mode==="available"?x.status==="available":x.status!=="hidden"),page=Number(pageRaw),size=8;
  const selected=items.slice(page*size,(page+1)*size);
  const rows=selected.map(x=>[cb(label(x),mode==="available"?"detail:"+x.code:"select:"+mode+":"+x.code)]);
  const nav=[];if(page>0)nav.push(cb("←", "list:"+mode+":"+(page-1)));if((page+1)*size<items.length)nav.push(cb("→","list:"+mode+":"+(page+1)));
  if(nav.length)rows.push(nav);rows.push(back);
  await send((mode==="restore"?"📦 Canaux retirés / vendus":mode==="hide"?"🔴 Sélectionne le canal vendu":"📋 Canaux en vente")+" ("+items.length+")\n"+(selected.length?"Page "+(page+1)+"/"+Math.ceil(items.length/size):"Aucun canal sur cette page."),rows);return true;
 }
 const selection=/^(?:select:(hide|restore)|detail):(C-[A-F0-9]{6})$/.exec(i.data);
 if(selection||i.data==="sync"){
  const action:Action=i.data==="sync"?"sync":selection?.[1]==="restore"?"restore":"hide",code=selection?.[2]||"";
  const item=s.items.find(x=>x.code===code);
  if(!actionAllowed(s,action,code)){await send("Cette offre a changé. Rouvre le menu.",[back]);return true;}
  const prefix=item?item.title+"\n"+item.code+" · "+item.theme+"\n"+(item.subscribers??"—")+" abonnés · "+money(item.price)+"\n\n":"";
  await send(prefix+(action==="hide"?"Confirmer la vente et retirer ce canal du catalogue ? Il restera masqué jusqu’à une restauration.":action==="restore"?"Remettre ce canal en vente ? Les critères habituels (droits, 100 abonnés) seront vérifiés.":"Actualiser les audiences et les prix du catalogue ?"),[[cb("✅ Confirmer","confirm:"+action+":"+code+":"+s.version)],[cb("Annuler","home")]]);return true;
 }
 const c=/^confirm:(hide|restore|sync):(C-[A-F0-9]{6}|):([a-f0-9]{12})$/.exec(i.data);
 if(c){
  const action=c[1] as Action,code=c[2];
  if(c[3]!==s.version||!actionAllowed(s,action,code)||(action!=="sync"&&!validCode(code))){await send("Confirmation expirée. Rouvre le menu.",[back]);return true;}
  const request={status:"pending",owner:String(i.uid),id:crypto.randomUUID().replaceAll("-",""),action,code};
  const ok=await deps.compareSetting(INBOX,raw,JSON.stringify(request));
  await send(ok?"✅ Demande enregistrée. Le traitement automatique se lance dès son prochain passage. Reviens dans ce menu pour vérifier le résultat.":"Une autre demande a déjà été enregistrée. Rouvre le menu.",[back]);return true;
 }
 await send("Rouvre le menu du catalogue.",[back]);return true;
}

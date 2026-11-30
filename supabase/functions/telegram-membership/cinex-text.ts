// Shared, conservative editorial cleanup. Never fabricate or remove rights credits.
type R=Record<string,any>;
const esc=(s:string)=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
export const credits=/\b(?:cr[eé]dits?|copyright|licen[cs]e|droits? d['’]auteur|source officielle|distribution autoris[eé]e|attribution|traduit par|sous[- ]titres? par|r[eé]alis[eé] par|auteur|producteur|studio|fansub)\b|©|℗/i;
const link=/(?:https?:\/\/|tg:\/\/|www\.|(?:t\.me|telegram\.me|telegram\.dog|t\[.\]me)\/)[^\s<>()]+/gi;
const mention=/(^|[\s([{,:;])@[A-Za-z0-9_]{3,32}\b/g;
const promo=/\b(?:rejoignez|rejoins|abonnez-vous|abonne-toi|subscribe|join|cliquez|clique ici|notre canal|notre groupe|notre dossier|canal telegram|groupe telegram|lien telegram|dossier telegram|plus de films|plus de s[eé]ries|suis[- ]nous|suivez[- ]nous|partagez cette publication)\b/i;
function stripInvisible(s:string){return s.replace(/[\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g,"");}
export function cleanText(raw:string,entities:R[]=[],enabled=true){
 if(!enabled)return String(raw||"");
 const source=String(raw||"");
 const intervals:Array<[number,number]>=[];
 const creditLinks=new Map<number,string[]>();
 for(const e of entities||[]){
  if(!Number.isInteger(e.offset)||!Number.isInteger(e.length)||e.offset<0||e.length<1||e.offset+e.length>source.length)continue;
  const start=source.lastIndexOf("\n",e.offset-1)+1,end=source.indexOf("\n",e.offset),line=source.slice(start,end<0?source.length:end);
  if(credits.test(line)){if(e.type==="text_link"&&typeof e.url==="string"&&/^https?:\/\/[^\s<>]+$/i.test(e.url)&&!line.includes(e.url))creditLinks.set(start,[...(creditLinks.get(start)||[]),e.url]);continue;}
  if(["url","mention","text_mention"].includes(e.type))intervals.push([e.offset,e.offset+e.length]);
  else if(e.type==="text_link"&&(/^(?:clique(?:z)? ici|rejoindre|t[eé]l[eé]charger|lien|canal|dossier|voir ici|join|subscribe)$/i.test(source.slice(e.offset,e.offset+e.length).trim())||promo.test(line)))intervals.push([e.offset,e.offset+e.length]);
 }
 // Process lines against their original offsets so legal link labels survive.
 let pos=0;const output:string[]=[];
 for(const line of source.split("\n")){
  const start=pos;pos+=line.length+1;
  if(credits.test(line)){const urls=[...new Set(creditLinks.get(start)||[])];output.push(line.trimEnd()+(urls.length?" ("+urls.join(" · ")+")":""));continue;}
  const visible=stripInvisible(line);
  const hasPromoRef=/(?:https?:\/\/|tg:\/\/|www\.|t\.me\/|telegram\.me\/|@[A-Za-z0-9_]{3,32})/i.test(visible)||entities.some(e=>e.type==="text_link"&&e.offset>=start&&e.offset<start+line.length);
  if(hasPromoRef&&promo.test(visible)){output.push("");continue;}
  let text=line;
  const merged:Array<[number,number]>=[];
  for(const span of intervals.filter(([a,b])=>a<start+line.length&&b>start).map(([a,b])=>[Math.max(0,a-start),Math.min(line.length,b-start)] as [number,number]).sort((a,b)=>a[0]-b[0])){
   const last=merged.at(-1);if(last&&span[0]<=last[1])last[1]=Math.max(last[1],span[1]);else merged.push(span);
  }
  for(const [a,b] of merged.reverse())text=text.slice(0,a)+text.slice(b);
  const cleaned=stripInvisible(text).replace(link,"").replace(mention,"$1").replace(/[ \t]{2,}/g," ").trim();
  if(/^(?:👉|🔗|📢|➡️|⬇️|📥|📌|[-–—:| ])*$/u.test(cleaned)){output.push("");continue;}
  if(/^(?:[📢🔗👉➡️⬇️📁 ]*)?(?:rejoins?|rejoignez|abonnez-vous|abonne-toi|join|subscribe|clique(?:z)?|notre canal|notre dossier|canal telegram|lien telegram|dossier telegram|suis[- ]nous|suivez[- ]nous)(?:\s+(?:ici|nous|sur|le|notre|pour|:|maintenant))*[.! :]*$/iu.test(cleaned)){output.push("");continue;}
  output.push(cleaned);
 }
 return output.join("\n").replace(/\n{3,}/g,"\n\n").trim();
}
// Retain only unambiguously remappable safe formatting spans after cleanup.
export function remapFormatting(original:string,cleaned:string,entities:R[]=[]){
 const types=new Set(["bold","italic","underline","strikethrough","spoiler","code","pre","blockquote","expandable_blockquote","custom_emoji"]);
 const out:R[]=[];
 for(const e of entities){
  if(!types.has(e.type)||!Number.isInteger(e.offset)||!Number.isInteger(e.length)||e.length<1||e.offset<0||e.offset+e.length>original.length)continue;
  const span=original.slice(e.offset,e.offset+e.length),at=cleaned.indexOf(span);
  if(at<0||cleaned.indexOf(span,at+1)>=0)continue;
  out.push({...e,offset:at,length:span.length});
 }
 return out.sort((a,b)=>a.offset-b.offset||b.length-a.length);
}
export function styleText(raw:string){
 const lines=raw.split("\n").map(x=>x.trim());let title=false,quote=false;
 const out=lines.map(l=>{
  if(!l)return "";
  if(!title){title=true;return "<b>"+esc(l)+"</b>";}
  const meta=l.match(/^((?:🎭|🇫🇷|📅|⭐|⏱|🎬|📺|🌍|🎞️)?\s*(?:genre|langue|ann[eé]e|dur[eé]e|note|saison|[eé]pisode|qualit[eé]|pays|r[eé]alisateur|casting|titre|synopsis|r[eé]sum[eé]|description))\s*:\s*(.*)$/iu);
  if(meta){quote=/synopsis|r[eé]sum[eé]|description/i.test(meta[1]);if(quote)return "<b>"+esc(meta[1])+" :</b>"+(meta[2]?"\n<blockquote>"+esc(meta[2])+"</blockquote>":"");return "<b>"+esc(meta[1])+" :</b> <i>"+esc(meta[2])+"</i>";}
  if(credits.test(l))return "<i>"+esc(l)+"</i>";
  if(quote||l.length>100)return "<blockquote>"+esc(l)+"</blockquote>";
  return esc(l);
 });
 return out.join("\n");
}

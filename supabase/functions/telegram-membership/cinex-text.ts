// Shared editorial cleanup with UTF-16 source mapping. Legal attribution is retained.
type R=Record<string,any>;
type Mapped={text:string,offsets:number[]};
const esc=(s:string)=>s.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
export const credits=/\b(?:cr[eé]dits?|copyright|licen[cs]e|droits? d['’]auteur|source officielle|distribution autoris[eé]e|attribution|traduit par|sous[- ]titres? par|r[eé]alis[eé] par|auteur|producteur|studio|fansub)\b|©|℗/i;
const invisible=/[\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g;
const link=/(?:https?:\/\/|tg:\/\/|www\.|(?:t[.․。．]me|telegram\.me|telegram\.dog|t\[.\]me)\/)[^\s<>()]+/gi;
const mention=/(?<![A-Za-z0-9_])[@＠][A-Za-z0-9_]{3,32}\b/g;
const promo=/(?:rejoignez|rejoins|abonnez-vous|abonne-toi|subscribe|join|cliquez|clique ici|notre canal|notre groupe|notre dossier|canal telegram|groupe telegram|lien telegram|dossier telegram|plus de films|plus de s[eé]ries|suis[- ]nous|suivez[- ]nous|partagez cette publication|t[eé]l[eé]chargez ici)\b/i;
const startPromo=/^(?:[\p{Extended_Pictographic}\uFE0F\s:|–—\-_*])+|^/u;
const formatting=new Set(["bold","italic","underline","strikethrough","spoiler","code","pre","blockquote","expandable_blockquote","custom_emoji"]);
const fold=(s:string)=>s.normalize("NFKC").replace(invisible,"").toLowerCase().replace(/\s+/g," ").trim();
function from(s:string,start=0):Mapped{return {text:s,offsets:Array.from({length:s.length},(_,i)=>start+i)};}
function slice(m:Mapped,a:number,b=m.text.length):Mapped{return {text:m.text.slice(a,b),offsets:m.offsets.slice(a,b)};}
function join(ms:Mapped[]):Mapped{return {text:ms.map(m=>m.text).join(""),offsets:ms.flatMap(m=>m.offsets)};}
function replace(m:Mapped,re:RegExp,value=""):Mapped{
 const parts:Mapped[]=[];let pos=0;
 for(const a of m.text.matchAll(re)){
  const start=a.index!,end=start+a[0].length;parts.push(slice(m,pos,start));
  if(value)parts.push({text:value,offsets:Array.from({length:value.length},(_,i)=>i<a[0].length?m.offsets[start+i]:-1)});
  pos=end;
 }
 parts.push(slice(m,pos));return join(parts);
}
function cut(m:Mapped,spans:Array<[number,number]>):Mapped{
 const parts:Mapped[]=[];let pos=0;
 for(const [a,b] of spans.sort((x,y)=>x[0]-y[0])){
  if(a>pos)parts.push(slice(m,pos,a));pos=Math.max(pos,b);
 }
 parts.push(slice(m,pos));return join(parts);
}
function trim(m:Mapped):Mapped{const start=m.text.length-m.text.trimStart().length;return slice(m,start,Math.max(start,m.text.trimEnd().length));}
function promotionalLine(s:string){const t=s.replace(startPromo,"");const m=promo.exec(t);return !!m&&m.index===0;}
export function normalizeSignatures(value:unknown,max=30):string[]{
 if(!Array.isArray(value))return [];
 return [...new Set(value.filter((s):s is string=>typeof s==="string"&&s.trim().length>0&&s.trim().length<=200).map(s=>s.trim()))].slice(0,Math.min(60,Math.max(0,max)));
}
export function mergeSourceSignatures(global:unknown,source:unknown){return normalizeSignatures([...normalizeSignatures(global),...normalizeSignatures(source)],60);}
export function cleanTextDetailed(raw:string,entities:R[]=[],enabled=true,signatures:unknown=[]):Mapped{
 const source=String(raw||"");
 if(!enabled)return from(source);
 const es=Array.isArray(entities)?entities:[];
 const configured=new Set(normalizeSignatures(signatures,60).map(fold));
 const intervals:Array<[number,number]>=[];
 const creditLinks=new Map<number,string[]>();
 for(const e of es){
  if(!Number.isInteger(e.offset)||!Number.isInteger(e.length)||e.offset<0||e.length<1||e.offset+e.length>source.length)continue;
  const start=source.lastIndexOf("\n",e.offset-1)+1,end=source.indexOf("\n",e.offset),line=source.slice(start,end<0?source.length:end);
  if(credits.test(line)){if(e.type==="text_link"&&typeof e.url==="string"&&/^https?:\/\/[^\s<>]+$/i.test(e.url)&&!line.includes(e.url))creditLinks.set(start,[...(creditLinks.get(start)||[]),e.url]);continue;}
  if(["url","mention","text_mention"].includes(e.type))intervals.push([e.offset,e.offset+e.length]);
  else if(e.type==="text_link"&&(/^(?:clique(?:z)? ici|rejoindre|t[eé]l[eé]charger|lien|canal|dossier|voir ici|join|subscribe)$/i.test(source.slice(e.offset,e.offset+e.length).trim())||promotionalLine(line)))intervals.push([e.offset,e.offset+e.length]);
 }
 let pos=0;const output:Mapped[]=[];
 for(const line of source.split("\n")){
  const start=pos;pos+=line.length+1;
  let m=from(line,start);
  if(credits.test(line)){
   const urls=[...new Set(creditLinks.get(start)||[])],suffix=urls.length?" ("+urls.join(" · ")+")":"";
   m=join([slice(m,0,line.trimEnd().length),{text:suffix,offsets:Array(suffix.length).fill(-1)}]);
  }else{
   const visible=line.replace(invisible,"");
   const hasPromoRef=/(?:https?:\/\/|tg:\/\/|www\.|t[.․。．]me\/|telegram\.me\/|[@＠][A-Za-z0-9_]{3,32})/i.test(visible)||es.some(e=>e.type==="text_link"&&e.offset>=start&&e.offset<start+line.length);
   if(configured.has(fold(visible))||(hasPromoRef&&promotionalLine(visible)))m={text:"",offsets:[]};
   else{
    m=cut(m,intervals.filter(([a,b])=>a<start+line.length&&b>start).map(([a,b])=>[Math.max(0,a-start),Math.min(line.length,b-start)]));
    m=trim(replace(replace(replace(replace(m,invisible),link),mention),/[ \t]{2,}/g," "));
    if(/^(?:👉|🔗|📢|➡️|⬇️|📥|📌|[-–—:| ])*$/u.test(m.text)||
       /^(?:[📢🔗👉➡️⬇️📁 ]*)?(?:rejoins?|rejoignez|abonnez-vous|abonne-toi|join|subscribe|clique(?:z)?|notre canal|notre dossier|canal telegram|lien telegram|dossier telegram|suis[- ]nous|suivez[- ]nous)(?:\s+(?:ici|nous|sur|le|notre|pour|:|maintenant))*[.! :]*$/iu.test(m.text))m={text:"",offsets:[]};
   }
  }
  output.push(m);
  if(pos<=source.length)output.push(from("\n",pos-1));
 }
 return trim(replace(join(output),/\n{3,}/g,"\n\n"));
}
export function cleanText(raw:string,entities:R[]=[],enabled=true,signatures:unknown=[]){return cleanTextDetailed(raw,entities,enabled,signatures).text;}
export function remapFormatting(original:string,cleaned:string,entities:R[]=[],offsets?:number[]){
 const out:R[]=[];
 for(const e of entities){
  if(!formatting.has(e.type)||!Number.isInteger(e.offset)||!Number.isInteger(e.length)||e.length<1||e.offset<0||e.offset+e.length>original.length)continue;
  if(offsets&&offsets.length===cleaned.length){
   const hits:number[]=[];for(let i=0;i<offsets.length;i++)if(offsets[i]>=e.offset&&offsets[i]<e.offset+e.length)hits.push(i);
   if(!hits.length||hits.at(-1)!-hits[0]+1!==hits.length)continue;
   const at=hits[0],length=hits.length;
   if(["code","pre","custom_emoji"].includes(e.type)&&cleaned.slice(at,at+length)!==original.slice(e.offset,e.offset+e.length))continue;
   out.push({...e,offset:at,length});
  }else{
   const span=original.slice(e.offset,e.offset+e.length),at=cleaned.indexOf(span);
   if(at<0||cleaned.indexOf(span,at+1)>=0)continue;out.push({...e,offset:at,length:span.length});
  }
 }
 return out.sort((a,b)=>a.offset-b.offset||b.length-a.length);
}
const meta=/^((?:🎭|🇫🇷|📅|⭐|⏱|🎬|📺|🌍|🎞️)?\s*(?:genre|langue|ann[eé]e|dur[eé]e|note|saison|[eé]pisode|qualit[eé]|pays|r[eé]alisateur|casting|titre|synopsis|r[eé]sum[eé]|description))\s*:\s*(.*)$/iu;
export function extractMetadata(text:string){
 const fields:Record<string,string>={};
 let first=true,collect=false;
 for(const line of text.split("\n").map(l=>l.trim())){
  if(!line)continue;
  if(first){first=false;fields.titre=line;}
  const m=line.match(meta);
  if(m){const k=fold(m[1]).normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/^[^a-z]+/,"");
   const key=/^(synopsis|resume|description)$/.test(k)?"synopsis":k;
   fields[key]=m[2];collect=key==="synopsis";
  }else if(collect&&!credits.test(line))fields.synopsis=(fields.synopsis?fields.synopsis+"\n":"")+line;
 }
 return fields;
}
export function styledEntities(text:string,original:R[]=[],preserveLinks=false){
 const automatic:R[]=[];let pos=0,first=true,quote=false;
 const add=(type:string,offset:number,length:number)=>{if(length>0)automatic.push({type,offset,length});};
 for(const line of text.split("\n")){
  const start=pos;pos+=line.length+1;const t=line.trim(),at=start+line.indexOf(t);if(!t)continue;
  if(first){first=false;add("bold",at,t.length);continue;}
  const m=t.match(meta);
  if(m){const colon=t.indexOf(":");quote=/synopsis|r[eé]sum[eé]|description/i.test(m[1]);if(quote){add("blockquote",at,t.length);}else{add("bold",at,colon+1);const valueAt=t.indexOf(m[2],colon+1);if(m[2])add("italic",at+valueAt,m[2].length);}}
  else if(credits.test(t))add("italic",at,t.length);
  else if(quote||t.length>100)add("blockquote",at,t.length);
 }
 const overlaps=(a:R,b:R)=>a.offset<b.offset+b.length&&b.offset<a.offset+a.length;
 const links=new Set(["text_link","url","mention","text_mention","email","phone_number","hashtag","cashtag","bot_command"]);
 const kept=original.filter(e=>(formatting.has(e.type)||(preserveLinks&&links.has(e.type)))&&Number.isInteger(e.offset)&&Number.isInteger(e.length)&&e.offset>=0&&e.length>0&&e.offset+e.length<=text.length);
 const additions=automatic.filter(a=>!kept.some(e=>overlaps(a,e)));
 return [...additions,...kept].sort((a,b)=>a.offset-b.offset||b.length-a.length);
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

import { groupItems, labelsFor, historicalPublicationLabels, posterMatches, imageDocument } from "./cinex-archive.ts";
function equal(a:unknown,b:unknown){if(JSON.stringify(a)!==JSON.stringify(b))throw Error(JSON.stringify({actual:a,expected:b}));}
function item(n:number,kind:string,caption:string,chat="-1001000000001",name=""){return {owner_message:n,source_message:n,source_chat:chat,unique:"u"+n,kind,caption,name};}
function fails(f:()=>unknown){let error=false;try{f();}catch{error=true;}if(!error)throw Error("expected rejection");}
Deno.test("single film, exact title",()=>{const p=item(1,"poster","Le Voyageur"),v=item(2,"video","Le Voyageur");equal(historicalPublicationLabels({poster:p,videos:[v]}).map(x=>x.label),["Film"]);});
Deno.test("one unpinned cover, five film parts, no range required",()=>{const p=item(1,"poster","Saga Voyage");const vs=Array.from({length:5},(_,i)=>item(i+2,"video","Saga Voyage "+(i+1)));equal(historicalPublicationLabels({poster:p,videos:vs}).map(x=>x.label),["Partie 1","Partie 2","Partie 3","Partie 4","Partie 5"]);});
Deno.test("range 1 to 5",()=>{const p=item(1,"poster","Saga Voyage 1 à 5");equal(historicalPublicationLabels({poster:p,videos:[item(2,"video","Saga Voyage 1"),item(3,"video","Saga Voyage 5")]}).map(x=>x.label),["Partie 1","Partie 5"]);});
Deno.test("season episodes",()=>{const p=item(1,"poster","Le Voyageur Saison 1");equal(historicalPublicationLabels({poster:p,videos:[item(2,"video","Le Voyageur S01E01"),item(3,"video","Le Voyageur Episode 2")]}).map(x=>x.label),["S01E01","S01E02"]);});
Deno.test("never mix sources or duplicate forward",()=>{const a=item(1,"poster","A"),b=item(2,"video","A"),c=item(3,"video","C","-1001000000002"),d=item(4,"poster","D"),e=item(5,"video","D");const plan=groupItems([e,b,a,c,d,b]);equal(plan.groups.map(g=>g.videos.length),[1,1]);equal(plan.orphans.length,1);});
Deno.test("ambiguous groups are rejected",()=>{const p=item(1,"poster","Le Voyageur");fails(()=>historicalPublicationLabels({poster:p,videos:[item(2,"video","Autre film")]}));fails(()=>historicalPublicationLabels({poster:p,videos:[item(2,"video","Le Voyageur"),item(3,"video","Le Voyageur")]}));fails(()=>historicalPublicationLabels({poster:p,videos:[item(2,"video","Le Voyageur Partie 1"),item(3,"video","Le Voyageur Partie 1")]}));});
Deno.test("owner selection permits unnamed adjacent single file",()=>{equal(historicalPublicationLabels({poster:item(1,"poster","Le Voyageur"),videos:[item(2,"video","")]}).map(x=>x.label),["Film"]);});

import {archivePermissions,manualArchiveLabels} from "./cinex-archive.ts";
import {missingArchiveLabels} from "./cinex-manager-ui.ts";
Deno.test("source administrator can read without posting or editing; destination needs post",()=>{
 equal(archivePermissions({status:"administrator",can_post_messages:false,can_edit_messages:false}),{admin:true,post:false,edit:false,remove:false});
 equal(archivePermissions({status:"administrator",can_post_messages:true}),{admin:true,post:true,edit:false,remove:false});
 equal(archivePermissions({status:"creator"}),{admin:true,post:true,edit:true,remove:true});
 equal(archivePermissions({status:"member",can_post_messages:true}),{admin:false,post:false,edit:false,remove:false});
});
Deno.test("manual association is bound to exact video identities and labels",()=>{
 const p=item(1,"poster","Saga"),vs=[item(2,"video","Generic"),item(3,"video","Other")],g={poster:p,videos:vs};
 equal(manualArchiveLabels(g,"Partie 1, Partie 2").map(x=>x.label),["Partie 1","Partie 2"]);
 fails(()=>manualArchiveLabels(g,"Film"));fails(()=>manualArchiveLabels(g,"Partie 1,Partie 1"));
 fails(()=>manualArchiveLabels({poster:p,videos:[vs[0],{...vs[1],source_chat:"-1001000000002"}]},"Partie 1, Partie 2"));
 const manual_labels=vs.map((v,i)=>({unique:v.unique,message:v.source_message,label:"Partie "+(i+1)}));
 equal(historicalPublicationLabels({poster:{...p,manual_labels},videos:vs}).map(x=>x.label),["Partie 1","Partie 2"]);
 fails(()=>historicalPublicationLabels({poster:{...p,manual_labels},videos:vs.slice().reverse()}));
});
Deno.test("missing numbers across seasons without assumed season lengths",()=>{
 equal(missingArchiveLabels(["S01E01","S01E03","S02E02","S02E04"]),["S01E02","S02E03"]);
 equal(missingArchiveLabels(["Partie 2"],4),["Partie 1","Partie 3","Partie 4"]);
 equal(missingArchiveLabels(["S01E05"]),[]);
});

import {verifyChannel,safeMarkup,preservesKeyboard} from "./cinex-archive.ts";
Deno.test("permission verification separates original and destination operations",async()=>{
 const source={chat_id:"-1001234567890",username:"sample",title:"Source",is_private:false};
 const dest={chat_id:"-1001234567891",title:"Private",is_private:true};
 const api=async(method:string,data:Record<string,any>)=>method==="getChat"?{id:data.chat_id,type:"channel",...(data.chat_id===source.chat_id?{username:"sample"}:{})}:{user:{id:8586885516,is_bot:true},status:"administrator",can_post_messages:data.chat_id===dest.chat_id,can_edit_messages:false};
 equal((await verifyChannel(api,source,true)).rights.post,false);
 equal((await verifyChannel(api,dest,false)).rights.post,true);
 let refused=false;try{await verifyChannel(async(method,data)=>method==="getChat"?{id:data.chat_id,type:"channel"}:{user:{id:8586885516,is_bot:true},status:"administrator"},dest,false);}catch(e){refused=String(e).includes("Publier des messages");}equal(refused,true);
});
Deno.test("existing duplicate URLs and all original labels are preserved",()=>{
 const old={inline_keyboard:[[{text:"A",url:"https://example.org"},{text:"B",url:"https://example.org"}],[{text:"C",callback_data:"abc"}]]};
 const result=safeMarkup(old,[[{text:"Dupe",url:"https://example.org"},{text:"New",url:"https://example.com"}]]);
 equal(result.inline_keyboard.slice(0,2),old.inline_keyboard);
 equal(preservesKeyboard(result,{inline_keyboard:[...old.inline_keyboard,[{url:"https://example.com",text:"New"}]]}),true);
 equal(preservesKeyboard(result,{inline_keyboard:[old.inline_keyboard[0]]}),false);
});

Deno.test("FR language tag and timestamp filename do not block an exact caption",()=>{
 equal(historicalPublicationLabels({poster:item(1,"poster","EXEMPLE"),videos:[item(2,"video","EXEMPLE FR","-1001000000001","video_2026-04-20_20-36-25_7630943496601337896.mp4")]}).map(x=>x.label),["Film"]);
});
Deno.test("explicit chapter range and corroborated release filenames",()=>{
 const p=item(1,"poster","SAGA EXEMPLE : CHAPITRE 1- 5");
 const vs=Array.from({length:5},(_,i)=>item(i+2,"video","","-1001000000001","Saga.Exemple.Chap."+(i+1)+" Release.Club.avi"));
 equal(historicalPublicationLabels({poster:p,videos:vs}).map(x=>x.label),["Partie 1","Partie 2","Partie 3","Partie 4","Partie 5"]);
 fails(()=>historicalPublicationLabels({poster:p,videos:[...vs.slice(0,4),{...vs[4],name:"Other.Movie.Chap.5 Release.Club.avi"}]}));
 fails(()=>historicalPublicationLabels({poster:p,videos:[...vs.slice(0,4),{...vs[4],name:"Saga.Exemple.Chap.6 Release.Club.avi"}]}));
 fails(()=>historicalPublicationLabels({poster:p,videos:[...vs.slice(0,4),{...vs[4],name:"Saga.Exemple.Chap.5 Different.Club.avi"}]}));
});

import {sequentialArchiveLabels,archiveButtons,replaceArchiveMarkup,exactProbe} from "./cinex-archive.ts";
Deno.test("manual archive follows verified owner's order, blank poster and unrelated filenames accepted",()=>{
 const p=item(1,"poster",""),vs=Array.from({length:4},(_,i)=>item(i+2,"video","","-1001000000001","arbitrary_file_"+i+".mp4"));
 equal(sequentialArchiveLabels({poster:p,videos:vs}).map(x=>x.label),["Partie 1","Partie 2","Partie 3","Partie 4"]);
 equal(sequentialArchiveLabels({poster:p,videos:[vs[0]]}).map(x=>x.label),["Film"]);
 fails(()=>sequentialArchiveLabels({poster:p,videos:[vs[0],vs[0]]}));
 fails(()=>sequentialArchiveLabels({poster:p,videos:[{...vs[0],source_chat:"-1001000000002"}]}));
});
Deno.test("series hints are recognized even with inconsistent titles",()=>{
 const p=item(1,"poster","Saison 2"),vs=[item(2,"video","","-1001000000001","file_EP1.mp4"),item(3,"video","unrelated"),item(4,"video","S2E4"),item(5,"video","S3 EP1")];
 equal(sequentialArchiveLabels({poster:p,videos:vs}).map(x=>x.label),["S02E01","S02E02","S02E04","S03E01"]);
 equal(sequentialArchiveLabels({poster:item(1,"poster","Série"),videos:[item(2,"video","EP2")]}).map(x=>x.label),["S01E02"]);
});
Deno.test("one public viewing link to cover, one CineRadar download, five private media links",()=>{
 const source={chat_id:"-1001000000001",username:"source_test"};
 const records=Array.from({length:5},(_,i)=>({label:"Partie "+(i+1),destination_chat:"-1001000000002",archive_photo:20,archive_video:21+i,token:"abcdefab-abcd-abcd-abcd-abcdefabcdef"}));
 const download="https://t.me/CineRadarFr_Bot?start=ab_abcdefghijklmnopqrstuvwx";
 const rows=archiveButtons(records,source,1,true,undefined,download,20);
 equal(rows.map(r=>r[0].style),["success","success","primary"]);
 equal(rows[0][0].url,"https://t.me/c/1000000002/20");
 equal(rows[0][0].text,"🎬 VOIR LES FILMS");
 equal(rows[1][0].url,download);
 const privateRows=archiveButtons(records,source,1,false,undefined,download);
 equal(privateRows.slice(0,5).map(r=>r[0].text),records.map(r=>"🎬 "+r.label));
 equal(privateRows[5][0].url,download);
 const old={inline_keyboard:[[{text:"Old video",url:"https://t.me/c/1000000002/21"}],[{text:"Old download",url:"https://t.me/mrxpronos_canal_bot?start=arc_abcdefababcdabcdabcdabcdefabcdef"}],[{text:"Canal secours",url:"https://t.me/+Example123456"}],[{text:"Autre",callback_data:"abc"}]]};
 const merged=replaceArchiveMarkup(old,rows,records).inline_keyboard;
 equal(merged[0][0].style,"danger");equal(merged[1],old.inline_keyboard[3]);
 equal(merged.slice(2),rows);
 const film=archiveButtons([{...records[0],label:"Film"}],source,1,true,undefined,download);
 equal(film[0][0].text,"🎬 VOIR LE FILM");equal(film[1][0].url,download);
 const series=archiveButtons([{...records[0],label:"S01E01"},{...records[1],label:"S01E02"}],source,1,true,undefined,download);
 equal(series[0][0].text,"🎬 VOIR LA SÉRIE");equal(series[1][0].text,"⬇️ TÉLÉCHARGER LA SÉRIE");
 fails(()=>archiveButtons(records,source,1,true));
});
Deno.test("exact source probe requires correct message, recipient and media identity",()=>{
 const m={chat:{id:42,type:"private"},message_id:123,video:{file_unique_id:"fileA"},forward_origin:{type:"channel",chat:{id:-1001000000001},message_id:3,date:1234}};
 equal(exactProbe(m,42,-1001000000001,3,"fileA","video",true),true);
 equal(exactProbe(m,42,-1001000000001,4,"fileA","video",true),false);
 equal(exactProbe(m,43,-1001000000001,3,"fileA","video",true),false);
 equal(exactProbe(m,42,-1001000000001,3,"fileB","video",true),false);
 equal(exactProbe(m,42,-1001000000002,8,"fileA","video",false),true);
});

import {media,unsupportedArchiveMedia} from "./cinex-archive.ts";
const fileDoc=(name:string,mime="application/octet-stream")=>({document:{file_id:"file1",file_unique_id:"unique1",file_name:name,mime_type:mime,file_size:316987382}});
Deno.test("video containers forwarded as generic Telegram documents",()=>{
 for(const ext of ["mp4","mkv","avi","mov","webm","m4v","mpg","mpeg","mpe","m1v","m2v","m2p","mpv","ts","mts","m2ts","vob","wmv","asf","flv","f4v","3gp","3g2","ogv","rm","rmvb","divx","xvid","mxf","qt","m4p"]){
  const m=fileDoc("Example."+ext.toUpperCase());
  equal(media(m)?.kind,"video");equal(media(m)?.size,316987382);equal(unsupportedArchiveMedia(m),null);
 }
});
Deno.test("native videos, MIME aliases and missing MIME are recognized",()=>{
 equal(media({video:{file_id:"v",file_unique_id:"u"}})?.kind,"video");
 for(const mime of ["video/mp4","VIDEO/X-MATROSKA; charset=UTF-8","application/x-msvideo","application/x-matroska","application/vnd.rn-realmedia","application/mp4"]){
  equal(media(fileDoc("movie",mime))?.kind,"video");
 }
 equal(media(fileDoc("movie.MKV",""))?.kind,"video");
 equal(media(fileDoc("movie.ogv","application/ogg"))?.kind,"video");
});
Deno.test("owner-selected documents are accepted regardless of MIME or filename",()=>{
 for(const [name,mime] of [["","application/zip"],["movie.zip","application/zip"],["movie.rar","application/vnd.rar"],["movie.7z","application/x-7z-compressed"],["movie.001","application/octet-stream"],["movie",""],["movie.mp4","application/zip"],["movie.srt","text/plain"],["movie.pdf","application/pdf"],["movie.mp3","audio/mpeg"],["unknown.custom","application/unknown"]]){
  const m=fileDoc(name,mime);equal(media(m)?.kind,"video");equal(media(m)?.media_type,"document");equal(media(m)?.size,316987382);equal(unsupportedArchiveMedia(m),null);
 }
});
Deno.test("executables and unsupported Telegram message types remain refused",()=>{
 for(const [name,mime] of [["movie.mp4.exe","video/mp4"],["movie.apk","application/zip"],["movie.sh","application/octet-stream"],["","application/x-executable"],["movie.js","application/javascript"],["movie.msi","application/octet-stream"]]){
  const m=fileDoc(name,mime);equal(media(m),null);
  if(!unsupportedArchiveMedia(m))throw Error("missing diagnostic");
 }
 equal(unsupportedArchiveMedia(fileDoc("private-name.exe","application/octet-stream")),"document · .exe · application/octet-stream");
 equal(unsupportedArchiveMedia({text:"hello"}),null);
 equal(media({photo:[{file_id:"p",file_unique_id:"u"}]})?.kind,"poster");
 equal(media({sticker:{file_id:"s",file_unique_id:"s"}}),null);
 equal(media({voice:{file_id:"s",file_unique_id:"s"}}),null);
});
Deno.test("native animation, audio and video note preserve original media identity",()=>{
 for(const kind of ["animation","audio","video_note"]){
  const m={[kind]:{file_id:"x",file_unique_id:"u",file_size:123}};
  equal(media(m)?.kind,"video");equal(media(m)?.media_type,kind);equal(media(m)?.unique,"u");
 }
});
Deno.test("owner forwarding order groups mixed ZIP and generic documents under the last poster",()=>{
 const p=item(1,"poster","Exemple"),p2=item(4,"poster","Deuxième");
 const zip={...item(2,"video",""),...media(fileDoc("","application/zip")),unique:"zip1"};
 const unknown={...item(3,"video",""),...media(fileDoc("movie.001")),unique:"doc2"};
 const last={...item(5,"video",""),...media(fileDoc("other.rar","application/vnd.rar")),unique:"rar3"};
 const plan=groupItems([last,p2,unknown,p,zip]);equal(plan.groups.map(g=>g.videos.map((v:Record<string,unknown>)=>v.unique)),[["zip1","doc2"],["rar3"]]);
 equal(sequentialArchiveLabels(plan.groups[0]).map(v=>v.label),["Partie 1","Partie 2"]);
 equal(sequentialArchiveLabels(plan.groups[1]).map(v=>v.label),["Film"]);
 equal(groupItems([p,{...zip,source_chat:"-1001000000002"}]).orphans.length,1);
});
Deno.test("forwarded video document still requires exact source identity",()=>{
 const m={...fileDoc("movie.M2TS"),chat:{id:42,type:"private"},message_id:123,forward_origin:{type:"channel",chat:{id:-1001000000001},message_id:3,date:1234}};
 equal(exactProbe(m,42,-1001000000001,3,"unique1","video",true),true);
 equal(exactProbe(m,42,-1001000000001,4,"unique1","video",true),false);
});

Deno.test("ZIP without extension still requires exact verified forwarding origin",()=>{
 const m={...fileDoc("","application/zip"),chat:{id:42,type:"private"},message_id:123,forward_origin:{type:"channel",chat:{id:-1001000000001},message_id:3,date:1234}};
 equal(exactProbe(m,42,-1001000000001,3,"unique1","video",true),true);
 equal(exactProbe(m,42,-1001000000001,4,"unique1","video",true),false);
 equal(exactProbe(m,42,-1001000000001,3,"different","video",true),false);
});


import {legacyPosterPlan,matchLegacyManifest,legacyPosterKeyboard,archivePosterKeyboard} from "./cinex-archive.ts";
Deno.test("legacy poster plan rejects uncertain, duplicate and cross-library historical receipts",()=>{
 const chat="-1001000000001",dest="-1001000000002";
 const r={source_chat:chat,source_poster:1,destination_chat:dest,source_message:2,source_unique:"v1",archive_video:10,archive_photo:9,stage:"saved",token:"old",label:"Partie 1",proof:{private_ready:true,photo_unique:"poster"}};
 const r2={...r,source_message:3,source_unique:"v2",archive_video:11,label:"Partie 2"};
 const plan=legacyPosterPlan([r2,r],chat,1)!;equal(plan.records.map(x=>x.source_message),[2,3]);equal(plan.covers,[9]);
 for(const bad of [{...r2,stage:"photo_saved"},{...r2,destination_chat:chat},{...r2,archive_video:10},{...r2,proof:{private_ready:false,photo_unique:"poster"}},{...r2,source_unique:"v1"}])equal(legacyPosterPlan([r,bad],chat,1),null);
 const registered={status:"published",rights_attested:1,token:"a".repeat(24),items_json:JSON.stringify([{chat:dest,message:11,label:"Partie 2"},{chat:dest,message:10,label:"Partie 1"}])};
 equal(matchLegacyManifest(plan,registered)?.map(x=>x.source_message),[3,2]);
 equal(matchLegacyManifest(plan,{...registered,rights_attested:0}),null);
 equal(matchLegacyManifest(plan,{...registered,items_json:JSON.stringify([{chat:dest,message:11,label:"Partie 2"},{chat:dest,message:11,label:"Partie 2"}])}),null);
});
Deno.test("historical poster refresh never assumes a missing forwarded keyboard is empty",()=>{
 const k={inline_keyboard:[[{text:"Original",url:"https://example.org"}]]};
 equal(legacyPosterKeyboard({reply_markup:k},undefined,"p"),k);
 equal(legacyPosterKeyboard({},undefined,"p"),null);
 equal(legacyPosterKeyboard({},{photo_unique:"p",markup:k,observed_at:"2000-01-01T00:00:00Z"},"p"),null);
 equal(legacyPosterKeyboard({},{photo_unique:"p",markup:k,observed_at:new Date().toISOString()},"p"),k);
});


import {archiveAutomaticRetryAt} from "./cinex-archive.ts";
Deno.test("automatic archive retry only resumes authorized pre-link Radar outages",()=>{
 const clock=Date.parse("2026-12-02T20:00:00Z");
 const base={state:"review",updated_at:new Date(clock).toISOString(),payload:{rights_ack:true,work:{phase:"finish"},result:{notes:["La livraison groupée CinéRadar n’est pas encore active."]}}};
 equal(archiveAutomaticRetryAt(base,clock),clock+30*60000);
 for(const phase of ["cover","video","finish_inflight","public_inflight","delete","delete_inflight"])equal(archiveAutomaticRetryAt({...base,payload:{...base.payload,work:{phase}}},clock),null);
 equal(archiveAutomaticRetryAt({...base,payload:{...base.payload,rights_ack:false}},clock),null);
 equal(archiveAutomaticRetryAt({...base,payload:{...base.payload,work:{phase:"finish",radar_url:"https://example.com"}}},clock),null);
 equal(archiveAutomaticRetryAt({...base,payload:{...base.payload,radar_retry_count:16}},clock),null);
 equal(archiveAutomaticRetryAt({...base,payload:{...base.payload,result:{notes:["Erreur inconnue"]}}},clock),null);
 equal(archiveAutomaticRetryAt({...base,state:"running"},clock),null);
 equal(archiveAutomaticRetryAt({...base,updated_at:"invalid"},clock),null);
});


import {obsoleteArchiveKeyboard} from "./cinex-archive.ts";
Deno.test("only obsolete private diagnostic keyboards may be removed",()=>{
 const b=(callback_data:string)=>({text:"Diagnostic",callback_data});
 equal(obsoleteArchiveKeyboard({inline_keyboard:[[b("arc:retry:01234567")],[b("arc:status"),b("arc:rights")]]}),true);
 equal(obsoleteArchiveKeyboard({inline_keyboard:[[b("arc:status"),{text:"Télécharger",url:"https://example.org"}]]}),false);
 equal(obsoleteArchiveKeyboard({inline_keyboard:[[b("arc:status"),b("arc:cancel:01234567")]]}),false);
 equal(obsoleteArchiveKeyboard({inline_keyboard:[]}),false);
 equal(obsoleteArchiveKeyboard(undefined),false);
});


import {recoverableArchiveCopy,archiveRadarUnavailable} from "./cinex-archive.ts";
Deno.test("confirmed copy recovery requires exact selected source, poster, file and destination",()=>{
 const poster={source_chat:"-1001000000001",source_message:1,unique:"photo"};
 const videos=[{source_chat:poster.source_chat,source_message:2,unique:"file"}];
 const dest="-1001000000002";
 const r={stage:"saved",source_chat:poster.source_chat,source_poster:1,source_message:2,source_unique:"file",destination_chat:dest,archive_photo:10,archive_video:11,token:"token",proof:{batch_id:"previous-batch",video_attempt:"confirmed",media_unique:"file"}};
 equal(recoverableArchiveCopy(r,poster,videos,dest),true);
 for(const invalid of [{...r,stage:"photo_saved"},{...r,source_poster:3},{...r,archive_video:10},{...r,source_unique:"other"},{...r,destination_chat:poster.source_chat},{...r,proof:{...r.proof,video_attempt:"inflight"}},{...r,proof:{...r.proof,media_unique:"other"}},{...r,proof:{...r.proof,private_ready:true}}])equal(recoverableArchiveCopy(invalid,poster,videos,dest),false);
 equal(recoverableArchiveCopy(r,poster,[],dest),false);
});
Deno.test("both Radar outage messages allow bounded automatic recovery only before a link exists",()=>{
 const clock=Date.parse("2026-12-02T20:00:00Z");
 const msg="Registre CinéRadar indisponible.";
 equal(archiveRadarUnavailable(msg),true);
 equal(archiveRadarUnavailable("Téléchargements CinéRadar suspendus."),false);
 const base={state:"review",updated_at:new Date(clock).toISOString(),payload:{rights_ack:true,work:{phase:"finish"},result:{notes:[msg]}}};
 equal(archiveAutomaticRetryAt(base,clock),clock+30*60000);
 equal(archiveAutomaticRetryAt({...base,payload:{...base.payload,work:{phase:"finish_inflight"}}},clock),null);
});


import {archiveReconciliationTargets} from "./cinex-archive.ts";
Deno.test("only exact skipped groups are revisited once, not unrelated errors",()=>{
 const msg=(i:number)=>"Affiche "+i+" : Archive antérieure incertaine ou destination différente : réconciliation nécessaire.";
 equal(archiveReconciliationTargets([msg(2),msg(1),msg(2),msg(0),msg(9),"Affiche 3 : autre erreur"],4),[0,1]);
 equal(archiveReconciliationTargets([],4),[]);
 equal(archiveReconciliationTargets(null,4),[]);
});


import {archiveSuggestedDestination,safeRadarCheckpoint,archiveDeferredNext,archiveDeferredEligible,nextArchiveCursor} from "./cinex-archive.ts";
Deno.test("only unambiguous approved aliases use an existing distinct library",()=>{
 const ds=[{code:"anime",chat_id:"-1001000000002"},{code:"films",chat_id:"-1001000000003"},{code:"series",chat_id:"-1001000000004"}];
 const source={chat_id:"-1001000000001",destination_code:null};
 equal(archiveSuggestedDestination({...source,code:"anime_zone"},ds),"anime");
 equal(archiveSuggestedDestination({...source,code:"hollywood_fr"},ds),"films");
 equal(archiveSuggestedDestination({...source,code:"anime_zone",destination_code:"series"},ds),"series");
 for(const code of ["africa_cine","cine_zone","fichiers_cloud","kdrama_zone","unknown"])equal(archiveSuggestedDestination({...source,code},ds),null);
 equal(archiveSuggestedDestination({...source,chat_id:ds[0].chat_id,code:"anime_zone"},ds),null);
 equal(archiveSuggestedDestination({...source,code:"anime_zone"},[]),null);
});
Deno.test("Radar checkpoints are deferred independently and resume only when due",()=>{
 const clock=Date.parse("2026-12-04T07:00:00Z");
 const items=[item(1,"poster","A"),item(2,"video","A"),item(3,"poster","B"),item(4,"video","B"),item(5,"poster","C"),item(6,"video","C")];
 const a={cursor:0,work:{phase:"finish",cover:10},attempts:1,next_at:clock+30000};
 const b={cursor:1,work:{phase:"refresh_private"},attempts:2,next_at:clock};
 const p={rights_ack:true,items,cursor:3,deferred:[a,b]};
 equal(nextArchiveCursor({},0,3),1);
 equal(nextArchiveCursor({radar_resume:true},0,3),3);
 equal(archiveDeferredNext(p,clock,true)?.cursor,1);
 equal(archiveDeferredNext({...p,deferred:[a]},clock,true),undefined);
 equal(archiveAutomaticRetryAt({state:"review",payload:p},clock),clock);
 equal(archiveAutomaticRetryAt({state:"review",payload:{...p,deferred:[a]}},clock),clock+30000);
 equal(archiveDeferredNext({...p,work:{phase:"video"}},clock,true),undefined);
 equal(archiveDeferredNext({...p,rights_ack:false},clock,true),undefined);
 equal(archiveDeferredNext({...p,deferred:[{...b,attempts:16}]},clock,true),undefined);
 equal(archiveDeferredNext({...p,deferred:[{...b,cursor:3}]},clock,true),undefined);
 for(const phase of ["cover_inflight","finish_inflight","public_inflight","delete_inflight","video","delete"])equal(safeRadarCheckpoint({phase}),false);
 equal(safeRadarCheckpoint({phase:"finish",radar_url:"existing"}),false);
});
Deno.test("group-local errors are retried only by explicit request; uncertain writes stay blocked",()=>{
 const m={kind:"manual",manual_ready:false,work:{phase:"video"}};
 equal(archiveDeferredEligible(m),false);
 equal(archiveDeferredEligible({...m,manual_ready:true}),true);
 equal(archiveDeferredEligible({...m,manual_ready:true,work:{phase:"cover_inflight"}}),false);
 equal(archiveDeferredEligible({...m,manual_ready:true,work:undefined}),false);
 equal(archiveDeferredEligible({work:{phase:"finish"}}),true);
});


import {archiveBatchFinished} from "./cinex-archive.ts";
Deno.test("a fully archived batch with originals kept opens the next batch directly",()=>{
 const items=[item(1,"poster","A"),item(2,"video","A"),item(3,"poster","B"),item(4,"video","B")];
 const done={state:"partial",payload:{items,cursor:2,result:{saved:1,already:1,kept:2}}};
 equal(archiveBatchFinished(done),true);
 equal(archiveBatchFinished({...done,payload:{...done.payload,deferred:[{cursor:0}]} }),false);
 equal(archiveBatchFinished({...done,payload:{...done.payload,result:{saved:1,kept:2}}}),false);
 equal(archiveBatchFinished({...done,payload:{...done.payload,cursor:1}}),false);
 equal(archiveBatchFinished({...done,state:"review"}),false);
 equal(archiveBatchFinished({...done,payload:{...done.payload,items:[...items,item(5,"video","C","-1001000000002")]}}),false);
});


import {processBatch,Review,archivePhaseRetryable} from "./cinex-archive.ts";
Deno.test("offline batch orchestration: Radar outage on A does not block B, then A finalizes without another copy",async()=>{
 type R=Record<string,any>;
 let clock=Date.parse("2026-12-04T08:00:00Z"),available=false,copies=0;
 const items=[{...item(1,"poster","A"),category:"films"},item(2,"video","A"),{...item(3,"poster","B"),category:"films"},item(4,"video","B")];
 let row:R={owner_id:42,batch_id:"batch",revision:0,state:"running",updated_at:new Date(clock).toISOString(),payload:{items,rights_ack:true,cursor:0,result:{saved:0,already:0,kept:0,removed:0,notes:[]},deferred:[]}};
 const messages:string[]=[];
 const api=async()=>{throw Error("No Telegram or network calls allowed in this test");};
 const deps={
  owner:async()=>true,
  cas:async(old:R,change:R)=>{equal(old.revision,row.revision);row={...row,...structuredClone(change),revision:row.revision+1,updated_at:new Date(clock).toISOString()};return structuredClone(row);},
  routes:async()=>[{code:"films",destination_code:"films"}],
  destinations:async()=>[{code:"films"}],
  canRetryArchive:async(s:R)=>archivePhaseRetryable(s.payload.work),
  send:async(_api:unknown,_uid:unknown,message:string)=>{messages.push(message);},
  clock:()=>clock,
  archiveGroupStep:async(_api:unknown,_source:R,_dest:R,g:R,_batch:string,_uid:number,w:R|undefined,save:(w:R)=>Promise<void>)=>{
   if(!w){copies++;await save({phase:"finish",poster:g.poster.source_message,cover:g.poster.source_message+100});return null;}
   if(g.poster.source_message===1&&!available)throw new Review("Registre CinéRadar indisponible.");
   return {saved:1,already:0,removed:0,kept:1,notes:[]};
  }
 };
 const drain=async()=>{for(let i=0;i<30&&row.state==="running";i++)await processBatch(api,structuredClone(row),deps);};
 await drain();
 equal(row.state,"review");equal(row.payload.cursor,2);equal(row.payload.result.saved,1);
 equal(row.payload.deferred.length,1);equal(copies,2);
 equal(messages.length,1);
 clock+=30*60000;available=true;
 row={...row,state:"running"};
 await drain();
 equal(row.state,"partial");equal(row.payload.result.saved,2);equal(row.payload.result.kept,2);
 equal(row.payload.deferred.length,0);equal(copies,2);equal(messages.length,2);
});
Deno.test("offline batch orchestration: uncertain write is never queued or replayed",async()=>{
 type R=Record<string,any>;
 let row:R={owner_id:42,batch_id:"batch",revision:0,state:"running",payload:{items:[{...item(1,"poster","A"),category:"films"},item(2,"video","A")],rights_ack:true,cursor:0,result:{notes:[]},deferred:[]}};
 const deps={
  owner:async()=>true,
  cas:async(old:R,change:R)=>{equal(old.revision,row.revision);row={...row,...structuredClone(change),revision:row.revision+1};return structuredClone(row);},
  routes:async()=>[{code:"films",destination_code:"films"}],destinations:async()=>[{code:"films"}],
  canRetryArchive:async(s:R)=>archivePhaseRetryable(s.payload.work),
  send:async()=>{},clock:()=>Date.now(),
  archiveGroupStep:async(_a:unknown,_b:R,_c:R,_g:R,_batch:string,_uid:number,_work:R|undefined,save:(w:R)=>Promise<void>)=>{
   await save({phase:"finish_inflight"});throw new Review("Boutons privés non confirmés.");
  }
 };
 await processBatch(async()=>{throw Error("network disabled");},structuredClone(row),deps);
 equal(row.state,"review");equal(row.payload.work.phase,"finish_inflight");equal(row.payload.deferred,[]);
 equal(archiveAutomaticRetryAt(row),null);
});


import {legacyAuditEntry,legacyRecordedLink,legacyLinkMarkup,legacyProofUpdate,parseLegacyProofQueue,verifyLegacyFiles} from "./cinex-archive.ts";
const legacyChat="-1001000000001",legacyDest="-1001000000002";
const legacyToken="a".repeat(24),legacyUrl="https://t.me/CineRadarFr_Bot?start=ab_"+legacyToken,otherLegacyUrl="https://t.me/CineRadarFr_Bot?start=ab_"+"b".repeat(24);
const legacyReceipt={source_chat:legacyChat,source_poster:1,destination_chat:legacyDest,source_message:2,source_unique:"v1",archive_video:10,archive_photo:9,stage:"saved",token:"old",label:"Film",proof:{private_ready:true,photo_unique:"poster",private_urls:["https://example.org"],batch_id:"original"}};
const legacyRegistered={status:"published",rights_attested:1,token:legacyToken,items_json:JSON.stringify([{chat:legacyDest,message:10,label:"Film"}])};
Deno.test("historical audit distinguishes missing proof from mismatched or unauthorized manifests",()=>{
 equal(legacyAuditEntry([legacyReceipt],legacyRegistered),{status:"proof_missing",missing:1});
 equal(legacyAuditEntry([legacyReceipt],undefined),{status:"registry_missing",missing:1});
 equal(legacyAuditEntry([legacyReceipt],{...legacyRegistered,rights_attested:0}).status,"rights_unconfirmed");
 equal(legacyAuditEntry([legacyReceipt],{...legacyRegistered,items_json:"[]"}).status,"manifest_mismatch");
 equal(legacyAuditEntry([{...legacyReceipt,stage:"photo_saved"}],legacyRegistered).status,"receipt_uncertain");
 const proved={...legacyReceipt,proof:{...legacyReceipt.proof,private_urls:[legacyUrl]}};
 equal(legacyAuditEntry([proved],legacyRegistered),{status:"recorded",missing:0});
 equal(legacyRecordedLink({...proved,proof:{...proved.proof,private_urls:[legacyUrl,otherLegacyUrl]}},legacyUrl),false);
});
Deno.test("historical link repair preserves existing buttons and refuses unknown or competing links",()=>{
 const old={inline_keyboard:[[{text:"Existing",callback_data:"action"},{text:"Other",url:"https://example.org"}],[{text:"Web",web_app:{url:"https://example.org/app"}}]]};
 const next=legacyLinkMarkup(old,legacyUrl)!;
 equal(next.inline_keyboard.slice(0,2),old.inline_keyboard);
 equal(next.inline_keyboard[2][0].url,legacyUrl);
 equal(legacyLinkMarkup(next,legacyUrl),next);
 equal(legacyLinkMarkup(undefined,legacyUrl),null);
 equal(legacyLinkMarkup(old,"https://example.org"),null);
 equal(legacyLinkMarkup({inline_keyboard:[[{text:"Other bundle",url:otherLegacyUrl}]]},legacyUrl),null);
 equal(legacyLinkMarkup({inline_keyboard:[null]},legacyUrl),null);
 equal(legacyLinkMarkup({inline_keyboard:[Array.from({length:100},()=>({text:"Existing",callback_data:"x"}))]},legacyUrl),null);
});
Deno.test("historical proof is refreshed only with exact origin, cover identity and observed link",()=>{
 const cover={forward_origin:{type:"channel",chat:{id:legacyDest},message_id:9},photo:[{file_unique_id:"poster",file_id:"p"}],reply_markup:{inline_keyboard:[[{text:"Download",url:legacyUrl}]]}};
 const at="2026-12-04T08:00:00Z";
 equal(legacyProofUpdate(legacyReceipt,cover,legacyUrl,at),{...legacyReceipt.proof,private_urls:[legacyUrl],legacy_link_verified_at:at});
 equal(legacyProofUpdate(legacyReceipt,{...cover,reply_markup:undefined},legacyUrl,at),null);
 equal(legacyProofUpdate(legacyReceipt,{...cover,forward_origin:{...cover.forward_origin,message_id:8}},legacyUrl,at),null);
 equal(legacyProofUpdate(legacyReceipt,{...cover,photo:[{file_unique_id:"other"}]},legacyUrl,at),null);
 equal(legacyProofUpdate(legacyReceipt,{...cover,reply_markup:{inline_keyboard:[[{text:"a",url:legacyUrl},{text:"b",url:otherLegacyUrl}]]}},legacyUrl,at),null);
 equal(legacyProofUpdate({...legacyReceipt,proof:{...legacyReceipt.proof,private_ready:false}},cover,legacyUrl,at),null);
 equal(legacyProofUpdate(legacyReceipt,cover,legacyUrl,"invalid"),null);
});
Deno.test("historical proof queue validates bounded unique scope and durable progress",()=>{
 const q={owner:42,state:"queued",keys:[legacyChat+":1",legacyChat+":2"],cursor:0,fixed:0};
 equal(parseLegacyProofQueue(JSON.stringify(q)),q);
 for(const bad of [{...q,owner:0},{...q,keys:[legacyChat+":1",legacyChat+":1"]},{...q,keys:["invalid"]},{...q,keys:[]},{...q,cursor:3},{...q,fixed:-1},{...q,state:"retry_unknown"},{...q,keys:Array.from({length:21},(_,i)=>legacyChat+":"+(i+1))}])equal(parseLegacyProofQueue(JSON.stringify(bad)),null);
 equal(parseLegacyProofQueue("bad"),null);
});
Deno.test("historical file probes address only the owner and never delete original channel files",async()=>{
 const calls:Array<{method:string,data:Record<string,any>}>=[];
 const api=async(method:string,data:Record<string,any>)=>{
  calls.push({method,data});
  if(method==="forwardMessage")return {message_id:100,chat:{id:42,type:"private"},video:{file_unique_id:"v1",file_id:"v"},forward_origin:{type:"channel",chat:{id:legacyDest},message_id:10}};
  if(method==="deleteMessage")return true;
  throw Error("unexpected method");
 };
 await verifyLegacyFiles(api,42,legacyPosterPlan([legacyReceipt],legacyChat,1)!);
 equal(calls.map(x=>x.method),["forwardMessage","deleteMessage"]);
 equal(calls.map(x=>x.data.chat_id),[42,42]);
 equal(calls[0].data.from_chat_id,legacyDest);
 equal(calls[1].data.message_id,100);
});


import {registryManifestMatches,registryManifestExtension} from "./cinex-archive.ts";
Deno.test("registry readback can certify only the same authorized manifest; extensions cannot remove or rename files",()=>{
 const items=[{chat:"-1001000000001",message:1,label:"Film"}],manifest=JSON.stringify(items);
 const prior={token:"a".repeat(24),status:"published",rights_attested:1,items_json:manifest};
 equal(registryManifestMatches(prior,manifest),true);
 equal(registryManifestMatches({...prior,rights_attested:0},manifest),false);
 equal(registryManifestMatches({...prior,status:"disabled"},manifest),false);
 equal(registryManifestMatches(prior,"[]"),false);
 equal(registryManifestMatches(undefined,manifest),false);
 equal(registryManifestExtension(prior,[...items,{chat:"-1001000000001",message:2,label:"Partie 2"}]),true);
 equal(registryManifestExtension(prior,[]),false);
 equal(registryManifestExtension(prior,[{...items[0],label:"Autre"}]),false);
 equal(registryManifestExtension(prior,[{...items[0],message:5}]),false);
 equal(registryManifestExtension({...prior,items_json:"malformed"},items),false);
});

import {registerBundle} from "./cinex-archive.ts";
Deno.test("registry write lost response: exact readback succeeds without a second write",async()=>{
 const records=[{destination_chat:"-1001000000001",archive_video:2,label:"Film"}];
 const source={chat_id:"-1001000000002"},poster={source_message:1,caption:"Fixture"};
 for(const mode of ["committed","different","absent"]){
  let writes=0,reads=0;let observed:Record<string,any>|undefined;
  const deps={checkBundleAccess:async()=>{},radarDb:async(sql:string,params:any[]=[])=>{
   if(sql.startsWith("SELECT")){reads++;return observed?[observed]:[];}
   writes++;
   if(mode!=="absent")observed={token:params[0],status:"published",rights_attested:1,items_json:mode==="committed"?params[3]:"[]"};
   throw Error("response lost after write");
  }};
  let result:string|undefined;try{result=await registerBundle(async()=>{throw Error("No Telegram");},source,poster,records,false,deps);}catch{}
  equal(writes,1);equal(reads,2);equal(!!result,mode==="committed");
 }
});

Deno.test("owner-authorized archiving never blocks on old or missing keyboard snapshots",()=>{
 const known={inline_keyboard:[[{text:"Original",url:"https://example.org"}]]};
 const fresh={inline_keyboard:[[{text:"Actual",url:"https://example.net"}]]};
 const empty={inline_keyboard:[]};
 const snapshot={photo_unique:"p",markup:known,observed_at:"2000-01-01T00:00:00Z"};
 equal(archivePosterKeyboard({},snapshot,"p"),known);
 equal(archivePosterKeyboard({reply_markup:fresh},snapshot,"p"),fresh);
 equal(archivePosterKeyboard({reply_markup:empty},snapshot,"p"),empty);
 equal(archivePosterKeyboard({},undefined,"p"),empty);
 equal(archivePosterKeyboard({},snapshot,"different"),empty);
 equal(archivePosterKeyboard({},{...snapshot,markup:empty},"p"),empty);
 const additional=[[{text:"Télécharger",url:"https://t.me/CineRadarFr_Bot?start=d_fixture"}]];
 equal(replaceArchiveMarkup(archivePosterKeyboard({},snapshot,"p"),additional,[]).inline_keyboard,[...known.inline_keyboard,...additional]);
 equal(replaceArchiveMarkup(archivePosterKeyboard({},undefined,"p"),additional,[]).inline_keyboard,additional);
});

import {archiveReviewActions} from "./cinex-archive.ts";
Deno.test("blocked archive always exposes new lot and safe continuation",()=>{
 const base={batch_id:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",revision:2672,state:"review",payload:{rights_ack:true,deferred:[{kind:"manual",work:{phase:"public",radar_url:"known"},attempts:1}]}};
 const actions=(s:Record<string,any>)=>archiveReviewActions(s).flat().map(b=>b.callback_data);
 equal(actions(base),["arc:continue:aaaaaaaa","arc:new:aaaaaaaa"]);
 equal(actions({...base,payload:{rights_ack:true,work:{phase:"public_inflight"}}}),["arc:new:aaaaaaaa"]);
 equal(actions({...base,state:"running"}),[]);
 equal(actions({...base,state:"collecting"}),["arc:finish:aaaaaaaa","arc:stop:aaaaaaaa"]);
 equal(actions({...base,state:"complete"}),["arc:open"]);
 equal(actions({...base,state:"partial"}),["arc:new:aaaaaaaa"]);
});

Deno.test("all new archive paths accept blank covers and unrelated filenames without manual association",()=>{
 const p=item(1,"poster",""),vs=[item(2,"video","Wrong title"),item(3,"video","","-1001000000001","random_file.mp4"),item(4,"video","Different")];
 equal(labelsFor({poster:p,videos:vs}).map(x=>x.label),["Partie 1","Partie 2","Partie 3"]);
 equal(labelsFor({poster:p,videos:[vs[0]]}).map(x=>x.label),["Film"]);
 const stale={...p,manual_labels:[{unique:"old",message:2,label:"Film"}]};
 equal(labelsFor({poster:stale,videos:vs}).map(x=>x.label),["Partie 1","Partie 2","Partie 3"]);
});
Deno.test("raster image sent as a document is a cover without caption, executable stays rejected",()=>{
 const doc={document:{file_id:"f",file_unique_id:"cover",file_name:"affiche.png",mime_type:"image/png"}};
 equal(imageDocument(doc),true);equal(media(doc)?.kind,"poster");equal(media(doc)?.media_type,"document");
 equal(posterMatches(doc,"cover"),true);equal(posterMatches(doc,"other"),false);
 equal(media({document:{...doc.document,file_name:"evil.exe"}}),null);
 equal(media({document:{...doc.document,file_name:"file.mp4",mime_type:"video/mp4"}})?.kind,"video");
 const items=[{...item(1,"poster",""),...media(doc)},{...item(2,"video","unrelated"),unique:"video"}];
 equal(groupItems(items).groups.map(g=>g.videos.length),[1]);
});

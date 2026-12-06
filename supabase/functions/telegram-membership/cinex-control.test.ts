import {leaseAvailable,isChannelWrite,classifyFailure,TelegramFailure,Hold} from "./cinex-control.ts";
import {smartGroups,missingNumbers} from "./cinex-publish.ts";
function eq(a:unknown,b:unknown){if(JSON.stringify(a)!==JSON.stringify(b))throw Error(JSON.stringify({actual:a,expected:b}));}
function fails(f:()=>unknown){let caught=false;try{f();}catch{caught=true;}if(!caught)throw Error("expected refusal");}
Deno.test("lease never accepts malformed or unexpired lock",()=>{
 eq(leaseAvailable('{"token":"x","until":50}',49),false);
 eq(leaseAvailable('{"token":"x","until":50}',50),true);
 eq(leaseAvailable("bad",100),false);
 eq(leaseAvailable('{"token":"x","until":"1"}',100),false);
});
Deno.test("channel mutations covered, normal DM and reads excluded",()=>{
 for(const method of ["sendVideo","copyMessage","forwardMessage","editMessageReplyMarkup","deleteMessage"])eq(isChannelWrite(method,-1001234567890),true);
 eq(isChannelWrite("sendPhoto","@CineXFilms_vf"),true);
 eq(isChannelWrite("getChat",-1001234567890),false);
 eq(isChannelWrite("sendMessage",123456),false);
});
Deno.test("only definite Telegram rejection can be retried without ambiguity",()=>{
 eq(classifyFailure(new TelegramFailure("sendVideo",429,40)),"rate_limit");
 for(const n of [400,401,403])eq(classifyFailure(new TelegramFailure("sendVideo",n)),"rejected");
 eq(classifyFailure(new TelegramFailure("sendVideo",500)),"uncertain");
 eq(classifyFailure(new Error("timeout")),"uncertain");eq(classifyFailure(new Hold("pause")),"hold");
});
Deno.test("smart media keeps owner send order even when episode numbers are not sorted",()=>{
 const items=[{id:1,kind:"poster",raw:"Le Voyageur Saison 1"},{id:2,kind:"video",unique:"u2",raw:"Le Voyageur S01E03"},{id:3,kind:"video",unique:"u1",raw:"Le Voyageur S01E01"}];
 const g=smartGroups(items);eq(g[0].videos.map((v:Record<string,unknown>)=>v.verified_label),["S01E03","S01E01"]);
 eq(missingNumbers(["S01E01","S01E03"]),["S01E02"]);
});
Deno.test("unrelated title or repeated textual number never blocks owner grouping; duplicate files still rejected",()=>{
 const p={id:1,kind:"poster",raw:"Le Voyageur"};
 eq(smartGroups([p,{id:2,kind:"video",unique:"u1",raw:"Autre film"}])[0].videos[0].verified_label,"Film");
 eq(smartGroups([p,{id:2,kind:"video",unique:"u1",raw:"Le Voyageur Partie 1"},{id:3,kind:"video",unique:"u2",raw:"Le Voyageur Partie 1"}])[0].videos.map((v:Record<string,unknown>)=>v.verified_label),["Partie 1","Partie 2"]);
 fails(()=>smartGroups([p,{id:2,kind:"video",unique:"u1"},{id:3,kind:"video",unique:"u1"}]));
});

import { cleanText,remapFormatting } from "./cinex-text.ts";
import { planArchiveAdditions,freshKeyboard } from "./cinex-archive.ts";
Deno.test("promotional slogans and hidden links removed, meaningful plot retained",()=>{
 const s="🎬 Film\nRejoins notre canal @promo_canale pour plus de films\nSynopsis : Un homme rejoint son frère.\nSuivez-nous ici";
 const offset=s.indexOf("Suivez-nous ici");
 eq(cleanText(s,[{type:"text_link",offset,length:15,url:"https://t.me/+FakePromo"}]),"🎬 Film\n\nSynopsis : Un homme rejoint son frère.");
});
Deno.test("attribution hidden URL is preserved rather than stripped",()=>{
 const s="Film\nCrédits : Studio X\n@promo_canale",offset=s.indexOf("Studio X");
 eq(cleanText(s,[{type:"text_link",offset,length:8,url:"https://example.org/credits"}]),"Film\nCrédits : Studio X (https://example.org/credits)");
});
Deno.test("format remapped after link removal; ambiguous spans not guessed",()=>{
 const raw="@promo_canale\nFilm\nGenre : Action",cleaned=cleanText(raw);
 const formatted=remapFormatting(raw,cleaned,[{type:"bold",offset:raw.indexOf("Film"),length:4}]);
 eq(formatted,[{type:"bold",offset:0,length:4}]);
 eq(remapFormatting("Film Film","Film Film",[{type:"bold",offset:0,length:4}]),[]);
});
Deno.test("zero width promotion link cleaned",()=>{eq(cleanText("Film\nhttps://t.\u200bme/+FakePromo\n@promo_canale"),"Film");});
Deno.test("existing archives retained and only new episodes selected",()=>{
 const prior={source_message:2,source_unique:"u1",stage:"saved",proof:{private_ready:true},destination_chat:"-1001234567890",archive_photo:10,archive_video:11,token:"receipt",label:"S01E01"};
 const next={source_message:3,unique:"u2",label:"S01E02"};
 const plan=planArchiveAdditions([prior],[{source_message:2,unique:"u1",label:"S01E01"},next],"-1001234567890");
 eq(plan.already.length,1);eq(plan.pending,[next]);
 fails(()=>planArchiveAdditions([{...prior,proof:{}}],[next],"-1001234567890"));
 fails(()=>planArchiveAdditions([prior],[{...next,unique:"u1"}],"-1001234567890"));
 fails(()=>planArchiveAdditions([prior],[{...next,label:"S01E01"}],"-1001234567890"));
});
Deno.test("old or mismatching keyboard cannot authorize an original edit",()=>{
 const clock=Date.parse("2026-11-30T00:10:00Z"),p={unique:"p"};
 const snapshot={photo_unique:"p",markup:{inline_keyboard:[]},observed_at:"2026-11-30T00:08:00Z"};
 eq(freshKeyboard(snapshot,p,clock),true);
 eq(freshKeyboard({...snapshot,observed_at:"2026-11-30T00:00:00Z"},p,clock),false);
 eq(freshKeyboard({...snapshot,photo_unique:"other"},p,clock),false);
 eq(freshKeyboard(undefined,p,clock),false);
});

import {searchLists,paginate,theme,expectedRange,preflightTargets,shouldRunTask,confirmationAvailable,stateLabel} from "./cinex-manager-ui.ts";
Deno.test("list search folds accents and paginates without dropping last page",()=>{
 const rows=Array.from({length:30},(_,i)=>({name:"Séries "+i}));
 eq(searchLists(rows,"series").length,30);eq(searchLists(rows,"Séries 29").length,1);
 eq(paginate(rows,99).rows.length,6);eq(paginate([],99).page,0);
});
Deno.test("channel themes distinguish cinema, sport, crypto and unknown",()=>{
 eq(theme("CinéX Films"),"films");eq(theme("K-Drama Zone"),"series");eq(theme("Anime Zone"),"anime");eq(theme("Football Pronos"),"sport");eq(theme("Fast Deal Crypto"),"crypto");eq(theme("Fichiers Cloud"),"autre");
});
Deno.test("expected episode range includes beginning, middle and end",()=>{
 eq(expectedRange(["S02E02","S02E04"],5),["S02E01","S02E03","S02E05"]);
 eq(expectedRange(["Partie 2"],3),["Partie 1","Partie 3"]);
 eq(expectedRange(["S01E01","S02E02"],5),[]);
 eq(expectedRange(["Film"],5),[]);
});
Deno.test("preflight covers all channels and distinct archive",()=>{
 const targets=Array.from({length:69},(_,i)=>String(-1001000000000-i));
 eq(preflightTargets({mode:"smart",targets,archive_chat:"-1002000000000"}).length,70);
 eq(preflightTargets({mode:"simple",targets}).length,69);
 fails(()=>preflightTargets({mode:"smart",targets,archive_chat:targets[0]}));
 fails(()=>preflightTargets({mode:"simple",targets:[targets[0],targets[0]]}));
});
Deno.test("targeted retry skips completed and nonfailed tasks",()=>{
 const s={completed:[0],failed_tasks:[1,2],retry_chat:"-1002000000000"};
 eq(shouldRunTask(s,0,"-1002000000000"),false);
 eq(shouldRunTask(s,1,"-1002000000000"),true);
 eq(shouldRunTask(s,2,"-1003000000000"),false);
 eq(shouldRunTask(s,3,"-1002000000000"),false);
});
Deno.test("only a paused, verified and unstarted job can confirm",()=>{
 const j={state:"queued",paused:true,cursor:0,stats:{phase:"preflight_ready"}};
 eq(confirmationAvailable(j),true);eq(confirmationAvailable({...j,paused:false}),false);
 eq(confirmationAvailable({...j,cursor:1}),false);
 eq(confirmationAvailable({...j,stats:{phase:"preflight"}}),false);
 eq(stateLabel("running",true),"Suspendu");eq(stateLabel("partial"),"Partiellement terminé");
});

import {cleanTextDetailed,normalizeSignatures,styledEntities,extractMetadata} from "./cinex-text.ts";
Deno.test("custom exact signature removed but explicit rights notice retained",()=>{
 const raw="Film\nNotre slogan personnalisé\nCrédits : Studio X\nUn texte utile.";
 eq(cleanText(raw,[],true,["notre slogan personnalisé","Crédits : Studio X"]),"Film\n\nCrédits : Studio X\nUn texte utile.");
 eq(normalizeSignatures(["  a  ","a","",null,123]),["a"]);
});
Deno.test("cleanup maps repeated UTF-16 spans precisely rather than guessing",()=>{
 const raw="🎬 Film\n@promo_canale\nFilm",m=cleanTextDetailed(raw);
 const es=[{type:"bold",offset:raw.indexOf("Film"),length:4},{type:"italic",offset:raw.lastIndexOf("Film"),length:4}];
 eq(remapFormatting(raw,m.text,es,m.offsets),[{type:"bold",offset:m.text.indexOf("Film"),length:4},{type:"italic",offset:m.text.lastIndexOf("Film"),length:4}]);
});
Deno.test("fullwidth and invisible promotional mentions and link variants",()=>{
 eq(cleanText("Film\n＠promo_canale\nhttps://t.\u200bme/+Invite"),"Film");
});
Deno.test("style preserves original useful formatting and opt-out hidden link",()=>{
 const text="Film\nGenre : Action\nSynopsis : Un voyage.";
 const original=[{type:"underline",offset:0,length:4},{type:"text_link",offset:13,length:6,url:"https://example.org"}];
 const es=styledEntities(text,original,true);
 eq(es.some(e=>e.type==="underline"&&e.offset===0),true);
 eq(es.some(e=>e.type==="text_link"),true);
 eq(es.some(e=>e.type==="blockquote"&&text.slice(e.offset,e.offset+e.length)==="Synopsis : Un voyage."),true);
});
Deno.test("metadata extracted only from supplied description",()=>{
 const m=extractMetadata("Le Voyageur\nLangue : VF\nQualité : 1080p\nSynopsis : Un voyage.\nPuis un retour.");
 eq(m.titre,"Le Voyageur");eq(m.langue,"VF");eq(m.qualite,"1080p");eq(m.synopsis,"Un voyage.\nPuis un retour.");eq(m.genre,undefined);
});

import {channelTheme,sortFavorites,changeTargets,copyPublication} from "./cinex-manager-ui.ts";
Deno.test("explicit categories override guesses and favorites sorted first",()=>{
 eq(channelTheme({title:"Film",category_override:"anime"}),"anime");
 eq(channelTheme({title:"Football",category_override:"unknown"}),"sport");
 eq(sortFavorites([{name:"A"},{name:"Z",favorite:true},{name:"B",favorite:true}]).map(x=>x.name),["B","Z","A"]);
});
Deno.test("temporary target selection cannot add archives or mutate saved list",()=>{
 const targets=["-1001234567890"],rows=[{chat_id:targets[0],role:"distribution"},{chat_id:"-1001234567891",role:"distribution"},{chat_id:"-1001234567892",role:"archive"}];
 eq(changeTargets(targets,"-1001234567891",rows),[...targets,"-1001234567891"]);eq(targets,["-1001234567890"]);
 fails(()=>changeTargets(targets,"-1001234567892",rows));
});
Deno.test("copy publication never carries execution proof, schedule or old list config",()=>{
 const j={owner_id:42,list_id:"x",items:[{id:1,raw:"Film"}],stats:{completed:[0]},config:{targets:["old"]},run_at:"old"};
 const l={id:"x",owner_id:42,active:true,targets:["new"]};const c=copyPublication(j,l);
 eq(Object.keys(c).sort(),["items","list"]);eq(c.list.targets,["new"]);c.items[0].raw="Changed";eq(j.items[0].raw,"Film");
 fails(()=>copyPublication(j,{...l,owner_id:43}));fails(()=>copyPublication(j,{...l,active:false}));
});

import {archivePhaseRetryable,archiveVideoRetryable} from "./cinex-archive.ts";
Deno.test("archive media and cover inflight checkpoints cannot be replayed blindly",()=>{
 for(const phase of ["cover_inflight","finish_inflight","public_inflight","unknown"])eq(archivePhaseRetryable({phase}),false);
 for(const phase of ["cover","video","finish","confirm","public"])eq(archivePhaseRetryable({phase}),true);
 const v={unique:"u1"},r={stage:"photo_saved",proof:{batch_id:"b",video_attempt:"not_sent"},destination_chat:"-1001234567890",archive_photo:123,source_unique:"u1"};
 eq(archiveVideoRetryable(r,"b",v,"-1001234567890",123),true);
 eq(archiveVideoRetryable({...r,proof:{...r.proof,video_attempt:"inflight"}},"b",v,"-1001234567890",123),false);
 eq(archiveVideoRetryable(r,"other",v,"-1001234567890",123),false);
 eq(archiveVideoRetryable(r,"b",{unique:"other"},"-1001234567890",123),false);
 eq(archiveVideoRetryable(r,"b",v,"-1001234567890",124),false);
});

import {mergeSourceSignatures} from "./cinex-text.ts";
import {archivePhaseLabel} from "./cinex-manager-ui.ts";
Deno.test("source signatures supplement global rules without leaking to other sources",()=>{
 const global=Array.from({length:30},(_,i)=>"global signature "+i),local=Array.from({length:30},(_,i)=>"local signature "+i);
 const both=mergeSourceSignatures(global,local);
 eq(both.length,60);eq(cleanText("Film\nlocal signature 29\nCrédits : Studio X",[],true,both),"Film\n\nCrédits : Studio X");
 eq(cleanText("Film\nlocal signature 29",[],true,mergeSourceSignatures(global,[])),"Film\nlocal signature 29");
});
Deno.test("archive checkpoints and receipts have explicit French labels",()=>{
 eq(archivePhaseLabel("cover_inflight"),"Envoi de l’affiche à vérifier");eq(stateLabel("photo_saved"),"Affiche sauvegardée");eq(archivePhaseLabel("unrecognized"),"Étape à vérifier");
});

import {guarded,CooldownUnconfirmed,parseCooldown,cooldownUntil} from "./cinex-control.ts";
Deno.test("guarded API blocks channel writes, leaves safe reads available, and persists 429",async()=>{
 const calls:string[]=[];let paused=true,delay=0,cooldown=0;
 const controls={state:async()=>({paused,deleteHeld:true,legacyHeld:true,cooldown}),noteCooldown:async(seconds:number)=>{delay=seconds;cooldown=Date.now()+seconds*1000},pause:async()=>{paused=true}};
 const api=guarded(async(method)=>{calls.push(method);if(method==="sendPhoto")throw new TelegramFailure(method,429,120000);return true;},controls);
 let hold=false;try{await api("sendPhoto",{chat_id:"-1001234567890"});}catch(e){hold=e instanceof Hold;}eq(hold,true);eq(calls,[]);
 eq(await api("getChat",{chat_id:"-1001234567890"}),true);
 paused=false;try{await api("sendPhoto",{chat_id:"-1001234567890"});}catch(e){eq(classifyFailure(e),"rate_limit");}
 eq(delay,120000);
 try{await api("sendPhoto",{chat_id:"-1001234567890"});}catch(e){eq(e instanceof Hold,true);}
 eq(calls,["getChat","sendPhoto"]);
 eq(cooldownUntil(120000,1000),120001000);
 eq(parseCooldown(""),253402300799000);eq(parseCooldown("0"),0);
});
Deno.test("failed persistence of a 429 never requests automatic retry",async()=>{
 let paused=false;
 const api=guarded(async()=>{throw new TelegramFailure("sendVideo",429,300);},{state:async()=>({paused:false,deleteHeld:true,legacyHeld:true,cooldown:0}),noteCooldown:async()=>{throw Error("database offline")},pause:async()=>{paused=true}});
 let caught=false;try{await api("sendVideo",{chat_id:"-1001234567890"});}catch(e){caught=e instanceof CooldownUnconfirmed;eq(classifyFailure(e),"rejected");}eq(caught,true);eq(paused,true);
});
Deno.test("real wrapper does not convert uncertain writes into repeatable rejections",async()=>{
 const control={state:async()=>({paused:false,deleteHeld:true,legacyHeld:true,cooldown:0}),noteCooldown:async()=>{},pause:async()=>{}};
 for(const [failure,expected] of [[new TelegramFailure("sendVideo",400),"rejected"],[new TelegramFailure("sendVideo",403),"rejected"],[new TelegramFailure("sendVideo",500),"uncertain"],[new Error("network timeout"),"uncertain"]] as const){
  const api=guarded(async()=>{throw failure},control);let called=false;try{await api("sendVideo",{chat_id:"-1001234567890"});}catch(e){called=true;eq(classifyFailure(e),expected);}eq(called,true);
 }
});

import {manualDeleteProof} from "./cinex-control.ts";
Deno.test("manual withdrawal only on current authorized session, recent exact proof and matched archive",()=>{
 const now=Date.parse("2026-12-01T00:00:00Z"),batch="abcdefab-abcd-abcd-abcd-abcdefabcdef",d={owner_id:42,batch_id:batch,chat_id:"-1001000000001",message_id:4};
 const s={owner_id:42,batch_id:batch,state:"running",payload:{rights_ack:true,work:{phase:"delete_inflight",source:d.chat_id,dest:"-1001000000002",poster:1,delete_mid:4}}};
 const r={stage:"saved",source_chat:d.chat_id,source_message:4,source_poster:1,source_unique:"u1",destination_chat:"-1001000000002",archive_video:9,proof:{private_ready:true,manual_delete:{batch_id:batch,source_date:(now-3600000)/1000,source_unique:"u1",archive_unique:"u1",public_verified:true,verified_at:new Date(now-1000).toISOString()}}};
 eq(manualDeleteProof(s,r,d,now),true);
 eq(manualDeleteProof(s,r,{...d,message_id:5},now),false);
 eq(manualDeleteProof(s,r,{...d,owner_id:43},now),false);
 eq(manualDeleteProof({...s,payload:{...s.payload,rights_ack:false}},r,d,now),false);
 eq(manualDeleteProof(s,{...r,proof:{...r.proof,private_ready:false}},d,now),false);
 eq(manualDeleteProof(s,{...r,proof:{...r.proof,manual_delete:{...r.proof.manual_delete,public_verified:false}}},d,now),false);
 eq(manualDeleteProof(s,{...r,proof:{...r.proof,manual_delete:{...r.proof.manual_delete,source_date:(now-49*3600000)/1000}}},d,now),false);
 eq(manualDeleteProof(s,r,d,now+180000),false);
});


Deno.test("global deletion lock also blocks the manual archived-original route before any network or Telegram call",async()=>{
 let called=false;
 const api=guarded(async()=>{called=true;throw Error("must never send");},{state:async()=>({paused:false,deleteHeld:true,legacyHeld:false,cooldown:0}),noteCooldown:async()=>{},pause:async()=>{}});
 let blocked=false;try{await api("cinexDeleteArchivedOriginal",{chat_id:"-1001000000001",message_id:1});}catch(e){blocked=e instanceof Hold;}
 eq(blocked,true);eq(called,false);
});

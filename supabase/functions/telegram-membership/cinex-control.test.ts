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
Deno.test("smart media validates identity and sorts episodes",()=>{
 const items=[{id:1,kind:"poster",raw:"Le Voyageur Saison 1"},{id:2,kind:"video",unique:"u2",raw:"Le Voyageur S01E03"},{id:3,kind:"video",unique:"u1",raw:"Le Voyageur S01E01"}];
 const g=smartGroups(items);eq(g[0].videos.map((v:Record<string,unknown>)=>v.verified_label),["S01E01","S01E03"]);
 eq(missingNumbers(["S01E01","S01E03"]),["S01E02"]);
});
Deno.test("wrong film or repeated episode rejected before publication",()=>{
 const p={id:1,kind:"poster",raw:"Le Voyageur"};
 fails(()=>smartGroups([p,{id:2,kind:"video",unique:"u1",raw:"Autre film"}]));
 fails(()=>smartGroups([p,{id:2,kind:"video",unique:"u1",raw:"Le Voyageur Partie 1"},{id:3,kind:"video",unique:"u2",raw:"Le Voyageur Partie 1"}]));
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

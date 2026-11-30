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

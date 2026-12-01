import { groupItems, labelsFor } from "./cinex-archive.ts";
function equal(a:unknown,b:unknown){if(JSON.stringify(a)!==JSON.stringify(b))throw Error(JSON.stringify({actual:a,expected:b}));}
function item(n:number,kind:string,caption:string,chat="-1001000000001",name=""){return {owner_message:n,source_message:n,source_chat:chat,unique:"u"+n,kind,caption,name};}
function fails(f:()=>unknown){let error=false;try{f();}catch{error=true;}if(!error)throw Error("expected rejection");}
Deno.test("single film, exact title",()=>{const p=item(1,"poster","Le Voyageur"),v=item(2,"video","Le Voyageur");equal(labelsFor({poster:p,videos:[v]}).map(x=>x.label),["Film"]);});
Deno.test("one unpinned cover, five film parts, no range required",()=>{const p=item(1,"poster","Saga Voyage");const vs=Array.from({length:5},(_,i)=>item(i+2,"video","Saga Voyage "+(i+1)));equal(labelsFor({poster:p,videos:vs}).map(x=>x.label),["Partie 1","Partie 2","Partie 3","Partie 4","Partie 5"]);});
Deno.test("range 1 to 5",()=>{const p=item(1,"poster","Saga Voyage 1 à 5");equal(labelsFor({poster:p,videos:[item(2,"video","Saga Voyage 1"),item(3,"video","Saga Voyage 5")]}).map(x=>x.label),["Partie 1","Partie 5"]);});
Deno.test("season episodes",()=>{const p=item(1,"poster","Le Voyageur Saison 1");equal(labelsFor({poster:p,videos:[item(2,"video","Le Voyageur S01E01"),item(3,"video","Le Voyageur Episode 2")]}).map(x=>x.label),["S01E01","S01E02"]);});
Deno.test("never mix sources or duplicate forward",()=>{const a=item(1,"poster","A"),b=item(2,"video","A"),c=item(3,"video","C","-1001000000002"),d=item(4,"poster","D"),e=item(5,"video","D");const plan=groupItems([e,b,a,c,d,b]);equal(plan.groups.map(g=>g.videos.length),[1,1]);equal(plan.orphans.length,1);});
Deno.test("ambiguous groups are rejected",()=>{const p=item(1,"poster","Le Voyageur");fails(()=>labelsFor({poster:p,videos:[item(2,"video","Autre film")]}));fails(()=>labelsFor({poster:p,videos:[item(2,"video","Le Voyageur"),item(3,"video","Le Voyageur")]}));fails(()=>labelsFor({poster:p,videos:[item(2,"video","Le Voyageur Partie 1"),item(3,"video","Le Voyageur Partie 1")]}));});
Deno.test("owner selection permits unnamed adjacent single file",()=>{equal(labelsFor({poster:item(1,"poster","Le Voyageur"),videos:[item(2,"video","")]}).map(x=>x.label),["Film"]);});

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
 equal(labelsFor({poster:{...p,manual_labels},videos:vs}).map(x=>x.label),["Partie 1","Partie 2"]);
 fails(()=>labelsFor({poster:{...p,manual_labels},videos:vs.slice().reverse()}));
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
 const api=async(method:string,data:Record<string,any>)=>method==="getChat"?{id:data.chat_id,type:"channel",...(data.chat_id===source.chat_id?{username:"sample"}:{})}:{status:"administrator",can_post_messages:data.chat_id===dest.chat_id,can_edit_messages:false};
 equal((await verifyChannel(api,source,true)).rights.post,false);
 equal((await verifyChannel(api,dest,false)).rights.post,true);
 let refused=false;try{await verifyChannel(async(method,data)=>method==="getChat"?{id:data.chat_id,type:"channel"}:{status:"administrator"},dest,false);}catch(e){refused=String(e).includes("Publier des messages");}equal(refused,true);
});
Deno.test("existing duplicate URLs and all original labels are preserved",()=>{
 const old={inline_keyboard:[[{text:"A",url:"https://example.org"},{text:"B",url:"https://example.org"}],[{text:"C",callback_data:"abc"}]]};
 const result=safeMarkup(old,[[{text:"Dupe",url:"https://example.org"},{text:"New",url:"https://example.com"}]]);
 equal(result.inline_keyboard.slice(0,2),old.inline_keyboard);
 equal(preservesKeyboard(result,{inline_keyboard:[...old.inline_keyboard,[{url:"https://example.com",text:"New"}]]}),true);
 equal(preservesKeyboard(result,{inline_keyboard:[old.inline_keyboard[0]]}),false);
});

Deno.test("FR language tag and timestamp filename do not block an exact caption",()=>{
 equal(labelsFor({poster:item(1,"poster","EXEMPLE"),videos:[item(2,"video","EXEMPLE FR","-1001000000001","video_2026-04-20_20-36-25_7630943496601337896.mp4")]}).map(x=>x.label),["Film"]);
});
Deno.test("explicit chapter range and corroborated release filenames",()=>{
 const p=item(1,"poster","SAGA EXEMPLE : CHAPITRE 1- 5");
 const vs=Array.from({length:5},(_,i)=>item(i+2,"video","","-1001000000001","Saga.Exemple.Chap."+(i+1)+" Release.Club.avi"));
 equal(labelsFor({poster:p,videos:vs}).map(x=>x.label),["Partie 1","Partie 2","Partie 3","Partie 4","Partie 5"]);
 fails(()=>labelsFor({poster:p,videos:[...vs.slice(0,4),{...vs[4],name:"Other.Movie.Chap.5 Release.Club.avi"}]}));
 fails(()=>labelsFor({poster:p,videos:[...vs.slice(0,4),{...vs[4],name:"Saga.Exemple.Chap.6 Release.Club.avi"}]}));
 fails(()=>labelsFor({poster:p,videos:[...vs.slice(0,4),{...vs[4],name:"Saga.Exemple.Chap.5 Different.Club.avi"}]}));
});

import {sequentialArchiveLabels,archiveButtons,canonicalArchiveMarkup,exactProbe} from "./cinex-archive.ts";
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
Deno.test("old archive actions recolored, verified rescue and unrelated buttons retained",()=>{
 const source={chat_id:"-1001000000001",username:"source_test"},records=[{label:"Partie 1",destination_chat:"-1001000000002",archive_video:21,token:"abcdefab-abcd-abcd-abcd-abcdefabcdef"}];
 const rows=archiveButtons(records,source,1,true);
 equal(rows.map(r=>r[0].style),["success","success","primary"]);
 const old={inline_keyboard:[[{text:"Old",url:rows[0][0].url}],[{text:"Canal secours",url:"https://t.me/+Example123456"}],[{text:"Autre",callback_data:"abc"}]]};
 const merged=canonicalArchiveMarkup(old,rows).inline_keyboard;
 equal(merged[0][0].style,"success");equal(merged[1][0].style,"danger");equal(merged[2],old.inline_keyboard[2]);
});
Deno.test("exact source probe requires correct message, recipient and media identity",()=>{
 const m={chat:{id:42,type:"private"},message_id:123,video:{file_unique_id:"fileA"},forward_origin:{type:"channel",chat:{id:-1001000000001},message_id:3,date:1234}};
 equal(exactProbe(m,42,-1001000000001,3,"fileA","video",true),true);
 equal(exactProbe(m,42,-1001000000001,4,"fileA","video",true),false);
 equal(exactProbe(m,43,-1001000000001,3,"fileA","video",true),false);
 equal(exactProbe(m,42,-1001000000001,3,"fileB","video",true),false);
 equal(exactProbe(m,42,-1001000000002,8,"fileA","video",false),true);
});

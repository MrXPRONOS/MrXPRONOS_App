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

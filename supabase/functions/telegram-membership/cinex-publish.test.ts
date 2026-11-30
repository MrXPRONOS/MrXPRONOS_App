import {cleanText,styleText,group} from "./cinex-publish.ts";
function eq(a:unknown,b:unknown){if(JSON.stringify(a)!==JSON.stringify(b))throw Error(JSON.stringify({actual:a,expected:b}));}
function fails(f:()=>unknown){let error=false;try{f();}catch{error=true;}if(!error)throw Error("expected rejection");}
Deno.test("remove promotional Telegram mentions and URLs, preserve synopsis",()=>{
 eq(cleanText("Le Voyageur\nGenre : Action\nUne aventure.\n@canal_ami\nhttps://t.me/+AbcdEfghi123"),"Le Voyageur\nGenre : Action\nUne aventure.");
});
Deno.test("UTF-16 offsets and hidden hyperlink",()=>{
 const s="🎬 Film\nCliquez ici\nSynopsis : Le voyage";
 const offset=s.indexOf("Cliquez ici");
 eq(cleanText(s,[{type:"text_link",offset,length:11,url:"https://t.me/+AbcdEfgh1234"}]),"🎬 Film\n\nSynopsis : Le voyage");
});
Deno.test("hidden semantic label stays readable without link markup",()=>{
 const s="Film officiel\nUne histoire";
 eq(cleanText(s,[{type:"text_link",offset:0,length:13,url:"https://example.org"}]),s);
});
Deno.test("preserve rights and credits",()=>{
 const s="Film\n© Auteur @studio https://studio.example\n@promo";
 eq(cleanText(s),"Film\n© Auteur @studio https://studio.example");
});
Deno.test("no cleanup when switched off",()=>{const s="Promotion @canal\nhttps://example.org";eq(cleanText(s,[],false),s);});
Deno.test("safe HTML, bold italic quote",()=>{
 eq(styleText("Film <A>\nGenre : Action\nSynopsis : A & B"),"<b>Film &lt;A&gt;</b>\n<b>Genre :</b> <i>Action</i>\n<b>Synopsis :</b>\n<blockquote>A &amp; B</blockquote>");
});
Deno.test("poster and multiple videos in original order",()=>{
 const p={id:1,kind:"poster",raw:"Saga"},v={id:2,kind:"video",unique:"u1"},w={id:3,kind:"video",unique:"u2"};
 eq(group([w,p,v]).map(g=>g.videos.length),[2]);fails(()=>group([p,v,{...v,id:3}]));
});
Deno.test("separate synopsis allowed, unrelated or protected types rejected",()=>{
 const p={id:1,kind:"poster",raw:""},s={id:2,kind:"text",raw:"Le Voyageur"},v={id:3,kind:"video",unique:"u1"};
 eq(group([p,s,v])[0].poster.raw,"Le Voyageur");
 fails(()=>group([{...v,id:0},p]));fails(()=>group([p,{id:2,kind:"document"}]));
});

import {assignDraftLabels,smartGroups} from "./cinex-publish.ts";
Deno.test("ambiguous intelligent draft is reviewable, not automatically published",()=>{
 const p={id:1,kind:"poster",raw:"Saga"},v={id:2,kind:"video",unique:"u1",raw:"Generic file"},w={id:3,kind:"video",unique:"u2",raw:"Different title"};
 const items=[p,v,w];
 fails(()=>smartGroups(items));
 const assigned=assignDraftLabels(items,"1","Partie 1,Partie 2");
 eq(smartGroups(assigned)[0].videos.map((x:Record<string,any>)=>x.verified_label),["Partie 1","Partie 2"]);
 fails(()=>smartGroups([assigned[0],{...v,unique:"other"},w]));
 fails(()=>assignDraftLabels(items,"1","Partie 1,Partie 1"));
 fails(()=>assignDraftLabels(items,"1","Film"));
 eq(p.raw,"Saga");
});

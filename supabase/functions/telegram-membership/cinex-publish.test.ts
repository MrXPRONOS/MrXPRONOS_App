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

import {channelPermissionSnapshot,nextChannelHealthCheck,validChannelMembershipUpdate} from "./cinex-publish.ts";
Deno.test("channel permission inventory distinguishes administration, posting, editing, deletion and invites",()=>{
 const chat={type:"channel",username:"example"};
 eq(channelPermissionSnapshot({status:"administrator",can_post_messages:true,can_edit_messages:false,can_delete_messages:true},chat,"distribution"),{status:"ok",admin:true,post:true,edit:false,remove:true,invite:false,eligible:true});
 eq(channelPermissionSnapshot({status:"administrator",can_post_messages:false},chat,"distribution").status,"limited");
 eq(channelPermissionSnapshot({status:"left"},chat,"distribution").status,"inaccessible");
 eq(channelPermissionSnapshot({status:"creator"},chat,"archive").status,"limited");
 eq(channelPermissionSnapshot({status:"creator"},{type:"channel",has_protected_content:true},"distribution").status,"limited");
 eq(channelPermissionSnapshot({status:"creator"},{type:"channel"},"archive"),{status:"ok",admin:true,post:true,edit:true,remove:true,invite:true,eligible:true});
});
Deno.test("permission scheduler chooses one oldest unchecked channel without changing inventory",()=>{
 const cs=[{chat_id:"-1001000000001",role:"distribution"},{chat_id:"-1001000000002",role:"archive"},{chat_id:"-1001000000003",role:"protected"}];
 const clock=Date.parse("2026-12-02T12:00:00Z");
 const health=new Map<string,Record<string,unknown>>([[cs[0].chat_id,{checked_at:new Date(clock-1000).toISOString()}],[cs[1].chat_id,{checked_at:new Date(clock-25*3600000).toISOString()}]]);
 eq(nextChannelHealthCheck(cs,health,clock)?.chat_id,cs[2].chat_id);
 health.set(cs[2].chat_id,{checked_at:new Date(clock).toISOString()});
 eq(nextChannelHealthCheck(cs,health,clock)?.chat_id,cs[1].chat_id);
 health.set(cs[1].chat_id,{checked_at:new Date(clock).toISOString()});
 eq(nextChannelHealthCheck(cs,health,clock),undefined);
 eq(cs.map(c=>c.role),["distribution","archive","protected"]);
});
Deno.test("membership update accepts only the principal bot in a real channel",()=>{
 const e={chat:{type:"channel",id:-1001000000001},new_chat_member:{user:{id:8586885516},status:"administrator"}};
 eq(validChannelMembershipUpdate({my_chat_member:e}),true);
 eq(validChannelMembershipUpdate({my_chat_member:{...e,new_chat_member:{user:{id:123},status:"administrator"}}}),false);
 eq(validChannelMembershipUpdate({my_chat_member:{...e,chat:{type:"private",id:123}}}),false);
 eq(validChannelMembershipUpdate({chat_member:e}),false);
});

import {matchingDistributionChannels,mergeDistributionTargets,suggestedListName,parseFutureUtc,canRescheduleJob,reschedulePatch,jobChannelSummary,compactJobDashboard} from "./cinex-manager-ui.ts";
const inventory=[
 {chat_id:"-1001000000001",title:"Ciné Films",role:"distribution",is_private:false},
 {chat_id:"-1001000000002",title:"Films premium",role:"distribution",is_private:true},
 {chat_id:"-1001000000003",title:"Séries",role:"distribution",is_private:false},
 {chat_id:"-1001000000004",title:"Films archives",role:"archive",is_private:true},
 {chat_id:"-1001000000005",title:"Films secours",role:"protected",is_private:false},
];
Deno.test("bulk channel filtering intersects theme visibility and search",()=>{
 eq(matchingDistributionChannels(inventory,{channel_theme:"films"}).map(c=>c.chat_id),inventory.slice(0,2).map(c=>c.chat_id));
 eq(matchingDistributionChannels(inventory,{channel_theme:"films",channel_visibility:"private",search:"premium"}).map(c=>c.chat_id),[inventory[1].chat_id]);
 eq(matchingDistributionChannels(inventory,{search:"series"}).map(c=>c.chat_id),[inventory[2].chat_id]);
});
Deno.test("merge lists removes duplicates and refuses protected or archive targets",()=>{
 const ids=inventory.map(c=>c.chat_id);
 eq(mergeDistributionTargets([ids[0]],[ids[0],ids[1]],inventory),ids.slice(0,2));
 fails(()=>mergeDistributionTargets([ids[0]],[ids[3]],inventory));
 fails(()=>mergeDistributionTargets([],[ids[4]],inventory));
 fails(()=>mergeDistributionTargets([],["missing"],inventory));
 const large=Array.from({length:101},(_,i)=>({chat_id:String(i),role:"distribution"}));
 fails(()=>mergeDistributionTargets([],large.map(c=>c.chat_id),large));
});
Deno.test("quick list names are unique accent-insensitively and category aware",()=>{
 const ids=inventory.map(c=>c.chat_id);
 eq(suggestedListName(ids.slice(0,2),inventory,[{name:"Films"},{name:"films 2"}]),"Films 3");
 eq(suggestedListName([ids[2]],inventory,[{name:"Series"}]),"Séries 2");
 eq(suggestedListName([ids[0],ids[2]],inventory,[]),"Multicanal");
});
Deno.test("strict future UTC parser rejects rollover and invalid minutes",()=>{
 const clock=Date.parse("2026-12-02T00:00:00Z");
 eq(parseFutureUtc("2026-12-03 08:00",clock),"2026-12-03T08:00:00.000Z");
 for(const bad of ["2026-12-32 08:00","2026-12-03 24:00","2026-12-03 08:60","2026-12-02 00:00","2027-02-01 08:00","2026-12-03 8:00"])eq(parseFutureUtc(bad,clock),null);
});
Deno.test("rescheduling only permits future confirmed jobs without completed tasks",()=>{
 const clock=Date.parse("2026-12-02T00:00:00Z"),run_at="2026-12-03T08:00:00Z",j={state:"queued",cursor:0,run_at,stats:{phase:"publish",scheduled_at:run_at}};
 eq(canRescheduleJob(j,clock),true);
 eq(reschedulePatch(j,"2026-12-04 12:00",clock)?.run_at,"2026-12-04T12:00:00.000Z");
 for(const bad of [{...j,state:"running"},{...j,cursor:1},{...j,stats:{...j.stats,completed:[0]}},{...j,stats:{...j.stats,phase:"preflight_ready"}}])eq(reschedulePatch(bad,"2026-12-04 12:00",clock),null);
});
Deno.test("reports count confirmed receipts separately from uncertain and exclude private stock",()=>{
 const ids=inventory.map(c=>c.chat_id),rows=jobChannelSummary(ids.slice(0,2),[{chat_id:ids[0],stage:"confirmed"},{chat_id:ids[0],stage:"reserved"},{chat_id:ids[3],stage:"confirmed"}],inventory);
 eq(rows.map(r=>[r.confirmed,r.unconfirmed]),[[1,1],[0,0]]);
 eq(compactJobDashboard([{state:"queued",paused:true},{state:"complete"},{state:"partial"},{state:"review"}]),{queued:1,running:0,complete:1,partial:1,review:1,cancelled:0,paused:1});
});

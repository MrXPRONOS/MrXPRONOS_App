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
Deno.test("owner-selected intelligent draft automatically associates unrelated titles and keeps optional numbering",()=>{
 const p={id:1,kind:"poster",raw:"Saga"},v={id:2,kind:"video",unique:"u1",raw:"Generic file"},w={id:3,kind:"video",unique:"u2",raw:"Different title"};
 const items=[p,v,w];
 eq(smartGroups(items).map(g=>g.videos.map((x:Record<string,any>)=>x.verified_label)),[["Partie 1","Partie 2"]]);
 const assigned=assignDraftLabels(items,"1","Partie 1,Partie 2");
 eq(smartGroups(assigned)[0].videos.map((x:Record<string,any>)=>x.verified_label),["Partie 1","Partie 2"]);
 eq(smartGroups([assigned[0],{...v,unique:"other"},w])[0].videos.map((x:Record<string,any>)=>x.verified_label),["Partie 1","Partie 2"]);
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
 const pending={...j,paused:true,stats:{...j.stats,phase:"preflight_ready"}},late={...j,state:"review",stats:{...j.stats,phase:"preflight",schedule_late:true}};
 for(const candidate of [pending,late]){
  const patch=reschedulePatch(candidate,"2026-12-04 12:00",clock)!;
  eq(patch.stats.scheduled_at,"2026-12-04T12:00:00.000Z");eq(patch.stats.phase,"preflight");eq(patch.stats.auto_confirm,false);eq(patch.state,"queued");
 }
 eq(canRescheduleJob({...late,stats:{...late.stats,schedule_late:false}},clock),false);
 for(const bad of [{...j,state:"running"},{...j,cursor:1},{...j,stats:{...j.stats,completed:[0]}},{...j,stats:{...j.stats,phase:"preflight_ready"}}])eq(reschedulePatch(bad,"2026-12-04 12:00",clock),null);
});
Deno.test("reports count confirmed receipts separately from uncertain and exclude private stock",()=>{
 const ids=inventory.map(c=>c.chat_id),rows=jobChannelSummary(ids.slice(0,2),[{chat_id:ids[0],stage:"confirmed"},{chat_id:ids[0],stage:"reserved"},{chat_id:ids[3],stage:"confirmed"}],inventory);
 eq(rows.map(r=>[r.confirmed,r.unconfirmed]),[[1,1],[0,0]]);
 eq(compactJobDashboard([{state:"queued",paused:true},{state:"complete"},{state:"partial"},{state:"review"}]),{queued:1,running:0,complete:1,partial:1,review:1,cancelled:0,paused:1});
});

import {parseCampaignSchedule,nextCampaignOccurrence,campaignJobId,campaignItems,campaignSlot,campaignTargetsValid,createCampaignEngine} from "./cinex-campaign.ts";
Deno.test("campaign recurrence daily, weekly, monthly and finite period are UTC",()=>{
 const clock=Date.parse("2026-12-02T01:00:00Z");
 const daily=parseCampaignSchedule("quotidien 18:00,08:00 debut=2026-12-03 fin=2026-12-04",clock)!;
 eq(daily.times,["08:00","18:00"]);eq(nextCampaignOccurrence(daily,clock),"2026-12-03T08:00:00.000Z");
 eq(nextCampaignOccurrence(daily,Date.parse("2026-12-04T18:00:00Z")),null);
 const weekly=parseCampaignSchedule("hebdo lun,mer,ven 12:00",clock)!;
 eq(nextCampaignOccurrence(weekly,clock),"2026-12-02T12:00:00.000Z");
 eq(nextCampaignOccurrence(weekly,Date.parse("2026-12-02T12:00:00Z")),"2026-12-04T12:00:00.000Z");
 const monthly=parseCampaignSchedule("mensuel 31 09:00",clock)!;
 eq(nextCampaignOccurrence(monthly,Date.parse("2027-01-31T09:00:00Z")),"2027-03-31T09:00:00.000Z");
});
Deno.test("campaign schedule rejects impossible dates, excessive frequency and past end",()=>{
 const clock=Date.parse("2026-12-02T01:00:00Z");
 for(const bad of ["quotidien 25:00","quotidien 08:00,08:30","quotidien 23:30,00:00","quotidien 01:00,03:00,05:00,07:00,09:00","hebdo foo 08:00","mensuel 32 09:00","quotidien 08:00 debut=2027-02-30","quotidien 08:00 fin=2026-12-01","quotidien 08:00 rotation=other"])eq(parseCampaignSchedule(bad,clock),null);
});
Deno.test("campaign occurrence identity and rotations are deterministic",async()=>{
 const id="01234567-1234-4123-a123-012345678901",slot="2026-12-02T08:00:00.000Z";
 const a=await campaignJobId(id,slot);eq(a,await campaignJobId(id,slot));
 if(a===await campaignJobId(id,"2026-12-03T08:00:00.000Z"))throw Error("collision");
 if(!/^[a-f0-9-]{36}$/.test(a))throw Error("invalid UUID");
 const items=[{id:1,kind:"poster"},{id:2,kind:"text"},{id:3,kind:"video"}];
 eq(campaignItems(items,"fixed",0,slot),items);eq(campaignItems(items,"sequence",1,slot),[items[1]]);
 eq(campaignItems(items,"sequence",4,slot),[items[1]]);
 eq(campaignItems(items,"random",1,slot),campaignItems(items,"random",100,slot));
});
Deno.test("campaign slots ignore stale runs and snapshot targets never expand silently",()=>{
 const clock=Date.parse("2026-12-02T08:10:00Z"),c={status:"active",rights_ack:true,next_at:"2026-12-02T08:00:00Z",schedule:parseCampaignSchedule("quotidien 08:00",clock-3600000)!};
 eq(campaignSlot(c,clock),"due");eq(campaignSlot(c,clock+6*60000),"missed");eq(campaignSlot({...c,status:"paused"},clock),"inactive");
 const config={id:"list",mode:"simple",owner_id:1,targets:[inventory[0].chat_id]},l={...config,active:true,targets:inventory.slice(0,2).map(x=>x.chat_id)};
 eq(campaignTargetsValid(config,l,inventory),true);
 eq(campaignTargetsValid(config,{...l,targets:[inventory[1].chat_id]},inventory),false);
 eq(campaignTargetsValid({...config,targets:[inventory[3].chat_id]},{...l,targets:[inventory[3].chat_id]},inventory),false);
 eq(campaignTargetsValid(config,{...l,owner_id:2},inventory),false);
});
Deno.test("campaign engine enqueues one durable occurrence and recovers metadata write failure without duplicating",async()=>{
 const uid=42,id="01234567-1234-4123-a123-012345678901",listId="11111111-1111-4111-a111-111111111111";
 const config={id:listId,owner_id:uid,active:true,mode:"simple",name:"Test",targets:[inventory[0].chat_id]};
 const now=Date.now(),slot=new Date(now-60000).toISOString(),today=new Date(now).toISOString().slice(0,10);
 const meta={id,owner_id:uid,name:"Test",status:"active",rights_ack:true,activated_at:new Date(now-3600000).toISOString(),next_at:slot,schedule:{frequency:"daily",days:[],times:["08:00"],start:today,end:null,rotation:"fixed"},runs:0,skipped:0};
 const settings=new Map<string,string>([["campaign_meta:"+id,JSON.stringify(meta)],["campaign_payload:"+id,JSON.stringify({id,owner_id:uid,config,items:[{id:1,kind:"text",raw:"Publicité autorisée"}]})]]);
 const jobs=new Map<string,Record<string,any>>();let failOnce=true;
 const db=async(table:string,q:Record<string,any>={},method="GET",data?:any)=>{
  if(table==="settings"){
   if(method==="GET"){const key=String(q.key||"");return [...settings].filter(([k])=>key.startsWith("eq.")?k===key.slice(3):k.startsWith("campaign_meta:")).map(([key,value])=>({key,value}));}
   if(method==="PATCH"){if(failOnce){failOnce=false;throw Error("simulated metadata failure");}const key=String(q.key).slice(3);settings.set(key,data.value);return [{key,value:data.value}];}
  }
  if(table==="jobs"){if(method==="POST"){if(jobs.has(data.id))return [];jobs.set(data.id,data);return [data];}const j=jobs.get(String(q.id).slice(3));return j?[j]:[];}
  throw Error("Unexpected DB operation");
 };
 const engine=createCampaignEngine({db,channels:async()=>inventory,listBy:async()=>config,setting:async()=>String(uid),takeLease:async()=>"lease",releaseLease:async()=>{},assertContent:()=>{},preflightTargets:()=>[],begin:async()=>({}),change:async()=>({}),say:async()=>{},btn:(text,callback_data)=>({text,callback_data}),kb:(inline_keyboard)=>({inline_keyboard}),action:()=>"",Review:Error});
 try{await engine.tick();throw Error("expected simulated failure");}catch(e){if(!(e instanceof Error)||e.message!=="simulated metadata failure")throw e;}
 eq(jobs.size,1);await engine.tick();eq(jobs.size,1);
 const job=[...jobs.values()][0],saved=JSON.parse(settings.get("campaign_meta:"+id)!);
 eq(saved.runs,1);eq(saved.last_job,job.id);eq(job.stats.phase,"preflight");eq(job.stats.campaign_slot,slot);
 eq(await engine.allowed(job),true);
 settings.set("campaign_meta:"+id,JSON.stringify({...saved,status:"paused"}));eq(await engine.allowed(job),false);
 settings.set("campaign_meta:"+id,JSON.stringify({...saved,status:"active",activated_at:new Date(now).toISOString()}));eq(await engine.allowed(job),false);
});

import {appendCampaignAudit,campaignConflict} from "./cinex-campaign.ts";
import {verifiedUrlButtons} from "./cinex-publish.ts";
Deno.test("custom day interval preserves its start-date anchor across month boundaries",()=>{
 const clock=Date.parse("2026-12-29T00:00:00Z");
 const s=parseCampaignSchedule("intervalle 3 08:00 debut=2026-12-30 fin=2027-01-07",clock)!;
 eq(nextCampaignOccurrence(s,clock),"2026-12-30T08:00:00.000Z");
 eq(nextCampaignOccurrence(s,Date.parse("2026-12-30T08:00:00Z")),"2027-01-02T08:00:00.000Z");
 eq(nextCampaignOccurrence(s,Date.parse("2027-01-05T08:00:00Z")),null);
 eq(parseCampaignSchedule("intervalle 91 08:00",clock),null);
});
Deno.test("campaign conflict detects shared channels and overlapping future slots",()=>{
 const clock=Date.parse("2026-12-02T01:00:00Z");
 const a={id:"a",status:"active",target_ids:["-1001"],schedule:parseCampaignSchedule("quotidien 08:00,18:00",clock)!};
 const b={id:"b",status:"active",target_ids:["-1001"],schedule:parseCampaignSchedule("hebdo ven 18:00",clock)!};
 eq(campaignConflict(a,b,clock),true);
 eq(campaignConflict(a,{...b,target_ids:["-1002"]},clock),false);
 eq(campaignConflict(a,{...b,status:"paused"},clock),false);
 eq(campaignConflict(a,{...b,schedule:parseCampaignSchedule("hebdo ven 12:00",clock)!},clock),false);
});
Deno.test("campaign audit records actual configuration changes without duplicating schedule ticks",()=>{
 const at="2026-12-02T08:00:00Z",c={name:"Pub",status:"active",target_ids:["a"]};
 const audit=appendCampaignAudit(c,undefined,at);
 eq(audit,[{at,changes:["creation"]}]);
 eq(appendCampaignAudit({...c,runs:2},{...c,audit},at),audit);
 eq(appendCampaignAudit({...c,status:"paused",target_ids:["b"]},{...c,audit},at).at(-1),{at,changes:["status","target_ids"]});
});
Deno.test("publication receipt verifies exact button order, titles, colors and custom icons",()=>{
 const a={text:"Voir",url:"https://t.me/example",style:"success"},b={text:"Dossier",url:"https://t.me/example2",style:"primary"};
 const m={inline_keyboard:[[a],[b]]};
 eq(verifiedUrlButtons(m,structuredClone(m)),true);
 eq(verifiedUrlButtons(m,{inline_keyboard:[[b],[a]]}),false);
 eq(verifiedUrlButtons(m,{inline_keyboard:[[{...a,style:"danger"}],[b]]}),false);
 eq(verifiedUrlButtons(m,{inline_keyboard:[[{...a,text:"Autre"}],[b]]}),false);
 eq(verifiedUrlButtons(m,{inline_keyboard:[[{...a,icon_custom_emoji_id:"123"}],[b]]}),false);
});

import {campaignDeliveryCounts} from "./cinex-campaign.ts";
Deno.test("campaign reports count only matching verified receipts and separate uncertainty",()=>{
 const job={id:"one",state:"partial",config:{targets:["a","b","a"]},items:[{id:1},{id:2}],stats:{failed_tasks:[1,1,3]}};
 const receipts=[
  {job_id:"one",chat_id:"a",item_key:"item:1",stage:"confirmed",message_id:123},
  {job_id:"one",chat_id:"a",item_key:"item:1",stage:"reserved"},
  {job_id:"one",chat_id:"b",item_key:"item:2",stage:"reserved"},
  {job_id:"other",chat_id:"a",item_key:"item:2",stage:"confirmed",message_id:9},
  {job_id:"one",chat_id:"protected",item_key:"item:1",stage:"confirmed",message_id:9},
  {job_id:"one",chat_id:"b",item_key:"archive:1",stage:"confirmed",message_id:9}
 ];
 eq(campaignDeliveryCounts(job,receipts),{planned:4,confirmed:1,uncertain:1,pending:0,not_sent:2,failed_steps:2});
 eq(campaignDeliveryCounts({...job,state:"running"},receipts),{planned:4,confirmed:1,uncertain:1,pending:2,not_sent:0,failed_steps:2});
 eq(campaignDeliveryCounts({...job,state:"complete"},[{job_id:"one",chat_id:"a",item_key:"item:1",stage:"confirmed",message_id:0}]).confirmed,0);
});
Deno.test("campaign library and preview never bypass the owner session",async()=>{
 const uid=42,id="01234567-1234-4123-a123-012345678901",config={id:"list",owner_id:uid,active:true,mode:"simple",name:"Test",targets:[inventory[0].chat_id]};
 const c={id,owner_id:uid,name:"Test",status:"paused"},p={id,owner_id:uid,config,items:[{id:1,kind:"text",raw:"Contenu autorisé"}]};
 const settings=new Map([["campaign_meta:"+id,JSON.stringify(c)],["campaign_payload:"+id,JSON.stringify(p)]]);
 const sends:number[]=[];
 const db=async(table:string,q:Record<string,any>={})=>{
  if(table!=="settings")throw Error("Unexpected DB operation");
  const key=String(q.key||"");return [...settings].filter(([k])=>key.startsWith("eq.")?k===key.slice(3):k.startsWith("campaign_meta:")).map(([key,value])=>({key,value}));
 };
 const engine=createCampaignEngine({db,channels:async()=>inventory,listBy:async()=>config,lists:async()=>[config],previewItem:async(_api,owner)=>{sends.push(owner);},setting:async()=>String(uid),takeLease:async()=>"lease",releaseLease:async()=>{},assertContent:()=>{},preflightTargets:()=>[],begin:async()=>({}),change:async()=>({}),say:async()=>{},btn:(text,callback_data)=>({text,callback_data}),kb:(inline_keyboard)=>({inline_keyboard}),action:()=>"",Review:Error});
 const api=async()=>{throw Error("No channel call expected");};
 eq(await engine.handle(api,uid,undefined,"pub:camplibrary:0"),true);
 eq(await engine.handle(api,99,undefined,"pub:camppreview:"+id+":0"),true);
 eq(sends,[]);
 eq(await engine.handle(api,uid,undefined,"pub:camppreview:"+id+":0"),true);
 eq(sends,[uid]);
 eq(await engine.destinationAction(api,uid,{state:"idle",payload:{}},"camppreview","0"),false);
 eq(await engine.destinationAction(api,uid,{state:"campaign_review",payload:{list:config,items:p.items}},"camppreview","0"),true);
 eq(sends,[uid,uid]);
});

import {normalizedItem,bundleDraft,tasks,verifiedBundleRecords,verifyMessage} from "./cinex-publish.ts";
Deno.test("permanent publication recognizes generic archives, rejects executables, preserves explicit transfer order",()=>{
 const p=normalizedItem({message_id:1,photo:[{file_id:"p",file_unique_id:"poster"}],caption:"Saga"});
 const a=normalizedItem({message_id:2,document:{file_id:"f1",file_unique_id:"u1",file_name:"film.zip",mime_type:"application/zip",file_size:123}});
 const b=normalizedItem({message_id:3,document:{file_id:"f2",file_unique_id:"u2",file_name:"film.rar",mime_type:"application/octet-stream",file_size:234}});
 eq(a?.kind,"document");eq(b?.media_type,"document");
 eq(normalizedItem({message_id:4,document:{file_id:"x",file_unique_id:"x",file_name:"bad.exe",mime_type:"application/octet-stream"}}),null);
 eq(normalizedItem({message_id:5,has_protected_content:true,document:{file_id:"f",file_unique_id:"u"}}),null);
 const groups=smartGroups([b!,p!,a!],true);
 eq(groups[0].videos.map((v:Record<string,any>)=>[v.unique,v.verified_label]),[["u1","Partie 1"],["u2","Partie 2"]]);
});
Deno.test("permanent bundles archive once and send only posters to selected destinations",()=>{
 const items=[{id:1,kind:"poster",unique:"p",raw:"Saga"},{id:2,kind:"video",unique:"u1",raw:"Saga Partie 1"},{id:3,kind:"video",unique:"u2",raw:"Saga Partie 2"}];
 const config={mode:"smart",bundle_v2:true,archive_chat:"-1001000000001",targets:["-1001000000002","-1001000000003"],hours:null};
 eq(bundleDraft(config),true);eq(bundleDraft({...config,hours:24}),false);
 const ts=tasks({config,items});
 eq(ts.map((t:Record<string,any>)=>t.kind),["archive_cover","archive_video","archive_video","archive_finish","smart_poster","smart_poster"]);
 eq(ts.map((t:Record<string,any>)=>String(t.chat)),[config.archive_chat,config.archive_chat,config.archive_chat,config.archive_chat,...config.targets]);
 const legacy=tasks({config:{...config,bundle_v2:false},items});
 eq(legacy.filter((t:Record<string,any>)=>t.kind==="smart_video").length,4);
});
Deno.test("bundle manifest requires exact confirmed private receipts, with original order",()=>{
 const chat="-1001000000001",g={poster:{unique:"p"},videos:[{unique:"u1",verified_label:"Partie 1"},{unique:"u2",verified_label:"Partie 2"}]};
 const proofs=[{chat_id:chat,item_key:"g0:poster",stage:"confirmed",message_id:10,proof:{unique:"p"}},{chat_id:chat,item_key:"g0:v0",stage:"confirmed",message_id:11,proof:{unique:"u1"}},{chat_id:chat,item_key:"g0:v1",stage:"confirmed",message_id:12,proof:{unique:"u2"}}];
 eq(verifiedBundleRecords(g,proofs,"g0:",chat).records.map((r:Record<string,any>)=>[r.archive_video,r.label]),[[11,"Partie 1"],[12,"Partie 2"]]);
 fails(()=>verifiedBundleRecords(g,proofs.slice(0,2),"g0:",chat));
 fails(()=>verifiedBundleRecords(g,[proofs[0],proofs[1],{...proofs[2],stage:"reserved"}],"g0:",chat));
 fails(()=>verifiedBundleRecords(g,[proofs[0],proofs[1],{...proofs[2],chat_id:"-1001000000002"}],"g0:",chat));
 fails(()=>verifiedBundleRecords(g,[proofs[0],proofs[1],{...proofs[2],proof:{unique:"wrong"}}],"g0:",chat));
});

import {combinePublicationLists,publicationListIds,snapshotTargetsAllowed} from "./cinex-manager-ui.ts";
Deno.test("multi-list publication deduplicates destinations and preserves primary profile",()=>{
 const a={id:"11111111-1111-4111-a111-111111111111",owner_id:42,active:true,name:"A",mode:"simple",style:true,targets:inventory.slice(0,2).map(c=>c.chat_id)};
 const b={...a,id:"22222222-2222-4222-a222-222222222222",name:"B",style:false,targets:inventory.slice(1,3).map(c=>c.chat_id)};
 const config=combinePublicationLists([a,b],inventory,42);
 eq(config.targets,inventory.slice(0,3).map(c=>c.chat_id));eq(config.style,true);eq(publicationListIds(config),[a.id,b.id]);
 eq(snapshotTargetsAllowed(config,[a,b],inventory,42),true);eq(campaignTargetsValid(config,[a,b],inventory),true);
 eq(snapshotTargetsAllowed(config,[a],inventory,42),false);eq(snapshotTargetsAllowed(config,[a,{...b,targets:[inventory[1].chat_id]}],inventory,42),false);
 eq(snapshotTargetsAllowed(config,[a,{...b,owner_id:99}],inventory,42),false);
 fails(()=>combinePublicationLists([a,{...b,targets:[inventory[3].chat_id]}],inventory,42));
 fails(()=>combinePublicationLists([a,{...b,mode:"smart"}],inventory,42));
 fails(()=>combinePublicationLists([a,a],inventory,42));
 const smart={...a,mode:"smart",archive_chat:inventory[3].chat_id,hours:null};
 fails(()=>combinePublicationLists([smart,{...smart,id:b.id,hours:24}],inventory,42));
});

import {effectiveCampaignConfig} from "./cinex-campaign.ts";
Deno.test("dynamic campaigns expand only opted-in owner lists and preserve fixed snapshots",()=>{
 const a={id:"11111111-1111-4111-a111-111111111111",owner_id:42,active:true,name:"A",mode:"simple",targets:[inventory[0].chat_id]};
 const b={...a,id:"22222222-2222-4222-a222-222222222222",name:"B",targets:[inventory[1].chat_id]};
 const config=combinePublicationLists([a,b],inventory,42);
 const expanded=[a,{...b,targets:[inventory[1].chat_id,inventory[2].chat_id]}];
 eq(effectiveCampaignConfig(config,expanded,inventory,false)?.targets,config.targets);
 eq(effectiveCampaignConfig(config,expanded,inventory,true)?.targets,inventory.slice(0,3).map(c=>c.chat_id));
 eq(effectiveCampaignConfig(config,[a,{...b,active:false}],inventory,true),null);
 eq(effectiveCampaignConfig(config,[a,{...b,targets:[inventory[4].chat_id]}],inventory,true),null);
 eq(effectiveCampaignConfig(config,[a],inventory,true),null);
 const clock=Date.parse("2026-12-02T01:00:00Z");
 eq(parseCampaignSchedule("quotidien 08:00 destinations=dynamiques",clock)?.dynamicTargets,true);
 eq(parseCampaignSchedule("quotidien 08:00 destinations=fixes",clock)?.dynamicTargets,undefined);
 eq(parseCampaignSchedule("quotidien 08:00 destinations=all",clock),null);
});

import {filmPublicationConfig,filmRouteCandidates,filmConfigAllowed} from "./cinex-manager-ui.ts";
Deno.test("film entry uses authorized library without changing the stored list duration",()=>{
 const cs=inventory.map((c,i)=>({...c,username:i===0?"films":i===2?"series":null}));
 const a={id:"11111111-1111-4111-a111-111111111111",owner_id:42,active:true,name:"Films",mode:"smart",hours:24,archive_chat:cs[3].chat_id,targets:[cs[0].chat_id,cs[2].chat_id]};
 const config=filmPublicationConfig(a,cs,42,cs[0].chat_id);
 eq(config.hours,null);eq(a.hours,24);eq(config.targets,[cs[0].chat_id]);eq(filmConfigAllowed(config,a,cs,42),true);
 eq(filmConfigAllowed(config,{...a,targets:[cs[2].chat_id]},cs,42),false);
 eq(filmRouteCandidates([a],cs,42).map(x=>x.channel.chat_id),[cs[0].chat_id,cs[2].chat_id]);
 fails(()=>filmPublicationConfig(a,cs,42,cs[4].chat_id));
 fails(()=>filmPublicationConfig(a,cs,99));
 const archive2={...cs[3],chat_id:"-1001000000010"};
 const b={...a,id:"22222222-2222-4222-a222-222222222222",archive_chat:archive2.chat_id,targets:[cs[0].chat_id]};
 eq(filmRouteCandidates([a,b],[...cs,archive2],42).map(x=>x.channel.chat_id),[cs[2].chat_id]);
});
Deno.test("authorized Telegram animation, audio and video notes retain correct media method",()=>{
 const media={file_id:"file",file_unique_id:"unique",file_size:100};
 eq(normalizedItem({message_id:1,animation:media,document:media})?.method,"sendAnimation");
 eq(normalizedItem({message_id:2,audio:media})?.method,"sendAudio");
 eq(normalizedItem({message_id:3,video_note:media})?.method,"sendVideoNote");
 eq(normalizedItem({message_id:4,audio:{...media,file_name:"unsafe.exe"}}),null);
});

import {campaignReportPeriod,reportCountsText} from "./cinex-campaign.ts";
Deno.test("campaign statistics period uses UTC calendar boundaries",()=>{
 const clock=Date.parse("2026-12-02T10:15:00Z");
 eq(campaignReportPeriod(1,clock).from,"2026-12-02T00:00:00.000Z");
 eq(campaignReportPeriod(7,clock).from,"2026-11-26T00:00:00.000Z");
 eq(campaignReportPeriod(0,clock).from,null);
 eq(campaignReportPeriod(30,clock).to,"2026-12-02T10:15:00.000Z");
 fails(()=>campaignReportPeriod(2,clock));
});
Deno.test("global campaign reports reject missing or inconsistent delivery totals",()=>{
 const n={jobs:2,completed_jobs:1,partial_jobs:1,review_jobs:0,planned:12,confirmed:8,uncertain:1,pending:0,not_sent:3,failed_steps:2};
 if(!reportCountsText(n).includes("8/12 envois confirmés"))throw Error("Missing totals");
 fails(()=>reportCountsText({...n,confirmed:12}));fails(()=>reportCountsText({...n,uncertain:-1}));
 fails(()=>reportCountsText({...n,planned:"12"}));
});

import {publicCopyProof,mutationCandidates} from "./cinex-publish.ts";
Deno.test("public mutation proofs never authorize archive, stock or legacy temporary originals",()=>{
 const chat=inventory[0].chat_id,archive=inventory[3].chat_id,poster={id:1,kind:"poster",unique:"poster",method:"sendPhoto"},m={message_id:23,date:Math.floor(Date.now()/1000)};
 const j={id:"job",state:"complete",config:{mode:"smart",bundle_v2:true,archive_chat:archive,targets:[chat]}};
 const keyboard={inline_keyboard:[[{text:"Voir",url:"https://t.me/test/1",style:"success"}]]};
 const proof=publicCopyProof(j,chat,"g0:poster",poster,m,keyboard);
 eq(proof?.buttons,keyboard.inline_keyboard);
 eq(publicCopyProof(j,archive,"g0:poster",poster,m,keyboard),null);
 eq(publicCopyProof(j,chat,"g0:v0",{...poster,kind:"video"},m),null);
 eq(publicCopyProof({...j,config:{...j.config,bundle_v2:false}},chat,"g0:poster",poster,m,keyboard),null);
 const receipt={job_id:"job",chat_id:chat,item_key:"g0:poster",stage:"confirmed",message_id:23,proof:{public_copy:proof}};
 eq(mutationCandidates(j,[receipt],inventory,"edit","g0:poster").length,1);
 eq(mutationCandidates(j,[receipt],inventory,"edit","g1:poster").length,0);
 eq(mutationCandidates(j,[{...receipt,chat_id:archive}],inventory,"remove").length,0);
 eq(mutationCandidates(j,[{...receipt,stage:"reserved"}],inventory,"edit","g0:poster").length,0);
 eq(mutationCandidates(j,[{...receipt,proof:{}}],inventory,"edit","g0:poster").length,0);
 eq(mutationCandidates(j,[{...receipt,proof:{public_copy:proof,withdrawn_at:"done"}}],inventory,"remove").length,0);
 eq(mutationCandidates(j,[receipt],inventory,"remove",undefined,Date.now()+49*3600000).length,0);
 eq(mutationCandidates({...j,state:"running"},[receipt],inventory,"edit","g0:poster").length,0);
});
Deno.test("simple public copies retain media and keyboard metadata, but video notes cannot be text-edited",()=>{
 const chat=inventory[0].chat_id,j={id:"job",state:"complete",config:{mode:"simple",targets:[chat]}};
 const m={message_id:22,date:Math.floor(Date.now()/1000)},i={id:7,kind:"video",unique:"u1",method:"sendVideoNote"};
 const proof=publicCopyProof(j,chat,"item:7",i,m);
 eq(proof?.method,"sendVideoNote");
 const r={job_id:j.id,chat_id:chat,item_key:"item:7",stage:"confirmed",message_id:m.message_id,proof:{public_copy:proof}};
 eq(mutationCandidates(j,[r],inventory,"edit","item:7").length,0);
 eq(mutationCandidates(j,[r],inventory,"remove").length,1);
});

import {closedReportPeriod,dueReportKinds,reportCsv} from "./cinex-campaign.ts";
Deno.test("automatic reports cover completed UTC periods and never repeat a reserved slot",()=>{
 const clock=Date.parse("2026-12-07T08:00:00Z");
 eq(closedReportPeriod("daily",clock),{from:"2026-12-06T00:00:00.000Z",to:"2026-12-07T00:00:00.000Z",slot:"2026-12-07"});
 eq(closedReportPeriod("weekly",clock),{from:"2026-11-30T00:00:00.000Z",to:"2026-12-07T00:00:00.000Z",slot:"2026-12-07"});
 eq(dueReportKinds(clock,{daily:true,weekly:true},{}),["daily","weekly"]);
 eq(dueReportKinds(clock,{daily:true,weekly:true},{daily:"2026-12-07"}),["weekly"]);
 eq(dueReportKinds(clock,{daily:false,weekly:false},{}),[]);
 eq(dueReportKinds(clock+3600000,{daily:true,weekly:true},{}),[]);
});
Deno.test("private CSV reports contain only validated aggregate numeric counts",()=>{
 const n={jobs:2,completed_jobs:1,partial_jobs:1,review_jobs:0,planned:12,confirmed:8,uncertain:1,pending:0,not_sent:3,failed_steps:2};
 const csv=reportCsv(n,null,"2026-12-07T08:00:00Z");
 eq(csv.split("\r\n")[1],";2026-12-07T08:00:00.000Z;2;1;1;0;12;8;1;0;3;2");
 fails(()=>reportCsv({...n,confirmed:999},null,null));
});

import {parseChannelProfile,cleanChannelProfile,channelProfileConfig} from "./cinex-manager-ui.ts";
Deno.test("channel presentation profile supports inheritance and bounded footer",()=>{
 eq(parseChannelProfile("style=oui silence=liste\nPied de texte"),{style:true,footer:"Pied de texte"});
 eq(parseChannelProfile("style=liste silence=non\n-"),{silent:false});
 eq(parseChannelProfile("style=liste silence=liste"),{});
 eq(parseChannelProfile("style=oui style=non"),null);
 eq(parseChannelProfile("style=oui silence=non\n"+"x".repeat(161)),null);
 fails(()=>cleanChannelProfile({archive_chat:"malicious"}));
 fails(()=>cleanChannelProfile({style:"true"}));
});
Deno.test("channel profiles cannot change targets, archive presentation or legacy temporary mode",()=>{
 const chat=inventory[0].chat_id,archive=inventory[3].chat_id;
 const cfg={mode:"smart",hours:null,targets:[chat],archive_chat:archive,style:false,channel_profiles:{[chat]:{style:true,footer:"Info"},[archive]:{style:true,footer:"Forbidden"}}};
 eq(channelProfileConfig(cfg,chat).style,true);eq(channelProfileConfig(cfg,chat).footer,"Info");
 eq(channelProfileConfig(cfg,archive),cfg);eq(channelProfileConfig(cfg,inventory[1].chat_id),cfg);
 eq(channelProfileConfig({...cfg,hours:24},chat).style,false);
 eq(channelProfileConfig(cfg,chat).archive_chat,archive);
});

import {safeReadDelay} from "./cinex-publish.ts";
import {extraRunAllowed} from "./cinex-campaign.ts";
Deno.test("read-only retry is bounded and never schedules an unlimited loop",()=>{
 eq([0,1,2,3,4,-1,1.5].map(safeReadDelay),[60,180,600,null,null,null,null]);
});
Deno.test("exceptional campaign runs require active authorized schedule and safe spacing",()=>{
 const clock=Date.parse("2026-12-02T08:00:00Z");
 const c={status:"active",rights_ack:true,next_at:"2026-12-02T09:00:00Z"};
 eq(extraRunAllowed(c,clock),true);
 eq(extraRunAllowed(c,clock+1),false);
 eq(extraRunAllowed({...c,status:"paused"},clock),false);
 eq(extraRunAllowed({...c,rights_ack:false},clock),false);
 eq(extraRunAllowed({...c,next_at:null},clock),false);
});

import {privateReuseCandidates} from "./cinex-publish.ts";
Deno.test("reuse candidates are exact private media receipts, never posters or uncertain writes",()=>{
 const chat=inventory[3].chat_id,other=inventory[0].chat_id;
 const r={chat_id:chat,item_key:"g0:v0",stage:"confirmed",message_id:12,proof:{unique:"u1"}};
 const a={destination_chat:chat,source_unique:"u1",archive_video:9,stage:"saved",proof:{private_ready:true}};
 eq(privateReuseCandidates(chat,"u1",[r,{...r,message_id:13,item_key:"g0:poster"},{...r,message_id:14,stage:"reserved"},{...r,message_id:15,chat_id:other},{...r,message_id:16,proof:{unique:"other"}}],[a,{...a,archive_video:12},{...a,archive_video:7,proof:{}},{...a,archive_video:8,destination_chat:other}]),[9,12]);
 eq(privateReuseCandidates(chat,"u2",[r],[a]),[]);
});


import {categoryTargets,listUsage,rankPublicationLists} from "./cinex-manager-ui.ts";
Deno.test("category lists exclude protected, private archive and confirmed inaccessible destinations",()=>{
 const cs=[
  {chat_id:"a",title:"Ciné Films",role:"distribution"},
  {chat_id:"b",title:"Films VF",role:"archive"},
  {chat_id:"c",title:"Films secours",role:"protected"},
  {chat_id:"d",title:"Films HD",role:"distribution"},
  {chat_id:"e",title:"Films",role:"distribution",category_override:"series"},
  {chat_id:"f",title:"Films",role:"distribution"}
 ];
 const h=new Map([["d",{status:"inaccessible"}],["f",{status:"limited"}]]);
 eq(categoryTargets(cs,"films",h),["a"]);
 eq(categoryTargets(cs,"series",h),["e"]);
 eq(categoryTargets([...cs,{chat_id:"g",title:"Film",role:"distribution"}],"films",h),["a","g"]);
 eq(categoryTargets(cs,"crypto",h),[]);
 fails(()=>categoryTargets(cs,"unknown",h));
});
Deno.test("category suggestions rank relevant lists first, then recent, favorite and usage",()=>{
 const cs=[{chat_id:"a",role:"distribution",title:"Films"},{chat_id:"b",role:"distribution",title:"Crypto"}];
 const ls=[{id:"one",name:"Film",targets:["a"]},{id:"two",name:"Crypto",targets:["b"],favorite:true},{id:"three",name:"Films 2",targets:["a"]}];
 const usage=new Map([["one",{count:2}],["three",{count:8}]]);
 eq(rankPublicationLists(ls,usage,"two","films",cs).map(x=>x.id),["three","one","two"]);
 eq(rankPublicationLists(ls,usage,"two").map(x=>x.id),["two","three","one"]);
 eq(listUsage({count:4},0),{count:5,last_at:"1970-01-01T00:00:00.000Z"});
 eq(listUsage({count:-5},0).count,1);
});


import {campaignNoticeText} from "./cinex-campaign.ts";
Deno.test("campaign notifications suppress successful occurrences by default and group distinct anomalies",()=>{
 const job={state:"complete",config:{name:"Test"},stats:{completed:[0,1],failed_tasks:[],notes:[]}};
 eq(campaignNoticeText(job),null);
 if(!campaignNoticeText(job,true)?.includes("Étapes confirmées : 2"))throw Error("success count");
 const partial={...job,state:"partial",stats:{completed:[0,0],failed_tasks:[1,1,2],notes:["Erreur A","Erreur A","Erreur B"]}};
 const text=campaignNoticeText(partial)!;
 if(!text.includes("Étapes confirmées : 1")||!text.includes("échec : 2")||text.split("Erreur A").length!==2||!text.includes("Erreur B"))throw Error("aggregate anomaly");
 eq(campaignNoticeText({...job,state:"cancelled"}),null);
 eq(campaignNoticeText({...job,state:"running"}),null);
});


import {inferContentCategory,suggestedDraftTargets,nextUtcTime,schedulingChoices,archiveMediaDiagnostic} from "./cinex-manager-ui.ts";
import {campaignVisibilityHours} from "./cinex-campaign.ts";
import {campaignCopyExpiryProof,campaignExpiryDecision} from "./cinex-publish.ts";
Deno.test("content classification is advisory and does not assume category from an unlabelled attachment",()=>{
 eq(inferContentCategory([{kind:"poster",raw:"Film VF"},{kind:"video",name:"film.mp4"}]),"films");
 eq(inferContentCategory([{raw:"Saison 2 Episode 3"},{name:"S02E04.mp4"}]),"series");
 eq(inferContentCategory([{raw:"Football match"},{raw:"Bitcoin USDT"}]),null);
 eq(inferContentCategory([{kind:"document",name:"untitled.zip"}]),null);
 const all=[{chat_id:"a",title:"Films",role:"distribution"},{chat_id:"b",title:"Films",role:"distribution"},{chat_id:"c",title:"Films",role:"archive"},{chat_id:"d",title:"Films",role:"protected"},{chat_id:"e",title:"Films",role:"distribution"}];
 eq(suggestedDraftTargets({targets:["a","c","d","e","a"]},all,new Map([["e",{status:"inaccessible"}]]),"films"),["a"]);
});
Deno.test("quick scheduling is UTC, strictly future and preserves a preferred time",()=>{
 const clock=Date.parse("2026-12-02T08:00:01Z");
 eq(nextUtcTime("08:00",clock),"2026-12-03T08:00:00.000Z");
 eq(nextUtcTime("12:00",clock),"2026-12-02T12:00:00.000Z");
 eq(nextUtcTime("25:00",clock),null);
 eq(schedulingChoices("09:30",clock)[0],{time:"09:30",at:"2026-12-02T09:30:00.000Z"});
 eq(schedulingChoices("08:00",clock).filter(x=>x.time==="08:00").length,1);
});
Deno.test("media diagnostics do not echo full private filenames or suggest bypassing protected content",()=>{
 const blocked=archiveMediaDiagnostic({document:{file_name:"private-project.exe",mime_type:"application/x-msdownload"}},false)!;
 if(blocked.includes("private-project")||!blocked.includes(".exe"))throw Error("diagnostic scope");
 if(!archiveMediaDiagnostic({has_protected_content:true,document:{file_name:"file.mp4"}},false)?.includes("Aucun contournement"))throw Error("protection");
 eq(archiveMediaDiagnostic({video:{file_name:"ok.mp4"}},true),null);
});
Deno.test("campaign visibility permits only explicitly authorized durations below Telegram deadline",()=>{
 const clock=Date.parse("2026-12-02T01:00:00Z");
 eq(campaignVisibilityHours(parseCampaignSchedule("quotidien 08:00 duree=24",clock)),24);
 eq(campaignVisibilityHours(parseCampaignSchedule("quotidien 08:00 duree=permanente",clock)),0);
 eq(campaignVisibilityHours(parseCampaignSchedule("quotidien 08:00",clock)),0);
 for(const h of ["0","48","72","1.5","-1","01","999"])eq(parseCampaignSchedule("quotidien 08:00 duree="+h,clock),null);
 eq(campaignVisibilityHours({visibilityHours:"24"}),null);
 eq(campaignVisibilityHours({visibilityHours:48}),null);
});
Deno.test("campaign expiry is restricted to exact confirmed bot copies, never stock or originals",()=>{
 const chat="-1001000000001",archive="-1001000000002",id="01234567-1234-4123-a123-012345678901";
 const date=Date.parse("2026-12-02T08:00:00Z")/1000,item={id:7,kind:"poster",unique:"unique"},m={chat:{id:Number(chat),type:"channel"},message_id:22,date};
 const j={id:"job",config:{mode:"simple",targets:[chat],archive_chat:null,campaign_expiry_hours:24},items:[item],stats:{campaign_id:id}};
 const copy=publicCopyProof(j,chat,"item:7",item,m)!;
 const expiry=campaignCopyExpiryProof(j,chat,"item:7",m,copy);
 eq(expiry.campaign_expiry_due_at,"2026-12-03T08:00:00.000Z");
 const r={job_id:"job",chat_id:chat,item_key:"item:7",message_id:22,stage:"confirmed",proof:{...expiry,public_copy:copy,date,unique:"unique"}};
 const cs=[{chat_id:chat,role:"distribution"},{chat_id:archive,role:"archive"}],due=Date.parse(expiry.campaign_expiry_due_at!);
 eq(campaignExpiryDecision(j,r,cs,due-1),"pending");
 eq(campaignExpiryDecision(j,r,cs,due),"eligible");
 eq(campaignExpiryDecision(j,r,cs,date*1000+48*3600000),"expired");
 eq(campaignExpiryDecision(j,{...r,stage:"reserved"},cs,due),"review");
 eq(campaignExpiryDecision(j,{...r,message_id:23},cs,due),"review");
 eq(campaignExpiryDecision(j,{...r,proof:{...r.proof,campaign_expiry_message_id:23}},cs,due),"review");
 eq(campaignExpiryDecision(j,{...r,proof:{...r.proof,campaign_expiry_chat_id:archive}},cs,due),"review");
 eq(campaignExpiryDecision(j,{...r,chat_id:archive},cs,due),"review");
 eq(campaignExpiryDecision(j,r,[{chat_id:chat,role:"protected"}],due),"review");
 eq(campaignExpiryDecision({...j,stats:{}},r,cs,due),"review");
 eq(campaignExpiryDecision(j,{...r,proof:{...r.proof,campaign_expiry_due_at:new Date(due-3600000).toISOString()}},cs,due),"review");
 eq(campaignExpiryDecision(j,{...r,proof:{...r.proof,withdrawn_at:new Date(due).toISOString()}},cs,due),"deleted");
 fails(()=>campaignCopyExpiryProof(j,archive,"item:7",m,copy));
 fails(()=>campaignCopyExpiryProof({...j,config:{...j.config,campaign_expiry_hours:72}},chat,"item:7",m,copy));
 eq(campaignCopyExpiryProof({...j,config:{...j.config,campaign_expiry_hours:0}},chat,"item:7",m,copy),{});
});


import {webhookHealth,schedulerHealth,bundleRegistryHealth,shouldRunDailyHealth} from "./cinex-manager-ui.ts";
Deno.test("system health distinguishes absent and stale heartbeat, wrong webhook and registry sample",()=>{
 const clock=Date.parse("2026-12-02T08:05:00Z"),url="https://example.invalid/functions/v1/telegram-membership";
 const info={url,allowed_updates:["message","callback_query","channel_post","my_chat_member","chat_join_request"],pending_update_count:0};
 eq(webhookHealth(info,url,clock),"ok");
 eq(webhookHealth({...info,url:"https://other.invalid"},url,clock),"invalid");
 eq(webhookHealth({...info,allowed_updates:["message"]},url,clock),"limited");
 eq(webhookHealth({...info,pending_update_count:100},url,clock),"degraded");
 eq(schedulerHealth(new Date(clock-300000).toISOString(),clock),"ok");
 eq(schedulerHealth(new Date(clock-800000).toISOString(),clock),"stale");
 eq(schedulerHealth("",clock),"unknown");
 eq(bundleRegistryHealth({delivery:"1",rights:1,sample_count:5}),"ok");
 eq(bundleRegistryHealth({delivery:"0",rights:1,sample_count:5}),"suspended");
 eq(bundleRegistryHealth({delivery:"1",rights:1,sample_count:null}),"no_sample");
 eq(bundleRegistryHealth({delivery:"1",rights:0,sample_count:5}),"invalid");
 eq(shouldRunDailyHealth("2026-12-01T08:00:00Z",clock),true);
 eq(shouldRunDailyHealth("2026-12-02T08:00:00Z",clock),false);
 eq(shouldRunDailyHealth("",Date.parse("2026-12-02T09:00:00Z")),false);
});


import {validDraftSchedule,verifiedPostingMember} from "./cinex-manager-ui.ts";
Deno.test("saved draft scheduling cannot silently accept past, invalid or noncanonical dates",()=>{
 const clock=Date.parse("2026-12-02T08:00:00Z");
 eq(validDraftSchedule(null,clock),true);
 eq(validDraftSchedule(undefined,clock),true);
 eq(validDraftSchedule("2026-12-02T09:00:00.000Z",clock),true);
 for(const bad of ["","2026-12-02T07:00:00.000Z","2026-12-02T08:00:00.000Z","2026-12-02T08:00:59.000Z","2026-12-02T09:00:30.000Z","2026-12-02T09:00:00Z","2026-12-32T09:00:00.000Z","2027-02-01T09:00:00.000Z",0,false])eq(validDraftSchedule(bad,clock),false);
});
Deno.test("preflight checks the exact bot user and explicit posting and deletion permissions",()=>{
 const bot=8586885516,member={user:{id:bot,is_bot:true},status:"administrator",can_post_messages:true,can_delete_messages:false};
 eq(verifiedPostingMember(member,bot),true);
 eq(verifiedPostingMember(member,bot,true),false);
 eq(verifiedPostingMember({...member,can_delete_messages:true},bot,true),true);
 eq(verifiedPostingMember({...member,user:{id:123,is_bot:true}},bot),false);
 eq(verifiedPostingMember({...member,user:{id:bot,is_bot:false}},bot),false);
 eq(verifiedPostingMember({...member,can_post_messages:1},bot),false);
 eq(verifiedPostingMember({...member,status:"member"},bot),false);
 eq(verifiedPostingMember(undefined,bot),false);
});


import {legacyExpiryPlan} from "./cinex-publish.ts";
Deno.test("legacy expiry requires an exact archive, public poster, public file and registered stock receipt",()=>{
 const chat="-1001000000001",archive="-1001000000002",stock="-1001000000003",date=Date.parse("2026-12-02T00:00:00Z")/1000,token="a".repeat(24);
 const job={id:"j",state:"complete",config:{mode:"smart",hours:24,targets:[chat],archive_chat:archive}};
 const r={job_id:"j",chat_id:chat,archive_chat:archive,message_id:3,archive_message:11,poster_message:2,sent_at:new Date(date*1000).toISOString(),due_at:new Date(date*1000+86400000).toISOString()};
 const receipt=(chat_id:string,message_id:number,item_key:string,proof:Record<string,any>)=>({job_id:"j",chat_id,message_id,item_key,stage:"confirmed",proof});
 const dl="https://t.me/CineRadarFr_Bot?start=d_"+token;
 const proofs=[
  receipt(chat,3,"g0:v0",{unique:"v",date}),
  receipt(archive,11,"g0:v0",{unique:"v",download:dl,stock_chat:stock,stock_message:21}),
  receipt(chat,2,"g0:poster",{unique:"p",urls:["https://t.me/c/"+archive.slice(4)+"/11",dl]}),
  receipt(archive,10,"g0:poster",{unique:"p",buttons:true}),
  receipt(stock,21,"g0:stock-v0",{unique:"v"})
 ];
 const inventory=[{chat_id:chat,role:"distribution"},{chat_id:archive,role:"archive",is_private:true}];
 const now=Date.parse(r.due_at);
 eq(legacyExpiryPlan(job,r,proofs,inventory,now)?.token,token);
 for(let i=0;i<proofs.length;i++)eq(legacyExpiryPlan(job,r,proofs.filter((_,n)=>n!==i),inventory,now),null);
 eq(legacyExpiryPlan(job,r,proofs,inventory,now-1),null);
 eq(legacyExpiryPlan(job,r,proofs,inventory,date*1000+48*3600000),null);
 eq(legacyExpiryPlan(job,{...r,message_id:99},proofs,inventory,now),null);
 eq(legacyExpiryPlan(job,r,proofs,[{chat_id:chat,role:"protected"},inventory[1]],now),null);
 eq(legacyExpiryPlan(job,r,proofs.map(x=>x.chat_id===stock?{...x,proof:{unique:"wrong"}}:x),inventory,now),null);
 eq(legacyExpiryPlan({...job,config:{...job.config,hours:72}},r,proofs,inventory,now),null);
});


import {classifyContentCategory,suggestedContentLists,canRestartPreflight,scheduledPreflightNeeded} from "./cinex-manager-ui.ts";
Deno.test("smart publishing distinguishes anime episodes and mixed works without majority guesses",()=>{
 eq(classifyContentCategory({raw:"Anime Saison 2 Episode 4"}),"anime");
 eq(classifyContentCategory({name:"Titre.S02.E04.mkv"}),"series");
 eq(inferContentCategory([{kind:"poster",raw:"Anime Saison 1"},{kind:"video",name:"S01E01.mp4"}]),"anime");
 eq(inferContentCategory([{kind:"poster",raw:"Film VF"},{kind:"poster",raw:"Série saison 1"},...Array.from({length:10},()=>({raw:"Film"}))]),null);
 eq(classifyContentCategory({raw:"Bitcoin football"}),null);
 eq(classifyContentCategory({raw:"Film série"}),null);
});
Deno.test("content-first suggestions remain inside active owner lists and eligible distribution channels",()=>{
 const all=[{chat_id:"1",role:"distribution",title:"Films"},{chat_id:"2",role:"distribution",title:"Anime"},{chat_id:"3",role:"protected",title:"Films"},{chat_id:"4",role:"distribution",title:"Films"}];
 const a={id:"a",owner_id:42,active:true,name:"A",targets:["1"]};
 const b={...a,id:"b",name:"B",targets:["2"],favorite:true};
 const candidates=[b,a,{...a,id:"c",targets:["3"]},{...a,id:"d",targets:["4"]},{...a,id:"e",owner_id:99},{...a,id:"f",active:false},{...a,id:"g",targets:[]}];
 eq(suggestedContentLists(candidates,all,new Map([["4",{status:"inaccessible"}]]),"films",42).map(l=>l.id),["a","b"]);
});
Deno.test("only interrupted read-only preflights are eligible for bounded automatic restart",()=>{
 const j={state:"running",cursor:0,paused:false,stats:{phase:"preflight"}};
 eq(canRestartPreflight(j,[]),true);
 for(const bad of [{...j,cursor:1},{...j,paused:true},{...j,stats:{phase:"publish"}},{...j,stats:{phase:"preflight",interrupted_preflight:3}},{...j,stats:{phase:"preflight",interrupted_preflight:-1}}])eq(canRestartPreflight(bad,[]),false);
 eq(canRestartPreflight(j,[{stage:"reserved"}]),false);
});
Deno.test("scheduled one-off jobs require a fresh due preflight before first send only",()=>{
 const clock=Date.parse("2026-12-05T12:00:00Z"),j={cursor:0,stats:{phase:"publish",scheduled_at:"2026-12-05T12:00:00Z"}};
 eq(scheduledPreflightNeeded(j,clock),true);
 for(const bad of [{...j,cursor:1},{...j,stats:{...j.stats,due_rechecked:true}},{...j,stats:{...j.stats,campaign_id:"x"}},{...j,stats:{...j.stats,completed:[0]}},{...j,stats:{...j.stats,failed_tasks:[0]}},{...j,stats:{...j.stats,scheduled_at:"invalid"}}])eq(scheduledPreflightNeeded(bad,clock),false);
 eq(scheduledPreflightNeeded(j,clock-1),false);
});

import {validCampaignSchedule,campaignJobConflict} from "./cinex-campaign.ts";
Deno.test("malformed recurring schedules fail closed, including excessive frequency and unknown rotation",()=>{
 const clock=Date.parse("2026-12-05T00:00:00Z"),s=parseCampaignSchedule("quotidien 08:00,18:00",clock)!;
 eq(validCampaignSchedule(s),true);
 for(const bad of [{...s,times:["08:00","08:10"]},{...s,times:["08:00","08:00"]},{...s,times:["00:15","23:45"]},{...s,rotation:"unknown"},{...s,frequency:"weekly",days:[1,7]},{...s,end:"2026-12-04"},{...s,visibilityHours:48}]){eq(validCampaignSchedule(bad as any),false);eq(nextCampaignOccurrence(bad as any,clock),null);}
 eq(campaignSlot({status:"active",rights_ack:false,next_at:"2026-12-05T08:00:00Z",schedule:s},clock),"invalid");
});
Deno.test("campaigns on shared channels block adjacent slots and outstanding jobs, not unrelated channels",()=>{
 const clock=Date.parse("2026-12-05T08:00:00Z"),slot=new Date(clock).toISOString();
 const a={id:"a",status:"active",target_ids:["x"],schedule:parseCampaignSchedule("quotidien 08:00",clock-3600000)!};
 const b={...a,id:"b",schedule:parseCampaignSchedule("quotidien 08:10",clock-3600000)!};
 eq(campaignConflict(a,b,clock-3600000),true);
 eq(campaignConflict(a,{...b,schedule:parseCampaignSchedule("quotidien 08:15",clock-3600000)!},clock-3600000),false);
 const job={state:"running",stats:{campaign_id:"b",campaign_slot:new Date(clock-86400000).toISOString()},config:{targets:["x"]}};
 eq(campaignJobConflict({targets:["x"]},job,slot,clock),true);
 eq(campaignJobConflict({targets:["y"]},job,slot,clock),false);
 eq(campaignJobConflict({targets:["x"]},{...job,state:"cancelled"},slot,clock),false);
 eq(campaignJobConflict({targets:["x"]},{...job,state:"complete",stats:{...job.stats,campaign_slot:new Date(clock-10*60000).toISOString()}},slot,clock),true);
});

import {validChannelReport} from "./cinex-campaign.ts";
Deno.test("per-channel reports distinguish confirmed, pending, uncertain and unsent deliveries",()=>{
 const r={chat_id:"-1001",planned:7,confirmed:3,uncertain:1,pending:2,not_sent:1};
 eq(validChannelReport([r]),true);eq(validChannelReport([]),true);
 eq(validChannelReport([r,r]),false);eq(validChannelReport([{...r,planned:6}]),false);eq(validChannelReport([{...r,uncertain:-1}]),false);
});


import {workspaceNavigation,interruptedArchive,archiveReviewPatch,publicationSnapshotStillAllowed} from "./cinex-manager-ui.ts";
Deno.test("workspace navigation preserves active work and exposes only explicit choices",()=>{
 const empty=workspaceNavigation(undefined,undefined);eq(empty.rows.length,4);eq(empty.rows[0][0].callback_data,"pub:relay:home:0");eq(empty.archiveActive,false);eq(empty.publicationActive,false);
 const active=workspaceNavigation({state:"smart_collect"},{state:"review",payload:{deferred:[{}]}});
 eq(active.rows[0][0].callback_data,"arc:status");eq(active.rows[1][0].callback_data,"pub:keepdraft");
 eq(workspaceNavigation({state:"idle"},{state:"complete",payload:{}}).rows,empty.rows);
 eq(workspaceNavigation(undefined,{state:"review",payload:{work:{phase:"video_inflight"}}}).archiveActive,true);
});
Deno.test("interrupted archive review preserves receipts, uncertain phase and earlier notes",()=>{
 const clock=Date.parse("2026-12-05T12:00:00Z"),s={state:"running",updated_at:new Date(clock-16*60000).toISOString(),payload:{rights_ack:true,cursor:2,work:{phase:"video_inflight"},deferred:[{cursor:1}],result:{saved:3,notes:["Earlier note"]},continuation:null}};
 eq(interruptedArchive(s,clock),true);
 eq(interruptedArchive({...s,payload:{...s.payload,continuation:"handoff"}},clock),false);
 eq(interruptedArchive({...s,updated_at:new Date(clock-60000).toISOString()},clock),false);
 eq(interruptedArchive({...s,state:"review"},clock),false);
 const patch=archiveReviewPatch(s);eq(patch.state,"review");eq(patch.payload.work,s.payload.work);eq(patch.payload.deferred,s.payload.deferred);eq(patch.payload.result.saved,3);eq(patch.payload.result.notes[0],"Earlier note");
});
Deno.test("ordinary publication snapshots cannot send after a destination or list is withdrawn",()=>{
 const base={id:"list",owner_id:42,active:true,targets:["a","b"]},config={id:"list",targets:["a"]},all=[{chat_id:"a",role:"distribution"},{chat_id:"b",role:"distribution"}];
 eq(publicationSnapshotStillAllowed(config,base,all,42),true);
 eq(publicationSnapshotStillAllowed(config,{...base,targets:["b"]},all,42),false);
 eq(publicationSnapshotStillAllowed(config,{...base,active:false},all,42),false);
 eq(publicationSnapshotStillAllowed(config,{...base,owner_id:43},all,42),false);
 eq(publicationSnapshotStillAllowed(config,base,[{chat_id:"a",role:"protected"}],42),false);
 eq(publicationSnapshotStillAllowed({...config,targets:["a","c"],explicit_extra_targets:["c"]},base,[...all,{chat_id:"c",role:"distribution"}],42),true);
 eq(publicationSnapshotStillAllowed({...config,targets:["a","c"]},base,[...all,{chat_id:"c",role:"distribution"}],42),false);
});

Deno.test("all intelligent paths use send order with blank photo, image document and unrelated video metadata",()=>{
 const p=normalizedItem({message_id:1,photo:[{file_id:"f1",file_unique_id:"p1"}]})!;
 const v=normalizedItem({message_id:2,video:{file_id:"f2",file_unique_id:"v1"},caption:"Completely unrelated"})!;
 const d=normalizedItem({message_id:3,document:{file_id:"f3",file_unique_id:"v2",file_name:"generic.bin"}})!;
 const q=normalizedItem({message_id:4,document:{file_id:"f4",file_unique_id:"p2",mime_type:"image/jpeg",file_name:"cover.jpg"}})!;
 const w=normalizedItem({message_id:5,video:{file_id:"f5",file_unique_id:"v3"}})!;
 const items=[q,d,w,p,v];
 eq(q.kind,"poster");eq(q.method,"sendDocument");
 for(const mode of [true,false])eq(smartGroups(items,mode).map(g=>[g.poster.unique,g.videos.map((i:Record<string,any>)=>i.unique)]),[["p1",["v1","v2"]],["p2",["v3"]]]);
 const l={mode:"smart",archive_chat:"-1001000000001",targets:["-1001000000002"],sequential_v1:true};
 for(const bundle_v2 of [true,false])eq(tasks({config:{...l,bundle_v2},items}).filter((t:Record<string,any>)=>t.kind==="archive_video").map((t:Record<string,any>)=>t.g.videos[t.n].unique),["v1","v2","v3"]);
 // Legacy job whose old title validation rejected the input can now be planned.
 eq(tasks({config:{...l,sequential_v1:false,bundle_v2:false},items}).filter((t:Record<string,any>)=>t.kind==="archive_video").length,3);
 verifyMessage({message_id:10,chat:{id:l.archive_chat},document:{file_unique_id:"p2",mime_type:"image/jpeg",file_name:"cover.jpg"}},q,l.archive_chat);
});

import {publicationDbRows} from "./cinex-publish.ts";
Deno.test("successful minimal PostgREST insert returns 201 with no body and must not interrupt confirmed publication",async()=>{
 for(const status of [200,201,204]){
  eq(await publicationDbRows(new Response(null,{status}),"resolution=ignore-duplicates,return=minimal"),[]);
 }
 eq(await publicationDbRows(new Response('[{"stage":"confirmed"}]',{status:201}),"return=representation"),[{stage:"confirmed"}]);
 for(const status of [400,409,503]){
  let failed=false;try{await publicationDbRows(new Response(null,{status}),"return=minimal");}catch{failed=true;}eq(failed,true);
 }
 let missing=false;try{await publicationDbRows(new Response(null,{status:201}),"return=representation");}catch{missing=true;}eq(missing,true);
});

import {relayCaptionEntities,relayItem,validRelayItem} from "./cinex-relay.ts";
Deno.test("relay keeps Telegram emphasis and source protections without allowing links in captions",()=>{
 const raw="🎁 Bonus\n📲 Voir le guide";
 const spans=[{type:"bold",offset:3,length:5},{type:"blockquote",offset:9,length:16},{type:"italic",offset:12,length:4}];
 const card={id:"12345678-abcd-1234-abcd-123456789012",caption:raw,photo:{file:"fixture",unique:"demo"},
  source:{chat_id:"-100111111111",message_id:7198,username:"mrxpronosfr"},button:"Voir le guide"};
 eq(relayItem(card).caption_entities,[]);
 const original={text:"Voir le guide",url:"https://t.me/mrxpronosfr/7198"};
 eq(relayItem(card).custom_buttons,[original]);
 eq(relayItem({...card,button_style:"primary"}).custom_buttons,[{...original,style:"primary"}]);
 eq(relayItem({...card,button_style:"unknown"}).custom_buttons,[original]);
 const item=relayItem({...card,caption_entities:spans});
 eq(item.raw,raw);eq(item.caption_entities,spans);
 eq(validRelayItem(item,{mode:"simple",targets:["-100222222222"]}),true);
 eq(validRelayItem(item,{mode:"simple",targets:[card.source.chat_id]}),false);
 eq(relayCaptionEntities(raw,[...spans,{type:"text_link",offset:3,length:5,url:"https://invalid.example"},
  {type:"italic",offset:1,length:2},{type:"bold",offset:14,length:40},{type:"blockquote",offset:12,length:4}]),spans);
});

import {existingFilmPlan,existingRelayPlan,updateFilmKeyboard} from "./cinex-publish.ts";
import {filmDownloadButtons,filmViewButtons,filmLabel,verifiedFilmPost,deliverFilmStep,filmCaptionSafe,filmDestination,validFilmRelay} from "./cinex-film-relay.ts";
import {preflightTargets as filmPreflight} from "./cinex-manager-ui.ts";

Deno.test("Relais films: native start on main, exact card on relays, shared folder under both",async()=>{
 type Row=Record<string,any>;
 const stock="-1005555555555",main="-1006666666666",a="-1007777777777",b="-1008888888888";
 const inventory=[{chat_id:main,role:"distribution",username:"MrXPronosFr"},{chat_id:a,role:"distribution",username:"films"},
  {chat_id:b,role:"distribution",username:null},{chat_id:"-1009999999999",role:"protected",username:"fastdealexchange"}];
 const config={owner_id:42,mode:"smart",film_relay:true,film_main:main,archive_chat:stock,targets:[a,b],bundle_v2:true,hours:null};
 const items=[{id:1,kind:"poster",raw:"🎬 L’envol",unique:"photo",file:"photo",markup:{inline_keyboard:[[{text:"old",url:"https://t.me/c/1234567890/1"}]]}},
  {id:2,kind:"video",media_type:"video",file:"video",unique:"video"},
  {id:3,kind:"poster",unique:"p2",file:"p2",raw:"Deuxième film"},
  {id:4,kind:"document",media_type:"document",file:"file",unique:"document"}];
 const j={id:"job",owner_id:42,config,items},parts=tasks(j);
 eq(parts.map((t:Row)=>t.chat),[stock,stock,main,a,b,stock,stock,main,a,b]);
 eq(filmPreflight(config).map(v=>v.chat),[main,a,b]);
 eq(validFilmRelay(config,inventory,42,true),true);
 for(const targets of [[a,a],[stock],[main],["-1009999999999"],[]])eq(validFilmRelay({...config,targets},inventory,42,true),false);
 eq(filmDestination({role:"distribution",chat_id:a,username:"FastDealExchange"}),false);
 eq(validFilmRelay(config,inventory,1,true),false);
 eq(filmCaptionSafe({raw:"https://t.me/c/1234567890/12"}),false);
 eq(filmCaptionSafe({raw:"ouvrir",entities:[{type:"text_link",url:"https://t.me/+invite"}]}),false);
 const bot="https://t.me/CineRadarFr_Bot?start=ab_"+"x".repeat(24);
 const saved:Row[]=[];
 const runStep=async(t:Row,overrides:Row={})=>deliverFilmStep(j,t,inventory,{
  stop:(s:string):never=>{throw Error(s);},
  stock:async()=>stock,check:async(c:Row)=>({...c,id:c.chat_id}),reuse:async()=>false,
  confirmed:async(chat:string)=>saved.filter(r=>r.chat_id===chat&&r.stage==="confirmed"),
  register:async(rows:Row[],prefix:string)=>{
   const {records}=verifiedBundleRecords(t.g,rows,prefix,stock);
   eq(records.length,1);eq(records[0].destination_chat,stock);eq(records[0].archive_video,t.i===0?102:107);
   return bot;
  },
  save:async(key:string,i:Row,buttons?:Row[][])=>{
   saved.push({job_id:j.id,chat_id:t.chat,item_key:key,stage:"confirmed",message_id:101+saved.length,
    kind:i.kind,raw:i.raw,buttons,proof:{unique:i.unique,urls:(buttons||[]).flat().map(x=>x.url).filter(Boolean)}});
  },...overrides
 });
 const reject=async(t:Row,overrides:Row={})=>{const n=saved.length;let rejected=false;try{await runStep(t,overrides);}catch{rejected=true;}eq(rejected,true);eq(saved.length,n);};
 await reject(parts[3]);await reject(parts[2]);await reject(parts[0],{stock:async()=>a});
 await runStep(parts[0]);await reject(parts[2]);await runStep(parts[1]);
 await reject(parts[2],{register:async()=>"https://t.me/c/1234567890/18"});
 await reject(parts[2],{check:async()=>({id:main,username:"changed"})});
 await runStep(parts[2]);await reject(parts[8]);
 await reject(parts[3],{confirmed:async()=>[{...saved[2],stage:"reserved"}]});
 await reject(parts[3],{confirmed:async()=>[{...saved[2],job_id:"other"}]});
 await reject(parts[3],{confirmed:async()=>[{...saved[2],message_id:0}]});
 for(const t of parts.slice(3))await runStep(t);
 for(const ix of [0,5]){
  const folder={text:"🍿 Voir plus de films",url:"https://t.me/addlist/ZmW4vfwcrMAwNzJk",style:"primary"};
  const hub=saved[ix+2];eq(hub.buttons,[[{text:"⬇️ Télécharger le film",url:bot,style:"success"}],[folder]]);
  eq(hub.proof.urls,[bot,folder.url]);
  for(const r of saved.slice(ix+3,ix+5)){
   eq(r.kind,"poster");eq(r.raw,hub.raw);
   eq(r.buttons,[[{text:"🎬 Voir le film",url:"https://t.me/mrxpronosfr/"+hub.message_id,style:"success"}],[folder]]);
  }
 }
 eq(saved.filter(r=>r.kind!=="poster").map(r=>r.chat_id),[stock,stock]);
 eq(saved.some(r=>JSON.stringify(r.buttons||[]).includes("t.me/c/")),false);
});

Deno.test("CineRadar button matches the stock link and a relay never exposes it, including for series",()=>{
 const url="https://t.me/CineRadarFr_Bot?start=ab_"+"a".repeat(24);
 const label=filmLabel({videos:[{verified_label:"S01E01"}]});
 eq(label,"la série");
 const a=filmDownloadButtons(url,label),b=filmViewButtons(42,label);
 eq(a[0][0],{text:"⬇️ Télécharger la série",url,style:"success"});
 eq(b[0][0],{text:"🎬 Voir la série",url:"https://t.me/mrxpronosfr/42",style:"success"});
 eq(a[1],b[1]);eq(a.length,2);eq(b.length,2);
 eq([...a,...b].flat().every(button=>button.url&&!button.callback_data),true);
 for(const bad of [url+"=",url+"?start=ab_","https://t.me/c/1234567890/2",url.replace("CineRadarFr_Bot","otherbot")])fails(()=>filmDownloadButtons(bad,label));
 for(const bad of [-1,0,1.01,NaN])fails(()=>filmViewButtons(bad,label));
});
Deno.test("relay accepts confirmed legacy and native main receipts but no substituted destination",()=>{
 const token="a".repeat(24),url="https://t.me/CineRadarFr_Bot?start=ab_"+token;
 const folder="https://t.me/addlist/ZmW4vfwcrMAwNzJk";
 const r={stage:"confirmed",item_key:"g3:main",chat_id:"-1001234567890",message_id:20,proof:{unique:"p",urls:[url]}};
 const ok=(urls:string[])=>verifiedFilmPost({...r,proof:{...r.proof,urls}},r.chat_id,20,token);
 eq(ok([url]),true);eq(ok([url,folder]),true);
 for(const bad of [[],[folder,url],[url,url],[url,folder,folder],[url,"https://t.me/addlist/other"]])eq(ok(bad),false);
 eq(verifiedFilmPost(r,r.chat_id,20,"b".repeat(24)),false);
 eq(verifiedFilmPost({...r,proof:{...r.proof,withdrawn_at:"x"}},r.chat_id,20),false);
 eq(verifiedFilmPost({...r,stage:"reserved"},r.chat_id,20),false);
});

Deno.test("only an exact confirmed existing dynamic post with attested stock references can have its keyboard upgraded",()=>{
 const hub="-1001234567890",stock="-1001111111111",token="a".repeat(24),url="https://t.me/CineRadarFr_Bot?start=ab_"+token;
 const j={id:"job",owner_id:42,state:"complete",config:{film_relay:true,bundle_v2:true,mode:"smart",film_main:hub,archive_chat:stock},
  items:[{id:1,kind:"poster",unique:"p",file:"poster",raw:"Film"},{id:2,kind:"video",media_type:"video",file:"movie",unique:"v"}]};
 const proof={unique:"p",film_links:2,date:Date.parse("2026-12-27T17:22:02Z")/1000,urls:[url,"https://t.me/addlist/ZmW4vfwcrMAwNzJk"]};
 const r={chat_id:hub,message_id:310,job_id:j.id,stage:"confirmed",item_key:"g0:main",proof};
 const rows=["poster","v0"].map((part,i)=>({job_id:j.id,item_key:"g0:"+part,stage:"confirmed",chat_id:stock,message_id:55+i,proof:{unique:i?"v":"p"}}));
 const registry={status:"published",token,source_key:stock+":55",rights_attested:1,items_json:JSON.stringify([{chat:stock,message:56,label:"Film"}])};
 const valid=existingFilmPlan(r,j,rows,hub,stock,42,registry);
 eq(valid,{chat_id:hub,message_id:310,reply_markup:{inline_keyboard:filmDownloadButtons(url,"le film")}});
 for(const bad of [{...r,chat_id:stock},{...r,proof:{...proof,film_click:1}},{...r,proof:{...proof,film_links:"updating"}},{...r,proof:{...proof,urls:[url]}},{...r,proof:{...proof,urls:[url,"https://t.me/addlist/other"]}},{...r,proof:{...proof,date:Date.parse("2026-12-28T01:07:28Z")/1000}},{...r,proof:{...proof,unique:"other"}},{...r,item_key:"g0:poster"}]){
  eq(existingFilmPlan(bad,j,rows,hub,stock,42,registry),null);
 }
 for(const bad of [{...registry,rights_attested:0},{...registry,token:"x".repeat(24)},{...registry,source_key:stock+":57"},{...registry,items_json:"[]"}]){
  eq(existingFilmPlan(r,j,rows,hub,stock,42,bad),null);
 }
 eq(existingFilmPlan(r,j,rows,hub,stock,43,registry),null);
 eq(existingFilmPlan(r,{...j,config:{...j.config,film_relay:false}},rows,hub,stock,42,registry),null);
});

Deno.test("only the exact relay copy with the old CTA can be edited in place on each hub",()=>{
 const hub="-1001234567890",stock="-1001111111111",chat="-1002222222222",dest={role:"distribution",chat_id:chat,username:"films"};
 const j={id:"job",config:{film_relay:true,film_main:hub,archive_chat:stock,targets:[chat]},
  items:[{id:1,kind:"poster",unique:"p",file:"poster",raw:"Film"},{id:2,kind:"video",media_type:"video",file:"movie",unique:"v"}]};
 const date=Date.parse("2026-12-27T17:20:00Z")/1000;
 const main={chat_id:hub,message_id:310,job_id:j.id,stage:"confirmed",item_key:"g0:main",proof:{date,unique:"p",urls:["https://t.me/CineRadarFr_Bot?start=ab_"+"x".repeat(24)]}};
 const buttons=filmViewButtons(310,"le film"),copy={kind:"poster",version:1,created_at:date,unique:"p",buttons:[buttons[0],[{...buttons[1][0],text:"📁 Rejoindre le dossier"}]]};
 const proof={date,unique:"p",urls:[buttons[0][0].url,buttons[1][0].url],public_copy:copy};
 const relay={chat_id:chat,message_id:44,job_id:j.id,stage:"confirmed",item_key:"g0:poster",proof};
 eq(existingRelayPlan(relay,main,j,dest),{chat_id:chat,message_id:44,reply_markup:{inline_keyboard:buttons}});
 const actu={...j,config:{...j.config,film_hub:"ActuCrypto24H"}};
 const next=filmViewButtons(310,"le film","ActuCrypto24H");
 const old:Record<string,any>[][]=[next[0],copy.buttons[1]];
 const a={...relay,proof:{...proof,urls:old.flat().map(x=>x.url),public_copy:{...copy,buttons:old}}};
 eq(existingRelayPlan(a,main,actu,dest),{chat_id:chat,message_id:44,reply_markup:{inline_keyboard:next}});
 eq(existingRelayPlan(a,main,j,dest),null);
 eq(existingRelayPlan(relay,main,actu,dest),null);
 eq(existingRelayPlan({...relay,proof:{...proof,film_cta:"confirmed",public_copy:{...copy,buttons}}},main,j,dest)?.message_id,44);
 for(const patch of [{chat_id:stock},{job_id:"other"},{message_id:0},{item_key:"g1:poster"},{stage:"reserved"},
  {proof:{...proof,withdrawn_at:"x"}},{proof:{...proof,unique:"z"}},{proof:{...proof,urls:["https://t.me/mrxpronosfr/311"]}},
  {proof:{...proof,film_links:"updating"}},{proof:{...proof,public_copy:{...copy,buttons}}}]){
  eq(existingRelayPlan({...relay,...patch},main,j,dest),null);
 }
 for(const username of ["FastDealExchange","MrXpronosfr"])eq(existingRelayPlan(relay,main,j,{...dest,username}),null);
 eq(existingRelayPlan(relay,{...main,message_id:312},j,dest),null);
 eq(existingRelayPlan(relay,main,{...j,config:{...j.config,targets:[]}},dest),null);
});

Deno.test("ActuCrypto24H has its own verified main post, correct two-button keyboards and no default annexes",async()=>{
 type Row=Record<string,any>;
 const stock="-1001111111111",main="-1002222222222",other="-1003333333333",annex="-1004444444444";
 const config={film_relay:true,film_hub:"ActuCrypto24H",owner_id:12,film_main:main,targets:[annex],mode:"smart",bundle_v2:true,archive_chat:stock,hours:null};
 const j={id:"actu-test",config,owner_id:12},g={poster:{kind:"poster",unique:"p"},videos:[{kind:"video"}]};
 const original={role:"distribution",chat_id:other,username:"mrxpronosfr"};
 const inv=[original,{role:"distribution",chat_id:annex,username:"Films"}];
 const hub={role:"distribution",chat_id:main,username:"actucrypto24h"};
 eq(validFilmRelay(config,inv,12,true),true);eq(validFilmRelay(config,[...inv,hub],12,true),true);
 eq(validFilmRelay({...config,film_hub:undefined},[...inv,hub],12,true),false);
 eq(validFilmRelay({...config,film_hub:undefined,film_main:other},[...inv,hub],12,true),true);
 for(const patch of [{targets:[]},{targets:[main]},{targets:[stock]},{film_hub:"rogue"},{film_main:other},{film_main:stock}]){
  eq(validFilmRelay({...config,...patch},[...inv,hub],12,true),false);
 }
 for(const bad of [{...hub,role:"protected"},{...hub,username:"renamed"},{...hub,chat_id:"-1004444444445"},{...hub,role:"archive"}]){
  eq(validFilmRelay(config,[...inv,bad],12,true),false);
 }
 const url="https://t.me/CineRadarFr_Bot?start=ab_"+"y".repeat(24),saved:Row[]=[];
 const run=(kind:string,chat:string,override:Row={})=>deliverFilmStep(j,{g,chat,i:0,kind},inv,{
  stop:(msg:string):never=>{throw new Error(msg)},stock:async()=>stock,check:async(c:Row)=>({...c,id:c.chat_id}),
  reuse:async()=>false,confirmed:async(id:string)=>saved.filter(r=>r.chat_id===id),register:async()=>url,
  save:async(key:string,item:Row,b:Row[][]=[])=>saved.push({stage:"confirmed",job_id:j.id,chat_id:chat,message_id:950+saved.length,
    item_key:key,buttons:b,proof:{unique:item.unique,urls:b.flat().map(x=>x.url)}}),...override
 });
 const refuse=async(check:(c:Row)=>Promise<Row>)=>{
  const count=saved.length;let rejected=false;try{await run("smart_poster",annex,{check});}catch{rejected=true;}eq(rejected,true);eq(saved.length,count);
 };
 await run("film_main",main);eq(saved[0].buttons,filmDownloadButtons(url,"le film"));
 await refuse(async()=>({id:main,username:"mrxpronosfr"}));
 await refuse(async()=>({id:other,username:"ActuCrypto24H"}));
 await refuse(async(c:Row)=>({id:c.chat_id,username:c.chat_id===main?"ActuCrypto24H":"fastdealexchange"}));
 await run("smart_poster",annex);
 eq(saved.map(r=>r.chat_id),[main,annex]);
 eq(saved[1].buttons,[[{text:"🎬 Voir le film",url:"https://t.me/ActuCrypto24H/950",style:"success"}],
   [{text:"🍿 Voir plus de films",url:"https://t.me/addlist/ZmW4vfwcrMAwNzJk",style:"primary"}]]);
 eq(saved[1].buttons[1],saved[0].buttons[1]);eq(JSON.stringify(saved[1]).includes("CineRadarFr_Bot"),false);
});

Deno.test("folder rename edits only the original markup, saves the exact returned keyboard and rejects duplicate writes",async()=>{
 type R=Record<string,any>;
 const chat="-1002222222222",keys=filmViewButtons(90,"le film","ActuCrypto24H");
 const old:R[][]=[keys[0],[{...keys[1][0],text:"📁 Rejoindre le dossier"}]];
 const r:R={chat_id:chat,message_id:12,stage:"confirmed",proof:{unique:"u",date:Date.parse("2026-12-28T01:02:00Z")/1000,
   urls:keys.flat().map(b=>b.url),public_copy:{buttons:old},film_links:2}};
 const plan={chat_id:chat,message_id:12,reply_markup:{inline_keyboard:keys}};
 const calls:string[]=[];
 const api=async(method:string,data:R)=>{
  calls.push(method);
  eq(data,plan);
  return {message_id:12,chat:{id:Number(chat)},photo:[{file_unique_id:"u"}],reply_markup:data.reply_markup};
 };
 const saved=await updateFilmKeyboard(api,r,plan);
 eq(calls,["editMessageReplyMarkup"]);eq(saved.urls,r.proof.urls);eq(saved.public_copy.buttons[0],old[0]);
 eq(saved.public_copy.buttons[1][0],{...old[1][0],text:"🍿 Voir plus de films"});
 eq(saved.film_cta,"confirmed");
 for(const bad of [saved,{...r.proof,withdrawn_at:1},{...r.proof,film_cta:"updating"},{...r.proof,urls:["other",keys[1][0].url]}]){
  let rejected=false;try{await updateFilmKeyboard(api,{...r,proof:bad},plan);}catch{rejected=true;}eq(rejected,true);
 }
 eq(calls,["editMessageReplyMarkup"]);
 for(const wrong of [{message_id:44},{chat:{id:0}},{photo:[{file_unique_id:"other"}]},{reply_markup:{inline_keyboard:old}}]){
  let rejected=false;
  try{await updateFilmKeyboard(async(m,d)=>({...await api(m,d),...wrong}),r,plan);}catch{rejected=true;}
  eq(rejected,true);
 }
});

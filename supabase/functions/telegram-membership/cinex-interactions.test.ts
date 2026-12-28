// No live Telegram or database: all requests are intercepted. Exercise the actual
// webhook handler rather than just its helper predicates.
Deno.test("V2.1 publication interactions: distinct mass confirmation, foreign callbacks, concurrent drafts",async()=>{
 type R=Record<string,any>;
 const oldFetch=globalThis.fetch,oldUrl=Deno.env.get("SUPABASE_URL"),oldKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 Deno.env.set("SUPABASE_URL","https://fixture.invalid");Deno.env.set("SUPABASE_SERVICE_ROLE_KEY","fixture-key");
 const uid=42,id="11111111-1111-4111-8111-111111111111",nonce="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
 const inventory=Array.from({length:15},(_,n)=>({chat_id:"-100"+String(1000000000+n),role:"distribution",title:"Films "+n,username:"films"+n}));
 const list={id,owner_id:uid,active:true,mode:"simple",name:"Fixture",targets:inventory.map(x=>x.chat_id),clean:false,style:false,silent:false};
 let row:R|undefined={owner_id:uid,nonce,revision:0,state:"preview",payload:{list,items:[{id:1,kind:"text",raw:"Fixture autorisée",entities:[]}]}};
 let inserts=0,patches=0;
 const messages:R[]=[],outbox=new Map<string,string>(),cards=new Map<string,string>(),listRows:R[]=[list],jobs:R[]=[],photos:R[]=[];
 cards.set('manager_lease',JSON.stringify({token:'',until:0}));
 const eq=(a:unknown,b:unknown)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(JSON.stringify({a,b}));};
 const response=(x:unknown)=>new Response(JSON.stringify(x),{status:200,headers:{"Content-Type":"application/json"}});
 globalThis.fetch=async(input,init)=>{
  const u=new URL(String(input));if(u.hostname!=="fixture.invalid")throw Error("Unexpected network");
  const table=u.pathname.split("/").at(-1),method=init?.method||"GET",body=init?.body?JSON.parse(String(init.body)):undefined;
  if(table==="cinex_archive_sessions")return response([]);
  if(table==="cinex_publish_sessions"){
   if(method==="GET")return response(row?[structuredClone(row)]:[]);
   if(method==="POST"){if(row)return response([]);row={...body,nonce:crypto.randomUUID(),revision:0};return response([row]);}
   if(method==="PATCH"){if(!row||u.searchParams.get("nonce")!=="eq."+row.nonce||u.searchParams.get("revision")!=="eq."+row.revision)return response([]);patches++;row={...row,...body};return response([row]);}
  }
  if(table==="cinex_publish_settings"){
   if(method==="GET"&&u.searchParams.get("key")==="eq.manager_owner_id")return response([{key:"manager_owner_id",value:String(uid)}]);
   const k=u.searchParams.get("key")||"";
   if(method==="POST"&&String(body?.key||"").startsWith("cinex_notice_v22:")){
    if(outbox.has(body.key))return response([]);outbox.set(body.key,body.value);return response([body]);
   }
   if(method==="PATCH"&&k.startsWith("eq.cinex_notice_v22:")){
    const key=k.slice(3);if(u.searchParams.get("value")!=="eq."+outbox.get(key))return response([]);
    outbox.set(key,body.value);return response([{key,value:body.value}]);
   }
   if(method==="GET"&&k.startsWith("like.cinex_notice_v22:"))return response([...outbox].filter(([,v])=>v.startsWith("pending:")).map(([key,value])=>({key,value})));
   if(method==="GET"&&k.startsWith("eq.")){const key=k.slice(3);return response(cards.has(key)?[{key,value:cards.get(key)}]:[]);}
   if(method==="GET"&&k.startsWith("like.")){const prefix=k.slice(5,-1);return response([...cards].filter(([key])=>key.startsWith(prefix)).map(([key,value])=>({key,value})));}
   if(method==="PATCH"&&k.startsWith("eq.")){const key=k.slice(3);if(u.searchParams.has("value")&&u.searchParams.get("value")!=="eq."+cards.get(key))return response([]);cards.set(key,body.value);return response([{key,value:body.value}]);}
   if(method==="POST"){const rows=Array.isArray(body)?body:[body];const written=[];for(const x of rows){if(!x?.key)continue;if(String(init?.headers&&new Headers(init.headers).get("Prefer")).includes("ignore-duplicates")&&cards.has(x.key))continue;cards.set(x.key,x.value);written.push(x);}return response(written);}
   return response([]);
  }
  if(table==="cinex_publish_lists"){
   if(method==="POST"){if(listRows.some(x=>x.id===body.id))return response([]);const added={...body,active:true};listRows.push(added);return response([added]);}
   const wanted=u.searchParams.get("id");return response(wanted?listRows.filter(l=>"eq."+l.id===wanted):listRows);
  }
  if(table==="cinex_publish_channels")return response(inventory);
  if(table==="cinex_publish_jobs"&&method==="POST"){inserts++;jobs.push(body);return response([body]);}
  if(table==="cinex_publish_jobs"&&method==="GET")return response([]);
  throw Error("Unhandled mock "+method+" "+u.pathname);
 };
 try{
  const {handlePublish,setupActuRelay}=await import("./cinex-publish.ts");
  const actuId="-1005222222222";
  let activeActu=actuId,botAllowed=true;
  const api=async(method:string,data:R)=>{
   if(method==="getChat"&&data.chat_id==="@ActuCrypto24H")return {id:Number(activeActu),type:"channel",username:"ActuCrypto24H"};
   if(method==="getChatMember"&&String(data.chat_id)===activeActu){
    if(data.user_id===uid)return {user:{id:uid,is_bot:false},status:"creator"};
    return {user:{id:8586885516,is_bot:true},status:"administrator",can_post_messages:botAllowed};
   }
   if(method==="getMe")return {id:8586885516,username:"mrxpronos_canal_bot"};
   if(method==="sendMessage"){messages.push(data);return {message_id:100};}
   if(method==="answerCallbackQuery")return true;
   if(method==="getChat"){const x=inventory.find(x=>String(x.chat_id)===String(data.chat_id));if(!x)throw Error("Unknown chat");return {...x,id:x.chat_id,type:"channel"};}
   if(method==="sendPhoto"){eq(data.chat_id,uid);photos.push(data);return {message_id:101};}
   throw Error("Unexpected Telegram operation "+method);
  };
  const cb=(data:string,text="ancien menu")=>({callback_query:{id:"fixture",from:{id:uid},data,message:{chat:{type:"private",id:uid},text}}});
  const original="pub:aaaaaaaa:quickconfirm";
  await handlePublish(cb(original),api);
  eq(row!.state,"mass_review");eq(inserts,0);
  const confirmation=messages.at(-1)!.reply_markup.inline_keyboard[0][0].callback_data;
  if(!confirmation.endsWith(":massok")||confirmation===original)throw Error("confirmation not rotated");
  await handlePublish(cb(original),api);eq(inserts,0);eq(row!.state,"mass_review");
  await handlePublish(cb(confirmation),api);eq(inserts,1);eq(row!.state,"idle");
  await handlePublish(cb(confirmation),api);eq(inserts,1);
  row={owner_id:uid,nonce,revision:0,state:"campaign_name",payload:{campaign_id:id}};
  const count=patches;eq(await handlePublish(cb("arc:status","📦 Statut archivage"),api),false);eq(patches,count);eq(row.state,"campaign_name");
  const msg=(text:string)=>({message:{message_id:500,from:{id:uid},chat:{type:"private",id:uid},text}});
  for(const state of ["name","campaign_name","campaign_schedule","schedule","reschedule","edit_text","manual_labels","expected_count","signatures","archive_signatures","channel_search","list_search","mutation_text","channel_profile","collect","smart_collect"]){
   row={owner_id:uid,nonce,revision:0,state,payload:{campaign_id:id,items:[]}};
   const before=patches;eq(await handlePublish(msg("📊 Statut"),api),false);eq(patches,before);eq(row.state,state);
   if(!["collect","smart_collect"].includes(state)){eq(await handlePublish(msg("✅ Terminer et archiver"),api),true);eq(patches,before);eq(row.state,state);}
  }
  row={owner_id:uid,nonce,revision:0,state:"campaign_extra",payload:{campaign_id:id,targets:list.targets,content_revision:null}};
  await handlePublish(cb("pub:keepdraft"),api);eq(row.state,"campaign_extra");eq(messages.at(-1)!.reply_markup.inline_keyboard[0][0].callback_data,"pub:aaaaaaaa:campextraok");
  row={owner_id:uid,nonce,revision:0,state:"campaign_dest",payload:{campaign_edit:id,list,items:[{id:1}]}};
  await handlePublish(cb("pub:keepdraft"),api);eq(row.state,"campaign_dest");
  if(!messages.at(-1)!.reply_markup.inline_keyboard.flat().some((b:R)=>String(b.callback_data).endsWith(":campdestdone")))throw Error("campaign destination screen not restored");
  row={owner_id:uid,nonce,revision:0,state:"schedule",payload:{list,items:[{id:1}]}};
  await handlePublish(cb("pub:keepdraft"),api);eq(row.state,"schedule");
  if(!messages.at(-1)!.reply_markup.inline_keyboard.flat().some((b:R)=>String(b.callback_data).endsWith(":scheduleclear")))throw Error("schedule screen not restored");
  const {durableNotice,drainNotices,decodeNotice,TelegramFailure}=await import("./cinex-control.ts");
  let attempts=0;
  const noticeApi=async(method:string,data:R)=>{eq(method,"sendMessage");eq(data.chat_id,uid);attempts++;if(attempts===1)throw new TelegramFailure(method,429,120);return {message_id:501};};
  await durableNotice(noticeApi,"fixture",uid,"Private failure");
  eq(attempts,1);const pending=decodeNotice(outbox.get("cinex_notice_v22:fixture"));
  if(!pending||pending.at<Date.now()+118000)throw Error("retry not persisted");
  await drainNotices(noticeApi,pending.at-1);eq(attempts,1);
  await drainNotices(noticeApi,pending.at+1);eq(attempts,2);
  if(!outbox.get("cinex_notice_v22:fixture")?.startsWith("sent:"))throw Error("receipt not persisted");
  await durableNotice(noticeApi,"fixture",uid,"Duplicate");eq(attempts,2);
  await durableNotice(noticeApi,"foreign",uid+1,"Do not leak");eq(attempts,2);
  // Full reusable relay flow; all Telegram writes in this test stay in the owner DM.
  row={owner_id:uid,nonce,revision:0,state:"idle",payload:{}};
  const click=async(suffix:string)=>{const b=messages.at(-1)!.reply_markup.inline_keyboard.flat().find((b:R)=>String(b.callback_data||"").endsWith(suffix));if(!b)throw Error("Button missing: "+suffix);await handlePublish(cb(b.callback_data),api);};
  await handlePublish(msg("/relais"),api);await click(":new");eq(row.state,"relay_source");
  await click(":source:"+inventory[0].chat_id);eq(row.state,"relay_link");
  let bad=false;try{await handlePublish(msg("https://t.me/films1/45"),api);}catch{bad=true;}eq(bad,true);eq(row.state,"relay_link");
  await handlePublish({message:{...msg("").message,forward_origin:{type:"channel",chat:{id:inventory[0].chat_id},message_id:45}}},api);eq(row.state,"relay_button");
  await handlePublish(msg("Lire la suite"),api);eq(row.state,"relay_caption");
  await handlePublish(msg("Une information importante"),api);eq(row.state,"relay_photo");
  await handlePublish({message:{...msg("").message,photo:[{file_id:"fixture-photo",file_unique_id:"fixture-unique"}]}},api);eq(row.state,"relay_name");
  await handlePublish(msg("Annonce importante"),api);eq(row.state,"relay_review");
  await handlePublish(cb("pub:keepdraft"),api);await click(":preview");
  eq(photos.at(-1)!.reply_markup.inline_keyboard,[[{text:"Lire la suite",url:"https://t.me/films0/45"}]]);
  const saveButton=messages.at(-1)!.reply_markup.inline_keyboard.flat().find((b:R)=>String(b.callback_data).endsWith(":save")).callback_data;
  await handlePublish(cb(saveButton),api);eq(row.state,"idle");
  const cardKeys=[...cards.keys()].filter(k=>k.startsWith("relay_card_v1:"));eq(cardKeys.length,1);
  const card=JSON.parse(cards.get(cardKeys[0])!);eq(card.source.proof,"forward");eq(card.caption,"Une information importante");
  await handlePublish(cb(saveButton),api);eq([...cards.keys()].filter(k=>k.startsWith("relay_card_v1:")).length,1);
  const select=async()=>{await handlePublish(cb("pub:relay:use:"+card.id),api);eq(row!.state,"relay_targets");
   if(messages.at(-1)!.reply_markup.inline_keyboard.flat().some((b:R)=>String(b.callback_data||"").includes(":toggle:"+inventory[0].chat_id+",")))throw Error("source offered as target");
   await click(":toggle:"+inventory[1].chat_id+",0");await click(":done");eq(row!.state,"preview");eq(row!.payload.list.targets,[inventory[1].chat_id]);};
  await select();await click(":quickconfirm");eq(row.state,"idle");eq(jobs.at(-1)!.items[0].custom_buttons,[[{text:"Lire la suite",url:"https://t.me/films0/45"}]][0]);
  await select();await click(":schedule");eq(row.state,"schedule");
  const future=new Date(Date.now()+7200000).toISOString().slice(0,16).replace("T"," ");
  await handlePublish(msg(future),api);eq(row.state,"preview");await click(":quickconfirm");eq(row.state,"idle");eq(jobs.at(-1)!.stats.scheduled_at,future.replace(" ","T")+":00.000Z");
  await select();await click(":campaignstart");eq(row.state,"campaign_schedule");
  await handlePublish(msg("quotidien 08:00,18:00 destinations=dynamiques"),api);eq(row.state,"campaign_schedule");
  await handlePublish(msg("quotidien 08:00,18:00"),api);eq(row.state,"campaign_review");eq(row.payload.schedule.times,["08:00","18:00"]);
  await click(":campaignok");eq(row.state,"idle");
  const campaign=[...cards].find(([k])=>k.startsWith("campaign_meta:"));if(!campaign)throw Error("campaign not saved");
  eq(JSON.parse(campaign[1]).schedule.times,["08:00","18:00"]);eq([...cards.keys()].filter(k=>k.startsWith("relay_card_v1:")).length,1);
  // A normal smart list is now as easy as the film fast path, no title matching.
  const smartId="22222222-2222-4222-8222-222222222222",privateId="-1002000000000";
  inventory.push({chat_id:privateId,role:"archive",title:"Private",username:""});
  const smart={...list,id:smartId,mode:"smart",name:"Films permanent",targets:[inventory[0].chat_id],archive_chat:privateId,hours:null};
  listRows.push(smart);
  row={owner_id:uid,nonce,revision:0,state:"collect",payload:{list:smart,items:[]}};
  const dm=(message:R)=>({message:{...msg("").message,...message}});
  await handlePublish(dm({message_id:601,photo:[{file_id:"photo1",file_unique_id:"poster1"}]}),api);
  await handlePublish(dm({message_id:602,video:{file_id:"video1",file_unique_id:"vid1"},caption:"A different title"}),api);
  await handlePublish(dm({message_id:603,document:{file_id:"doc1",file_unique_id:"vid2",file_name:"random.bin"}}),api);
  await handlePublish(dm({message_id:604,document:{file_id:"photo2",file_unique_id:"poster2",file_name:"affiche.png",mime_type:"image/png"}}),api);
  await handlePublish(dm({message_id:605,video:{file_id:"video2",file_unique_id:"vid3"}}),api);
  eq(row.payload.items.map((i:R)=>i.kind),["poster","video","document","poster","video"]);
  await handlePublish(cb("pub:keepdraft"),api);
  const beforeSmart=inserts;
  await click(":fastdone");eq(row.state,"idle");eq(inserts,beforeSmart+1);
  eq(jobs.at(-1)!.config.sequential_v1,true);eq(jobs.at(-1)!.config.bundle_v2,true);eq(jobs.at(-1)!.stats.auto_confirm,true);
  eq(jobs.at(-1)!.items.length,5);
  // Existing 24-hour draft: choose permanent for this batch, keep list unchanged.
  const temporary={...smart,hours:24};listRows[listRows.findIndex(l=>l.id===smartId)]=temporary;
  row={owner_id:uid,nonce,revision:0,state:"preview",payload:{list:temporary,items:jobs.at(-1)!.items}};
  await handlePublish(cb("pub:keepdraft"),api);
  await click(":makepermanent");eq(row.state,"preview");eq(row.payload.list.hours,null);
  eq(listRows.find(l=>l.id===smartId)?.hours,24);
  await click(":quickconfirm");eq(row.state,"idle");eq(jobs.at(-1)!.config.bundle_v2,true);

  // The opt-in film relay starts with a channel picker. Viewing it never queues a send.
  const initialJobs=jobs.length;
  inventory.push({chat_id:"-1003333333333",role:"distribution",title:"Principal",username:"mrxpronosfr"});
  inventory.push({chat_id:"-1004444444444",role:"protected",title:"News",username:"fastdealexchange"});
  await handlePublish(msg("/publier"),api);await click(":filmrelay");
  eq(row.state,"draft_targets");eq(row.payload.list.film_main,"-1003333333333");
  const pick=messages.at(-1)!.reply_markup.inline_keyboard.flat().find((x:R)=>x.callback_data.includes(":drafttoggle:"));
  await handlePublish(cb(pick.callback_data),api);await click(":draftdestok");
  eq(row.state,"collect");eq(row.payload.list.targets.length,1);
  await handlePublish(dm({message_id:651,photo:[{file_id:"p",file_unique_id:"u"}],caption:"Le départ"}),api);
  await handlePublish(dm({message_id:652,document:{file_id:"movie",file_unique_id:"mov",file_name:"film.mkv"}}),api);
  await click(":finish");eq(row.state,"preview");eq(jobs.length,initialJobs);
  eq(messages.at(-1)!.text.includes("@mrxpronosfr"),true);eq(messages.at(-1)!.text.includes("@CineRadarFr_Bot"),true);
  eq(messages.at(-1)!.text.includes("🍿 Voir plus de films"),true);
  await click(":draftdest");await click(":draftdestcancel");eq(row.state,"preview");
  eq(row.payload.list.film_relay,true);eq(row.payload.items.length,2);
  await handlePublish(cb("pub:cancel"),api);await click(":discard");eq(row.state,"idle");

  // A reusable route remembers the destinations, never the prior poster, video or schedule.
  const fixedBefore=cards.get(cardKeys[0]);
  await handlePublish(msg("/relais"),api);
  eq(messages.at(-1)!.text.includes("Permanent"),true);
  await click(":dynamic:0");await click(":dynamicnew");eq(row.state,"relay_dynamic_name");
  await handlePublish(msg("Séances VF"),api);eq(row.state,"relay_dynamic_targets");
  await handlePublish(cb("pub:keepdraft"),api);
  const dynamicTarget=inventory[1].chat_id;
  const forbidden=[privateId,"-1003333333333","-1004444444444"];
  await click(":all");
  eq(row.payload.targets.some((x:string)=>forbidden.includes(x)),false);
  await click(":none");await click(":toggle:"+dynamicTarget+",0");
  const done=messages.at(-1)!.reply_markup.inline_keyboard.flat().find((b:R)=>b.callback_data.endsWith(":done")).callback_data;
  await click(":done");eq(row.state,"idle");eq(jobs.length,initialJobs);
  const savedRoutes=()=>[...cards].filter(([k])=>k.startsWith("relay_dynamic_v1:"));
  eq(savedRoutes().length,1);
  const savedRoute=JSON.parse(savedRoutes()[0][1]);
  eq(Object.keys(savedRoute).sort(),["film_main","id","name","owner_id","targets","type"]);
  eq(savedRoute.targets,[dynamicTarget]);eq(savedRoute.name,"Séances VF");
  await handlePublish(cb(done),api);eq(savedRoutes().length,1);
  const newMovie="pub:relay:movie:"+savedRoute.id;
  const openFilm=async()=>{
   await handlePublish(msg("/relais_dynamique"),api);
   await click(":profile:"+savedRoute.id);await click(":movie:"+savedRoute.id);
   eq(row!.state,"collect");eq(row!.payload.items,[]);eq(row!.payload.run_at,undefined);
   eq(row!.payload.list.film_relay,true);eq(row!.payload.list.targets,[dynamicTarget]);
   eq(row!.payload.list.film_main,"-1003333333333");eq(row!.payload.list.id,undefined);
  };
  await openFilm();
  const firstNonce=row.nonce;
  await handlePublish(dm({message_id:701,photo:[{file_id:"posterA",file_unique_id:"A"}],caption:"Film A"}),api);
  let blocked=false;try{await handlePublish(cb(newMovie),api);}catch{blocked=true;}
  eq(blocked,true);eq(row.payload.items.length,1);eq(row.nonce,firstNonce);
  await handlePublish(dm({message_id:702,video:{file_id:"fileA",file_unique_id:"videoA"}}),api);
  await click(":finish");eq(row.state,"preview");eq(row.payload.items.length,2);
  await handlePublish(cb("pub:cancel"),api);await click(":discard");
  await openFilm();eq(row.nonce===firstNonce,false);
  await handlePublish(dm({message_id:703,photo:[{file_id:"posterB",file_unique_id:"B"}],caption:"Film B"}),api);
  await handlePublish(dm({message_id:704,document:{file_id:"fileB",file_unique_id:"videoB",file_name:"b.mkv"}}),api);
  await click(":finish");eq(row.payload.items.map((i:R)=>i.id),[703,704]);eq(jobs.length,initialJobs);
  await handlePublish(cb("pub:cancel"),api);await click(":discard");
  const oldHandle=inventory[1].username;inventory[1].username="fastdealexchange";
  blocked=false;try{await handlePublish(cb(newMovie),api);}catch{blocked=true;}
  eq(blocked,true);eq(row.state,"idle");inventory[1].username=oldHandle;
  eq(cards.get(cardKeys[0]),fixedBefore);eq(cards.get(campaign[0]),campaign[1]);
  eq(savedRoutes().length,1);eq(jobs.length,initialJobs);
  await handlePublish(msg("/relais"),api);await click(":card:"+card.id);
  eq(messages.at(-1)!.text.includes("https://t.me/films0/45"),true);
  await click(":home:0");await click(":new");eq(row.state,"relay_source");
  await handlePublish(cb("pub:cancel"),api);await click(":discard");eq(row.state,"idle");
  // Independent public hub, registered without changing the global inventory or starting a send.
  const beforeActu=JSON.stringify(inventory),routeKey="relay_actu_v1:"+uid,originalRoute=savedRoutes()[0][1];
  botAllowed=false;eq((await setupActuRelay(api)).status,"bot_post_required");eq(cards.has(routeKey),false);
  botAllowed=true;eq((await setupActuRelay(api)).status,"ready");eq(JSON.stringify(inventory),beforeActu);
  const readActu=()=>JSON.parse(cards.get(routeKey)!);
  eq(readActu().targets,[]);eq(readActu().film_main,actuId);
  await handlePublish(msg("/relais_dynamique"),api);await click(":profile:actu");
  eq(messages.at(-1)!.text.includes("🍿 Voir plus de films"),true);
  eq(messages.at(-1)!.reply_markup.inline_keyboard.flat().some((b:R)=>b.callback_data.endsWith(":movie:actu")),false);
  await click(":annexes:actu");eq(row.state,"relay_dynamic_targets");eq(row.payload.targets,[]);
  // Database JSON can reorder object keys.
  row.payload.card=Object.fromEntries(Object.entries(row.payload.card).reverse());
  await click(":all");eq(row.payload.targets.includes("-1004444444444"),false);eq(row.payload.targets.includes(privateId),false);
  await click(":none");await click(":toggle:"+inventory[2].chat_id+",0");await click(":done");
  eq(row.state,"idle");eq(readActu().targets,[inventory[2].chat_id]);
  await handlePublish(msg("/relais_actu"),api);await click(":annexes:actu");
  eq(row.payload.targets,[inventory[2].chat_id]);await click(":toggle:"+inventory[3].chat_id+",0");await click(":done");
  eq(readActu().targets,[inventory[2].chat_id,inventory[3].chat_id]);
  eq((await setupActuRelay(api)).annexes,2);eq(savedRoutes()[0][1],originalRoute);
  await click(":movie:actu");eq(row.state,"collect");eq(row.payload.list.film_hub,"ActuCrypto24H");
  eq(row.payload.list.film_main,actuId);eq(row.payload.items,[]);
  await handlePublish(dm({message_id:745,photo:[{file_id:"posterD",file_unique_id:"D"}],caption:"Film D"}),api);
  await handlePublish(dm({message_id:746,video:{file_id:"fileD",file_unique_id:"videoD"}}),api);
  await click(":finish");eq(row.state,"preview");eq(messages.at(-1)!.text.includes("@ActuCrypto24H"),true);
  eq(messages.at(-1)!.text.includes("@mrxpronosfr"),false);
  eq(messages.at(-1)!.text.includes("🍿 Voir plus de films"),true);
  await click(":draftdest");eq(messages.at(-1)!.text.includes("@ActuCrypto24H"),true);
  eq(messages.at(-1)!.text.includes("🍿 Voir plus de films"),true);
  await click(":draftdestcancel");await handlePublish(cb("pub:cancel"),api);await click(":discard");
  activeActu="-1005222222223";eq((await setupActuRelay(api)).status,"identity_conflict");eq(readActu().film_main,actuId);
  activeActu=actuId;await handlePublish(msg("/relais_actu"),api);await click(":annexes:actu");
  await click(":none");await click(":done");eq(readActu().targets,[]);eq(row.state,"idle");
  eq(savedRoutes()[0][1],originalRoute);eq(jobs.length,initialJobs);eq(cards.get(cardKeys[0]),fixedBefore);
  await openFilm();eq(row.payload.list.film_hub,undefined);
  await handlePublish(cb("pub:cancel"),api);await click(":discard");
  inventory.splice(-2);

  // Race between initial check and begin(): active row must not be replaced.
  row={owner_id:uid,nonce,revision:0,state:"idle",payload:{}};
  let reads=0;const previous=globalThis.fetch;
  globalThis.fetch=async(input,init)=>{
   if(String(input).includes("/cinex_publish_sessions?")&&(init?.method||"GET")==="GET"&&++reads===2)row={...row!,state:"collect",payload:{items:[{id:99}]}};
   return previous(input,init);
  };
  let rejected=false;try{await handlePublish(cb("pub:contentfirst"),api);}catch{rejected=true;}
  eq(rejected,true);eq(row!.state,"collect");eq(row!.payload.items,[{id:99}]);
 }finally{
  globalThis.fetch=oldFetch;
  if(oldUrl===undefined)Deno.env.delete("SUPABASE_URL");else Deno.env.set("SUPABASE_URL",oldUrl);
  if(oldKey===undefined)Deno.env.delete("SUPABASE_SERVICE_ROLE_KEY");else Deno.env.set("SUPABASE_SERVICE_ROLE_KEY",oldKey);
 }
});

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
 const messages:R[]=[],outbox=new Map<string,string>();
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
   if(method==="POST")return response([]);
   return response([]);
  }
  if(table==="cinex_publish_lists")return response([list]);
  if(table==="cinex_publish_channels")return response(inventory);
  if(table==="cinex_publish_jobs"&&method==="POST"){inserts++;return response([body]);}
  throw Error("Unhandled mock "+method+" "+u.pathname);
 };
 try{
  const {handlePublish}=await import("./cinex-publish.ts");
  const api=async(method:string,data:R)=>{
   if(method==="getMe")return {id:8586885516,username:"mrxpronos_canal_bot"};
   if(method==="sendMessage"){messages.push(data);return {message_id:100};}
   if(method==="answerCallbackQuery")return true;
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

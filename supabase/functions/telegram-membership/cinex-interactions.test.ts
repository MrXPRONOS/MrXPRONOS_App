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
 const messages:R[]=[];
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

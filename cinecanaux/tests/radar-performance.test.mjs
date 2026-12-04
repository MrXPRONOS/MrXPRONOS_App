import test from "node:test";
import assert from "node:assert/strict";
import {botUpdate,invalidateDirectoryCache,miniAppAPI} from "../radar-lean.mjs";
import {channelPreview} from "../channel-preview.mjs";
import {APP_HTML} from "../app-page.mjs";

const LINK="https://t.me/CinemaPublic2026";
function channel(){return {id:7,title:"Cinéma test",link:LINK,content_type:"films",genre:"general",avatar_url:""};}
function ctx(){const state={queries:0,calls:[],rows:[channel()]};return {state,env:{TELEGRAM_TOKEN:"123:test",DB:{prepare(sql){let args=[];return {bind(...v){args=v;return this},async all(){state.queries++;return {results:state.rows}},async first(){return null}}}}}};}
test("Legacy category callbacks now open Mini App without querying directory categories",async()=>{
 invalidateDirectoryCache();
 const {env,state}=ctx();
 const previous=globalThis.fetch;
 globalThis.fetch=async(url,options={})=>{if(String(url).includes("api.telegram.org")){state.calls.push(String(url).split("/").pop());return Response.json({ok:true,result:{message_id:5}});}return previous(url,options);};
 try{
  const update={callback_query:{id:"callback-1",from:{id:10},message:{chat:{id:10},message_id:5},data:"category:films"}};
  await botUpdate(env,update);await botUpdate(env,update);
  assert.equal(state.queries,0);
  assert.ok(state.calls.includes("answerCallbackQuery"));
  assert.equal(state.calls.filter(x=>x==="sendPhoto").length,2);
 }finally{globalThis.fetch=previous;invalidateDirectoryCache();}
});
test("Callback is acknowledged immediately without private owner-role database queries",async()=>{
 invalidateDirectoryCache();
 const state={calls:[],dbReads:0};
 const env={TELEGRAM_TOKEN:"123:test",DB:{prepare(){state.dbReads++;throw Error("No DB read required for Mini App entry")}}};
 const previous=globalThis.fetch;
 globalThis.fetch=async(url)=>{
  const method=String(url).split("/").pop();state.calls.push(method);
  return Response.json({ok:true,result:{message_id:5}});
 };
 try{
  await botUpdate(env,{callback_query:{id:"early-ack",from:{id:10},message:{chat:{id:10,type:"private"},message_id:5},data:"category:films"}});
  assert.ok(state.calls.includes("answerCallbackQuery"),"Callback must be acknowledged");
  assert.ok(state.calls.includes("sendPhoto"),"Legacy callback should show welcome image");
  assert.equal(state.dbReads,0,"Bot management is moved to Mini App");
 }finally{globalThis.fetch=previous;invalidateDirectoryCache();}
});
test("Mini App gets one all-category payload and is locally filterable",async()=>{
 invalidateDirectoryCache();
 const {env,state}=ctx();
 const r=await miniAppAPI(env,new Request("https://worker.invalid/api/catalog"),async()=>{});
 assert.equal(r.status,200);
 const listing=await r.json();
 assert.equal(listing.channels.length,1);
 assert.equal(listing.channels[0].genre,"general");
 assert.ok(APP_HTML.includes('"/api/search?q="'),"V2 network search is available");
 assert.ok(APP_HTML.includes("function applyFilters()"),"local category projection remains available");
 assert.ok(APP_HTML.includes("selectedTypes"),"multi-category selection is available");
 assert.ok(APP_HTML.includes('function showPreview(c){'),"sheet is shown without awaiting remote preview");
 assert.ok(APP_HTML.includes("fillPreview(c,images.get(c.id))"),"basic preview paints immediately");
 assert.equal(state.queries,1);
 invalidateDirectoryCache();
});
test("Telegram home and public posts URLs start in parallel",async()=>{
 const previous=globalThis.fetch;
 const calls=[];
 let settle;
 const gate=new Promise(resolve=>{settle=resolve;});
 const sample='<meta property="og:title" content="Cinéma test | Telegram"/>';
 const env={DB:{prepare(sql){return {bind(){return this},async first(){if(sql.includes("FROM channels c LEFT JOIN channel_profile_cache"))return {id:7,title:"Cinema",link:LINK,description:"Info",last_post_at:null};return null;},async run(){return {meta:{changes:1}};}}}}};
 globalThis.fetch=async url=>{calls.push(String(url));await gate;return new Response(sample,{status:200,headers:{"content-type":"text/html"}});};
 try{
  const pending=channelPreview(env,7);
  await Promise.resolve();await Promise.resolve();await Promise.resolve();
  assert.ok(calls.some(x=>x.endsWith("/CinemaPublic2026")));
  assert.ok(calls.some(x=>x.includes("/s/CinemaPublic2026")),"both Telegram pages must start concurrently");
  settle();const response=await pending;
  assert.equal(response.status,200);
 }finally{globalThis.fetch=previous;}
});


test("First Mini App HTML embeds the directory safely without another client request",async()=>{
 invalidateDirectoryCache();
 const {env,state}=ctx();
 state.rows=[{...channel(),title:'Cinema </script><script>alert(1)</script> & more'}];
 const {default:worker}=await import("../worker.mjs");
 const r=await worker.fetch(new Request("https://test.local/app"),env);
 assert.equal(r.status,200);
 const html=await r.text();
 assert.ok(html.includes("const PRELOADED_CATALOG=["));
 assert.ok(html.includes("\\u003c/script\\u003e"));
 assert.ok(!html.includes('Cinema </script><script>alert(1)</script>'));
 assert.ok(html.includes('const telegram=()=>window.Telegram?.WebApp||null'));
 assert.ok(html.includes('<script src="https://telegram.org/js/telegram-web-app.js?64"></script>'),'Telegram SDK must load before inline auth bootstrap');
 invalidateDirectoryCache();
});
test("A cached channel profile uses one D1 read, not two",async()=>{
 let calls=0;
 const recent=new Date().toISOString().replace("T"," ").replace(/\.\d+Z$/,"");
 const env={DB:{prepare(sql){calls++;return {bind(){return this},async first(){return {
  id:32,title:"Listed cinema",link:"https://t.me/ListedCinema2026",description:"Listed profile",
  cached_title:"Public cinema",cached_description:"Public Telegram bio",cached_avatar_url:"https://cdn4.telesco.pe/file/avatar.jpg",
  cached_post_image_url:null,cached_last_post_at:null,cached_checked_at:recent,cached_preview_status:"available"
 };}}}}};
 const p=await channelPreview(env,32);
 assert.equal(p.status,200);
 assert.equal(p.data.cached,true);
 assert.equal(calls,1);
});


test("Concurrent previews avoid cross-request pending I/O; subsequent reads use resolved cache",async()=>{
 let databaseReads=0;
 const checked_at=new Date().toISOString().replace("T"," ").replace(/\.\d+Z$/,"");
 const env={DB:{prepare(sql){
  databaseReads++;
  return {bind(){return this},async first(){
   await Promise.resolve();
   return {id:99,title:"Public cinema",link:"https://t.me/FastPublic2026",description:"Official profile",
    cached_title:"Fast public preview",cached_description:"Cinema",cached_avatar_url:"",
    cached_post_image_url:null,cached_last_post_at:null,cached_checked_at:checked_at,cached_preview_status:"available"};
  }};
 }}};
 const [one,two,three]=await Promise.all([channelPreview(env,99),channelPreview(env,99),channelPreview(env,99)]);
 assert.equal(one.status,200);assert.equal(two.status,200);assert.equal(three.status,200);
 assert.equal(databaseReads,3);
 const repeat=await channelPreview(env,99);
 assert.equal(repeat.data.cached,true);
 assert.equal(databaseReads,3);
});

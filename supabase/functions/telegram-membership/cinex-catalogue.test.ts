import {catalogueIntent,handleCatalogue,actionAllowed} from "./cinex-catalogue.ts";
function assert(v:unknown){if(!v)throw Error("assertion failed");}
const uid=12345;
const snapshot={owner:String(uid),version:"0123456789ab",updated:"2027-01-02T10:00:00Z",items:[
 {code:"C-ABCDEF",title:"Film A",theme:"Films",status:"available" as const,subscribers:120,price:5000},
 {code:"C-FEDCBA",title:"Film B",theme:"Films",status:"hidden" as const,subscribers:null,price:null}
]};
const query=(data:string,user=uid,chatType="private")=>({callback_query:{id:"test",from:{id:user},data:"cat:"+data,message:{chat:{id:user,type:chatType}}}});
function fixtures(){
 const sent:any[]=[];let raw='{"status":"idle"}',writes=0;
 const api=async(method:string,data:any)=>{sent.push({method,data});return {};};
 const deps={isOwner:async(_:unknown,id:number)=>id===uid,setting:async(k:string)=>k.includes("snapshot")?JSON.stringify(snapshot):raw,
  compareSetting:async(_:string,prior:string,next:string)=>{if(prior!==raw)return false;raw=next;writes++;return true;}};
 return {api,deps,sent,get raw(){return raw;},get writes(){return writes;}};
}
Deno.test("catalogue intent doesn't consume ordinary bot messages",()=>{
 assert(catalogueIntent({message:{text:"/menu",from:{id:uid},chat:{id:uid,type:"private"}}})===null);
 assert(catalogueIntent(query("home",uid,"group"))?.privateChat===false);
});
Deno.test("unauthorized private or group update cannot read or write catalogue",async()=>{
 const f=fixtures();
 for(const q of [query("confirm:hide:C-ABCDEF:0123456789ab",123),query("home",uid,"group")]){
  assert(await handleCatalogue(q,f.api,{...f.deps,setting:async()=>{throw Error("unauthorized read");}}));
 }
 assert(f.writes===0);
});
Deno.test("selection, confirmation, duplicate, restore and stale revision",async()=>{
 const f=fixtures();
 await handleCatalogue(query("list:hide:0"),f.api,f.deps);
 assert(JSON.stringify(f.sent).includes("Film A"));
 await handleCatalogue(query("select:hide:C-ABCDEF"),f.api,f.deps);assert(f.writes===0);
 assert(JSON.stringify(f.sent).includes("confirm:hide:C-ABCDEF:0123456789ab"));
 await handleCatalogue(query("confirm:hide:C-ABCDEF:000000000000"),f.api,f.deps);assert(f.writes===0);
 await handleCatalogue(query("confirm:hide:C-ABCDEF:0123456789ab"),f.api,f.deps);
 await handleCatalogue(query("confirm:hide:C-ABCDEF:0123456789ab"),f.api,f.deps);
 assert(f.writes===1&&JSON.parse(f.raw).action==="hide");
 const r=fixtures();await handleCatalogue(query("confirm:restore:C-FEDCBA:0123456789ab"),r.api,r.deps);
 assert(r.writes===1&&JSON.parse(r.raw).action==="restore");
 assert(!actionAllowed(snapshot,"restore","C-ABCDEF"));assert(!actionAllowed(snapshot,"hide","C-FAAAAA"));
 const sync=fixtures();await handleCatalogue(query("confirm:sync::0123456789ab"),sync.api,sync.deps);
 assert(sync.writes===1&&JSON.parse(sync.raw).action==="sync");
});

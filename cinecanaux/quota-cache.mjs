// Cache resolved data only; never share pending I/O or authorization decisions.
const scopes=new WeakMap();
function scope(env){let m=scopes.get(env.DB);if(!m){m=new Map();scopes.set(env.DB,m)}return m}
export async function cachedQuotaValue(env,key,ttl,load,shouldCache=()=>true,onHit=v=>v){const m=scope(env),now=Date.now(),hit=m.get(key);if(hit&&hit.until>now)return onHit(hit.value);const value=await load();if(!shouldCache(value))return value;m.set(key,{value,until:Date.now()+ttl});if(m.size>256)m.delete(m.keys().next().value);return value}
export function dropQuotaValue(env,key){scope(env).delete(key)}

// Shared edge snapshots contain only public catalogue rows or public pin metadata.
const publicKeys=new Set(["catalog","pins"]);
function edgeFor(env,key){
 if(env.CINE_QUOTA_EDGE_CACHE!=="production-v1"||!publicKeys.has(key))return null;
 try{const cache=globalThis.caches?.default;if(!cache)return null;
  return {cache,request:new Request("https://cinecanaux-bot.cinecanaux-xpronos.workers.dev/__internal-quota-cache/v1/"+key)};
 }catch{return null}
}
export async function cachedPublicQuotaValue(env,key,ttl,load){
 const edge=edgeFor(env,key);
 if(!edge)return cachedQuotaValue(env,key,ttl,load);
 try{const hit=await edge.cache.match(edge.request);if(hit){const x=await hit.json();if(Number(x.until)>Date.now()&&x.value&&Array.isArray(x.value.results))return x.value}}catch{}
 const value=await load();
 try{await edge.cache.put(edge.request,Response.json({until:Date.now()+ttl,value},{headers:{"cache-control":"public,max-age="+Math.ceil(ttl/1000)}}))}catch{}
 return value;
}
export async function invalidatePublicQuotaValue(env,key){
 dropQuotaValue(env,key);const edge=edgeFor(env,key);
 try{await edge?.cache.delete(edge.request)}catch{}
}

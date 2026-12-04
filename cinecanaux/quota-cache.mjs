// Cache resolved data only; never share pending I/O or authorization decisions.
const scopes=new WeakMap();
function scope(env){let m=scopes.get(env.DB);if(!m){m=new Map();scopes.set(env.DB,m)}return m}
export async function cachedQuotaValue(env,key,ttl,load,shouldCache=()=>true,onHit=v=>v){const m=scope(env),now=Date.now(),hit=m.get(key);if(hit&&hit.until>now)return onHit(hit.value);const value=await load();if(!shouldCache(value))return value;m.set(key,{value,until:Date.now()+ttl});if(m.size>256)m.delete(m.keys().next().value);return value}
export function dropQuotaValue(env,key){scope(env).delete(key)}

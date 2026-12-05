import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cachedQuotaValue,dropQuotaValue,cachedPublicQuotaValue,invalidatePublicQuotaValue} from '../quota-cache.mjs';
import {processDueCineQueues} from '../quota-optimizations.mjs';
const src=n=>readFileSync(new URL('../'+n,import.meta.url),'utf8');
test('quota cache isolates databases and expires/invalidate',async()=>{let reads=0;const env={DB:{}},other={DB:{}};const load=()=>++reads;assert.equal(await cachedQuotaValue(env,'x',60000,load),1);assert.equal(await cachedQuotaValue(env,'x',60000,load),1);assert.equal(await cachedQuotaValue(other,'x',60000,load),2);dropQuotaValue(env,'x');assert.equal(await cachedQuotaValue(env,'x',60000,load),3)});
test('empty queue probes do not execute empty processors',async()=>{const env={DB:{prepare(){return {first:async()=>({classics:0,libraries:0,series:1,bundles:0,franchise:0})}}}};const called=[];await processDueCineQueues(env,false,[0,1,2,3,4].map(i=>async()=>called.push(i)));assert.deepEqual(called,[2]);});
test('deployment preserves quota schedules and targeted deliveries',()=>{const w=src('worker.mjs');for(const marker of ['processDueCineQueues(env,minute%5===0','minute===20','repairLegacy:minute===10&&hour%12===0','updateId:update.update_id','action:"upload_video"','minute%5===0)ctx.waitUntil(syncLatestPinned'])assert.ok(w.includes(marker),marker);assert.match(src('expiry-notice-outbox.mjs'),/RETURNING family,job_id/);assert.match(src('pinned-showcase.mjs'),/cine_pinned_posts.active<>1/);assert.match(src('analytics.mjs'),/cachedQuotaValue/);});

test('public edge snapshots share across isolates and invalidate without sharing private keys',async()=>{
 const old=globalThis.caches,store=new Map();globalThis.caches={default:{async match(req){return store.get(req.url)?.clone()},async put(req,res){store.set(req.url,res.clone())},async delete(req){return store.delete(req.url)}}};
 try{let reads=0;const a={DB:{},CINE_QUOTA_EDGE_CACHE:"production-v1"},b={DB:{},CINE_QUOTA_EDGE_CACHE:"production-v1"};
 const load=async()=>({results:[{id:++reads}]});
 assert.equal((await cachedPublicQuotaValue(a,"pins",60000,load)).results[0].id,1);
 assert.equal((await cachedPublicQuotaValue(b,"pins",60000,load)).results[0].id,1);
 await invalidatePublicQuotaValue(b,"pins");assert.equal((await cachedPublicQuotaValue(a,"pins",60000,load)).results[0].id,2);
 await cachedPublicQuotaValue(a,"admin",60000,load);assert.equal(store.size,1);
 }finally{globalThis.caches=old}
});
test('remaining quota optimizations remain in source',()=>{
 assert.match(src('v2.mjs'),/FROM owned_channel_features f CROSS JOIN channels c/);
 assert.match(src('v2.mjs'),/Number\(c.private_channel\)!==1&&linkUsername/);
 assert.match(src('expiry-notice-outbox.mjs'),/i.sent_at>=datetime\('now','-2 hours'\)/);
 assert.match(src('quota-optimizations.mjs'),/cine_opt_channel_lower_link_v4/);
 assert.match(src('trend-radar.mjs'),/candidatesByKind/);
});

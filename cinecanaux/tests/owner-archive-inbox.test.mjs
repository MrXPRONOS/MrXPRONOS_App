import test from 'node:test';
import assert from 'node:assert/strict';
import {archiveKind,archiveOrigin,planOwnerArchive,handleOwnerArchive} from '../owner-archive-inbox.mjs';
const origin=(username='CineXFilms_vf')=>({type:'channel',chat:{id:-1001234567890,type:'channel',username},message_id:10});
test('approved source only, no protected content or hidden origin',async()=>{
 assert.equal((await archiveOrigin({forward_origin:origin()})).category,'films');
 assert.equal((await archiveOrigin({forward_origin:origin('fichiers_cloud')})).category,'fichiers_cloud');
 for(const username of ['bleachvffr','fastandfuriousvffr','lupin4saisonsvf','random_channel'])
  assert.equal(await archiveOrigin({forward_origin:origin(username)}),null);
 assert.equal(await archiveOrigin({forward_origin:origin(),has_protected_content:true}),null);
 assert.equal(await archiveOrigin({forward_origin:{type:'hidden_user'}}),null);
});
test('photo/video/video document, not PDF',()=>{
 assert.equal(archiveKind({photo:[{}]}),'poster');
 assert.equal(archiveKind({video:{}}),'video');
 assert.equal(archiveKind({document:{mime_type:'video/x-matroska'}}),'video');
 assert.equal(archiveKind({document:{mime_type:'application/pdf'}}),null);
});
const row=(n,kind,chat='-1001234567890',category='films')=>({owner_message:n,source_chat:chat,source_message:n,category,kind});
test('out of order webhooks, duplicate, single poster multiple videos',()=>{
 const result=planOwnerArchive([row(3,'video'),row(1,'poster'),row(2,'video'),row(4,'poster'),row(5,'video'),row(5,'video')]);
 assert.deepEqual(result.groups.map(g=>g.videos.length),[2,1]);assert.equal(result.orphans.length,0);
});
test('never associate a different source',()=>{
 const result=planOwnerArchive([row(1,'video'),row(2,'poster'),row(3,'video','-1002222222222'),row(4,'video')]);
 assert.equal(result.orphans.length,3);assert.equal(result.groups[0].videos.length,0);
});
test('owner command denied for admins and group chats',async()=>{
 const env={DB:{prepare(){return {bind(){return {first:async()=>({role:'admin'})}}}}}};
 const replies=[];const send=async(_e,_m,data)=>{replies.push(data);return {ok:true}};
 assert.equal(await handleOwnerArchive(env,{message:{chat:{type:'private',id:1},from:{id:1},message_id:1,text:'/archivage'}},send),true);
 assert.match(replies[0].text,/réservée/);
 assert.equal(await handleOwnerArchive(env,{message:{chat:{type:'group',id:1},from:{id:1},message_id:1,text:'/archivage'}},async()=>{throw Error('must not send')}),false);
});

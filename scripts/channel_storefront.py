"""Sync only the approved Telegram buyer catalogue. Fail closed on identity changes."""
import asyncio
from collections import Counter
import hashlib
import json
import os
import re
import secrets
import subprocess
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from urllib.parse import unquote

from pypdf import PdfReader
if __package__:
    from .channel_sale_rules import admin, audit, role, match_report, retained, topic
    from .channel_catalogue import code_for,inventory,select,valid,direct_invite
    from .channel_catalogue_pdf import Card,description,safe_title,make_pdf
    from .channel_prices import measure
    from .channel_storefront_posts import HANDLE,TITLE,ABOUT,slots,render,start,guard,eligible,MIN_SUBSCRIBERS
else:
    from channel_sale_rules import admin, audit, role, match_report, retained, topic
    from channel_catalogue import code_for,inventory,select,valid,direct_invite
    from channel_catalogue_pdf import Card,description,safe_title,make_pdf
    from channel_prices import measure
    from channel_storefront_posts import HANDLE,TITLE,ABOUT,slots,render,start,guard,eligible,MIN_SUBSCRIBERS

HERE=Path(__file__).resolve().parent
HANDLES=(HANDLE,)
TAG='MXVITRINE2027'
DOC='registre-vitrine-mrx.json'
NOTE=(TAG+' · Registre privé du catalogue public\n'
      'Conserve ce fichier pour les actualisations quotidiennes. Ne le transfère pas.\nhttps://t.me/'+HANDLE)

def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()

async def registry(client):
    found=[]
    async for msg in client.iter_messages('me',search=TAG,limit=12):
        if (msg.out and not msg.fwd_from and msg.file and msg.file.name==DOC and
                msg.file.size<200000 and (msg.raw_text or '').startswith(TAG+' ·')):
            found.append(msg)
    if len(found)>1:raise ValueError('DuplicateRegistry')
    if not found:return None,None
    state=json.loads(await found[0].download_media(file=bytes))
    if state['handle']!=HANDLE or state['version']!=1:raise ValueError('InvalidRegistry')
    return found[0],state

async def persist(client,msg,state):
    payload=json.dumps(state,ensure_ascii=False,sort_keys=True).encode()
    doc=BytesIO(payload)
    doc.name=DOC
    if msg:
        sent=await client.edit_message('me',msg.id,NOTE,file=doc,parse_mode=None,force_document=True)
    else:
        sent=await client.send_file('me',doc,caption=NOTE,parse_mode=None,force_document=True,silent=True)
    if not sent or await sent.download_media(file=bytes)!=payload:
        raise RuntimeError('RegistryWriteFailed')
    return sent

async def approved_items(client,owned):
    rows,day=await inventory(client)
    selected,_=select(rows,owned,set())
    expected='Catalogue_Telegram_'+day.isoformat()+'.pdf'
    file=None
    async for m in client.iter_messages('me',search='CANAUX TELEGRAM À VENDRE',limit=20):
        if m.out and not m.fwd_from and m.file and m.file.name==expected and m.file.size<5000000:
            file=m
            break
    if not file:raise RuntimeError('CataloguePDFNotFound')
    reader=PdfReader(BytesIO(await file.download_media(file=bytes)))
    links={}
    for page in reader.pages:
        urls=[str(ref.get_object()['/A']['/URI']) for ref in page.get('/Annots',[]) if '/A' in ref.get_object()]
        for i,url in enumerate(urls):
            if not url.startswith('https://t.me/mr_xpronos?text='):continue
            match=re.search(r'\((C-[A-F0-9]{6})\), affiché',unquote(url))
            if match and i>0:links[match.group(1)]=urls[i-1]
    items=[]
    for ch,fields in selected:
        code=fields['code']
        if code not in links:continue
        visit=links[code]
        if ch.username:
            if visit.lower()!=('https://t.me/'+ch.username).lower():raise RuntimeError('PublicLinkMismatch')
        elif not re.fullmatch(r'https://t.me/(?:\+|joinchat/)[A-Za-z0-9_-]+',visit):raise RuntimeError('InviteMismatch')
        items.append(dict(code=code,theme=fields['theme'],id=ch.id,private=not bool(ch.username),
                          title=digest(ch.title),visit=digest(visit)))
    if len(items)!=34 or len(links)!=34 or sum(item['private'] for item in items)!=30:
        raise RuntimeError('UnexpectedInitialInventory')
    return items

def live_identity(row,ch):
    return bool(admin(ch) and (ch.creator or row.get('admin_approved',False)) and
                not retained(ch) and
                row['id']==ch.id and code_for(ch)==row['code'] and digest(ch.title)==row['title']
                and row['private']==(not bool(ch.username)))

async def include_admins(client,api,state,network,rows):
    active={x['id'] for x in state['items']}
    reasons=Counter()
    for ch in network:
        prior=match_report(rows,ch)
        n=prior.get('n') or getattr(ch,'participants_count',None) or 0
        if ch.id==state['target']:continue
        if ch.id in state['never'] or retained(ch):
            reasons[role(ch,n)]+=1
            continue
        if ch.id in active:continue
        cat=topic(ch,prior)
        code=code_for(ch)
        if code in state['hidden']:continue
        if not safe_title(ch.title):
            reasons['no_title']+=1
            continue
        if ch.username:
            if not re.fullmatch('[A-Za-z0-9_]{1,32}',ch.username):
                reasons['invalid_handle']+=1
                continue
            visit='https://t.me/'+ch.username
        else:
            if not ch.creator and not getattr(ch.admin_rights,'invite_users',False):
                reasons['no_invite_right']+=1
                continue
            try:
                visit,_=await direct_invite(client,ch,code,api,allow_admin=True)
            except api.errors.FloodWaitError:raise
            except (api.errors.RPCError,ValueError,RuntimeError):
                reasons['no_invite']+=1
                continue
            await asyncio.sleep(1.4)
        state['items'].append(dict(code=code,theme=cat,id=ch.id,private=not bool(ch.username),
                                  title=digest(ch.title),visit=digest(visit),admin_approved=not bool(ch.creator)))
        active.add(ch.id)
    counts=Counter(item['code'] for item in state['items'])
    if any(x>1 for x in counts.values()):raise RuntimeError('AmbiguousReference')
    print('AUDIT_SKIPPED',dict(reasons),flush=True)

async def current_link(client,api,ch,row):
    if ch.username:
        url='https://t.me/'+ch.username
        return url if digest(url)==row['visit'] else None
    page=await client(api.functions.messages.GetExportedChatInvitesRequest(
        peer=ch,admin_id=api.types.InputUserSelf(),limit=100))
    for invite in page.invites:
        if valid(invite,'Catalogue '+row['code']) and digest(invite.link)==row['visit']:
            return invite.link
    return None

async def readings(client,api,state,owned,now):
    by_id={ch.id:ch for ch in owned}
    records=[]
    failed=below=0
    for item in state['items']:
        ch=by_id.get(item['id'])
        if item['id'] in state.get('never',[]):continue
        if item['code'] in state['hidden'] or not live_identity(item,ch):continue
        try:
            n=getattr(ch,'participants_count',None)
            if not n:
                info=await client(api.functions.channels.GetFullChannelRequest(ch))
                n=info.full_chat.participants_count
            if n is None:
                failed+=1
                continue
            if n<MIN_SUBSCRIBERS:
                below+=1
                continue
            url=await current_link(client,api,ch,item)
            if not url:continue
            msgs=await client.get_messages(ch,limit=60)
            if len(msgs)>=60 and sum(m.date<=now-timedelta(days=1) for m in msgs if getattr(m,'date',None))<20:
                await asyncio.sleep(.7)
                older=await client.get_messages(ch,limit=40,offset_date=now-timedelta(days=1))
                msgs=list(msgs)+list(older)
            r=measure(ch,msgs,n,now)
            if retained(ch):continue
            r['cat']=item['theme']
            records.append((item['code'],url,r))
        except api.errors.FloodWaitError:raise
        except (api.errors.RPCError,ValueError):
            failed+=1
        finally:
            await asyncio.sleep(1.4)
    if failed>max(3,len(state['items'])//4):raise RuntimeError('TooManyFailedReadings')
    print('DAILY_READINGS',len(records),'UNAVAILABLE',failed,'BELOW_MINIMUM',below,flush=True)
    pricing_inputs=[dict(r,cat='Films') if r['cat']=='Autres' else r for _,_,r in records]
    prices=json.loads(subprocess.run(['node',str(HERE/'channel_prices.cjs')],input=json.dumps(pricing_inputs),
                        capture_output=True,text=True,timeout=25,check=True).stdout)
    cards={}
    for (code,url,r),q in zip(records,prices,strict=True):
        if not q['low']:continue
        # Keep the 20% asking premium for low-data listings. No invented views.
        ask=q['ask'] if q['ask'] is not None else ((q['low']*6+4)//5)
        views=round(q['v']) if q['ask'] is not None else None
        name=safe_title(r['title'])
        cards[code]=Card(code,r['cat'],name,description(r['cat'],name),r['n'],views,ask,url)
    return cards

def manage(state,mode,refs):
    if mode not in ('hide','restore'):return
    codes=set(refs.upper().replace(',',' ').split())
    if not codes or not codes.issubset({i['code'] for i in state['items']}):
        raise ValueError('UnknownReference')
    prior=set(state['hidden'])
    state['hidden']=sorted(prior|codes if mode=='hide' else prior-codes)

async def create(client,api,owned):
    if any(ch.title==TITLE or (ch.username or '').lower()==HANDLE.lower() for ch in owned):
        raise RuntimeError('ExistingChannelWithoutRegistry')
    await client(api.functions.channels.GetAdminedPublicChannelsRequest(check_limit=True))
    if not await client(api.functions.channels.CheckUsernameRequest(channel=api.types.InputChannelEmpty(),username=HANDLE)):
        raise RuntimeError('HandleUnavailable')
    res=await client(api.functions.channels.CreateChannelRequest(title=TITLE,about=ABOUT,broadcast=True))
    ch=next(c for c in res.chats if isinstance(c,api.types.Channel) and c.creator and c.broadcast and c.title==TITLE)
    print('STOREFRONT_CREATED',flush=True)
    return ch

def equivalent(message,body,parse):
    text,entities=parse(body)
    def urls(es):
        return [(e.offset,e.length,e.url) for e in es or [] if getattr(e,'url',None)]
    return bool(message and message.raw_text==text and urls(message.entities)==urls(entities))

async def sync(client,api,mode,db=None,owner_id=None,request=None):
    if __package__:
        from .channel_storefront_rich import editor,edit_posts,published_snapshot
    else:
        from channel_storefront_rich import editor,edit_posts,published_snapshot
    now=datetime.now(timezone.utc)
    network=[]
    async for d in client.iter_dialogs():
        if isinstance(d.entity,api.types.Channel) and admin(d.entity):
            network.append(d.entity)
    own=[ch for ch in network if ch.creator]
    msg,state=await registry(client)
    if state is None:
        if mode!='launch':raise RuntimeError('MissingStorefrontRegistry')
        items=await approved_items(client,own)
        state=dict(version=1,handle=HANDLE,items=items,hidden=[],pages={},target=None)
    previous=json.dumps(state,sort_keys=True)
    if mode in ('protect','expand'):
        rows,_=await inventory(client)
        audit(state,network,rows)
    manage(state,mode,os.getenv('CATALOGUE_REFS',''))
    if request and request[1]['action']!='sync':
        manage(state,request[1]['action'],request[1]['code'])
    target=next((ch for ch in own if ch.id==state['target']),None)
    if state['target'] is not None and (not target or target.title!=TITLE or
            (target.username or '').lower() not in ('',HANDLE.lower())):
        raise RuntimeError('TargetIdentityChanged')
    if (not target or not target.username) and mode!='launch':
        raise RuntimeError('LaunchRequired')
    if request and previous!=json.dumps(state,sort_keys=True):
        msg=await persist(client,msg,state)
        previous=json.dumps(state,sort_keys=True)
    if mode=='expand':
        await include_admins(client,api,state,network,rows)
    if mode=='expand' and previous!=json.dumps(state,sort_keys=True):
        msg=await persist(client,msg,state)
        previous=json.dumps(state,sort_keys=True)
    items=state['items']
    keys=[*slots(items),'Pub','Menu']
    auth=await editor(client,api,target,mode=='restyle')
    ids=state['pages']
    if len(set(ids.values()))!=len(ids):
        raise RuntimeError('DuplicatePageID')
    existing={}
    if ids:
        saved=await client.get_messages(target,ids=list(ids.values()))
        existing={k:m for k,m in zip(ids,saved,strict=True) if m and m.id==ids[k]}
        if set(existing)!=set(ids):raise RuntimeError('MissingManagedPost')
    cards=None
    day=now.strftime('%d/%m/%Y')
    if mode=='restyle' and set(keys)==set(existing):
        try:
            cards,day=published_snapshot(state,existing)
            print('RICH_SNAPSHOT_MATCHED',len(cards),flush=True)
        except (ValueError,KeyError,IndexError,AttributeError,TypeError):
            print('RICH_RELOAD_LIVE',flush=True)
    if cards is None:
        cards=await readings(client,api,state,network,now)
    cards=eligible(cards)
    if any(i['code'] in cards and i['id'] in state.get('never',[]) for i in items):
        raise RuntimeError('RetainedListing')
    print('AUDIT_ON_SALE',dict(Counter(c.theme for c in cards.values())),
          'ADDITIONAL_ACCOUNTS',sum(i.get('admin_approved',False) and i['code'] in cards for i in items),
          'LOW_DATA',sum(c.views is None for c in cards.values()),flush=True)
    for ch in network:
        tag=role(ch)
        if tag in ('actufoot','main_handle','live','free','fastdeal','coupons','master') or (tag!='technical' and ch.id in state.get('never',[])):
            print('AUDIT_FINAL',tag,'BLOCKED',ch.id in state.get('never',[]),'LISTED',code_for(ch) in cards)
    if not target and not cards:raise RuntimeError('NoOffers')
    for body in render(items,cards,{k:999999 for k in keys},day).values():guard(body)
    if not target:
        target=await create(client,api,own)
        state['target']=target.id
        msg=await persist(client,msg,state)
    for key in keys:
        if key not in existing:
            if key in ids:raise RuntimeError('MissingManagedPost')
            post=await client.send_message(target,'Actualisation du catalogue…  '+start(key),silent=True,link_preview=False)
            ids[key]=post.id
            existing[key]=post
            await asyncio.sleep(1.2)
    if previous!=json.dumps(state,sort_keys=True):msg=await persist(client,msg,state)
    posts=render(items,cards,ids,day)
    for body in posts.values():guard(body)
    changed=await edit_posts(auth,posts,ids)
    info=await client(api.functions.channels.GetFullChannelRequest(target))
    if getattr(info.full_chat,'pinned_msg_id',None)!=ids['Menu']:
        await client.pin_message(target,ids['Menu'],notify=False)
    if not target.username:
        await client(api.functions.channels.UpdateUsernameRequest(channel=target,username=HANDLE))
        await asyncio.sleep(2)
    entity=await client.get_entity('@'+HANDLE)
    info=await client(api.functions.channels.GetFullChannelRequest(entity))
    if entity.id!=target.id or not entity.creator or not entity.broadcast or info.full_chat.pinned_msg_id!=ids['Menu']:
        raise RuntimeError('PublicChannelVerificationFailed')
    print('AUDIT_NAV', {k:ids[k] for k in slots(items) if k.startswith('A')})
    print('STOREFRONT_VERIFIED',HANDLE,'MENU',ids['Menu'],'MESSAGES',len(posts),'CHANGED',changed,
          'LISTINGS',len(cards),'PRIVATE',sum(i['private'] and i['code'] in cards for i in items),flush=True)

    if db is not None:
        from channel_storefront_manager import finish
        finish(db,state,cards,network,owner_id,request)
    if mode in ('expand','catalogue100') and cards:
        await refresh_pdf(client,list(cards.values()),now)

async def refresh_pdf(client,cards,now):
    day=now.date().isoformat()
    name='Catalogue_Telegram_'+day+'.pdf'
    file=None
    async for m in client.iter_messages('me',search='CANAUX TELEGRAM À VENDRE',limit=20):
        if m.out and not m.fwd_from and m.file and m.file.name==name and (m.raw_text or '').startswith('CANAUX TELEGRAM À VENDRE'):
            file=m
            break
    if not file:
        print('AUDIT_PDF_NO_SAME_DAY_COPY')
        return
    pdf=make_pdf(cards,now.strftime('%d.%m.%Y'))
    data=BytesIO(pdf)
    data.name=name
    sent=await client.edit_message('me',file.id,file.raw_text,file=data,force_document=True,parse_mode=None)
    if not sent or await sent.download_media(file=bytes)!=pdf:raise RuntimeError('PdfNotVerified')
    print('AUDIT_PDF_UPDATED',len(cards))

async def check(client,api):
    own=[]
    async for d in client.iter_dialogs():
        ch=d.entity
        if isinstance(ch,api.types.Channel) and ch.creator:
            own.append(ch)
    print('STOREFRONT_PREFLIGHT',sum(bool(ch.username) for ch in own),'OWNED_PUBLIC',flush=True)
    if any(ch.title==TITLE and ch.username and ch.username.lower() in [n.lower() for n in HANDLES] for ch in own):
        print('STOREFRONT_EXISTS')
        return
    await client(api.functions.channels.GetAdminedPublicChannelsRequest(check_limit=True))
    for name in HANDLES:
        try:
            available=await client(api.functions.channels.CheckUsernameRequest(
                channel=api.types.InputChannelEmpty(),username=name))
            print('STOREFRONT_USERNAME',name,'AVAILABLE' if available else 'UNAVAILABLE')
        except api.errors.FloodWaitError:raise
        except api.errors.RPCError as exc:
            print('STOREFRONT_CHECK',name,type(exc).__name__)
        await asyncio.sleep(1)

async def main():
    from telethon import errors
    from telethon.tl import types, functions
    from types import SimpleNamespace
    api=SimpleNamespace(types=types,functions=functions,errors=errors)
    from telegram_channel_monitor_v2 import DB,env,TelegramClient,StringSession
    mode=os.getenv('CATALOGUE_MODE') or 'sync'
    if os.getenv('GITHUB_EVENT_NAME')=='push':
        mode=(HERE.parent/'.github/telegram-triggers/channel-storefront.txt').read_text().strip().split()[0]
    db=DB()
    owner=secrets.token_hex(20)
    if db.rpc('telegram_monitor_acquire',p_owner=owner,p_minutes=25)!='ok':
        raise RuntimeError('SessionBusy')
    client=None
    failure=None
    cooldown=0
    try:
        client=TelegramClient(StringSession(env('TG_SESSION_STRING')),int(env('TG_API_ID')),env('TG_API_HASH'),
                              request_retries=0,connection_retries=2,flood_sleep_threshold=0,receive_updates=False)
        await client.connect()
        if not await client.is_user_authorized():raise RuntimeError('Unauthorized')
        if mode=='check':await check(client,api)
        elif mode in ('launch','sync','hide','restore','protect','expand','restyle','catalogue100','manager'):
            from channel_storefront_manager import ensure,read,pending
            me=await client.get_me()
            owner_id=read(db,'manager_owner_id')
            if owner_id!=str(me.id):raise RuntimeError('CatalogueOwnerMismatch')
            ensure(db)
            request=pending(db,owner_id) if mode in ('manager','sync') else None
            if mode=='manager' and not request:
                print('CATALOGUE_MANAGER_IDLE',flush=True)
            else:
                await sync(client,api,mode,db,owner_id,request)
        else:raise ValueError('UnknownOperation')
    except api.errors.FloodWaitError as exc:
        cooldown=min(604800,2*(max(60,exc.seconds or 60)+120))
        failure='FloodWaitError'
        raise
    except Exception as exc:
        failure=type(exc).__name__
        raise
    finally:
        try:
            if client:await client.disconnect()
        finally:
            db.rpc('telegram_monitor_release',p_owner=owner,p_cooldown_seconds=cooldown,p_error=failure)

if __name__=='__main__':
    try:asyncio.run(main())
    except Exception as exc:
        print('STOREFRONT_FAILED',type(exc).__name__)
        raise SystemExit(1) from None


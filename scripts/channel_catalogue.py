"""Build a client-only catalogue from the latest private report, in memory."""
import asyncio
from collections import Counter, defaultdict
from datetime import datetime, timezone
import hashlib
from io import BytesIO
import json
import os
import re
import secrets
import subprocess
from pathlib import Path

if __package__:
    from .channel_prices import load_report, clean
    from .channel_catalogue_pdf import Card, description, make_pdf, safe_title, THEMES, SELLER
else:
    from channel_prices import load_report, clean
    from channel_catalogue_pdf import Card, description, make_pdf, safe_title, THEMES, SELLER

HERE=Path(__file__).resolve().parent

def code_for(entity):
    return 'C-'+hashlib.sha256(('catalogue-'+str(entity.id)).encode()).hexdigest()[:6].upper()

async def inventory(client):
    async for msg in client.iter_messages('me',search='ESTIMATION PRIVÉE',limit=30):
        if not msg.out or msg.fwd_from or not msg.file or msg.file.size>4000000:
            continue
        match=re.fullmatch(r'Estimation_canaux_(\d{4}-\d{2}-\d{2})\.html',msg.file.name or '')
        if not match:continue
        day=match.group(1)
        if not (msg.raw_text or '').startswith('ESTIMATION PRIVÉE • '+day+'\n'):continue
        when=datetime.fromisoformat(day).date()
        if not 0<=(datetime.now(timezone.utc).date()-when).days<=7:
            raise RuntimeError('RefreshValuationFirst')
        raw=await msg.download_media(file=bytes)
        return load_report(raw.decode('utf8'),day),when
    raise RuntimeError('NoPrivateReport')

def select(rows,active,exclude):
    payload=json.dumps(rows,ensure_ascii=True)
    result=subprocess.run(['node',str(HERE/'channel_prices.cjs')],input=payload,capture_output=True,
                          text=True,timeout=25,check=True)
    prices=json.loads(result.stdout)
    lookup=defaultdict(list)
    for ch in active:
        if ch.creator and ch.broadcast and not getattr(ch,'left',False):
            key=(('@'+ch.username).lower() if ch.username else '',(ch.title or '')[:100])
            lookup[key].append(ch)
    selected=[]
    reasons=Counter()
    used=set()
    for row,q in zip(rows,prices,strict=True):
        if row['owner'] is not True or row['reserve']:continue
        if not q['ask'] or row['cat'] not in THEMES or row['error']:
            reasons['without_price']+=1
            continue
        matches=lookup[(row['handle'].lower(),row['title'])]
        if len(matches)!=1:
            reasons['unmatched']+=1
            continue
        ch=matches[0]
        code=code_for(ch)
        if code in exclude:
            reasons['excluded']+=1
            continue
        name=safe_title(row['title'])
        if not name or re.search(r'fast\s*deal|master\s*deal|\bvault\b|\bstock\b|\blog[s]?\b|\badmin\b|\btest\b|\bsauvegarde\b',clean(name+' '+row['handle'])):
            reasons['protected']+=1
            continue
        if ch.username and not re.fullmatch('[A-Za-z0-9_]{1,32}',ch.username):
            reasons['bad_handle']+=1
            continue
        if code in used:raise ValueError('AmbiguousReference')
        used.add(code)
        fields=dict(code=code,theme=row['cat'],title=name,description=description(row['cat'],name),
                    subscribers=row['n'],views=round(q['v']),price=q['ask'])
        selected.append((ch,fields))
    return selected,reasons

def valid(invite,label):
    return (getattr(invite,'title',None)==label and
            not any(getattr(invite,key,None) for key in ('revoked','request_needed','expire_date','usage_limit','subscription_pricing')) and
            bool(re.fullmatch(r'https://t\.me/(?:\+|joinchat/)[A-Za-z0-9_-]+',getattr(invite,'link','') or '')))

async def direct_invite(client,ch,code,api):
    if not ch.creator or not ch.broadcast or ch.username:
        raise ValueError('InvalidInviteTarget')
    label='Catalogue '+code
    req=api.functions.messages
    offset={}
    for _ in range(10):
        page=await client(req.GetExportedChatInvitesRequest(peer=ch,admin_id=api.types.InputUserSelf(),limit=100,**offset))
        for invite in page.invites:
            if valid(invite,label):
                return invite.link,False
        if len(page.invites)<100:break
        last=page.invites[-1]
        offset={'offset_date':last.date,'offset_link':last.link}
        await asyncio.sleep(1)
    else:raise RuntimeError('TooManyInvites')
    await asyncio.sleep(1)
    invite=await client(req.ExportChatInviteRequest(peer=ch,request_needed=False,title=label))
    if not valid(invite,label):raise RuntimeError('DirectAccessUnconfirmed')
    return invite.link,True

async def publish(client,api):
    rows,when=await inventory(client)
    dialogs=[]
    async for d in client.iter_dialogs():
        if isinstance(d.entity,api.types.Channel):dialogs.append(d.entity)
    exclude=set(re.findall(r'\S+',os.getenv('CATALOGUE_EXCLUDE','').upper().replace(',',' ')))
    if not all(re.fullmatch(r'C-[0-9A-F]{6}',x) for x in exclude):raise ValueError('InvalidExclusion')
    selected,reasons=select(rows,dialogs,exclude)
    if not selected:raise RuntimeError('NoEligibleChannels')
    date_label=when.strftime('%d.%m.%Y')
    # First check the entire layout without creating a single invitation.
    make_pdf([Card(**fields,visit='https://t.me/sample_'+fields['code'][2:]) for _,fields in selected],date_label)
    cards=[]
    created=private=0
    for ch,fields in selected:
        if ch.username:
            visit='https://t.me/'+ch.username
        else:
            try:
                visit,new=await direct_invite(client,ch,fields['code'],api)
            except api.errors.FloodWaitError:raise
            except (api.errors.RPCError,RuntimeError,ValueError):
                reasons['invite_unavailable']+=1
                continue
            private+=1
            created+=int(new)
            await asyncio.sleep(2)
        cards.append(Card(**fields,visit=visit))
    pdf=make_pdf(cards,date_label)
    doc=BytesIO(pdf)
    doc.name=f'Catalogue_Telegram_{when.isoformat()}.pdf'
    caption=('CANAUX TELEGRAM À VENDRE\n\n'
             'Choisis un canal dans le PDF et appuie sur « Visiter le canal ». '
             'Un canal te plaît ? Appuie sur « Faire une offre » et complète ton montant en FCFA.\n\n'
             'Tous les prix sont négociables, sous réserve de disponibilité. '
             'Promotion après achat sur devis.\n\n@'+SELLER)
    sent=await client.send_file('me',doc,caption=caption,parse_mode=None,force_document=True)
    if not sent or not sent.file or sent.file.name!=doc.name or await sent.download_media(file=bytes)!=pdf:
        raise RuntimeError('SavedCopyNotVerified')
    print('CATALOGUE_PDF_VERIFIED',len(cards),'PUBLIC',len(cards)-private,'PRIVATE',private,'NEW_LINKS',created)
    print('CATEGORY_COUNTS',dict(Counter(a.theme for a in cards)),'SKIPPED',dict(reasons))

async def main():
    from telethon import errors
    from telethon.tl import types, functions
    from types import SimpleNamespace
    api=SimpleNamespace(types=types,functions=functions,errors=errors)
    from telegram_channel_monitor_v2 import DB,env,TelegramClient,StringSession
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
        await publish(client,api)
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
        print('CATALOGUE_FAILED',type(exc).__name__)
        raise SystemExit(1) from None

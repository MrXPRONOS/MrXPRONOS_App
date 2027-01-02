"""Edit the stored catalogue posts in place with native rich message buttons."""
import asyncio
import html
import json
import os
import re
from urllib.parse import unquote
import requests

if __package__:
    from .channel_catalogue_pdf import Card,offer
    from .channel_storefront_posts import HANDLE, TITLE, slots
else:
    from channel_catalogue_pdf import Card,offer
    from channel_storefront_posts import HANDLE, TITLE, slots

BOT='mrxpronos_canal_bot'
TOKEN_KEYS=('MRXPRONOS_CANAL_BOT_TOKEN',)

async def request(token,method,**args):
    for attempt in range(3):
        r=await asyncio.to_thread(requests.post,'https://api.telegram.org/bot'+token+'/'+method,
                                  data={k:(json.dumps(v,ensure_ascii=False) if isinstance(v,dict) else v) for k,v in args.items()},
                                  timeout=(10,45),allow_redirects=False)
        obj=r.json()
        if obj.get('ok'):return obj['result']
        desc=obj.get('description','').lower()
        if method=='editMessageText' and 'message is not modified' in desc:return None
        if r.status_code==429 and attempt<2:
            await asyncio.sleep(max(1,min(90,obj.get('parameters',{}).get('retry_after',3)))+1)
            continue
        # Keep diagnostics free of any message content, URL or secret.
        reason=re.split(r'http|t\.me/|<|[\'"]|\d{5}',desc)[0][:110]
        if not re.fullmatch(r"[a-z0-9 .:,_()/-]*",reason):reason='rejected'
        print('RICH_API_ERROR',method,r.status_code,reason,flush=True)
        raise RuntimeError('TelegramRejectedRequest')

async def editor(client,api,target,grant):
    if not (target.creator and target.broadcast and target.title==TITLE and
            (target.username or '').lower()==HANDLE.lower()):raise RuntimeError('UnexpectedCatalogue')
    peer=int('-100'+str(target.id))
    me=None
    checked=set()
    for key in TOKEN_KEYS:
        token=os.getenv(key,'').strip()
        if not token or token in checked:continue
        checked.add(token)
        try:identity=await request(token,'getMe')
        except (RuntimeError,requests.RequestException):continue
        if identity.get('is_bot') and identity.get('username','').lower()==BOT:
            me=identity
            print('RICH_EDITOR_FOUND',key,flush=True)
            break
    if not me:raise RuntimeError('CatalogueBotNotConfigured')
    bot=await client.get_entity('@'+BOT)
    if bot.id!=me['id'] or not bot.bot:raise RuntimeError('BotIdentityMismatch')
    channels=api.functions.channels
    try:
        member=(await client(channels.GetParticipantRequest(target,bot))).participant
        rights=getattr(member,'admin_rights',None)
    except api.errors.UserNotParticipantError:
        member=rights=None
    if not getattr(rights,'edit_messages',False) or not getattr(rights,'post_messages',False):
        if not grant:raise RuntimeError('EditorPermissionMissing')
        if rights is None:rights=api.types.ChatAdminRights()
        rights.edit_messages=True
        rights.post_messages=True
        await client(channels.EditAdminRequest(channel=target,user_id=bot,admin_rights=rights,
                                                rank=getattr(member,'rank',None) or 'Catalogue'))
        print('RICH_EDITOR_GRANTED',flush=True)
        await asyncio.sleep(3)
    check=await request(token,'getChatMember',chat_id=peer,user_id=me['id'])
    if not check.get('can_edit_messages') or not check.get('can_post_messages'):raise RuntimeError('EditRightUnconfirmed')
    print('RICH_EDITOR_VERIFIED','POST',bool(check.get('can_post_messages')),'EDIT',True,flush=True)
    return token,peer

def published_snapshot(state,existing):
    """Migrate existing text once. Match the price, visit and offer to the registered listing."""
    import hashlib
    data={x['code']:x for x in state['items']}
    cards={}
    summary=existing['Menu'].raw_text or ''
    expected=int(re.search(r'(\d+) cana(?:ux|l) disponible',summary).group(1))
    day=re.search(r'\d\d/\d\d/\d{4}',summary).group()
    for key,(theme,codes) in slots(state['items']).items():
        m=existing[key]
        body=m.raw_text or ''
        visits=[e.url for e in (m.entities or []) if getattr(e,'url',None)]
        lines=body.split('\n')
        ix=0
        for k,s in enumerate(lines):
            match=re.fullmatch(r'(.+?)\s+·\s+(C-[A-F0-9]{6})',s)
            if not match:continue
            name,code=match.groups()
            record=data[code]
            if code not in codes or code in cards or code in state['hidden'] or record['id'] in state.get('never',[]):
                raise ValueError('SnapshotScope')
            url,proposal=visits[ix:ix+2]
            ix+=2
            if hashlib.sha256(url.encode()).hexdigest()!=record['visit']:raise ValueError('ChangedVisit')
            n=int(lines[k+2].split(' abonnés')[0].replace(' ',''))
            views=lines[k+2].split('·')[-1].strip()
            v=int(views.split(' vues')[0].replace(' ','')) if views[0].isdigit() else None
            price=int(lines[k+3].split(' FCFA')[0].replace(' ',''))
            card=Card(code,theme,name,lines[k+1],n,v,price,url)
            if unquote(proposal).strip()!=unquote(offer(card)).strip():raise ValueError('ChangedOffer')
            cards[code]=card
    if not cards or len(cards)!=expected:raise ValueError('SnapshotCount')
    return cards,day

def verify_result(message,peer,mid,body):
    if message.get('message_id')!=mid or message['chat']['id']!=peer or message.get('reply_markup'):
        raise RuntimeError('UnexpectedEditedMessage')
    blocks=message.get('rich_message',{}).get('blocks',[])
    rows=[b for b in blocks if b.get('type')=='buttons']
    urls=[unquote(b.get('url','')).strip() for r in rows for b in r.get('buttons',[])]
    expected=[unquote(html.unescape(s)).strip() for s in re.findall(r' url="([^"]+)"',body)]
    if len(rows)!=body.count('<tg-button-row') or expected!=urls:
        print('RICH_VERIFY_MISMATCH',mid,'ROWS',len(rows),'URLS',len(urls),'EXPECTED',len(expected),flush=True)
        raise RuntimeError('ButtonsNotVerified')
    return len(urls)

async def edit_posts(auth,posts,ids):
    token,peer=auth
    changed=buttons=unchanged=blue=green=0
    for key,body in posts.items():
        mid=ids[key]
        result=await request(token,'editMessageText',chat_id=peer,message_id=mid,
                             rich_message={'html':body})
        if result is not None:
            count=verify_result(result,peer,mid,body)
            for block in result['rich_message']['blocks']:
                for b in block.get('buttons',[]):
                    blue+=b.get('style')=='primary'
                    green+=b.get('style')=='success'
            changed+=1
            buttons+=count
            if changed==1:print('RICH_FIRST_VERIFIED',mid,'BUTTONS',count,flush=True)
        else:unchanged+=1
        await asyncio.sleep(1.45)
    print('RICH_POSTS_VERIFIED',len(posts),'UPDATED',changed,'UNCHANGED',unchanged,'NEW_BUTTONS',buttons,'PRIMARY',blue,'SUCCESS',green,flush=True)
    return changed

"""On-demand private valuation. No data files, raw messages, IDs or links in CI."""
import asyncio
import html
import io
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import unicodedata
from datetime import datetime, timedelta, timezone

HERE = Path(__file__).resolve().parent
PATTERNS = {
    "Crypto": r"crypto|bitcoin|blockchain|ethereum|\bbtc\b|\busdt\b|binance|airdrop|web3|altcoin",
    "Actu foot": r"foot|ballon d.or|mercato|ligue des champions|premier league|liga\b|champions league|uefa|soccer|real madrid|barca|barcelone|psg\b|buteur",
    "Films": r"film|cine|serie|saison|episode|anime|manga|vostfr|drama|hollywood|netflix|videotheque|one piece|bleach|lupin|naruto|jujutsu",
}
def clean(s):
    return ''.join(c for c in unicodedata.normalize('NFKD',s.lower()) if not unicodedata.combining(c))

def classify(ch, texts):
    name = clean((ch.title or '')+' '+(ch.username or ''))
    ids = {str(ch.id),'-100'+str(ch.id)}
    if ch.username:
        ids.update((ch.username.lower(),'@'+ch.username.lower(),'https://t.me/'+ch.username.lower()))
    for key, label in [('FOOTBALL_NEWS_CHAT_ID','Actu foot'),('ACTU_CRYPTO_CHAT_ID','Crypto')]:
        if os.environ.get(key,'').strip().lower() in ids:
            return label, False
    hits = [cat for cat,regex in PATTERNS.items() if re.search(regex,name)]
    if len(hits)==1:
        return hits[0],False
    scores = {cat:sum(bool(re.search(regex,clean(t[:600]))) for t in texts) for cat,regex in PATTERNS.items()}
    best = max(scores,key=scores.get)
    if scores[best]>=max(3,len(texts)*.55) and list(scores.values()).count(scores[best])==1:
        return best,True
    return 'À classer',True

def measure(ch, messages, count, now, error=False):
    seen=set()
    views=[]
    texts=[]
    age=None
    for m in messages:
        if getattr(m,'action',None) or not getattr(m,'date',None):
            continue
        days=(now-m.date).total_seconds()/86400
        if days<0 or days>30:
            continue
        key = getattr(m,'grouped_id',None) or ('post',m.id)
        if key in seen:
            continue
        seen.add(key)
        age=min(age,days) if age is not None else days
        if days<1:
            continue
        texts.append(getattr(m,'message','') or '')
        if isinstance(m.views,int) and m.views>=0:
            views.append(m.views)
        if len(views)>=20:
            break
    cat,review=classify(ch,texts)
    title=(ch.title or 'Sans nom')[:100]
    handle=('@'+ch.username) if ch.username else ''
    reserve=bool(re.search(r'fast\s*deal|master\s*deal|test\b|essai\b|archive|sauvegarde|secours|backup|stock prive|videotheque|coffre',clean(title+' '+handle)))
    return dict(title=title,handle=handle,n=count,cat=cat,age=None if age is None else round(age,3),
                views=views,review=review,owner=bool(ch.creator),reserve=reserve,error=error,confirmed=False)

def money(v):
    return '—' if v is None else format(v,',').replace(',',' ')

def report(rows,day):
    payload=json.dumps(rows,ensure_ascii=True)
    process=subprocess.run(['node',str(HERE/'channel_prices.cjs')],input=payload,capture_output=True,text=True,timeout=25,check=True)
    estimates=json.loads(process.stdout)
    pairs=sorted(zip(rows,estimates), key=lambda pair: (not pair[0]['owner'],pair[0]['reserve'],-(pair[1]['target'] or 0)))
    priced=[(r,q) for r,q in pairs if q['target'] is not None and r['owner'] and not r['reserve']]
    fallback=[]
    scenarios=[]
    for r,q in pairs:
        cells=[r['title'],r['cat'],money(r['n']),money(q['v']),money(q['ask']),money(q['target']),money(q['low']),', '.join(q['flags'])]
        fallback.append('<tr>'+''.join('<td>'+html.escape(str(v))+'</td>' for v in cells)+'</tr>')
        if r['owner']:
            model=q['comparison']
            basis='Abonnés manquants' if not model else 'Vues observées' if model['measured'] else 'Simulation à 10 %'
            values=[r['title']+(' · Réserve' if r['reserve'] else ''),basis,*[money(v) for v in (model['targets'] if model else [None]*3)]]
            scenarios.append('<tr>'+''.join('<td>'+html.escape(v)+'</td>' for v in values)+'</tr>')
    page=(HERE/'channel_prices.html').read_text(encoding='utf-8')
    page=page.replace('%%DATE%%',day).replace('/*MODEL*/',(HERE/'channel_prices.cjs').read_text(encoding='utf-8'))
    page=page.replace('/*DATA*/[]',payload.replace('<',r'\u003c').replace('>',r'\u003e').replace('&',r'\u0026'))
    page=page.replace('<!--STATIC-->',''.join(fallback))
    page=page.replace('<!--SCENARIOS-->',''.join(scenarios))
    caption=[f'ESTIMATION PRIVÉE • {day}',f'{len(rows)} canaux examinés · {len(priced)} estimations hors réserve avec propriété détectée.',
             'Minimums pour 1 000 abonnés · Films 5 000 F · Actu foot et crypto 7 000 F.',
             'Les simulations à 10 % restent hypothétiques.',
             'FCFA · Annonce / Cible / Plancher']
    for r,q in priced[:5]:
        caption.append(f"{r['title'][:36]} · {money(q['ask'])} / {money(q['target'])} / {money(q['low'])}")
    caption.append('Prix indicatifs. Ouvre le fichier dans ton navigateur pour vérifier les thèmes, les droits et les conditions de transfert. Garde le plancher confidentiel.')
    return page,'\n'.join(caption),len(priced)

def load_report(content, day):
    if '<title>Valeur des canaux • '+day+'</title>' not in content:
        raise ValueError('UnexpectedDocument')
    match=re.search(r'^const rows=(\[.*?\]);$',content,flags=re.M)
    if not match:
        raise ValueError('NoInventory')
    data=json.loads(match.group(1))
    required={'title','handle','n','cat','age','views','review','owner','reserve','error','confirmed'}
    if not isinstance(data,list) or not data or not all(isinstance(r,dict) and set(r)==required for r in data):
        raise ValueError('UnexpectedInventory')
    return data

async def refresh_document(client, day):
    name=f'Estimation_canaux_{day}.html'
    matches=[]
    async for msg in client.iter_messages('me',search='ESTIMATION PRIVÉE',limit=10):
        if (msg.out and not msg.fwd_from and msg.file and msg.file.name==name and msg.file.size<4000000
            and (msg.raw_text or '').startswith(f'ESTIMATION PRIVÉE • {day}\n')):
            matches.append(msg)
    if len(matches)!=1:
        raise RuntimeError('ReportNotUnique')
    msg=matches[0]
    original=await msg.download_media(file=bytes)
    content=original.decode('utf-8')
    rows=load_report(content,day)
    page,caption,total=report(rows,day)
    if content==page and msg.raw_text==caption:
        print('PRIVATE_PRICES_ALREADY_CURRENT',total)
        return
    # Verify the existing caption against the original document, as the new prices differ.
    lines=msg.raw_text.split('\n')
    expected=caption.split('\n')
    if (lines[:2]!=expected[:2] or lines[-1]!=expected[-1] or
        lines[2:4]!=['Comparatif films, foot et crypto inclus. Les simulations à 10 % restent hypothétiques.',
                     'FCFA · Annonce / Cible / Plancher'] or len(lines)!=5+min(total,5)):
        raise RuntimeError('ReportAlreadyChanged')
    table=content.split('<tbody id="list">',1)[1].split('</tbody>',1)[0]
    original_lines=[]
    indexed=sorted(rows,key=lambda r:(not r['owner'],r['reserve']))
    # Original table is sorted by owner, reserve and then target.
    for r,tr in zip(indexed,re.findall(r'<tr>(.*?)</tr>',table,re.S)):
        if not r['owner'] or r['reserve']:
            break
        cells=[html.unescape(x) for x in re.findall(r'<td>(.*?)</td>',tr,re.S)]
        if cells[5]!='—':
            original_lines.append(cells[0][:36]+' · '+' / '.join(cells[4:7]))
    if lines[4:-1]!=original_lines[:5] or len(original_lines)!=total:
        raise RuntimeError('ReportCaptionMismatch')
    doc=io.BytesIO(page.encode('utf-8'))
    doc.name=name
    edited=await client.edit_message('me',msg.id,caption,file=doc,parse_mode=None,force_document=True)
    if not edited or edited.id!=msg.id or edited.file.size!=len(page.encode('utf-8')):
        raise RuntimeError('EditUnconfirmed')
    if (await edited.download_media(file=bytes))!=page.encode('utf-8') or edited.raw_text!=caption:
        raise RuntimeError('ReportVerificationFailed')
    audit_counts(rows)
    print('PRIVATE_PRICES_UPDATED_AND_VERIFIED',total)

def audit_counts(rows):
    owned=[r for r in rows if r['owner']]
    model=[r for r in owned if r['n'] and r['n']>0]
    observed=[r for r in model if sum(v>0 for v in r['views'])*2>=len(r['views']) and r['views']]
    print('COMPARISONS',len(model),'MEASURED',len(observed),'SIMULATED',len(model)-len(observed),
          'MISSING_COUNT',len(owned)-len(model),'RESERVED',sum(r['reserve'] for r in owned),
          'OWNER_UNCLASSIFIED',sum(r['cat'] not in PATTERNS for r in owned))

async def main():
    from telegram_channel_monitor_v2 import DB,env,TelegramClient,StringSession,Channel,GetFullChannelRequest,errors
    db=DB()
    owner=secrets.token_hex(20)
    if db.rpc('telegram_monitor_acquire',p_owner=owner,p_minutes=25)!='ok':
        raise RuntimeError('SessionBusy')
    cooldown=0
    failure=None
    client=None
    try:
        client=TelegramClient(StringSession(env('TG_SESSION_STRING')),int(env('TG_API_ID')),env('TG_API_HASH'),
                              request_retries=0,connection_retries=2,flood_sleep_threshold=0,receive_updates=False)
        await client.connect()
        if not await client.is_user_authorized():
            raise RuntimeError('Unauthorized')
        if os.getenv('GITHUB_EVENT_NAME')=='push':
            trigger=(HERE.parent/'.github/telegram-triggers/channel-prices.txt').read_text().strip()
            if re.fullmatch(r'(?:render-saved|reprice-saved) \d{4}-\d{2}-\d{2}',trigger):
                await refresh_document(client,trigger.split()[1])
                return
        channels={}
        async for dialog in client.iter_dialogs():
            ch=dialog.entity
            if isinstance(ch,Channel) and ch.broadcast and (ch.creator or ch.admin_rights is not None):
                channels[ch.id]=ch
        if not channels:
            raise RuntimeError('NoChannels')
        now=datetime.now(timezone.utc)
        rows=[]
        for ch in sorted(channels.values(),key=lambda c:not c.creator):
            count=getattr(ch,'participants_count',None)
            if not count:
                try:
                    full=await client(GetFullChannelRequest(ch))
                    count=getattr(full.full_chat,'participants_count',None) or count
                except errors.FloodWaitError:
                    raise
                except (errors.RPCError,ValueError):
                    pass
                await asyncio.sleep(1)
            try:
                msgs=await client.get_messages(ch,limit=60)
                if len(msgs)>=60 and sum(m.date<=now-timedelta(days=1) for m in msgs if getattr(m,'date',None))<20:
                    await asyncio.sleep(1)
                    older=await client.get_messages(ch,limit=40,offset_date=now-timedelta(days=1))
                    msgs=list(msgs)+list(older)
                rows.append(measure(ch,msgs,count,now))
            except errors.FloodWaitError:
                raise
            except (errors.RPCError,ValueError):
                rows.append(measure(ch,[],count,now,True))
            await asyncio.sleep(2)
        if not any(r['views'] for r in rows):
            raise RuntimeError('NoReadings')
        day=now.date().isoformat()
        page,caption,total=report(rows,day)
        doc=io.BytesIO(page.encode('utf-8'))
        doc.name=f'Estimation_canaux_{day}.html'
        await client.send_file('me',doc,caption=caption,parse_mode=None,force_document=True)
        audit_counts(rows)
        print('PRIVATE_REPORT_SENT',len(rows),'OWNER',sum(r['owner'] for r in rows),'PRICED_OWNER_NONRESERVED',total,
              'UNCLASSIFIED',sum(r['cat'] not in PATTERNS for r in rows),'READ_ERRORS',sum(r['error'] for r in rows),flush=True)
        for cat in PATTERNS:
            print(cat,sum(r['cat']==cat for r in rows))
    except errors.FloodWaitError as exc:
        cooldown=min(604800,2*(max(60,exc.seconds or 60)+120))
        failure='FloodWaitError'
        raise
    except Exception as exc:
        failure=type(exc).__name__
        raise
    finally:
        try:
            if client:
                await client.disconnect()
        finally:
            db.rpc('telegram_monitor_release',p_owner=owner,p_cooldown_seconds=cooldown,p_error=failure)

if __name__=='__main__':
    try:
        asyncio.run(main())
    except Exception as exc:
        print('REPORT_FAILED',type(exc).__name__)
        raise SystemExit(1) from None

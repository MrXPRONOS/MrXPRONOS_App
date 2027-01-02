"""Stable catalogue exclusions. Telegram member counts are for first identification only."""
import os
import re
import unicodedata
from collections import Counter

def normal(s):
    return re.sub('[^a-z0-9]','',unicodedata.normalize('NFKD',s or '').lower())
def identity(ch):
    return normal(ch.title)+' '+normal(ch.username)
def admin(ch):
    return bool(ch and ch.broadcast and (ch.creator or getattr(ch,'admin_rights',None) is not None)
                and not getattr(ch,'left',False))
def role(ch,n=0):
    key=identity(ch)
    if 'canauxmrxpronos' in key:return 'store'
    if 'fastdeal' in key:return 'fastdeal'
    if 'coupon' in key and ('live' in key or 'direct' in key):return 'live'
    if 'coupon' in key and ('gratu' in key or 'free' in key):return 'free'
    if 'coupon' in key and 'prono' in key:return 'coupons'
    if normal(ch.username)=='mrxpronosfr':return 'main_handle'
    if 9000<=(n or 0)<10000:return 'main_size'
    if 'masterdeal' in key:return 'master'
    if re.search('test|essai|archive|sauvegarde|secours|backup|stock|videotheque|coffre|vault|interne|staging|brouillon|journaltechnique|validation|reservoir|stockage|logs|debug',key):return 'technical'
    if 'actufoot' in key or os.getenv('FOOTBALL_NEWS_CHAT_ID','').lower() in {str(ch.id),'-100'+str(ch.id),'@'+(ch.username or '').lower()}:return 'actufoot'
    return 'other'

def match_report(rows,ch):
    hits=[r for r in rows if r['handle'].lower()==('@'+ch.username if ch.username else '').lower() and r['title']==ch.title[:100]]
    return hits[0] if len(hits)==1 else {}

def audit(state,channels,rows):
    ids={x['id'] for x in state['items']}
    blocks=set(state.get('never',[]))
    reasons=Counter()
    segments=Counter()
    for ch in channels:
        r=match_report(rows,ch)
        n=r.get('n') or getattr(ch,'participants_count',None) or 0
        tag=role(ch,n)
        kind=r.get('cat','absent')
        if tag not in ('other','store','technical'):
            print('AUDIT_MATCH',tag,'CATEGORY',kind,'LISTED',ch.id in ids,
                  'MAIN_HANDLE',normal(ch.username)=='mrxpronosfr','SIZE_9K',9000<=n<10000,
                  'PUBLIC',bool(ch.username),'CREATOR',bool(ch.creator))
        if tag in ('main_size','main_handle','fastdeal','live','free','coupons'):
            blocks.add(ch.id)
        reasons[tag]+=1
        if tag in ('other','actufoot','master'):
            segments[(kind,'owner' if ch.creator else 'admin','public' if ch.username else 'private')]+=1
    print('AUDIT_SCOPE',dict(reasons),'BLOCKED_LISTED',len(ids&blocks))
    print('AUDIT_SEGMENTS',dict(segments),flush=True)
    state['never']=sorted(blocks)

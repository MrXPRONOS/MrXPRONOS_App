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
def configured(ch,keys):
    ids={str(ch.id),'-100'+str(ch.id)}
    if ch.username:
        name=ch.username.lower()
        ids.update([name,'@'+name,'https://t.me/'+name])
    return any(os.getenv(k,'').strip().rstrip('/').lower() in ids for k in keys)

def role(ch,n=0):
    key=identity(ch)
    if 'canauxmrxpronos' in key or 'canauxtelegramavendremrxpronos' in key:return 'store'
    if 'fastdeal' in key or 'fastdealsexchange' in key:return 'fastdeal'
    if 'coupon' in key and ('live' in key or 'direct' in key):return 'live'
    if 'coupon' in key and ('gratu' in key or 'free' in key):return 'free'
    if 'prono' in key and ('coupon' in key or 'live' in key or 'gratuit' in key):return 'coupons'
    if normal(ch.username)=='mrxpronosfr':return 'main_handle'
    if 9000<=(n or 0)<10000 and not re.search('crypto|foot',key):return 'main_size'
    if configured(ch,['CINEX_UNIFIED_PRIVATE_CHANNEL', 'DESIR_PRIVATE_CHANNEL', 'TG_PRIVATE_CHANNEL', 'SERIES_PRIVATE_CHANNEL', 'COMEDIE_PRIVATE_CHANNEL', 'ANIME_PRIVATE_CHANNEL', 'ACTION_PRIVATE_CHANNEL']):return 'technical'
    if re.search('test|essai|archive|sauvegarde|secours|backup|stock|videotheque|coffre|vault|interne|internal|staging|brouillon|technique|validation|reservoir|transit|logs|debug|mediatheque|vault|privatefiles|stockage|canaldeservice|depotprive|sandbox|maintenance|predictmrxp|administration|stockage|storage|sourcedefichiers|savedmessages|fichiersprives|moderation|livraisonprivee|salledattente|canaltampon|canalpriveadmin',key):return 'technical'
    if 'masterdeal' in key:return 'master'
    if 'actufoot' in key or configured(ch,['FOOTBALL_NEWS_CHAT_ID']):return 'actufoot'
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
        if tag in ('main_size','main_handle','fastdeal','live','free','coupons','technical'):
            blocks.add(ch.id)
        reasons[tag]+=1
        if tag in ('other','actufoot','master'):
            segments[(kind,'owner' if ch.creator else 'admin','public' if ch.username else 'private')]+=1
    print('AUDIT_SCOPE',dict(reasons),'BLOCKED_LISTED',len(ids&blocks))
    print('AUDIT_SEGMENTS',dict(segments),flush=True)
    state['never']=sorted(blocks)

def retained(ch):
    return role(ch) in {'main_handle','fastdeal','live','free','coupons','technical','store'}

def topic(ch,prior):
    if role(ch)=='actufoot':return 'Actu foot'
    if prior.get('cat') in ('Films','Crypto','Actu foot'):return prior['cat']
    key=identity(ch)
    if re.search('foot|prono|parissportif|sport|coupe|goal|champions|score|mercato|ballon|ligue1|fifa|laliga',key):return 'Actu foot'
    if re.search('crypto|bitcoin|btc|usdt|ethere|airdrop|blockchain|binance|web3|masterdealexchange',key):return 'Crypto'
    if re.search('cine|film|saison|episode|serie|vostfr|manga|anime|netflix|comedi|drama|naruto|bleach|mov[iy]e|hollywood',key):return 'Films'
    return 'Autres'

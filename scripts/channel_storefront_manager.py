"""Private, single-request inbox shared with the owner bot. No invite URLs stored."""
import json
import re
import secrets
from datetime import datetime, timezone

TABLE='cinex_publish_settings'
SNAPSHOT='catalogue_manager_snapshot_v1'
INBOX='catalogue_manager_request_v1'
EMPTY='{"status":"idle"}'

def read(db,key):
    rows=db.read(TABLE,key='eq.'+key,select='value',limit=1)
    return rows[0]['value'] if rows else None

def ensure(db):
    db.call('POST',TABLE,params={'on_conflict':'key'},
            headers={'Prefer':'resolution=ignore-duplicates,return=minimal'},
            json=[{'key':INBOX,'value':EMPTY}])

def pending(db,owner):
    raw=read(db,INBOX)
    if raw is None:return None
    row=json.loads(raw)
    if row.get('status')!='pending':return None
    if (str(row.get('owner'))!=str(owner) or row.get('action') not in ('hide','restore','sync')
        or not re.fullmatch('[a-f0-9]{32}',row.get('id',''))
        or (row['action']!='sync' and not re.fullmatch(r'C-[A-F0-9]{6}',row.get('code','')))):
        raise RuntimeError('InvalidCatalogueRequest')
    return raw,row

def snapshot(state,cards,network,old,owner):
    by_id={c.id:c for c in network}
    prior={x['code']:x for x in old.get('items',[])}
    result=[]
    for item in state['items']:
        code=item['code']
        if item['id'] in state.get('never',[]):continue
        card=cards.get(code)
        ch=by_id.get(item['id'])
        name=card.title if card else getattr(ch,'title',None) or prior.get(code,{}).get('title') or code
        result.append(dict(code=code,title=str(name)[:120],theme=item['theme'],
            status='hidden' if code in state['hidden'] else 'available' if card else 'unavailable',
            subscribers=card.subscribers if card else None,price=card.price if card else None))
    return dict(owner=str(owner),version=secrets.token_hex(6),updated=datetime.now(timezone.utc).isoformat(),items=result)

def finish(db,state,cards,network,owner,request):
    old=json.loads(read(db,SNAPSHOT) or '{}')
    if old.get('owner')!=str(owner):old={}
    value=snapshot(state,cards,network,old,owner)
    db.put(TABLE,[{'key':SNAPSHOT,'value':json.dumps(value,ensure_ascii=False,separators=(',',':'))}],'key')
    if request:
        raw,row=request
        done=dict(row,status='done',available=sum(x['status']=='available' for x in value['items']))
        result=db.call('PATCH',TABLE,params={'key':'eq.'+INBOX,'value':'eq.'+raw},
                       headers={'Prefer':'return=representation'},json={'value':json.dumps(done,separators=(',',':'))})
        if len(result or [])!=1:raise RuntimeError('CatalogueRequestChanged')
    print('CATALOGUE_MANAGER_VERIFIED',len(value['items']),'REQUEST',bool(request),flush=True)

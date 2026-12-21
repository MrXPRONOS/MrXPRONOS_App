"""Verify only the unresolved Yas public post against Telegram. No send or update."""
import asyncio
import logging
import re
import os
from datetime import datetime,timezone

from telethon import TelegramClient, utils
from telethon.sessions import StringSession
from telethon.tl.types import Channel
from relay_release import tg, STAGE, BUTTON
from relay_caption import CAPTION, ENTITIES
from relay_now_20261221 import (PREFIX, BLUE, MARKUP, ident, require, check, validate, GUIDE,
                                 scope, query, timestamp)
logging.disable(logging.CRITICAL)


def same(m, ref):
    if not m or m.raw_text!=CAPTION or not m.photo or not ref.photo or m.photo.id!=ref.photo.id:
        return False
    rows=getattr(m.reply_markup,"rows",[])
    if len(rows)!=1 or len(rows[0].buttons)!=1: return False
    b=rows[0].buttons[0]
    url=getattr(b,"url",None) or getattr(getattr(b,"type",None),"url",None)
    blue=bool(getattr(getattr(b,"style",None),"bg_primary",False))
    shape=lambda msg:sorted((type(e).__name__,e.offset,e.length) for e in (msg.entities or []))
    return b.text==BUTTON and url==GUIDE and blue and shape(m)==shape(ref) and len(shape(ref))>=len(ENTITIES)


async def observe(chat,name,start,stop):
    # Same read-only verifier as the project's publication receipts, limited to these public posts.
    client=TelegramClient(StringSession(os.environ["TG_SESSION_STRING"]),int(os.environ["TG_API_ID"]),
         os.environ["TG_API_HASH"],request_retries=1,connection_retries=1,flood_sleep_threshold=0,
         receive_updates=False)
    try:
        await client.connect()
        require(await client.is_user_authorized(),"VERIFIER_UNAVAILABLE")
        channel=await client.get_entity("@"+name)
        require(isinstance(channel,Channel) and channel.broadcast and str(utils.get_peer_id(channel))==chat,"CHANNEL_CHANGED")
        ref=await client.get_messages("@predict_mrxp",ids=1824)
        require(ref and ref.chat_id==STAGE and ref.raw_text==CAPTION and ref.photo,"REFERENCE_CHANGED")
        print("YAS_REFERENCE_VERIFIED",same(ref,ref),flush=True)
        before=False
        near=[]
        async for m in client.iter_messages(channel,limit=100,offset_date=datetime.fromtimestamp(stop+1,timezone.utc)):
            if m.date.timestamp()<start:
                before=True
                break
            require(str(m.chat_id)==chat,"HISTORY")
            if m.raw_text==CAPTION or (m.photo and m.photo.id==ref.photo.id):
                near.append(m)
        ok=[m for m in near if same(m,ref)]
        print("YAS_HISTORY matching_photo_or_caption",len(near),"fully_verified",len(ok),
              "covered_start",before,"exact_reference",bool(same(ref,ref)),flush=True)
        if len(near)==1 and len(ok)==1:
            print("YAS_ONE_PUBLIC_COPY_VERIFIED blue photo text entities link")
        elif not near and before:
            print("YAS_ABSENT_FROM_CHANNEL_HISTORY")
        else:
            print("YAS_HISTORY_NEEDS_CHECK")
    finally:
        await client.disconnect()


def run():
    scope()
    src,_,_=check()
    snap,meta,item,button,_=validate(src)
    cid=meta["id"]
    ids=list(map(str,snap[PREFIX+cid]["config"]["targets"]))
    require(len(ids)==67 and button==BLUE,"DRIFT")
    jid=ident(cid)
    job=query("jobs",{"id":"eq."+jid,"owner_id":"eq."+str(meta["owner_id"]),
        "select":"id,stats,items,state,updated_at"})[0]
    require(job["state"]=="review" and job["stats"]["campaign_id"]==cid and job["items"]==[item],"WRONG_JOB")
    all_sent=set()
    for record,count in [(jid,63),(ident(cid+":untouched-tail"),3)]:
        rows=query("receipts",{"job_id":"eq."+record,"item_key":"eq.item:"+str(item["id"]),
               "select":"chat_id,stage,message_id,proof","limit":101})
        confirmed={str(r["chat_id"]) for r in rows if r["stage"]=="confirmed" and r.get("message_id",0)>0
                and r["proof"].get("unique")==item["unique"] and r["proof"].get("urls")==[GUIDE]
                and (r["proof"].get("public_copy") or {}).get("buttons")==MARKUP["inline_keyboard"]}
        require(len(confirmed)==count and not all_sent.intersection(confirmed),"COUNT")
        all_sent.update(confirmed)
        if record==jid:
            require(len(rows)==64 and [str(r["chat_id"]) for r in rows if r["stage"]=="reserved"]==[ids[63]],"RESERVATION")
    require(set(ids)-all_sent=={ids[63]},"RECIPIENTS")
    print("YAS_CONFIRMED_RECEIPTS",len(all_sent),flush=True)
    ch=tg("getChat",{"chat_id":ids[63]})
    require(ch["type"]=="channel" and str(ch["id"])==ids[63] and re.fullmatch(r"[A-Za-z0-9_]+",ch["username"]),"TARGET")
    asyncio.run(observe(ids[63],ch["username"],timestamp(job["stats"]["campaign_slot"])-60,timestamp(job["updated_at"])+120))


if __name__=="__main__":
    try:
        run()
    except Exception as exc:
        raise SystemExit("YAS_STOP "+type(exc).__name__) from None

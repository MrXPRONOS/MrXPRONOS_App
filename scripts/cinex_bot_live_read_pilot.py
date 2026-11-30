"""Read-only pilot: exact Telegram messages through the principal BOT identity.

No personal account session, no message send/edit/delete, no history scan,
no logged channel IDs, message contents, invite links, or session material.
A failure leaves the existing deletion hold unchanged.
"""
import asyncio
import hashlib
import json
import os
import re
from urllib.parse import urlencode
from urllib.request import Request, urlopen

STAGE = "initialisation"
BOT_ID = 8586885516
BOT_NAME = "mrxpronos_canal_bot"
STOCK_HASH = "57b1f0a97d7db124ab9f72f470f7d63b92960e06b876397795e5780f5c5cc2b8"
D1 = "https://api.cloudflare.com/client/v4/accounts/9c86118191b804d91b5f5b2c89114999/d1/database/fa8b5009-bc1a-4a6e-b143-7a487c7297a5/query"

def read_json(url, headers=None, payload=None):
    req = Request(url, data=None if payload is None else json.dumps(payload).encode(),
                  headers={"Content-Type": "application/json", **(headers or {})})
    try:
        with urlopen(req, timeout=20) as r:
            return json.load(r)
    except Exception:
        raise RuntimeError("authenticated read unavailable") from None

def bot_token():
    for key in ("TELEGRAM_BOT_TOKEN", "FOOTBALL_NEWS_BOT_TOKEN", "MRXPRONOS_CANAL_BOT_TOKEN"):
        token = os.getenv(key, "").strip()
        if not token:
            continue
        try:
            me = read_json("https://api.telegram.org/bot" + token + "/getMe", payload={}).get("result", {})
        except RuntimeError:
            continue
        if me.get("id") == BOT_ID and me.get("username", "").lower() == BOT_NAME and me.get("is_bot") is True:
            return token
    raise RuntimeError("exact principal bot unavailable")

def db(table, **params):
    url, key = os.getenv("SUPABASE_URL","").rstrip("/"), os.getenv("SUPABASE_SERVICE_ROLE_KEY","")
    if not url or not key:
        raise RuntimeError("secure inventory unavailable")
    out = read_json(url + "/rest/v1/" + table + "?" + urlencode(params),
                    {"apikey": key, "Authorization": "Bearer " + key})
    if not isinstance(out, list):
        raise RuntimeError("inventory malformed")
    return out

def d1(sql, params=()):
    key = os.getenv("CLOUDFLARE_API_TOKEN") or os.getenv("CF_API_TOKEN")
    if not key:
        raise RuntimeError("CineRadar registry unavailable")
    p = read_json(D1, {"Authorization": "Bearer "+key}, {"sql":sql,"params":list(params)})
    if not p.get("success") or not p.get("result") or not p["result"][0].get("success"):
        raise RuntimeError("CineRadar registry refused")
    return p["result"][0].get("results",[])

def channel_id(marked):
    s = str(marked)
    if not re.fullmatch(r"-100[0-9]{7,13}",s):
        raise ValueError("not a verified channel ID")
    return int(s[4:])

def urls_from_markup(markup):
    return sorted({str(b.url) for row in getattr(markup,"rows",[]) or []
                   for b in getattr(row,"buttons",[]) or []
                   if isinstance(getattr(b,"url",None),str)})

def exact_message(response, marked, mid):
    messages = getattr(response,"messages",None) or []
    candidates=[m for m in messages if getattr(m,"id",None)==int(mid)
                and getattr(getattr(m,"peer_id",None),"channel_id",None)==channel_id(marked)
                and getattr(m,"media",None) is not None]
    if len(candidates)!=1:
        raise RuntimeError("exact message unavailable")
    return candidates[0]

async def read_exact(client, marked, mid):
    from telethon import functions, types
    peer=types.InputChannel(channel_id(marked),0)
    try:
        result=await client(functions.channels.GetMessagesRequest(channel=peer,id=[types.InputMessageID(int(mid))]))
    except ValueError:
        # Some client versions require a peer entity instead of a zero hash.
        resolved=await client(functions.channels.GetChannelsRequest(id=[peer]))
        matches=[c for c in resolved.chats if getattr(c,"id",None)==channel_id(marked) and getattr(c,"access_hash",None) is not None]
        if len(matches)!=1:
            raise RuntimeError("exact bot peer unresolved") from None
        result=await client(functions.channels.GetMessagesRequest(channel=types.InputChannel(channel_id(marked),matches[0].access_hash),id=[types.InputMessageID(int(mid))]))
    return exact_message(result,marked,mid)

async def pilot():
    global STAGE
    from telethon import TelegramClient
    from telethon.sessions import MemorySession
    STAGE="bot_http_identity"
    token=bot_token()
    STAGE="api_credentials"
    raw_id=os.environ.get("TG_API_ID","").strip()
    api_hash=os.environ.get("TG_API_HASH","").strip()
    if not raw_id.isdecimal() or not re.fullmatch(r"[a-fA-F0-9]{32}",api_hash):
        raise RuntimeError("MTProto application credentials missing or invalid")
    api_id=int(raw_id)
    STAGE="mtproto_client"
    # No StringSession, phone login or personal-account fallback.
    client=TelegramClient(MemorySession(),api_id,api_hash,connection_retries=0,
                          request_retries=0,flood_sleep_threshold=0,timeout=12,
                          receive_updates=False)
    counts={"poster_samples":0,"poster_exact":0,"poster_markup_observed":0,
            "stock_samples":0,"stock_exact_video":0}
    try:
        STAGE="mtproto_bot_auth"
        await client.start(bot_token=token)
        STAGE="mtproto_bot_identity"
        me=await client.get_me()
        if not me or me.id!=BOT_ID or not me.bot or (me.username or "").lower()!=BOT_NAME:
            raise RuntimeError("MTProto bot identity mismatch")
        STAGE="secure_inventory"
        sources={str(r["chat_id"]) for r in db("cinex_archive_sources",select="chat_id")}
        snapshots=db("cinex_archive_keyboard_snapshots",select="chat_id,message_id",order="observed_at.desc",limit=4)
        for s in snapshots:
            if str(s["chat_id"]) not in sources: continue
            counts["poster_samples"]+=1
            STAGE="read_exact_poster"
            m=await read_exact(client,s["chat_id"],s["message_id"])
            if getattr(getattr(m,"media",None),"photo",None) is None:
                raise RuntimeError("exact source message is not a photo")
            counts["poster_exact"]+=1
            # Inspect URLs in memory without exposing them or the caption.
            urls_from_markup(getattr(m,"reply_markup",None))
            counts["poster_markup_observed"]+=1
            await asyncio.sleep(1)
        STAGE="approved_stock_registry"
        stock=d1("SELECT stock_chat_id FROM cine_private_stock_config WHERE singleton=1 AND ready=1 LIMIT 1")
        if len(stock)!=1 or hashlib.sha256(str(stock[0]["stock_chat_id"]).encode()).hexdigest()!=STOCK_HASH:
            raise RuntimeError("stock route not certified")
        chat=str(stock[0]["stock_chat_id"])
        rows=d1("SELECT source_message_id FROM cine_classic_links WHERE source_chat_id=? AND status='published' ORDER BY source_message_id DESC LIMIT 1",(chat,))
        for row in rows:
            counts["stock_samples"]+=1
            STAGE="read_exact_stock_video"
            msg=await read_exact(client,chat,row["source_message_id"])
            document=getattr(getattr(msg,"media",None),"document",None)
            if document is None or not str(getattr(document,"mime_type","")).startswith("video/"):
                raise RuntimeError("registered stock message not confirmed as video")
            counts["stock_exact_video"]+=1
        if not counts["poster_exact"] or not counts["stock_exact_video"]:
            raise RuntimeError("insufficient real samples")
        print("CINEX_BOT_LIVE_READ_PILOT",json.dumps({"bot_verified":True,"mutations":0,**counts}))
    finally:
        await client.disconnect()

if __name__=="__main__":
    try:
        asyncio.run(asyncio.wait_for(pilot(),timeout=100))
    except Exception as exc:
        # Do not print exceptions that may contain sensitive Telegram peer details.
        print("CINEX_BOT_LIVE_READ_PILOT_FAILED",STAGE,type(exc).__name__)
        raise SystemExit(1)

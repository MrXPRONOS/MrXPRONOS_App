"""One public movie relay test. Only an existing verified main post can be used here."""
import requests, os, time, json, re, hashlib, sys
from telegram_test_guard import validate_test_channel
from contextlib import contextmanager
from uuid import uuid4

MAIN="mrxpronosfr"
TEST="@predict_mrxp"
TEST_ID=-1004366833281
BOT_ID=8586885516
BASE="https://nhwafcpndlufzzxexikh.supabase.co/rest/v1/cinex_publish_"
D1="https://api.cloudflare.com/client/v4/accounts/9c86118191b804d91b5f5b2c89114999/d1/database/fa8b5009-bc1a-4a6e-b143-7a487c7297a5/query"
STAMP="film-relay-demo-20261227-1215"
SESSION=requests.Session()

def check(ok,label):
    if not ok:raise SystemExit("MOVIE_STOP "+label)

def tg(method,payload):
    check(method in ("getChat","getChatMember","getMe") or (method=="copyMessage" and payload.get("chat_id")==TEST_ID),"telegram scope")
    r=SESSION.post("https://api.telegram.org/bot"+os.environ["TELEGRAM_BOT_TOKEN"]+"/"+method,json=payload,allow_redirects=False,timeout=(8,35))
    j=r.json()
    check(r.ok and j.get("ok"),method+" "+str(r.status_code))
    return j["result"]

def db(table,params,body=None,method="GET"):
    check(table in ("channels","jobs","receipts","settings") and (method=="GET" or table in ("settings","jobs")),"scope")
    key=os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    h={"apikey":key,"Authorization":"Bearer "+key,"Prefer":"resolution=ignore-duplicates,return=representation"}
    r=SESSION.request(method,BASE+table,params=params,json=body,headers=h,allow_redirects=False,timeout=(6,20))
    check(200<=r.status_code<300,table+" "+str(r.status_code))
    return r.json()

def read(k):
    rows=db("settings",{"key":"eq."+k,"select":"value","limit":1})
    check(len(rows)==1,"setting")
    return rows[0]["value"]

def d1(sql,params):
    check(sql.startswith("SELECT "),"read only")
    h={"Authorization":"Bearer "+os.environ["CINEX_CF_API_TOKEN"]}
    r=SESSION.post(D1,json={"sql":sql,"params":params},headers=h,timeout=(5,19),allow_redirects=False)
    check(r.status_code==200 and r.json()["success"],"download registry")
    return r.json()["result"][0]["results"]

def verify():
    check(os.getenv("GITHUB_REF")=="refs/heads/test/cinex-film-relay-20261227" and os.getenv("GITHUB_EVENT_NAME")=="push" and os.getenv("GITHUB_RUN_ATTEMPT")=="1","event")
    t=validate_test_channel(TEST,os.environ["TELEGRAM_BOT_TOKEN"])
    check(t["chat_id"]==TEST_ID and t["username"]==TEST[1:] and t["bot_username"].lower()=="mrxpronos_canal_bot" and t["can_post"],"test")
    main=tg("getChat",{"chat_id":"@"+MAIN})
    check(main["type"]=="channel" and main["username"].lower()==MAIN and main["id"]!=TEST_ID and not main.get("has_protected_content"),"main")
    check(tg("getMe",{})["id"]==BOT_ID,"sender")
    routes=db("channels",{"chat_id":"in.("+str(main["id"])+","+str(TEST_ID)+")","role":"eq.distribution","select":"chat_id,username"})
    check({r["chat_id"]:r["username"].lower() for r in routes}=={main["id"]:MAIN,TEST_ID:TEST[1:]},"route")
    check(read("manager_paused")=="false" and int(read("telegram_cooldown_until"))<=time.time()*1000,"manager paused")
    print("MOVIE_ROUTES verified @predict_mrxp + @mrxpronosfr")
    return main["id"]

def existing():
    main=verify()
    candidates=db("receipts",{"chat_id":"eq."+str(main),"stage":"eq.confirmed","item_key":"like.g*:poster","order":"created_at.desc","select":"message_id,proof","limit":300})
    verified=None
    for r in candidates:
        p=r["proof"] or {}
        urls=p.get("urls") or []
        if p.get("withdrawn_at") or not p.get("unique") or not (r.get("message_id") or 0)>0:continue
        if any("t.me/c/" in u or "t.me/+" in u or "joinchat" in u for u in urls):continue
        hits=[re.fullmatch(r"https://t\.me/CineRadarFr_Bot\?start=ab_([a-zA-Z0-9_-]{24})",u) for u in urls]
        hits=[x.group(1) for x in hits if x]
        if len(hits)!=1:continue
        rows=d1("SELECT 1 AS ok FROM cine_archive_bundles WHERE token=? AND status='published' AND rights_attested=1 AND json_array_length(items_json)=1",[hits[0]])
        if len(rows)==1:
            verified=r
            break
    if not verified:
        print("MOVIE_NO_EXISTING_MAIN_CARD nothing posted")
        return
    check(d1("SELECT 1 AS ok FROM bot_settings WHERE setting_key='cine_delivery_enabled' AND value='1'",[]),"delivery")
    mid=verified["message_id"]
    receipt=db("settings",{"on_conflict":"key","select":"key"},{"key":STAMP,"value":"single-existing-card"},"POST")
    check(len(receipt)==1,"already processed")
    button={"text":"🎬 Voir le film","url":"https://t.me/"+MAIN+"/"+str(mid),"style":"success"}
    m=tg("copyMessage",{"from_chat_id":main,"message_id":mid,"chat_id":TEST_ID,"disable_notification":True,
      "reply_markup":{"inline_keyboard":[[button]]}})
    check(m["message_id"]>0,"send")
    print("MOVIE_MAIN",button["url"])
    print("MOVIE_TEST https://t.me/predict_mrxp/"+str(m["message_id"]))

def run(fn):
    try:fn()
    except Exception as e:
        tb=e.__traceback__
        while tb.tb_next:tb=tb.tb_next
        raise SystemExit("MOVIE_STOP "+type(e).__name__+" L"+str(tb.tb_lineno)) from None

if __name__=="__main__":run(existing)

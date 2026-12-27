"""Release of the approved Business 2027 guide via the existing CinéX manager."""
import os
import json
import sys
import time
import requests
from datetime import datetime, timezone
from contextlib import contextmanager
from uuid import uuid4
from hashlib import sha256
from preview_business import check, preflight, CAPTION, ENTITIES, PDF, ART, TEST, TEST_ID, TITLE, FIRST

DB = 'https://nhwafcpndlufzzxexikh.supabase.co/rest/v1/cinex_publish_settings'
MAIN = "mrxpronosfr"
YAS = "https://t.me/mrxpronosfr/7198"
SOURCE = "guide27_source_v1"
PREFIX, META = "campaign_payload:", "campaign_meta:"

def db(params, method='GET', body=None):
    key = os.environ['SUPABASE_SERVICE_ROLE_KEY']
    headers = {'apikey': key, 'Authorization': 'Bearer ' + key,
               'Prefer': 'resolution=ignore-duplicates,return=representation' if method == 'POST' else 'return=representation'}
    resp = requests.request(method, DB, params=params, json=body, headers=headers,
                            allow_redirects=False, timeout=(5, 15))
    check(200 <= resp.status_code < 300, 'SETTINGS_' + str(resp.status_code))
    return resp.json()


def read(key):
    rows = db({'key': 'eq.' + key, 'select': 'value', 'limit': 1})
    check(len(rows) == 1, 'SETTING_MISSING')
    return rows[0]['value']


def tg(method, data=None, files=None):
    token = os.environ['TELEGRAM_BOT_TOKEN']
    response = requests.post('https://api.telegram.org/bot' + token + '/' + method,
                             data=data, files=files, timeout=(8, 55), allow_redirects=False)
    data = response.json()
    check(response.ok and data.get('ok'), 'TELEGRAM_' + method + '_' + str(response.status_code))
    return data['result']


def active():
    check(read('manager_paused') == 'false' and int(read('telegram_cooldown_until')) <= time.time()*1000,
            'MANAGER_HOLD')


def lease(before, after):
    r = db({'key': 'eq.manager_lease', 'value': 'eq.' + before, 'select': 'key'},
           'PATCH', {'value': after})
    check(len(r) == 1, 'BUSY')


def query(table, params, body=None):
    check(table in ("lists","channels","jobs","receipts") and
            (body is None or table in ("jobs","lists")), "TABLE")
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    headers = {"apikey": key, "Authorization": "Bearer " + key,
               "Prefer": "resolution=ignore-duplicates,return=representation"}
    res = requests.request("GET" if body is None else "POST", DB.removesuffix("settings") + table,
                           params=params, json=body, headers=headers, allow_redirects=False, timeout=(6,20))
    check(res.ok and not res.is_redirect, "DB_" + str(res.status_code))
    return res.json()


def iso(t):
    return datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


@contextmanager
def exclusive():
    for _ in range(30):
        before = read("manager_lease")
        if json.loads(before)["until"] <= time.time()*1000:
            break
        time.sleep(2)
    else:
        raise SystemExit("GUIDE27_STOP BUSY")
    lock = json.dumps({"token": str(uuid4()), "until": int(time.time()*1000)+600000}, separators=(",", ":"))
    lease(before, lock)
    try:
        active()
        yield lock
    finally:
        lease(lock, '{"token":"","until":0}')



def encode(obj):
    return json.dumps(obj,ensure_ascii=False,separators=(",",":"))


def scoped():
    check(os.getenv("GITHUB_REF")=="refs/heads/campaign/business-2027-live-20261227"
          and os.getenv("GITHUB_RUN_ATTEMPT")=="1" and os.getenv("GITHUB_EVENT_NAME")=="push","scope")
    preflight()


def run(fn):
    try:
        scoped()
        fn()
    except Exception as e:
        tb=e.__traceback__
        while tb.tb_next:
            tb=tb.tb_next
        raise SystemExit("GUIDE27_STOP "+type(e).__name__+" L"+str(tb.tb_lineno)) from None


def routing():
    me=tg("getMe")
    check(me["username"].lower()=="mrxpronos_canal_bot","BOT")
    main=tg("getChat",{"chat_id":"@"+MAIN})
    check(main["type"]=="channel" and main["username"].lower()==MAIN,"MAIN")
    member=tg("getChatMember",{"chat_id":main["id"],"user_id":me["id"]})
    check(member.get("can_post_messages") or member["status"]=="creator","POST_PERMISSION")
    owner=read("manager_owner_id")
    rows=db({"key":"like.campaign_payload:*","value":"ilike.*"+YAS+"*","select":"key,value","limit":2})
    check(len(rows)==1,"YAS_ROUTE")
    p=json.loads(rows[0]["value"])
    m=json.loads(read(META+p["id"]))
    cfg=p["config"]
    src=p["items"][0]["relay_source"]
    check(owner.isdigit() and int(owner)>0 and str(m["owner_id"])==str(p["owner_id"])==str(cfg["owner_id"])==owner
          and rows[0]["key"]==PREFIX+p["id"] and m["id"]==p["id"],"OWNER")
    check(src["message_id"]==7198 and src["username"].lower()==MAIN and str(main["id"])==str(src["chat_id"]),"SOURCE")
    inv=query("channels",{"role":"eq.distribution","select":"chat_id","limit":1000})
    ids=[str(v["chat_id"]) for v in inv]
    check(str(main["id"]) in ids,"MAIN_INVENTORY")
    dest=[v for v in ids if v!=str(main["id"])]
    check(0<len(dest)<=100 and len(dest)==len(set(dest)) and all(i.startswith("-100") for i in dest),"INVENTORY")
    prev=set(map(str,cfg["targets"]))
    print("GUIDE27_ROUTE all",len(dest),"yas",len(prev),"added",len(set(dest)-prev),"removed",len(prev-set(dest)),
          "test",str(TEST_ID) in dest,"main excluded",str(main["id"]) not in dest)
    print("GUIDE27_YAS",m["status"],m["schedule"]["frequency"],m["schedule"]["times"],"next",m.get("next_at"))
    return main,owner,dest,cfg


def schedules(owner):
    rows=db({"key":"like.campaign_meta:*","select":"value","limit":1000})
    check(len(rows)<1000,"SCHEDULE_LIMIT")
    return [m for m in (json.loads(v["value"]) for v in rows) if str(m["owner_id"])==owner and m["status"]=="active"]


def reserve(key,obj):
    out=db({"on_conflict":"key","select":"key"},"POST",{"key":key,"value":encode(obj)})
    check(len(out)==1 and out[0]["key"]==key,"RESERVATION")


def replace(key,before,after):
    out=db({"key":"eq."+key,"value":"eq."+encode(before),"select":"key"},"PATCH",{"value":encode(after)})
    check(len(out)==1 and json.loads(read(key))==after,"SAVE")


def green(url):
    return {"text":"Voir le guide","style":"success","url":url}


def publish():
    main,owner,dest,cfg=routing()
    print("GUIDE27_UTC",iso(time.time()))
    print("GUIDE27_SLOTS",[m["schedule"]["times"] for m in schedules(owner) if set(map(str,m.get("target_ids",[]))).intersection(dest)][:15])
    check(not db({"key":"like.campaign_payload:*","value":"ilike.*20 BUSINESS À LANCER EN 2027*","select":"key","limit":1}),"ALREADY_ACTIVE")
    with exclusive():
        marker={"state":"reserved","owner_id":owner,"since":iso(time.time())}
        reserve(SOURCE,marker)
        caption=f"📘 <b>{TITLE}</b>\n\n🎁 <b>{FIRST}</b>\n\n📱 <i>De 0 à 5 000 F CFA pour tester ta première idée.</i>\n💡 Découvre quoi vendre, à quel prix et comment trouver tes premiers clients."
        msg=tg("sendDocument",{"chat_id":main["id"],"caption":caption,"parse_mode":"HTML"},
               {"document":(PDF.name,PDF.read_bytes(),"application/pdf")})
        mid=msg["message_id"]
        check(mid>0 and msg["chat"]["id"]==main["id"],"MESSAGE")
        url="https://t.me/"+MAIN+"/"+str(mid)
        print("GUIDE27_PDF",url,flush=True)
        doc=msg["document"]
        check(doc["file_size"]==PDF.stat().st_size and doc["file_name"]==PDF.name,"DOCUMENT")
        src={"chat_id":str(main["id"]),"username":MAIN,"message_id":mid,"title":main["title"][:120],"proof":"link"}
        saved={**marker,"state":"published","source":src,"url":url,"pdf":doc["file_unique_id"]}
        replace(SOURCE,marker,saved)
        print("GUIDE27_DOCUMENT confirmed",doc["file_size"])
        if str(TEST_ID) in dest:
            stage(saved)


def stage(saved):
    test=tg("getChat",{"chat_id":TEST})
    check(test["id"]==TEST_ID and test["username"].lower()==TEST[1:] and test["type"]=="channel","TEST")
    markup={"inline_keyboard":[[green(saved["url"])]]}
    try:
        msg=tg("editMessageReplyMarkup",{"chat_id":TEST_ID,"message_id":1841,"reply_markup":encode(markup)})
        check(msg["message_id"]==1841,"PREVIEW_ID")
    except SystemExit as e:
        if str(e) not in ("GUIDE27_STOP TELEGRAM_editMessageReplyMarkup_400","GUIDE27_STOP TELEGRAM_editMessageReplyMarkup_403"):
            raise
        msg=tg("sendPhoto",{"chat_id":TEST_ID,"disable_notification":"true","caption":CAPTION,
               "caption_entities":encode(ENTITIES),"reply_markup":encode(markup)},{"photo":(ART.name,ART.read_bytes(),"image/png")})
    def spans(rows):
        return sorted((r["type"],r["offset"],r["length"]) for r in rows)
    print("GUIDE27_TEST",msg["message_id"],"green",msg.get("reply_markup")==markup,"text",msg.get("caption")==CAPTION)
    check(msg["chat"]["id"]==TEST_ID and msg["message_id"]>0 and msg.get("reply_markup")==markup and
          msg.get("caption")==CAPTION and spans(msg["caption_entities"])==spans(ENTITIES),"RELAY_CHECK")
    photo=msg["photo"][-1]
    complete={**saved,"state":"staged","test_mid":msg["message_id"],"photo":{"file":photo["file_id"],"unique":photo["file_unique_id"]}}
    replace(SOURCE,saved,complete)
    print("GUIDE27_READY green, photo, caption, six spans and PDF link verified")


if __name__=="__main__":
    run(publish)

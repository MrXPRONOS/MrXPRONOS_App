"""Read-only check for the dedicated news route and its promotional memberships."""
import os, json, requests, re, unicodedata
from collections import Counter
from live import tg, db, read, query, run, check, YAS, META, PREFIX, DB
from relay import CID, JOB, URL

HANDLE="fastdealexchange"

def title_key(s):
    return re.sub("[^a-z0-9]","",unicodedata.normalize("NFKD",s or "").lower())

def identify():
    target=tg("getChat",{"chat_id":"@"+HANDLE})
    check(target.get("type")=="channel" and target.get("username","").lower()==HANDLE,"HANDLE")
    channel=str(target["id"])
    chats=query("channels",{"select":"chat_id,title,username,role,is_private","limit":1000})
    check(len(chats)<1000,"COUNT")
    hit=[c for c in chats if str(c["chat_id"])==channel]
    other=[c for c in chats if str(c["chat_id"])!=channel and any(m in title_key(str(c.get("title"))+str(c.get("username"))) for m in ("masterdeal","fastdeal","masterdelexchange","fastdelexchange"))]
    print("GUIDE27_PUBLIC @"+HANDLE,channel,"title_match",("deal" in title_key(target["title"])),"matches",len(hit),"alternative",len(other))
    print("GUIDE27_ROLE",hit[0]["role"] if hit else "absent","private",hit[0]["is_private"] if hit else None)
    check(len(hit)==1 and not other and not hit[0]["is_private"] and (hit[0].get("username") or "").lower().lstrip("@")==HANDLE,"IDENTITY")
    return channel,hit[0],read("manager_owner_id")

def contains(ids,ch):
    return ch in set(map(str,ids or []))

def campaign_data(uid):
    rows=db({"key":"like.campaign_payload:*","select":"key,value","limit":1000})
    check(len(rows)<1000,"COUNT")
    for row in rows:
        p=json.loads(row["value"])
        if str(p["owner_id"])!=uid: continue
        label="business" if p["id"]==CID else ("yas" if YAS in row["value"] else "other")
        m=json.loads(read(META+p["id"]))
        check(str(m["owner_id"])==uid and m["id"]==p["id"],"OWNER")
        yield label,p,m

def ancillary(channel):
    key=os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    for name,params in [("telegram_channel_registry",{"channel_id":"eq."+channel,"select":"broadcast_enabled,bot_id"}),
                        ("rpc/mrx_cinema_campaign_targets_v1",{})]:
        rpc=name.startswith("rpc/")
        r=requests.request("POST" if rpc else "GET",DB.split("cinex_publish_settings")[0]+name,
                           params=params,json={} if rpc else None,headers={"apikey":key,"Authorization":"Bearer "+key},
                           timeout=(5,20),allow_redirects=False)
        if r.status_code!=200:
            print("GUIDE27_AUX",name,r.status_code)
            continue
        rows=r.json()
        if rpc: print("GUIDE27_CINEMA recipient",any(str(v["channel_id"])==channel for v in rows),"of",len(rows))
        else: print("GUIDE27_REGISTRY",len(rows),"enabled",sum(bool(v.get("broadcast_enabled")) for v in rows))

def survey():
    channel,row,owner=identify()
    lists=query("lists",{"owner_id":"eq."+owner,"select":"id,targets,mode,active,category_rule,protected","limit":1000})
    print("GUIDE27_LISTS total",len(lists),"hit",dict(Counter((l["mode"],l["active"],len(l["targets"]),bool(l["category_rule"]),l["protected"]) for l in lists if contains(l["targets"],channel))))
    for label,p,m in campaign_data(owner):
        cfg=p["config"]
        if not contains(cfg["targets"],channel) and not contains(m["target_ids"],channel) and label=="other": continue
        print("GUIDE27_CAMPAIGN",label,m["status"],len(cfg["targets"]),"hit",contains(cfg["targets"],channel),contains(m["target_ids"],channel),"dynamic",m["schedule"].get("dynamicTargets",False),"slot",m["next_at"])
    jobs=query("jobs",{"owner_id":"eq."+owner,"state":"in.(queued,running)","select":"state,config->targets","limit":1000})
    print("GUIDE27_INFLIGHT",sum(contains(j["targets"],channel) for j in jobs))
    rec=query("receipts",{"chat_id":"eq."+channel,"job_id":"eq."+JOB,"item_key":"eq.item:1","select":"message_id,stage,proof"})
    print("GUIDE27_PRIOR",[(r["stage"],r["message_id"]) for r in rec if (r.get("proof") or {}).get("urls")==[URL]])
    ancillary(channel)

if __name__=="__main__":
    run(survey)

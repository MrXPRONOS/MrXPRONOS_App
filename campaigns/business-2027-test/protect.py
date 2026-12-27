"""Exclude the verified Fast Deal news channel from CinéX, leaving the news publisher intact."""
from live import (DB, META, PREFIX, TEST_ID, CAPTION, ENTITIES, exclusive, check, tg, run, read, query,
                  green, iso, encode, active)
from relay import CID, JOB, URL, SCHEDULE, NEXT, load_source
from survey import identify, contains, campaign_data, HANDLE, survey
import json
import time
import os
from uuid import uuid5, NAMESPACE_URL
import requests

NEWS="-1002657182249"
REVISION=str(uuid5(NAMESPACE_URL,URL+"#without-fastdeal"))
MESSAGE=293


def update(table,where,body,merge=False):
    check(table in ("channels","lists","settings") and merge==(table=="settings"),"TABLE")
    key=os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    headers={"apikey":key,"Authorization":"Bearer "+key,
             "Prefer":("resolution=merge-duplicates," if merge else "")+"return=representation"}
    r=requests.request("POST" if merge else "PATCH",DB.removesuffix("settings")+table,
                       params=where,headers=headers,json=body,timeout=(7,25),allow_redirects=False)
    check(200<=r.status_code<300,"SAVE_"+table+"_"+str(r.status_code))
    return r.json()


def inspect(owner):
    entries=list(campaign_data(owner))
    others=[(p,m) for label,p,m in entries if label!="business"]
    check(not any(contains(p["config"]["targets"],NEWS) or contains(m["target_ids"],NEWS) for p,m in others),"OTHER")
    guide=[(p,m) for label,p,m in entries if label=="business"]
    check(len(guide)==1,"GUIDE")
    p,m=guide[0]
    cfg=p["config"]
    saved=load_source(owner)
    check(len(p["items"])==1 and p["items"][0]["custom_buttons"]==[green(URL)] and
          p["items"][0]["unique"]==saved["photo"]["unique"] and p["items"][0]["raw"]==CAPTION
          and p["items"][0]["caption_entities"]==ENTITIES and m["last_job"]==JOB and
          m["status"]=="active" and m["next_at"]==NEXT and m["schedule"]==SCHEDULE,"GUIDE_CHANGED")
    ls=query("lists",{"owner_id":"eq."+owner,"select":"*","limit":1000})
    check(len(ls)<1000 and not any(contains(l["targets"],NEWS) for l in ls if l["id"]!=cfg["id"]),"LISTS")
    rows=[l for l in ls if l["id"]==cfg["id"]]
    check(len(rows)==1 and rows[0]["active"] and rows[0]["protected"] and rows[0]["mode"]==cfg["mode"]=="simple","LIST")
    todo=query("jobs",{"owner_id":"eq."+owner,"state":"in.(queued,running)","select":"state,config->targets","limit":1000})
    check(len(todo)<1000 and not any(contains(j["targets"],NEWS) for j in todo),"BUSY")
    for seq in (cfg["targets"],m["target_ids"],rows[0]["targets"]):
        check(len(seq)==len(set(map(str,seq))) and len(without_news(seq))==67
              and set(map(str,without_news(seq)))==set(map(str,without_news(cfg["targets"])))
              and contains(seq,str(TEST_ID)) and not contains(seq,saved["source"]["chat_id"]),"MEMBERSHIP")
    return p,m,rows[0],others


def without_news(seq):
    return [x for x in seq if str(x)!=NEWS]


def exclude():
    channel,row,owner=identify()
    check(channel==NEWS and row["role"] in ("distribution","protected"),"CHANNEL")
    with exclusive() as lock:
        p,m,l,others=inspect(owner)
        stamp=iso(time.time())
        dst=without_news(p["config"]["targets"])
        active()
        check(read("manager_lease")==lock,"LOCK")
        if row["role"]=="distribution":
            r=update("channels",{"chat_id":"eq."+NEWS,"role":"eq.distribution","username":"eq."+row["username"],
                     "is_private":"eq.false","select":"chat_id,role"},{"role":"protected"})
            check(len(r)==1 and r[0]["role"]=="protected" and str(r[0]["chat_id"])==NEWS,"PROTECT")
            print("GUIDE27_PROTECTED only @"+HANDLE)
        if contains(l["targets"],NEWS):
            dest=without_news(l["targets"])
            r=update("lists",{"owner_id":"eq."+owner,"id":"eq."+l["id"],"updated_at":"eq."+l["updated_at"],
                     "select":"id,targets"},{"targets":dest,"updated_at":stamp})
            check(len(r)==1 and r[0]["targets"]==dest,"LIST_SAVE")
            print("GUIDE27_REMOVED one list",len(dest))
        if contains(p["config"]["targets"],NEWS) or contains(m["target_ids"],NEWS):
            cfg={**p["config"],"targets":dst,"updated_at":stamp}
            if cfg.get("channel_profiles"):
                cfg["channel_profiles"]={k:v for k,v in cfg["channel_profiles"].items() if k!=NEWS}
            payload={**p,"config":cfg}
            meta={**m,"target_ids":without_news(m["target_ids"]),"updated_at":stamp,"content_revision":REVISION,
                  "audit":((m.get("audit") or [])+[{"at":stamp,"changes":["target_ids","content_revision"]}])[-100:]}
            check(json.loads(read(PREFIX+CID))==p and json.loads(read(META+CID))==m and read("manager_lease")==lock,"CONCURRENT")
            pairs={PREFIX+CID:payload,META+CID:meta}
            result=update("settings",{"on_conflict":"key","select":"key"},[{"key":k,"value":encode(v)} for k,v in pairs.items()],True)
            check(len(result)==2 and all(json.loads(read(k))==v for k,v in pairs.items()),"CONTENT_SAVE")
        np,nm,nl,no=inspect(owner)
        check(no==others and nl["targets"]==without_news(l["targets"]) and np["items"]==p["items"]
              and np["config"]["targets"]==dst and nm["target_ids"]==without_news(m["target_ids"]),"POSTCHECK")
        inv=query("channels",{"role":"eq.distribution","select":"chat_id","limit":1000})
        check({str(c["chat_id"]) for c in inv}-{np["items"][0]["relay_source"]["chat_id"]}==set(map(str,dst)),"ELIGIBILITY")
        print("GUIDE27_VERIFIED active daily",nm["next_at"],"recipients",len(dst),"test",str(TEST_ID) in dst,
              "others unchanged",len(no),"green",URL)
    return owner


def withdraw_one(owner):
    # Only the user-approved post, authenticated by the original signed-in production bot's verified receipt.
    channel,row,uid=identify()
    check(uid==owner and channel==NEWS and row["role"]=="protected","CHANNEL")
    me=tg("getMe")
    check(me["username"].lower()=="mrxpronos_canal_bot","BOT")
    job=query("jobs",{"id":"eq."+JOB,"owner_id":"eq."+uid,"select":"state,stats,items","limit":1})
    check(len(job)==1 and job[0]["state"]=="complete" and job[0]["stats"]["campaign_id"]==CID,"JOB")
    item=job[0]["items"][0]
    check(item["raw"]==CAPTION and item["custom_buttons"]==[green(URL)] and item["unique"]==load_source(uid)["photo"]["unique"],"ITEM")
    rec=query("receipts",{"job_id":"eq."+JOB,"chat_id":"eq."+NEWS,"item_key":"eq.item:1",
             "stage":"eq.confirmed","message_id":"eq."+str(MESSAGE),"select":"chat_id,message_id,proof"})
    check(len(rec)==1 and str(rec[0]["chat_id"])==NEWS and rec[0]["message_id"]==MESSAGE,"ONLY_293")
    proof=rec[0]["proof"]
    check(proof.get("unique")==item["unique"] and proof.get("urls")==[URL] and
          proof.get("public_copy",{}).get("buttons")==[[green(URL)]] and 0<time.time()-proof["date"]<48*3600,"PROOF")
    print("GUIDE27_SINGLE_CONFIRMED @"+HANDLE,MESSAGE,flush=True)
    check(tg("deleteMessage",{"chat_id":int(NEWS),"message_id":MESSAGE}) is True,"DELETE")
    print("GUIDE27_DELETED @"+HANDLE,MESSAGE,"telegram confirmed",flush=True)


def main():
    owner=exclude()
    withdraw_one(owner)
    survey()


if __name__=="__main__":
    run(main)

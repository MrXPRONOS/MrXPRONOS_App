"""Dedicated daily relay, plus a single immediate run, on the authorized distribution list."""
from datetime import datetime
from uuid import uuid5, NAMESPACE_URL
import json
import time
from hashlib import sha256
from live import (read, check, MAIN, TEST_ID, encode, green, db, query, routing, schedules, SOURCE,
                  CAPTION, ENTITIES, PREFIX, META, run, iso, exclusive, active)

URL="https://t.me/mrxpronosfr/7302"
NAME="20 business à lancer en 2027"
CID,RID,LID,REV=[str(uuid5(NAMESPACE_URL,URL+"#"+k)) for k in ("daily","card","list","revision")]
key="cinex-campaign-v1:"+CID+":manual:business-7302-20261227"
h=sha256(key.encode()).hexdigest()[:32]
JOB=f"{h[:8]}-{h[8:12]}-5{h[13:16]}-a{h[17:20]}-{h[20:]}"
START="2026-12-28"
HOUR="12:30"
NEXT=START+"T"+HOUR+":00.000Z"
SCHEDULE={"frequency":"daily","days":[],"times":[HOUR],"start":START,"end":None,"rotation":"fixed",
          "visibilityHours":0,"dynamicTargets":False}


def safe_slot(owner,targets,t):
    def minutes(x):
        a,b=x.split(":")
        return int(a)*60+int(b)
    for m in schedules(owner):
        if m["id"]==CID or not targets.intersection(map(str,m.get("target_ids",[]))):
            continue
        for hour in m["schedule"]["times"]:
            diff=abs(minutes(hour)-minutes(HOUR))
            check(min(diff,1440-diff)>=15,"OVERLAP")
        if m.get("next_at"):
            check(abs(datetime.fromisoformat(m["next_at"].replace("Z","+00:00")).timestamp()-t)>900,"NEAR")
    for cond in [{"state":"in.(queued,running)","stats->>campaign_id":"not.is.null"},
                 {"stats->>campaign_slot":"gte."+iso(t-900)}]:
        jobs=query("jobs",{"owner_id":"eq."+owner,"select":"state,config->targets,slot:stats->>campaign_slot",
                           "limit":101,**cond})
        check(len(jobs)<=100,"LOAD")
        for j in jobs:
            if j["state"]!="cancelled" and targets.intersection(map(str,j.get("targets") or [])):
                check(j["state"] not in ("queued","running") and
                      abs(datetime.fromisoformat(j["slot"].replace("Z","+00:00")).timestamp()-t)>=900,"CONFLICT")


def load_source(owner):
    saved=json.loads(read(SOURCE))
    check(saved["state"]=="staged" and saved["url"]==URL and saved["source"]["message_id"]==7302
          and saved["source"]["username"]==MAIN and saved["test_mid"]==1841
          and str(saved["owner_id"])==owner and saved["photo"]["file"] and saved["photo"]["unique"],"SOURCE_PROOF")
    return saved


def approved_list(owner,targets,stamp):
    lists=query("lists",{"owner_id":"eq."+owner,"active":"eq.true","mode":"eq.simple","select":"*","limit":1000})
    def matches(v):
        return (str(v["owner_id"])==owner and v["active"] and v["mode"]=="simple" and v.get("protected")
                and v["name"].startswith("Relais · ") and not v.get("category_rule") and not v.get("hours")
                and not v.get("archive_chat") and sorted(map(str,v["targets"]))==sorted(targets))
    l=next((x for x in lists if matches(x)),None)
    if not l:
        record={"id":LID,"owner_id":int(owner),"name":"Relais · "+NAME+" · "+LID[:8],
                "mode":"simple","targets":targets,"archive_chat":None,"hours":None,"clean":False,
                "style":False,"silent":False,"favorite":False,"protected":True,"updated_at":stamp}
        rows=query("lists",{"on_conflict":"id","select":"*"},record)
        check(len(rows)==1 and matches(rows[0]),"CREATE_LIST")
        l=rows[0]
    return {**l,"targets":targets,"clean":False,"style":False,"footer":"","relay_card_id":RID}


def launch():
    main,owner,dest,yas=routing()
    saved=load_source(owner)
    check(str(main["id"])==str(saved["source"]["chat_id"]) and str(TEST_ID) in dest and len(dest)==68,"ROUTE_CHANGED")
    uid=int(owner)
    targets=sorted(dest)
    first=[x for x in targets if x!=str(TEST_ID)]
    src,photo=saved["source"],saved["photo"]
    item={"id":1,"kind":"poster",**photo,"raw":CAPTION,"entities":[],"caption_entities":ENTITIES,
          "markup":None,"custom_buttons":[green(URL)],"relay_source":src,"relay_card_id":RID}
    with exclusive() as lock:
        check(iso(time.time())[:10]=="2026-12-27","DAY")
        check(not query("jobs",{"stats->>campaign_id":"eq."+CID,"select":"id","limit":1}),"EXISTS")
        check(not db({"key":"like.campaign_payload:*","value":"ilike.*"+URL+"*","select":"key","limit":1}),"EXISTING_CAMPAIGN")
        count=db({"key":"like.campaign_meta:*","select":"value","limit":1000})
        check(sum(str(json.loads(r["value"]).get("owner_id"))==owner for r in count)<50,"CAMPAIGN_LIMIT")
        safe_slot(owner,set(dest),time.time())
        stamp=iso(time.time())
        cfg=approved_list(owner,targets,stamp)
        print("GUIDE27_LIST confirmed",len(targets),"first",len(first),"test already updated",True)
        card={"id":RID,"owner_id":uid,"name":NAME,"photo":photo,"source":src,"button":"Voir le guide",
              "button_style":"success","caption":CAPTION,"caption_entities":ENTITIES,"created_at":stamp,"updated_at":stamp}
        payload={"id":CID,"owner_id":uid,"config":cfg,"items":[item]}
        meta={"id":CID,"owner_id":uid,"name":NAME,"schedule":SCHEDULE,"target_ids":targets,
              "content_revision":REV,"status":"active","next_at":NEXT,"rights_ack":True,"activated_at":stamp,
              "review_ack_job":None,"runs":0,"skipped":0,"last_job":None,"extra_runs":0,
              "created_at":stamp,"updated_at":stamp,"audit":[{"at":stamp,"changes":["creation"]}]}
        records={"relay_card_v1:"+owner+":"+RID:card,PREFIX+CID:payload,META+CID:meta}
        active()
        check(read("manager_lease")==lock,"LEASE")
        inserted=db({"on_conflict":"key","select":"key"},"POST",[{"key":k,"value":encode(v)} for k,v in records.items()])
        check(len(inserted)==3 and all(json.loads(read(k))==v for k,v in records.items()),"CAMPAIGN_CONFIRMATION")
        print("GUIDE27_ACTIVE daily",NEXT,"count",len(targets),"green",URL)
        slot=iso(time.time())
        record={"id":JOB,"owner_id":uid,"list_id":cfg["id"],"config":{**cfg,"targets":first,"campaign_expiry_hours":0},
                "items":[item],"state":"queued","run_at":slot,
                "stats":{"phase":"preflight","preflight_cursor":0,"campaign_id":CID,"campaign_slot":slot,
                         "campaign_extra":True,"campaign_revision":REV}}
        check(read("manager_lease")==lock,"LEASE")
        jobs=query("jobs",{"on_conflict":"id","select":"id"},record)
        check(len(jobs)==1 and jobs[0]["id"]==JOB,"JOB_CONFIRMATION")
        print("GUIDE27_QUEUED",len(first),"on existing manager")
        changed={**meta,"last_job":JOB,"extra_runs":1,"updated_at":slot}
        upd=db({"key":"eq."+META+CID,"select":"key"},"PATCH",{"value":encode(changed)})
        check(len(upd)==1 and json.loads(read(META+CID))==changed,"META_CONFIRMATION")
    print("GUIDE27_STARTED first and daily saved")


if __name__=="__main__":
    run(launch)

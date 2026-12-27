"""Resume only Yas after verifying the previous occurrence. No Telegram writes or extra deliveries."""
import time
import json
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import requests
from live import META, PREFIX, read, check, active, run, exclusive, iso, encode, db, query, tg
from survey import identify, campaign_data
from protect import NEWS
from yas_check import find_guide, validate_route, diagnosis, extra_id


def read_tg(sess,method,data):
    check(method in ("getChat","getChatMember"),"READ")
    for n in range(3):
        try:
            time.sleep(.10)
            import os
            r=sess.post("https://api.telegram.org/bot"+os.environ["TELEGRAM_BOT_TOKEN"]+"/"+method,
                        data=data,timeout=(6,15),allow_redirects=False)
            rec=r.json()
            check(r.ok and rec.get("ok"),"READ_"+method+"_"+str(r.status_code))
            return rec["result"]
        except (requests.RequestException, ValueError):
            if n==2: raise
            time.sleep(2)
        except SystemExit as exc:
            if n==2 or not str(exc).endswith(("_429","_500","_502","_503","_504")):
                raise
            time.sleep(20)
    check(False,"RETRIES")


def permissions(targets):
    me=tg("getMe")
    check(me.get("is_bot") and me["username"].lower()=="mrxpronos_canal_bot","BOT")
    total=0
    with requests.Session() as sess:
        # Keep connections open for these sequential Telegram read operations.
        for chat in sorted(targets):
            check(chat!=NEWS,"PROTECTED")
            info=read_tg(sess,"getChat",{"chat_id":chat})
            check(str(info["id"])==chat and info["type"]=="channel" and not info.get("has_protected_content"),"ACCESS")
            mem=read_tg(sess,"getChatMember",{"chat_id":chat,"user_id":me["id"]})
            check(mem["user"]["id"]==me["id"] and mem["user"].get("is_bot") and
                  (mem["status"]=="creator" or (mem["status"]=="administrator" and mem.get("can_post_messages"))),"POST_ACCESS")
            total+=1
            if total%20==0: print("GUIDE27_POSTING checked",total,flush=True)
    print("GUIDE27_ACCESS verified",total,"of",len(targets),"Fast Deal excluded")
    check(total==len(targets),"ACCESS_COUNT")


def next_dates(s):
    check(s["frequency"]=="weekly" and s["days"]==[1,3,5] and s["times"]==["19:30"] and
          s["end"] is None and s["start"]=="2026-12-07","SCHEDULE_CHANGED")
    now=datetime.now(timezone.utc)
    slots=[]
    for n in range(33):
        dt=(now+timedelta(days=n)).replace(hour=19,minute=30,second=0,microsecond=0)
        if dt.isoweekday()%7 in s["days"] and dt>now+timedelta(minutes=1):
            slots.append(iso(dt.timestamp()))
    return slots


def verify_slot(owner,p,m,dest,slot):
    for label,pl,other in campaign_data(owner):
        if other["id"]==m["id"] or other["status"]!="active":continue
        cfg=pl["config"]
        if not dest.intersection(map(str,cfg["targets"])):continue
        check(not other["schedule"].get("dynamicTargets") and cfg["mode"]=="simple","OTHER_MODE")
        base=query("lists",{"owner_id":"eq."+owner,"id":"eq."+cfg["id"],"active":"eq.true","select":"targets"})
        check(len(base)==1 and set(map(str,cfg["targets"]))<=set(map(str,base[0]["targets"])),"OTHER_LIST")
        for hour in other["schedule"]["times"]:
            h,minute=map(int,hour.split(":"))
            check(abs(h*60+minute-1170)>=15,"CONFLICT")
    jobs=query("jobs",{"owner_id":"eq."+owner,"stats->>campaign_id":"eq."+m["id"],
                        "state":"in.(queued,running)","select":"id","limit":1})
    check(not jobs,"IN_FLIGHT")
    h=sha256(("cinex-campaign-v1:"+m["id"]+":"+slot).encode()).hexdigest()[:32]
    next_id=f"{h[:8]}-{h[8:12]}-5{h[13:16]}-a{h[17:20]}-{h[20:]}"
    check(not query("jobs",{"id":"eq."+next_id,"select":"id","limit":1}),"NEXT_OCCURRENCE_EXISTS")


def news_guard():
    ch,news,owner=identify()
    check(ch==NEWS and news["role"]=="protected","NEWS_PROTECTION")
    return owner


def worker():
    for n in range(6):
        info=json.loads(read("cinex_last_worker_tick_v21"))
        age=time.time()-datetime.fromisoformat(info["at"].replace("Z","+00:00")).timestamp()
        print("GUIDE27_WORKER",info["kind"],info["state"],"age_s",round(age))
        if -10<age<240 and info["state"]=="returned":
            return
        if n<5:time.sleep(14)
    check(False,"SCHEDULER_HEALTH")


def resume():
    active()
    owner=news_guard()
    p,m=find_guide(owner)
    check(m["status"]=="review" and m["last_error"]=="Lot précédent à vérifier." and not m.get("next_at")
          and m["last_job"]==extra_id(m["id"]) and m.get("review_ack_job")!=m["last_job"],"STATE_CHANGED")
    current=validate_route(owner,p,m)
    last,seen,pending,counter=diagnosis(owner,p,m,current)
    check(last["state"]=="review" and last["id"]==m["last_job"] and len(pending)==1 and pending<=seen
          and seen==current and all(n==1 for n in counter.values()),"UNRESOLVED")
    slots=next_dates(m["schedule"])
    verify_slot(owner,p,m,current,slots[0])
    permissions(current)
    worker()
    with exclusive() as lock:
        check(news_guard()==owner and find_guide(owner)==(p,m),"CHANGED")
        check(validate_route(owner,p,m)==current and next_dates(m["schedule"])[0]==slots[0],"ROUTE_CHANGED")
        verify_slot(owner,p,m,current,slots[0])
        active()
        check(read("manager_lease")==lock and json.loads(read(PREFIX+m["id"]))==p and
              json.loads(read(META+m["id"]))==m,"LEASE")
        stamp=iso(time.time())
        # Match the manager's Resume action. Keep the original job and immutable receipts for audit.
        restored={**m,"target_ids":list(map(str,p["config"]["targets"])),"status":"active","next_at":slots[0],
                  "activated_at":stamp,"review_ack_job":m["last_job"],"last_error":None,"updated_at":stamp,
                  "audit":((m.get("audit") or [])+[{"at":stamp,"changes":["status","activated_at"]}])[-100:]}
        result=db({"key":"eq."+META+m["id"],"select":"key"},"PATCH",{"value":encode(restored)})
        check(len(result)==1 and json.loads(read(META+m["id"]))==restored,"SAVE")
        print("GUIDE27_RESTORED review acknowledged schedule active",slots[0],flush=True)
    active()
    check(news_guard()==owner and find_guide(owner)==(p,restored),"READBACK")
    check(validate_route(owner,p,restored)==current and restored["review_ack_job"]==last["id"],"CHECK")
    verify_slot(owner,p,restored,current,slots[0])
    print("GUIDE27_NEXT",*slots[:3])
    print("GUIDE27_YAS_ACTIVE verified",len(current),"no new posts, no changes to other campaigns, Fast Deal protected")


if __name__=="__main__":
    run(resume)

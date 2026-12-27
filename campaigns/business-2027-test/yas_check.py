"""Read-only reconciliation of the existing Yas relay with its two recovery batches."""
import json
from hashlib import sha256
from collections import Counter
from live import active, read, check, run, YAS, query, tg, MAIN, TEST_ID
from survey import identify, contains, campaign_data
from protect import NEWS

BLUE={"text":"Voir le guide","style":"primary","url":YAS}


def extra_id(cid):
    h=sha256(("cinex-campaign-v1:"+cid+":manual:yas-7198-20261221-blue-0324").encode()).hexdigest()[:32]
    return f"{h[:8]}-{h[8:12]}-5{h[13:16]}-a{h[17:20]}-{h[20:]}"


def find_guide(owner):
    entries=list(campaign_data(owner))
    found=[(p,m) for label,p,m in entries if label=="yas"]
    check(len(found)==1,"ONE_YAS")
    p,m=found[0]
    check(len(p["items"])==1 and str(p["config"]["owner_id"])==owner,"OWNER")
    return p,m


def validate_route(owner,p,m):
    main=tg("getChat",{"chat_id":"@"+MAIN})
    i=p["items"][0]
    cfg=p["config"]
    source=i["relay_source"]
    check(main["type"]=="channel" and str(main["id"])==str(source["chat_id"]) and main["username"].lower()==MAIN
          and source["message_id"]==7198 and source["username"].lower()==MAIN,"SOURCE")
    card=json.loads(read("relay_card_v1:"+owner+":"+i["relay_card_id"]))
    check(str(card["owner_id"])==owner and card["source"]==source and card["photo"]["unique"]==i["unique"]
          and card["caption"]==i["raw"] and i["custom_buttons"]==[BLUE] and card["button_style"]=="primary"
          and card["caption_entities"]==i["caption_entities"] and i["file"] and i["kind"]=="poster"
          and not i.get("markup") and i["raw"].strip(),"APPROVED_CARD")
    check(m.get("rights_ack") is True and not m["schedule"].get("dynamicTargets") and not m["schedule"].get("visibilityHours")
          and cfg["mode"]=="simple" and not cfg.get("hours") and not cfg.get("source_list_ids"),"MODE")
    inventory=query("channels",{"role":"eq.distribution","select":"chat_id","limit":1000})
    base=query("lists",{"id":"eq."+cfg["id"],"owner_id":"eq."+owner,"active":"eq.true","mode":"eq.simple","select":"targets"})
    dest=set(map(str,cfg["targets"]))
    check(len(base)==1,"ACTIVE_LIST")
    print("GUIDE27_YAS_ROUTE",len(dest),"list",len(base[0]["targets"]),"test",str(TEST_ID) in dest,"blue",True,
          "excluded",NEWS not in dest,"main_excluded",str(main["id"]) not in dest)
    check(len(dest)==len(cfg["targets"])==67 and dest==set(map(str,m["target_ids"]))==set(map(str,base[0]["targets"]))
          and dest=={str(v["chat_id"]) for v in inventory}-{str(main["id"])} and NEWS not in dest and str(main["id"]) not in dest,
          "ELIGIBILITY")
    return dest


def diagnosis(owner,p,m,expected):
    cid=m["id"]
    lookup={extra_id(cid):"initial",extra_id(cid+":untouched-tail"):"tail",extra_id(cid+":missing-after-public-history-review"):"single"}
    jobs=query("jobs",{"owner_id":"eq."+owner,"stats->>campaign_id":"eq."+cid,"order":"created_at.desc",
                       "select":"id,state,stats,created_at,updated_at,cursor,config->targets,items","limit":8})
    seen=set()
    pending=set()
    last=None
    counter=Counter()
    for job in jobs:
        jid=job["id"]
        label=lookup.get(jid,"other")
        if jid==m.get("last_job"): last=job
        stats=job["stats"]
        print("GUIDE27_JOB",label,job["created_at"],job["state"],"last",jid==m.get("last_job"),"cursor",job["cursor"],
              "failed",len(stats.get("failed_tasks") or []),"targets",len(job["targets"]))
        if label=="other": continue
        check(job["items"]==p["items"] and stats.get("campaign_id")==cid and stats.get("campaign_extra") and
              stats["campaign_revision"]==m["content_revision"] and set(map(str,job["targets"]))<=expected,"REVISION")
        item=p["items"][0]
        rs=query("receipts",{"job_id":"eq."+jid,"item_key":"eq.item:"+str(item["id"]),"select":"stage,chat_id,message_id,proof","limit":101})
        print("GUIDE27_YAS_RECEIPTS",label,dict(Counter(r["stage"] for r in rs)))
        for r in rs:
            chat=str(r["chat_id"])
            check(chat in expected and chat in set(map(str,job["targets"])),"ROUTE")
            if r["stage"]=="reserved":
                pending.add(chat)
                continue
            proof=r.get("proof") or {}
            check(r["stage"]=="confirmed" and r.get("message_id",0)>0 and proof.get("unique")==item["unique"] and
                  proof.get("urls")==[YAS] and (proof.get("public_copy") or {}).get("buttons")==[[BLUE]],"PROOF")
            seen.add(chat)
            counter[chat]+=1
    if last:
        notes=str(last["stats"].get("notes") or []).lower()
        print("GUIDE27_REASON", [w for w in ("interrompu","incertain","autorisé","telegram","droits","réseau","indisponible","canal","prévol","délai") if w in notes])
    print("GUIDE27_COVERAGE",len(seen),"of",len(expected),"pending_in_initial",len(pending),"unresolved",len(pending-seen),
          "missing",len(expected-seen),"duplicate_confirmations",sum(counter.values())-len(seen))
    return last,seen,pending,counter


def audit():
    channel,row,owner=identify()
    check(channel==NEWS and row["role"]=="protected","NEWS")
    p,m=find_guide(owner)
    reason=m.get("last_error") or ""
    print("GUIDE27_YAS_STATE",m["status"],m.get("updated_at"),"ack",m.get("review_ack_job")==m["last_job"],
          "reason",reason[:95] if reason.startswith(("Lot précédent","Horaire","Liste ou","Conflit réel","Propriétaire","Retrait sécurisé")) else "other")
    s=m["schedule"]
    print("GUIDE27_SCHEDULE",s["frequency"],s["days"],s["times"],"from",s["start"],"until",s["end"],"next",m.get("next_at"))
    dest=validate_route(owner,p,m)
    diagnosis(owner,p,m,dest)
    active()
    print("GUIDE27_READY manager active")


if __name__=="__main__":
    run(audit)

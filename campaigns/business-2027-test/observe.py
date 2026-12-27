"""Read-only receipt checks, independent of the delivery worker."""
import json
import sys
import time
from live import read, db, query, run, check, green, TEST_ID, CAPTION, ENTITIES, META, PREFIX
from relay import CID, RID, REV, JOB, URL, NEXT, SCHEDULE, load_source


def monitor():
    threshold=int(sys.argv[1])
    check(threshold in (0,20,50,67,90,120,134,135),"LIMIT")
    owner=read("manager_owner_id")
    src=load_source(owner)
    meta=json.loads(read(META+CID))
    p=json.loads(read(PREFIX+CID))
    i=p["items"][0]
    card=json.loads(read("relay_card_v1:"+owner+":"+RID))
    check(len(p["items"])==1 and p["id"]==meta["id"]==CID and str(meta["owner_id"])==str(p["owner_id"])==owner
          and i["custom_buttons"]==[green(URL)] and i["raw"]==card["caption"]==CAPTION
          and i["unique"]==src["photo"]["unique"]==card["photo"]["unique"]
          and card["button_style"]=="success" and i["caption_entities"]==card["caption_entities"]==ENTITIES
          and i["relay_source"]==src["source"]==card["source"],"CONTENT")
    all_targets=set(map(str,p["config"]["targets"]))
    check(meta["status"]=="active" and meta["schedule"]==SCHEDULE and meta["next_at"]==NEXT and meta["rights_ack"] is True
          and set(map(str,meta["target_ids"]))==all_targets and meta["last_job"]==JOB and meta["content_revision"]==REV
          and str(TEST_ID) in all_targets and src["source"]["chat_id"] not in all_targets and len(all_targets)==68,"SCHEDULE")
    expected=all_targets-{str(TEST_ID)}
    if not threshold:
        print("GUIDE27_SCHEDULE",meta["status"],NEXT,len(all_targets),"test separately verified",src["test_mid"])
    previous=None
    until=time.monotonic()+750
    while True:
        rows=query("jobs",{"owner_id":"eq."+owner,"id":"eq."+JOB,"select":"state,stats,cursor,paused,config->targets,items","limit":1})
        check(len(rows)==1,"JOB")
        j=rows[0]
        stats=j["stats"]
        check(stats["campaign_id"]==CID and stats["campaign_revision"]==REV and stats["campaign_extra"] is True and
              set(map(str,j["targets"]))==expected and len(j["targets"])==67 and j["items"]==[i],"JOB_CHANGED")
        state=j["state"]
        count=stats.get("preflight_cursor",0)
        status=(state,stats.get("phase"),count,j["cursor"],j["paused"])
        if status!=previous:
            print("GUIDE27_PROGRESS",state,status[1],"checked",count,"processed",j["cursor"],"paused",j["paused"],flush=True)
            previous=status
        if state not in ("queued","running") or count+j["cursor"]>=threshold or j["paused"]:
            break
        check(time.monotonic()<until,"WAIT")
        time.sleep(10)
    receipts=query("receipts",{"job_id":"eq."+JOB,"item_key":"eq.item:1","select":"chat_id,stage,message_id,proof","limit":101})
    verified={}
    for r in receipts:
        proof=r.get("proof") or {}
        copy=proof.get("public_copy") or {}
        if r["stage"]=="confirmed" and (r.get("message_id") or 0)>0 and proof.get("unique")==i["unique"] and proof.get("urls")==[URL] and copy.get("buttons")==[[green(URL)]]:
            verified[str(r["chat_id"])]=r["message_id"]
    print("GUIDE27_RECEIPTS",len(verified),"/",len(expected),"reserved",sum(r["stage"]=="reserved" for r in receipts),
          "failed",len(stats.get("failed_tasks") or []),"state",state,flush=True)
    check(set(verified)<=expected and not j["paused"],"SCOPE")
    if state not in ("queued","running") and state!="complete":
        for reason in ("permissions","identité","protégé","invalide","incertain","Telegram","réseau","profil","liste","prévol","contenu","couleur","bouton","différent","affiche","attente"):
            if reason.lower() in str(stats.get("notes") or []).lower():
                print("GUIDE27_REASON",reason)
        print("GUIDE27_MISSING",len(expected-set(verified)),"unattempted",len(expected-{str(r["chat_id"]) for r in receipts}))
        check(False,"REVIEW")
    if state=="complete":
        check(len(receipts)==len(expected) and set(verified)==expected,"RECEIPTS")
        channels=query("channels",{"role":"eq.distribution","select":"chat_id,username","limit":1000})
        check({str(c["chat_id"]) for c in channels}-{src["source"]["chat_id"]}==all_targets,"ROSTER")
        examples=[c for c in channels if c.get("username") and str(c["chat_id"]) in verified]
        if examples:
            c=sorted(examples,key=lambda c:("cinex" not in c["username"].lower(),c["username"]))[0]
            print("GUIDE27_SAMPLE https://t.me/"+c["username"]+"/"+str(verified[str(c["chat_id"])]))
        print("GUIDE27_COMPLETE",len(verified),"green, matching poster and link",URL,"daily",NEXT)
    elif threshold==135:
        check(False,"PENDING")


if __name__=="__main__":
    run(monitor)

"""Continue the same job only for missing, unreserved deliveries after verification."""
from relay_now_20261221 import (DB, PREFIX, BLUE, MARKUP, ident, require, check, validate, GUIDE, scope, exclusive, query, iso, read)
import os, time, requests


def resume(src):
    with exclusive() as lock:
        snap, meta, item, button, _ = validate(src)
        p = snap[PREFIX + meta["id"]]
        jid = ident(meta["id"])
        base = {"id":"eq."+jid, "owner_id":"eq."+str(meta["owner_id"])}
        jobs=query("jobs",{**base, "select":"id,state,paused,stats,config,items,cursor,updated_at"})
        require(len(jobs)==1,"UNKNOWN_JOB")
        j=jobs[0]
        stats=j["stats"]
        cfg=j["config"]
        ids=list(map(str,cfg["targets"]))
        require(stats.get("campaign_extra") is True and stats["campaign_id"]==meta["id"] and
                stats["campaign_revision"]==meta["content_revision"] and stats["phase"]=="publish"
                and j["items"]==[item] and button==BLUE and cfg=={**p["config"],"campaign_expiry_hours":0}
                and j["paused"] is False,"JOB_CHANGED")
        rs=query("receipts",{"job_id":"eq."+jid,"select":"stage,chat_id,item_key,message_id,proof","limit":101})
        confirmed=set()
        pending=set()
        for row in rs:
            proof=row.get("proof") or {}
            require(str(row["chat_id"]) in ids and row["item_key"]=="item:"+str(item["id"])
                    and not proof.get("bundle_edit_inflight"),"RECEIPT_DRIFT")
            idx=ids.index(str(row["chat_id"]))
            if row["stage"]=="confirmed":
                require((row.get("message_id") or 0)>0 and proof.get("unique")==item["unique"]
                        and proof.get("urls")==[GUIDE] and (proof.get("public_copy") or {}).get("buttons")==MARKUP["inline_keyboard"],"PROOF")
                confirmed.add(idx)
            else:
                pending.add(idx)
        missing=set(range(len(ids)))-confirmed-pending
        note=" ".join(stats.get("notes") or [])
        reason=next((tag for key,tag in [("429","rate"),("incertain","uncertain"),("refus","rejection"),
            ("interrompu","interruption"),("interrompue","interruption"),("Permission","rights")] if key in note),"other")
        print("YAS_REVIEW",j["state"],"confirmed",len(confirmed),"unresolved",len(pending),"missing",len(missing),"cursor",j["cursor"],reason,flush=True)
        if j["state"]=="complete": return
        require(j["state"] in ("review","partial") and not pending and missing,"REVIEW_NEEDED")
        require(set(stats.get("completed",[]))<=confirmed and len(confirmed)>=63 and len(ids)==67,"COUNT_CHANGED")
        # The worker always reserves a receipt before sending. Skip all previously confirmed tasks.
        stats["completed"]=sorted(confirmed)
        stats["failed_tasks"]=[i for i in stats.get("failed_tasks",[]) if i in missing]
        stats.pop("retry_chat",None)
        require(read("manager_lease")==lock,"LOCK_LOST")
        stamp=iso(time.time())
        key=os.environ['SUPABASE_SERVICE_ROLE_KEY']
        response=requests.patch(DB.removesuffix("settings")+"jobs",
              params={**base,"state":"eq."+j["state"],"paused":"eq.false","cursor":"eq."+str(j["cursor"]),
                      "updated_at":"eq."+j["updated_at"],"select":"id"},
              headers={"apikey":key,"Authorization":"Bearer "+key,"Prefer":"return=representation"},
              json={"state":"queued","cursor":min(missing),"stats":stats,"updated_at":stamp,"run_at":stamp},
              timeout=(6,20),allow_redirects=False)
        require(response.ok and response.json()==[{"id":jid}],"VERIFY_RESTART")
        print("YAS_RESUMED_UNSENT",len(missing),flush=True)


if __name__=="__main__":
    try:
        scope()
        src,_,_=check()
        resume(src)
    except Exception as exc:
        raise SystemExit("YAS_STOP "+type(exc).__name__) from None

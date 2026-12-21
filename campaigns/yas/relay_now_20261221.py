"""One extra publication of the approved blue Yas relay using the usual scheduler."""
import json
import os
import sys
import time
from datetime import datetime
from hashlib import sha256

import requests

from relay_caption import check
from relay_release import DB, GUIDE, META, PREFIX, active, db, read, require
from relay_blue import BLUE, MARKUP, validate, exclusive, scope, iso


def query(table, params, body=None):
    require(table in ("lists","channels","jobs","receipts") and
            (body is None or table == "jobs"), "TABLE")
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    headers = {"apikey": key, "Authorization": "Bearer " + key,
               "Prefer": "resolution=ignore-duplicates,return=representation"}
    res = requests.request("GET" if body is None else "POST", DB.removesuffix("settings") + table,
                           params=params, json=body, headers=headers, allow_redirects=False, timeout=(6,20))
    require(res.ok and not res.is_redirect, "DB_" + str(res.status_code))
    return res.json()


def ident(cid):
    # campaignJobId, with one constant manual nonce for this request, including any recovery.
    key = "cinex-campaign-v1:" + cid + ":manual:yas-7198-20261221-blue-0324"
    h = sha256(key.encode()).hexdigest()[:32]
    return f"{h[:8]}-{h[8:12]}-5{h[13:16]}-a{h[17:20]}-{h[20:]}"


def timestamp(value):
    return datetime.fromisoformat(value.replace("Z","+00:00")).timestamp()


def guard(meta, cfg, owner, now):
    require(meta["status"] == "active" and meta["rights_ack"] is True
            and timestamp(meta["next_at"]) - now >= 3600, "REGULAR_SLOT_NEAR")
    schedule = meta["schedule"]
    require(not schedule.get("dynamicTargets") and not schedule.get("visibilityHours")
            and cfg["mode"] == "simple" and not cfg.get("hours") and not cfg.get("source_list_ids")
            and str(cfg["owner_id"]) == str(meta["owner_id"]), "PROFILE")
    targets = set(map(str,cfg["targets"]))
    inventory = query("channels", {"role":"eq.distribution","select":"chat_id",
                                    "chat_id":"in.("+",".join(targets)+")"})
    require({str(c["chat_id"]) for c in inventory} == targets, "INVENTORY")
    base = query("lists", {"owner_id":owner,"id":"eq."+cfg["id"],"active":"eq.true",
                           "mode":"eq.simple","select":"targets","limit":1})
    require(len(base)==1 and set(map(str,base[0]["targets"])).issuperset(targets), "LIST_CHANGED")
    for test in [{"created_at":"gte."+iso(now-3600)},{"state":"in.(queued,running)"}]:
        require(not query("jobs", {"owner_id":owner, "stats->>campaign_id":"eq."+meta["id"],
                                   "select":"id","limit":1,**test}), "RECENT_OR_ACTIVE")
    for cond in [{"state":"in.(queued,running)","stats->>campaign_id":"not.is.null"},
                 {"stats->>campaign_slot":"gte."+iso(now-900)}]:
        others = query("jobs", {"owner_id":owner,"select":"state,config->targets,slot:stats->>campaign_slot",
                                "limit":101,**cond})
        require(len(others)<=100, "JOB_REVIEW")
        for j in others:
            if j["state"] == "cancelled" or not targets.intersection(map(str,j.get("targets") or [])):
                continue
            require(j["state"] not in ("queued","running") and
                    abs(timestamp(j["slot"])-now)>=900, "CONFLICT")


def jobrow(job_id, owner):
    jobs = query("jobs", {"id":"eq."+job_id,"owner_id":owner,
                          "select":"id,state,stats,cursor,config->targets","limit":1})
    return jobs[0] if jobs else None


def enqueue(src, initial):
    with exclusive() as lock:
        snap, meta, item, button, card = validate(src)
        require(snap == initial and button == BLUE and card.get("button_style")=="primary","SOURCE_CHANGED")
        cid = meta["id"]
        payload = snap[PREFIX + cid]
        cfg = payload["config"]
        owner = "eq."+str(meta["owner_id"])
        job_id = ident(cid)
        old = jobrow(job_id, owner)
        if old:
            require(old["stats"].get("campaign_extra") is True and old["stats"]["campaign_id"] == cid,
                    "JOB_MISMATCH")
            return meta,cfg,item
        now = time.time()
        guard(meta, cfg, owner, now)
        active()
        require(read("manager_lease")==lock and validate(src)[0]==snap, "LOCK_CHANGED")
        slot = iso(time.time())
        record = {"id":job_id,"owner_id":meta["owner_id"],"list_id":cfg["id"],
                  "config":{**cfg,"campaign_expiry_hours":0},"items":[item],"state":"queued",
                  "run_at":slot,"stats":{"phase":"preflight","preflight_cursor":0,"campaign_id":cid,
                  "campaign_slot":slot,"campaign_extra":True,"campaign_revision":meta["content_revision"]}}
        jobs = query("jobs", {"on_conflict":"id","select":"id"},record)
        require(len(jobs)==1 and jobs[0]["id"]==job_id, "CHECK_RECEIPTS")
        print("YAS_QUEUED one extra delivery via existing scheduler",flush=True)
        # Same bookkeeping as campaign_extra. No change to next_at or the daily rotation.
        saved = {**meta,"last_job":job_id, "extra_runs":(meta.get("extra_runs") or 0)+1,"updated_at":slot}
        upd = db({"key":"eq."+META+cid,"select":"key"}, "PATCH",
                 {"value":json.dumps(saved,separators=(",",":"),ensure_ascii=False)})
        require(len(upd)==1 and json.loads(read(META+cid))==saved,"META_CONFIRMATION")
        return meta,cfg,item


def watch(src, meta, cfg, item):
    owner = "eq."+str(meta["owner_id"])
    job_id = ident(meta["id"])
    expected = set(map(str, cfg["targets"]))
    end = time.monotonic()+1200
    last = None
    while time.monotonic() < end:
        job = jobrow(job_id,owner)
        require(job and job["stats"].get("campaign_extra") is True
                and job["stats"]["campaign_id"] == meta["id"]
                and job["stats"]["campaign_revision"] == meta["content_revision"]
                and set(map(str,job["targets"]))==expected, "JOB_MISMATCH")
        state = job["state"]
        if state in ("complete","partial","review","cancelled"):
            break
        require(state in ("queued","running"),"STATE")
        status = (job["stats"].get("phase"), job["stats"].get("preflight_cursor",0), job["cursor"])
        if status != last:
            last = status
        time.sleep(9)
    else:
        raise SystemExit("YAS_IN_PROGRESS")
    receipts = query("receipts", {"job_id":"eq."+job_id,"item_key":"eq.item:"+str(item["id"]),
                                  "select":"chat_id,stage,message_id,proof","limit":101})
    verified = set()
    for row in receipts:
        proof = row.get("proof") or {}
        if (row["stage"]=="confirmed" and (row.get("message_id") or 0)>0 and
                proof.get("unique")==item["unique"] and proof.get("urls")==[GUIDE] and
                (proof.get("public_copy") or {}).get("buttons")==MARKUP["inline_keyboard"]):
            verified.add(str(row["chat_id"]))
    print("YAS_RECEIPTS",len(verified),"/",len(expected),state,flush=True)
    require(verified==expected and state=="complete" and len(receipts)==len(expected),"REVIEW_DELIVERY")
    _, saved, _, button, _ = validate(src)
    require(button==BLUE and saved["schedule"]==meta["schedule"] and saved["next_at"]==meta["next_at"],
            "VERIFY_SCHEDULE")
    print("YAS_SENT_VERIFIED primary guide caption all destinations")


if __name__=="__main__":
    try:
        scope()
        src, initial, _ = check()
        if sys.argv[1:]==["--enqueue"]:
            enqueue(src,initial)
        elif sys.argv[1:]==["--verify"]:
            snap,meta,item,button,card=validate(src)
            watch(src,meta,snap[PREFIX+meta["id"]]["config"],item)
        else:
            raise SystemExit("YAS_ACTION")
    except Exception as exc:
        raise SystemExit("YAS_STOP "+type(exc).__name__) from None

"""Continue the same job only for missing, unreserved deliveries after verification."""
from relay_now_20261221 import (DB, PREFIX, BLUE, MARKUP, ident, require, check, validate, GUIDE, scope, exclusive, query, iso, read)
import os, time, requests, re, html
from relay_release import tg
from relay_now_20261221 import timestamp
from relay_caption import TITLE, TIP, CALL

def observation(chat,item,start,stop):
    # Read the bot's own channel_post snapshots, only for this specific poster in this channel.
    key=os.environ['SUPABASE_SERVICE_ROLE_KEY']
    r=requests.get(DB.removesuffix("publish_settings")+"archive_keyboard_snapshots",
        params={"chat_id":"eq."+chat,"photo_unique":"eq."+item["unique"],"observed_at":"gte."+start,
                "select":"observed_at,markup","limit":3},
        headers={"apikey":key,"Authorization":"Bearer "+key},allow_redirects=False,timeout=12)
    if r.ok:
        found=[x for x in r.json() if x["markup"]==MARKUP and timestamp(x["observed_at"])<=stop]
        print("YAS_CHANNEL_POST_PROOFS",len(found),flush=True)
        if len(found)==1: return True
    profile=tg("getChat",{"chat_id":chat})
    require(str(profile["id"])==chat and profile["type"]=="channel","PROFILE")
    user=profile.get("username") or ""
    if not re.fullmatch("[a-zA-Z][a-zA-Z0-9_]{3,31}",user):
        print("YAS_NO_PUBLIC_PREVIEW")
        return False
    page=requests.get("https://t.me/s/"+user,timeout=(6,15),allow_redirects=False)
    if page.status_code!=200:
        print("YAS_PREVIEW_HTTP",page.status_code)
        return False
    parts=re.split('data-post="'+re.escape(user)+'/[0-9]+"',page.content.decode('utf-8'),flags=re.I)[1:]
    seen=0
    dates=[]
    for part in parts:
        date=re.search('<time[^>]+datetime="([^"]+)"',part)
        if not date: continue
        t=timestamp(date[1])
        dates.append(t)
        if t<timestamp(start) or t>stop:continue
        txt=html.unescape(re.sub(r'<[^>]+>','',part))
        if all(w in txt for w in [TITLE,TIP,CALL,"Voir le guide"]) and GUIDE in part and "tgme_widget_message_photo" in part:
            seen+=1
    print("YAS_PUBLIC_PROOFS",seen,"visible",len(dates),"window_included",bool(dates and min(dates)<timestamp(start)),"within",sum(timestamp(start)<=t<=stop for t in dates),flush=True)
    return seen==1



def remaining(src):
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
        require(j["state"]=="review" and confirmed==set(range(63)) and pending=={63}
                and missing=={64,65,66} and len(ids)==67 and j["cursor"]==63
                and meta["last_job"]==jid and timestamp(meta["next_at"])>time.time()+1800,
                "REVIEW_CHANGED")
        require(len(rs)==64 and all(r["stage"] in ["confirmed","reserved"] for r in rs),"STAGE")
        # Only the untouched tail. The original job remains under review, with all reservations intact.
        targets=[cfg["targets"][i] for i in sorted(missing)]
        require(not set(map(str,targets)).intersection(str(r["chat_id"]) for r in rs),"ALREADY_TRIED")
        owner="eq."+str(meta["owner_id"])
        follow=ident(meta["id"]+":untouched-tail")
        require(not query("jobs",{"owner_id":owner,"stats->>campaign_id":"eq."+meta["id"],
                "id":"neq."+jid,"created_at":"gte."+stats["campaign_slot"],"select":"id","limit":1}),"ALREADY_STARTED")
        require(read("manager_lease")==lock and validate(src)[0]==snap,"LOCK_LOST")
        now=iso(time.time())
        record={"id":follow,"list_id":cfg["id"],"owner_id":meta["owner_id"],
                "config":{**cfg,"targets":targets},"items":[item],"state":"queued","run_at":now,
                "stats":{"phase":"preflight","preflight_cursor":0,"campaign_id":meta["id"],
                         "campaign_slot":now,"campaign_extra":True,"campaign_revision":meta["content_revision"]}}
        saved=query("jobs",{"on_conflict":"id","select":"id"},record)
        require(saved==[{"id":follow}],"CHECK_TAIL")
        print("YAS_UNTOUCHED_ONLY",len(targets),flush=True)
    try:
        observed=observation(ids[63],item,stats["campaign_slot"],timestamp(j["updated_at"])+60)
        print("YAS_INDEPENDENT_CONFIRMATION",bool(observed),flush=True)
    except Exception as exc:
        print("YAS_OBSERVATION",type(exc).__name__,flush=True)
    for _ in range(48):
        row=query("jobs",{"id":"eq."+follow,"owner_id":owner,"select":"state,config->targets"})[0]
        require(row["targets"]==targets,"TAIL_CHANGED")
        if row["state"] not in ["running","queued"]: break
        time.sleep(6)
    sent=query("receipts",{"job_id":"eq."+follow,"select":"chat_id,message_id,stage,proof","limit":5})
    ok={str(r["chat_id"]) for r in sent if r["stage"]=="confirmed" and r["message_id"]>0
        and r["proof"].get("unique")==item["unique"] and r["proof"].get("urls")==[GUIDE]
        and (r["proof"].get("public_copy") or {}).get("buttons")==MARKUP["inline_keyboard"]}
    print("YAS_TAIL",row["state"],len(ok),"of",len(targets),"verified total",len(confirmed)+len(ok),flush=True)
    require(ok==set(map(str,targets)) and row["state"]=="complete","TAIL_REVIEW")
    _, saved, _, button,_=validate(src)
    require(button==BLUE and saved["next_at"]==meta["next_at"] and saved["schedule"]==meta["schedule"],"SCHEDULE")
    print("YAS_SCHEDULE_PRESERVED")


if __name__=="__main__":
    try:
        scope()
        src,_,_=check()
        remaining(src)
    except Exception as exc:
        raise SystemExit("YAS_STOP "+type(exc).__name__) from None

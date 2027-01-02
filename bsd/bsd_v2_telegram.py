#!/usr/bin/env python3
"""BSD V2 -> Telegram: 20h batch of night coupons plus normal daily windows.

Night coupons: 21h–05h local Togo time (UTC) grouped at 20h.
Cloudflare D1 unique(kind,ref_id,ref_date) prevents duplicate coupons.
"""
import argparse,json,os,time
from datetime import datetime,timedelta,timezone
from pathlib import Path
import requests
from bsd_h2h import _utc
from bsd_v2_estimated_odds import valid_standalone_prediction
from bsd_v2_publication_policy import eligible_feed_match, eligible_feed_selection
from bsd_v2_card import render as render_card
from bsd_v2_captions import single_caption,combo_caption,PARSE_MODE
from bsd_v2_combos import combo_ledger_ref
from bsd_v2_fixture_identity import quarantine_ambiguous
from bsd_v2_night import is_night_match,matches_for_night,batch_date
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent.parent/"scripts"))
from telegram_rich import post_photo
from telegram_ledger_gateway import Ledger

KIND="bsd_v2_hourly"
COMBO_KIND="bsd_v2_combo_hourly"
URL="https://mrxpronos.github.io/MrXPRONOS_App/pronos.html"
BOOKMAKERS_URL="https://mrxpronos.github.io/MrXPRONOS_App/bookmakers.html"

def action_buttons():
    return {"inline_keyboard":[
        [{"text":"Voir plus de coupons 🔥","url":URL}],
        [{"text":"S’inscrire ou réinitialiser son compte 🎯","url":BOOKMAKERS_URL}],
    ]}

def partner_pack(now=None):
    """Both image and affiliate buttons use the same UTC day rotation."""
    now=now or datetime.now(timezone.utc)
    return "1xbet_melbet" if now.date().toordinal()%2 == 0 else "1win_betwinner"

def prediction_action_buttons(pack=None):
    """Two colored partner links ONLY for pre-match single/night/combo coupons.

    Use the canonical URLs from config/partners.json to stay in sync with all
    other bookmaker promotions. The old action_buttons() remains unchanged
    for published winning-results messages.
    """
    from urllib.parse import urlsplit
    config_path=Path(__file__).resolve().parent.parent/"config/partners.json"
    try:
        partners=json.loads(config_path.read_text(encoding="utf-8"))["partners"]
        def checked_url(key):
            entry=partners[key]
            url=str(entry["url"]).strip()
            parsed=urlsplit(url)
            if entry.get("enabled") is False or parsed.scheme!="https" or not parsed.netloc:
                raise ValueError(f"Invalid or disabled affiliate partner: {key}")
            return url
        pack=pack or partner_pack()
        keys=("1xbet", "melbet") if pack=="1xbet_melbet" else ("1win", "betwinner") if pack=="1win_betwinner" else None
        if keys is None:raise ValueError("Unknown partner pack")
        first_url,second_url=(checked_url(key) for key in keys)
    except (KeyError,ValueError,OSError,TypeError) as exc:
        raise RuntimeError("Cannot build bookmaker CTA for prediction posts") from exc
    return {"inline_keyboard":[
        [
            {"text":"PARIEZ SUR "+keys[0].upper(),"url":first_url,"style":"primary"},
            {"text":"PARIEZ SUR "+keys[1].upper(),"url":second_url,"style":"primary"},
        ],
        [{"text":"Voir plus de coupons 🔥","url":URL}],
    ]}

def due(matches,now,min_minutes=60,max_minutes=120):
    selected=[]
    matches, _blocked = quarantine_ambiguous(matches)
    for m in matches:
        if not isinstance(m,dict) or m.get("source")!="bsd" or not eligible_feed_match(m):continue
        if is_night_match(m):continue
        if str(m.get("status","")).lower() not in ("notstarted","upcoming"):continue
        try:dt=_utc(str(m.get("event_date") or ""))
        except (ValueError,TypeError):continue
        delta=(dt-now).total_seconds()/60
        if m.get("recommendation_eligible") is not True:continue
        picks=[m.get("prediction") or {},*((m.get("predictions") or [])[1:2])]
        valid_price=any(p.get("recommendation_eligible") is True and eligible_feed_selection(m,p) and valid_standalone_prediction(p,False) and p.get("odds",0)>1.50
                        for p in picks if isinstance(p,dict))
        if (min_minutes<=delta<max_minutes and valid_price
                ):
            selected.append(m)
    return sorted(selected,key=lambda m:(m["event_date"],str(m["id"])))


def combos_due(matches,now):
    from bsd_v2_combos import build_combos,due_combos
    matches, _blocked = quarantine_ambiguous(matches)
    return due_combos(build_combos([m for m in matches if not is_night_match(m)]),now)


def expand_tickets(match):
    """Up to two separately tracked market picks for the same BSD fixture."""
    first=match.get("prediction") or {}
    picks=[first]
    for extra in (match.get("predictions") or [])[1:2]:
        if extra.get("selection_key")!=first.get("selection_key"):
            picks.append(extra)
    result=[]
    for idx,p in enumerate(picks):
        odds=p.get("odds")
        if (match.get("recommendation_eligible") is not True or
                p.get("do_not_send_to_telegram") or not eligible_feed_selection(match,p) or
                p.get("recommendation_eligible") is not True or
                not valid_standalone_prediction(p,False) or p["odds"]<=1.50):
            continue
        variant={**match,"prediction":p}
        if idx:
            variant["_telegram_selection_ref"]=str(match["id"])+":"+str(p["selection_key"])
        result.append(variant)
    return result


def headers(key):
    return {"apikey":key,"Authorization":"Bearer "+key,
            "Content-Type":"application/json",
            "Prefer":"return=representation,resolution=ignore-duplicates"}


def claim(session,base,key,match,chat_id):
    # One row per channel+match, anchored in the existing unique index.
    # Only the insert winner will send. This is at-most-once for this channel,
    # with a possible missed delivery if the runner crashes after claiming.
    event_id=str(match.get("_telegram_selection_ref") or match["id"])
    ref=chat_id+":"+event_id
    date=match["date"]
    payload={"kind":KIND,"ref_id":ref,"ref_date":date,"validation_sent":False}
    r=session.post(base.rstrip("/")+"/rest/v1/telegram_sent",
                   params={"on_conflict":"kind,ref_id,ref_date"},
                   headers=headers(key),json=payload,timeout=30)
    r.raise_for_status()
    rows=r.json()
    return isinstance(rows,list) and len(rows)>0


def release_failed_claim(session,base,key,match,chat_id):
    # Autorise le réessai lors du prochain cron si Telegram a rejeté l'envoi.
    # Un timeout après acceptation par Telegram reste intrinsèquement ambigu.
    params={"kind":"eq."+KIND,"ref_id":"eq."+chat_id+":"+str(match.get("_telegram_selection_ref") or match["id"]),
            "ref_date":"eq."+match["date"]}
    h=headers(key)
    r=session.delete(base.rstrip("/")+"/rest/v1/telegram_sent",
                     params=params,headers=h,timeout=30)
    r.raise_for_status()


# A second chance after a late scheduler tick. Never add a fixture in play.
MIN_LEAD = timedelta(minutes=15)
LOW_WINDOW = timedelta(minutes=65)


def used_fixtures(history, chat, now):
    """Include reservations as well as deliveries. A timeout is not a rejection."""
    from bsd_v2_combos import parse_combo_ledger_ref
    if history is None:
        from d1_publication_ledger import D1Ledger
        history = D1Ledger()
    result = history.query(
        "SELECT kind,ref_id FROM telegram_sent WHERE kind IN (?,?) "
        "AND ref_date BETWEEN ? AND ? AND substr(ref_id,1,length(?))=? LIMIT 1001",
        (KIND, COMBO_KIND, (now.date()-timedelta(days=1)).isoformat(),
         (now.date()+timedelta(days=2)).isoformat(), chat+":", chat+":"))
    rows = result["results"]
    if not isinstance(rows, list) or len(rows) > 1000:
        raise RuntimeError("Incomplete coupon history")
    used = set()
    for row in rows:
        ref = row["ref_id"]
        if row["kind"] == COMBO_KIND:
            parsed = parse_combo_ledger_ref(ref)
            if not parsed or not parsed["legs"] or parsed["chat"] != chat:
                raise RuntimeError("Unknown recent combo identity")
            used.update(leg["id"] for leg in parsed["legs"])
        else:
            prefix = chat + ":bsd:"
            ident = ref.removeprefix(prefix).split(":")[0]
            if not ref.startswith(prefix) or not ident.isdigit():
                raise RuntimeError("Unknown recent single identity")
            used.add("bsd:" + ident)
    return used


def low_pool(matches, now):
    """Only approved picks can enter the pair-first or fallback paths."""
    from bsd_v2_combos import choose_leg, match_selections
    pool = []
    for match in matches:
        if match.get("source") != "bsd" or match.get("status") not in ("notstarted", "upcoming"):
            continue
        if not eligible_feed_match(match) or match.get("recommendation_eligible") is not True:
            continue
        if expand_tickets(match):  # Already covered by a regular standalone pick.
            continue
        try:
            kickoff = _utc(match["event_date"])
        except (KeyError, ValueError, TypeError):
            continue
        if kickoff - now < MIN_LEAD:
            continue
        if is_night_match(match) and batch_date(now) is None:
            continue
        picks = [p for p in match_selections(match)
                 if p.get("recommendation_eligible") is True and not p.get("do_not_send_to_telegram")]
        if not picks or match.get("do_not_send_to_telegram"):
            continue
        leg = choose_leg({**match, "prediction": picks[0], "predictions": picks})
        if leg is None:
            continue
        # Retain the original market identity for the later results workflow.
        if leg["prediction"]["selection_key"] != match["prediction"].get("selection_key"):
            leg["_telegram_selection_ref"] = match["id"] + ":" + leg["prediction"]["selection_key"]
        pool.append(leg)
    return pool


def low_plan(pool, now, used):
    """Pair first across the full horizon, then send one unpaired pick per fixture."""
    from bsd_v2_combos import build_combos, due_combos
    remaining = [m for m in pool if m["id"] not in used]
    day = [m for m in remaining if not is_night_match(m)]
    night = matches_for_night(remaining, now)
    pairs = build_combos(day)
    night_pairs = build_combos(night)
    paired = {leg["id"] for pair in pairs + night_pairs for leg in pair["legs"]}
    combos = due_combos(pairs, now, min_minutes=15) + night_pairs
    singles = []
    for leg in day + night:
        if leg["id"] in paired or leg.get("combo_only"):
            continue
        if not is_night_match(leg) and _utc(leg["event_date"]) - now >= LOW_WINDOW:
            continue
        if valid_standalone_prediction(leg["prediction"], False):
            singles.append(leg)
    return singles, combos


class PreparationFailed(Exception):
    """No Telegram request was made."""


def confirmed_rejection(exc):
    if isinstance(exc, PreparationFailed):
        return True
    response = exc.response
    if response is None or response.status_code not in (400, 401, 403, 404, 429):
        return False
    try:
        body = response.json()
    except ValueError:
        return False
    return (isinstance(body, dict) and body.get("ok") is False
            and body.get("error_code") == response.status_code)


def send_one(session,token,chat_id,match,*,night=False):
    # Telegram envoie la photo générée depuis le PNG du ballon et des données BSD.
    # Pas de capture de ticket de bookmaker et aucune cote inventée.
    from tempfile import TemporaryDirectory
    with TemporaryDirectory() as directory:
        try:
            image=render_card(match,Path(directory)/"coupon.png")
            from bsd_v2_telegram_banner import attach_banner
            pack=partner_pack()
            image=attach_banner(image,pack=pack)
            tier=str((match.get("prediction") or {}).get("signal_tier") or match.get("signal_tier") or "QUALIFIE")
            caption=("🏅 " + tier + "\n" + single_caption(match,night=night))
            markup=prediction_action_buttons(pack)
        except Exception as exc:
            raise PreparationFailed from exc
        return post_photo(session,token,chat_id,image,caption,markup,timeout=60)

def combo_ledger_match(combo):
    return {"id":combo["id"],"date":combo["date"]}


def send_combo(session,token,chat,combo,*,night=False):
    from tempfile import TemporaryDirectory
    from bsd_v2_combo_card import render_combo
    with TemporaryDirectory() as directory:
        try:
            photo=render_combo(combo,Path(directory)/"combine.png",session=session)
            from bsd_v2_telegram_banner import attach_banner
            pack=partner_pack()
            photo=attach_banner(photo,pack=pack)
            caption=combo_caption(combo,night=night)
            markup=prediction_action_buttons(pack)
        except Exception as exc:
            raise PreparationFailed from exc
        return post_photo(session,token,chat,photo,caption,markup,timeout=60)

def process(data, now, *, session, token, chat_ids, ledger, history=None, dry_run=False):
    """A single planner for simulations and live runs. Only real runs reserve keys."""
    if data.get("source") != "bsd" or data.get("model_version") != "bsd-v2-isolated":
        raise ValueError("Production JSON is not BSD V2")
    safe, blocked = quarantine_ambiguous(data["matches"])
    safe = [m for m in safe if isinstance(m, dict) and not m.get("do_not_send_to_telegram")
            and not m.get("is_finished")]
    night = [m for m in matches_for_night(safe, now)
             if eligible_feed_match(m) and _utc(m["event_date"]) - now >= MIN_LEAD]
    regular = [p for m in due(safe, now, min_minutes=15) + night for p in expand_tickets(m)]
    pool = low_pool(safe, now)
    ready = any(is_night_match(m) or _utc(m["event_date"]) - now < LOW_WINDOW for m in pool)
    today = [m for m in safe if m.get("date") == now.date().isoformat()]
    report = dict(due=0, sent=0, already_claimed=0, errors=0,
                  cross_native_fixture_ids_quarantined=len(blocked), night_matches=len(night),
                  night_picks_sent=0, night_combos_sent=0, combos_due=0, combos_sent=0,
                  combos_claimed=0, fallback_due=0, fallback_sent=0, released=0,
                  feed_today=len(today), previously_used=0)
    if dry_run:
        report["preview"] = []
    for chat in chat_ids:
        extra, combos = [], []
        if ready:
            try:
                used = set() if dry_run else used_fixtures(history, chat, now)
                report["previously_used"] += len({m["id"] for m in pool} & used)
                extra, combos = low_plan(pool, now, used)
            except Exception as exc:
                report["errors"] += 1
                print("BSD_COUPON_HISTORY_ERROR", type(exc).__name__)
        report["due"] += len(regular) + len(extra)
        report["fallback_due"] += len(extra)
        report["combos_due"] += len(combos)
        for kind, tickets in ((COMBO_KIND, combos), (KIND, regular + extra)):
            combo = kind == COMBO_KIND
            for ticket in tickets:
                is_night = is_night_match(ticket["legs"][0] if combo else ticket)
                fallback = not combo and ticket["prediction"]["odds"] <= 1.50
                if dry_run:
                    report["preview"].append({"id": ticket["id"], "kickoff": ticket["event_date"],
                                              "type": "combo" if combo else "fallback" if fallback else "single"})
                    continue
                try:
                    event = ticket.get("_telegram_selection_ref") or ticket["id"]
                    ref = combo_ledger_ref(chat, ticket) if combo else chat + ":" + str(event)
                    key = (kind, ref, str(ticket["date"]))
                    if not ledger.claim(*key):
                        report["combos_claimed" if combo else "already_claimed"] += 1
                        continue
                    sender = send_combo if combo else send_one
                    try:
                        message_id = sender(session, token, chat, ticket, night=is_night)
                    except (PreparationFailed, requests.HTTPError) as failure:
                        if confirmed_rejection(failure) and ledger.release(*key):
                            report["released"] += 1
                        raise
                    # Never release after an uncertain send or acknowledgement.
                    ledger.mark(*key, message_id=message_id)
                    report["combos_sent" if combo else "sent"] += 1
                    if fallback:
                        report["fallback_sent"] += 1
                    if is_night:
                        report["night_combos_sent" if combo else "night_picks_sent"] += 1
                    time.sleep(.3)
                except Exception as exc:
                    report["errors"] += 1
                    print("TELEGRAM_BSD_ERROR", ticket["id"], type(exc).__name__)
    if report["errors"]:
        state = "error"
    elif report["sent"] + report["combos_sent"]:
        state = "sent"
    elif report["due"] + report["combos_due"]:
        state = "preview" if dry_run else "already_reserved"
    elif not today:
        state = "no_selection_today"
    elif report["previously_used"]:
        state = "no_new_ticket_due"
    else:
        state = "outside_window_or_not_eligible"
    report["state"] = state
    return report

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--data",default="data.json")
    p.add_argument("--dry-run",action="store_true")
    args=p.parse_args()
    data=json.loads(Path(args.data).read_text(encoding="utf-8"))
    now=datetime.now(timezone.utc)
    if data.get('source') != 'bsd' or data.get('model_version') != 'bsd-v2-isolated':
        raise RuntimeError('Le fichier de pronostics du site ne provient pas de BSD V2')
    generated = _utc(str(data.get('generated_at') or ''))
    if generated > now + timedelta(minutes=5):
        raise RuntimeError("Date de génération BSD V2 incohérente")
    if now - generated > timedelta(hours=36):
        raise RuntimeError('Pronostics BSD V2 trop anciens: Telegram ne diffuse pas un ancien fichier')
    if args.dry_run:
        report=process(data, now, session=None, token=None, chat_ids=["preview"],
                       ledger=None, dry_run=True)
        print("BSD_TELEGRAM_DRY_RUN:", json.dumps(report))
        if report["errors"]:
            raise SystemExit("Coupon simulation failed")
        return
    token=os.getenv("TELEGRAM_BOT_TOKEN")
    chat=os.getenv("TELEGRAM_CHAT_ID")
    if not all((token,chat)):raise RuntimeError("Missing Telegram secrets")
    ledger=Ledger()
    report=process(data,now,session=requests.Session(),token=token,
                   chat_ids=[chat],ledger=ledger)
    print("BSD_V2_TELEGRAM:",json.dumps(report))
    if report["errors"]:raise SystemExit("Telegram delivery errors; investigate ledger")


if __name__=="__main__":
    main()

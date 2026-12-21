"""Apply the approved Telegram caption to the existing Yas poster only."""
import json
import os
import sys
import time
from uuid import uuid4
from datetime import datetime, timezone
from relay_release import (STAGE, GUIDE, BUTTON, active, db, lease, read, require, routing, tg, PREFIX)

TITLE = "Envie de mégas gratuits sur Yas App ?"
QUOTE = "📲 Découvre comment profiter des bonus Internet grâce au parrainage Yas App."
TIP = "Un guide simple pour t’accompagner étape par étape."
CALL = "Clique sur le bouton ci-dessous pour en profiter !"
CAPTION = f"🎁 {TITLE}\n\n{QUOTE}\n\n🔥 {TIP}\n\n👇 {CALL}"
KEYBOARD = {"inline_keyboard": [[{"text": BUTTON, "url": GUIDE}]]}


def units(text):
    return len(text.encode("utf-16-le")) // 2


def span(kind, target):
    require(CAPTION.count(target) == 1, "AMBIGUOUS_SPAN")
    return {"type": kind, "offset": units(CAPTION.split(target)[0]), "length": units(target)}


ENTITIES = [span("bold", TITLE), span("blockquote", QUOTE),
            span("bold", "bonus Internet"), span("italic", "parrainage Yas App."),
            span("italic", TIP), span("bold", CALL)]


def preview(item):
    result = tg("editMessageCaption", {"chat_id": STAGE, "message_id": 1824, "caption": CAPTION,
                "caption_entities": json.dumps(ENTITIES), "reply_markup": json.dumps(KEYBOARD)})
    require(result.get("message_id") == 1824 and result["chat"]["id"] == STAGE
            and result.get("photo") and result["photo"][-1]["file_unique_id"] == item["unique"]
            and result["caption"] == CAPTION and result["reply_markup"] == KEYBOARD, "PREVIEW_MISMATCH")
    actual = result.get("caption_entities", [])
    spans = lambda rows: sorted((e["offset"], e["length"], e["type"]) for e in rows)
    require(spans(actual) == spans(ENTITIES), "CAPTION_ENTITIES_MISMATCH")
    print("YAS_TELEGRAM_VERIFIED photo caption bold italic blockquote guide https://t.me/predict_mrxp/1824")


def check():
    active()
    bot = tg("getMe")
    require(bot["username"].lower() == "mrxpronos_canal_bot", "BOT")
    src = tg("getChat", {"chat_id": "@mrxpronosfr"})
    require(src["type"] == "channel" and src["username"].lower() == "mrxpronosfr", "MAIN")
    test = tg("getChat", {"chat_id": STAGE})
    require(test["id"] == STAGE and test["type"] == "channel" and
            test["username"].lower() == "predict_mrxp", "STAGING")
    snap, meta, (item, button, card) = routing(src["id"])
    require(button["text"] == BUTTON and button["url"] == GUIDE, "LINK_DRIFT")
    require(units(CAPTION) <= 1024, "CAPTION_LENGTH")
    if item.get("relay_source"):
        print("YAS_RENDERER_RELAY")
    else:
        p = snap[PREFIX + meta["id"]]
        cfg = p["config"]
        print("YAS_RENDERER_SIMPLE" if not any(cfg.get(k) for k in ("clean","style","footer","channel_profiles"))
              else "YAS_RENDERER_PROFILE")
    return src["id"], snap, item


def apply_caption(source, initial):
    for attempt in range(16):
        before = read("manager_lease")
        if json.loads(before)["until"] <= time.time()*1000:
            break
        if attempt == 15:
            raise SystemExit("YAS_BUSY")
        time.sleep(2)
    lock = json.dumps({"token": str(uuid4()), "until": int(time.time()*1000)+600000}, separators=(",", ":"))
    lease(before, lock)
    try:
        active()
        snap, meta, (item, button, card) = routing(source)
        require(snap == initial and item.get("relay_source") and card is not None, "CAMPAIGN_CHANGED")
        require(item["unique"] == card["photo"]["unique"] and item["file"] == card["photo"]["file"]
                and button == {"text": BUTTON, "url": GUIDE} and card["button"] == BUTTON, "POSTER_CHANGED")
        item.update(raw=CAPTION, caption_entities=ENTITIES)
        card.update(caption=CAPTION, caption_entities=ENTITIES)
        stamp = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        meta["content_revision"] = str(uuid4())
        meta["updated_at"] = stamp
        meta["audit"] = (meta.get("audit") or [])[-99:] + [{"at": stamp, "changes": ["content_revision"]}]
        rows = [{"key": k, "value": json.dumps(v, ensure_ascii=False, separators=(",", ":"))}
                for k, v in snap.items()]
        require(len(rows) == 3 and read("manager_lease") == lock, "LOCK_LOST")
        saved = db({"on_conflict": "key", "select": "key"}, "POST", rows)
        require({r["key"] for r in saved} == set(snap), "SAVE_UNCERTAIN")
        after, state, (live, cta, saved_card) = routing(source)
        require(after == snap and live["raw"] == saved_card["caption"] == CAPTION
                and live["caption_entities"] == saved_card["caption_entities"] == ENTITIES
                and cta == button and state["status"] == "active", "RECEIPT_UNCERTAIN")
        print("YAS_PRODUCTION_VERIFIED caption styles photo button schedule targets")
    finally:
        lease(lock, '{"token":"","until":0}')


if __name__ == "__main__":
    try:
        require(os.environ.get("GITHUB_RUN_ATTEMPT") == "1" and
                os.environ.get("GITHUB_REF") == "refs/heads/campaign/yas-relay-20261221", "SCOPE")
        source, initial, item = check()
        if sys.argv[1:] == ["--preview"]:
            preview(item)
        elif sys.argv[1:] == ["--apply"]:
            apply_caption(source, initial)
        else:
            raise SystemExit("YAS_ACTION")
    except Exception as exc:
        raise SystemExit("YAS_STOP " + type(exc).__name__) from None

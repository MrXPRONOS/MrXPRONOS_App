"""Set the native blue button on the one existing Yas relay and its preview."""
import json
import os
import time
from contextlib import contextmanager
from datetime import datetime, timezone
from uuid import uuid4

from relay_caption import CAPTION, ENTITIES, check
from relay_release import (STAGE, BUTTON, GUIDE, active, db, read, lease, tg,
                           routing, require, PREFIX, META)

BLUE = {"text": BUTTON, "url": GUIDE, "style": "primary"}
MARKUP = {"inline_keyboard": [[BLUE]]}


def iso(t):
    return datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


@contextmanager
def exclusive():
    for _ in range(30):
        before = read("manager_lease")
        if json.loads(before)["until"] <= time.time()*1000:
            break
        time.sleep(2)
    else:
        raise SystemExit("YAS_BUSY")
    lock = json.dumps({"token": str(uuid4()), "until": int(time.time()*1000)+600000}, separators=(",", ":"))
    lease(before, lock)
    try:
        active()
        yield lock
    finally:
        lease(lock, '{"token":"","until":0}')


def validate(src):
    snap, meta, (item, cta, card) = routing(src)
    p = snap[PREFIX + meta["id"]]
    require(card and item.get("relay_source") and len(p["items"]) == 1 and
            card["source"]["message_id"] == 7198 and item["custom_buttons"] == [cta]
            and cta["text"] == card["button"] == BUTTON and cta["url"] == GUIDE
            and item["raw"] == card["caption"] == CAPTION
            and item["caption_entities"] == card["caption_entities"] == ENTITIES
            and item["file"] == card["photo"]["file"] and item["unique"] == card["photo"]["unique"],
            "UNEXPECTED_RELAY")
    targets = list(map(str, p["config"]["targets"]))
    require(0 < len(targets) <= 100 and len(targets) == len(set(targets))
            and str(src) not in targets and str(STAGE) not in targets
            and meta.get("rights_ack") is True, "ROUTE_CHECK")
    return snap, meta, item, cta, card


def stage(item):
    m = tg("editMessageReplyMarkup", {"chat_id": STAGE, "message_id": 1824,
                                     "reply_markup": json.dumps(MARKUP)})
    spans = lambda rows: sorted((e["type"], e["offset"], e["length"]) for e in rows)
    require(m["chat"]["id"] == STAGE and m["message_id"] == 1824 and m["reply_markup"] == MARKUP
            and m["photo"][-1]["file_unique_id"] == item["unique"] and m["caption"] == CAPTION
            and spans(m["caption_entities"]) == spans(ENTITIES), "PREVIEW_REJECTED")
    print("YAS_PREVIEW_OK primary photo caption entities https://t.me/predict_mrxp/1824", flush=True)


def apply():
    src, initial, item = check()
    snap, meta, _, cta, card = validate(src)
    require(snap == initial, "CONCURRENT_CHANGE")
    if cta != BLUE:
        stage(item)
    with exclusive() as lock:
        snap, meta, _, button, card = validate(src)
        require(snap == initial, "CHANGED")
        if button != BLUE or card.get("button_style") != "primary":
            button.update(BLUE)
            card["button_style"] = "primary"
            stamp = iso(time.time())
            meta.update(content_revision=str(uuid4()), updated_at=stamp)
            meta["audit"] = (meta.get("audit") or [])[-99:] + [{"at":stamp,"changes":["content_revision"]}]
            rows = [{"key": k, "value": json.dumps(v, ensure_ascii=False, separators=(",", ":"))}
                    for k,v in snap.items()]
            require(len(rows) == 3 and read("manager_lease") == lock, "LOCK_LOST")
            saved = db({"on_conflict":"key","select":"key"}, "POST", rows)
            require({r["key"] for r in saved} == set(snap), "SAVE_UNCERTAIN")
        after, state, _, btn, _ = validate(src)
        require(after == snap and btn == BLUE and
                state["next_at"] == initial[META + meta["id"]]["next_at"], "RECEIPT_UNCERTAIN")
        print("YAS_BLUE_VERIFIED daily schedule unchanged")
        if datetime.fromisoformat(state["next_at"]).timestamp() - time.time() < 3600:
            print("YAS_REGULAR_SLOT_NEAR")


def scope():
    require(os.environ.get("GITHUB_RUN_ATTEMPT") == "1" and
            os.environ.get("GITHUB_REF") == "refs/heads/campaign/yas-relay-20261221", "SCOPE")


if __name__ == "__main__":
    try:
        scope()
        apply()
    except Exception as exc:
        raise SystemExit("YAS_STOP " + type(exc).__name__) from None

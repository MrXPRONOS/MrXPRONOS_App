"""Envoi ponctuel du guide de Noël, sans modifier la campagne quotidienne."""
import datetime as dt
import os
import re
import sys
import time
from collections import Counter
from xml.etree import ElementTree

import requests
import send_cinema_ebook_and_folder as daily
from telegram_ebook_offer import SALE_CAPTION, GUIDE_URL

DAY = "2026-12-20"
CAMPAIGN = daily.EBOOK_CAMPAIGN_PREFIX + DAY
TEXT = "".join(ElementTree.fromstring("<caption>" + SALE_CAPTION + "</caption>").itertext())


def receipts(db):
    response = db.session.get(db.base + "/rest/v1/" + daily.RECEIPTS, params={
        "select": "channel_id,delivery_status,message_id",
        "campaign_id": "eq." + CAMPAIGN, "bot_id": "eq." + str(daily.BOT_ID),
        "limit": "1000",
    }, timeout=(8, 25), allow_redirects=False)
    if response.status_code != 200:
        raise daily.SafeFailure("Ledger unavailable")
    records = response.json()
    if not isinstance(records, list) or len(records) >= 1000:
        raise daily.SafeFailure("Incomplete ledger")
    keyed = {r["channel_id"]: r for r in records}
    if len(keyed) != len(records):
        raise daily.SafeFailure("Duplicate receipt")
    return keyed


def validate_message(msg, cid, mid):
    rows = (msg.get("reply_markup") or {}).get("inline_keyboard", [])
    kinds = {e["type"] for e in msg.get("caption_entities", [])}
    return (msg.get("chat", {}).get("id") == cid and msg.get("message_id") == mid
            and msg.get("photo") and msg.get("caption", "").split() == TEXT.split()
            and {"bold", "italic", "blockquote"} <= kinds
            and len(rows) == len(rows[0]) == 1 and rows[0][0].get("url") == GUIDE_URL
            and rows[0][0].get("text") == "Télécharger mon guide")


def deliver(db, bot, cid, record):
    if not bot.can_post(cid):
        return "permission_missing", None
    if record is not None:
        mid = record.get("message_id")
        if record["delivery_status"] != "sent" or type(mid) is not int or mid <= 0:
            return "held", None
        # Actualiser uniquement le message du guide dont l'envoi du jour est confirmé.
        response = bot.http.post(bot.base + "editMessageCaption", json={
            "chat_id": cid, "message_id": mid, "caption": daily.EBOOK_CAPTION,
            "parse_mode": "HTML", "reply_markup": daily.EBOOK_BUTTONS,
        }, timeout=(8, 40), allow_redirects=False)
        payload = response.json()
        if response.status_code == 400 and "message is not modified" in str(payload.get("description", "")).lower():
            return "unchanged", mid
        if not response.ok or payload.get("ok") is not True:
            return "edit_http_" + str(response.status_code), None
        if not validate_message(payload["result"], cid, mid):
            return "check_edit", None
        return "updated", mid

    # La même réservation atomique que le cron empêche tout second envoi.
    if not db.reserve(CAMPAIGN, cid):
        return "concurrent_claim", None
    result = {}
    def remember(response, **kwargs):
        if response.ok:
            result.update(response.json().get("result") or {})
    bot.http.hooks["response"].append(remember)
    try:
        mid = bot.send_media(cid, "ebook")
    except daily.SafeFailure as exc:
        reason = str(exc)
        state = "uncertain" if reason in ("telegram_transport_uncertain", "telegram_missing_message_id") else "failed"
        db.mark(CAMPAIGN, cid, state, reason=reason)
        return state, None
    finally:
        bot.http.hooks["response"].remove(remember)
    if result.get("chat", {}).get("id") != cid or mid <= 0:
        db.mark(CAMPAIGN, cid, "uncertain", reason="receipt_mismatch")
        return "uncertain", None
    marked = db.mark(CAMPAIGN, cid, "sent", msg_id=mid)
    if not validate_message(result, cid, mid):
        return "check_send", None
    return ("sent" if marked else "sent_ledger_warning"), mid


def main():
    if (os.environ.get("GITHUB_REF") != "refs/heads/campaign/telegram-guide-noel-20261220"
            or os.environ.get("GITHUB_EVENT_NAME") != "push" or os.environ.get("GITHUB_RUN_ATTEMPT") != "1"
            or dt.datetime.now(dt.timezone.utc).date().isoformat() != DAY):
        raise daily.SafeFailure("Invalid run context")
    daily.validate_files()
    if daily.EBOOK_CAPTION != SALE_CAPTION or daily.EBOOK_IMAGE.name != "affiche-promo-444-fcfa.jpg":
        raise daily.SafeFailure("Wrong offer")
    db = daily.Storage()
    targets = [t for t in db.fetch_targets() if t["channel_id"] != -1004366833281
               and str(t.get("public_username") or "").lstrip("@").lower() != "predict_mrxp"]
    if not targets:
        raise daily.SafeFailure("No eligible recipients")
    bot = daily.Telegram()
    bot.verify_identity()
    records = receipts(db)
    print("GUIDE_BEFORE", len(targets), dict(Counter(
        records.get(t["channel_id"], {}).get("delivery_status", "new") for t in targets)))
    stats = Counter()
    public = private = 0
    for index, target in enumerate(targets, 1):
        cid = target["channel_id"]
        try:
            status, mid = deliver(db, bot, cid, records.get(cid))
        except (daily.SafeFailure, requests.RequestException, ValueError, KeyError, TypeError):
            status, mid = "unconfirmed", None
        stats[status] += 1
        print("GUIDE_RESULT", index, status)
        if mid is not None:
            if target["is_private"]:
                private += 1
            else:
                public += 1
                handle = target["public_username"].lstrip("@")
                if re.fullmatch(r"[A-Za-z0-9_]{4,32}", handle):
                    print("GUIDE_PUBLIC", "https://t.me/" + handle + "/" + str(mid))
        if index < len(targets):
            time.sleep(1.1)
    print("GUIDE_TOTAL", dict(stats), "public", public, "private", private)
    return int(any(key not in ("sent", "updated", "unchanged") for key in stats))


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        print("GUIDE_ABORT", type(exc).__name__)
        sys.exit(1)

"""Aperçu unique de l'affiche Yas App dans le seul canal de test."""
import json
import os
from pathlib import Path
from xml.etree import ElementTree

import requests
from telegram_test_guard import validate_test_channel

CHANNEL = "@predict_mrxp"
CHAT_ID = -1004366833281
PHOTO = Path(__file__).resolve().parent / "assets" / "affiche.png"
CODE = "AAXASCHR"
REFERRAL_URL = "https://digitalselfcare.app.link/xZplkbvfi8b"

CAPTION = (
    "🎁 <b>TON BONUS INTERNET SUR YAS APP</b>\n\n"
    "<blockquote>🆕 <b>1 Go + 250 Mo</b>\n"
    "<i>Nouveau sur Yas App ?</i> Inscris-toi via mon lien.\n\n"
    "📲 <b>250 Mo supplémentaires</b>\n"
    f"<i>Déjà sur Yas App ?</i> Utilise le code <b>{CODE}</b>.</blockquote>\n\n"
    "<i>Offre soumise aux conditions de Yas.</i>"
)
KEYBOARD = {
    "inline_keyboard": [
        [{"text": "🎁 Rejoindre Yas App", "url": REFERRAL_URL}],
        [{"text": "📋 Copier le code AAXASCHR", "copy_text": {"text": CODE}}],
    ]
}


def main():
    if (os.getenv("GITHUB_EVENT_NAME") != "push" or os.getenv("GITHUB_RUN_ATTEMPT") != "1"
            or os.getenv("GITHUB_REF") != "refs/heads/campaign/yas-preview-20261220"):
        raise SystemExit("Preview blocked outside the one-time run")
    if len(CAPTION) > 1024 or PHOTO.read_bytes()[:8] != b"\x89PNG\r\n\x1a\n":
        raise SystemExit("Invalid preview")
    plain = "".join(ElementTree.fromstring("<caption>" + CAPTION + "</caption>").itertext())
    token = os.getenv("TELEGRAM_TEST_GUARD_BOT_TOKEN", "").strip()
    channel = os.getenv("TELEGRAM_TEST_CHAT_ID", CHANNEL).strip()
    if channel not in (CHANNEL, str(CHAT_ID)) or not token:
        raise SystemExit("Missing test bot or invalid destination")
    dest = validate_test_channel(channel, token)
    if dest["chat_id"] != CHAT_ID or dest["username"] != CHANNEL[1:] or not dest["can_post"]:
        raise SystemExit("Test channel mismatch")
    print("YAS_TEST_DESTINATION_VERIFIED")
    with PHOTO.open("rb") as photo:
        try:
            response = requests.post("https://api.telegram.org/bot" + token + "/sendPhoto",
                data={"chat_id": str(CHAT_ID), "caption": CAPTION, "parse_mode": "HTML",
                      "reply_markup": json.dumps(KEYBOARD, ensure_ascii=False)},
                files={"photo": (PHOTO.name, photo, "image/png")}, timeout=(10, 60),
                allow_redirects=False)
            payload = response.json()
        except (requests.RequestException, ValueError):
            raise SystemExit("YAS_UNCONFIRMED Do not replay") from None
    if not response.ok or not payload.get("ok"):
        raise SystemExit("YAS_REJECTED " + str(payload.get("description", "")).replace(token, "***")[:140])
    msg = payload["result"]
    if msg.get("chat", {}).get("id") != CHAT_ID or not isinstance(msg.get("message_id"), int):
        raise SystemExit("YAS_UNCONFIRMED receipt")
    print("YAS_SENT https://t.me/predict_mrxp/" + str(msg["message_id"]))
    rows = msg.get("reply_markup", {}).get("inline_keyboard", [])
    entities = [e["type"] for e in msg.get("caption_entities", [])]
    correct_buttons = (len(rows) == 2 and all(len(row) == 1 for row in rows)
                       and rows[0][0].get("url") == REFERRAL_URL
                       and rows[1][0].get("copy_text", {}).get("text") == CODE
                       and all(row[0]["text"] == expected[0]["text"]
                               for row, expected in zip(rows, KEYBOARD["inline_keyboard"])))
    print("YAS_STATUS", bool(msg.get("photo")), entities, len(rows), correct_buttons)
    if (not correct_buttons or not {"bold", "italic", "blockquote"}.issubset(entities)
            or not msg.get("photo") or msg.get("caption", "").split() != plain.split()):
        raise SystemExit("YAS_CHECK_RECEIPT Do not resend")
    print("YAS_VERIFIED photo caption referral copy_code")


if __name__ == "__main__":
    main()

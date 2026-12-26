#!/usr/bin/env python3
"""Send or edit a channel-sale promotion ONLY in the approved Telegram test channel."""

import argparse
import hashlib
import json
import os
from pathlib import Path
from urllib.parse import quote

import requests
from scripts.telegram_test_guard import TestChannelGuardError, validate_test_channel

DESTINATION = "@predict_mrxp"
TEST_MESSAGE_ID = 1838
POSTER = Path(__file__).with_name("poster.png")
POSTER_SHA256 = "4d6611cd39d1c7e140398c83a21414f7114afdc27d4433f11b6554d248b4c92e"
DRAFT = "Coucou, je veux voir les canaux Telegram disponibles et leurs prix."
CONTACT_URL = "https://t.me/mr_xpronos?text=" + quote(DRAFT, safe="")
CAPTION = (
    "<b>VENTE DE CANAUX TELEGRAM</b> 🔥\n\n"
    "<blockquote>🚀 <i>Lance ton projet avec une communauté déjà constituée, sans partir de zéro !</i></blockquote>\n\n"
    "👇 <b>Découvre les canaux disponibles et leurs prix.</b>\n\n"
    f'📩 <b>Contact :</b> <a href="{CONTACT_URL}">@mr_xpronos</a>'
)
KEYBOARD = {"inline_keyboard": [[{
    "text": "Voir les canaux et les prix",
    "url": CONTACT_URL,
    "style": "primary",
}]]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--edit-existing", action="store_true")
    args = parser.parse_args()
    if hashlib.sha256(POSTER.read_bytes()).hexdigest() != POSTER_SHA256:
        raise SystemExit("Affiche manquante ou différente de la version validée.")
    if args.dry_run:
        print(json.dumps({"destination": DESTINATION, "caption": CAPTION,
                          "reply_markup": KEYBOARD,
                          "edit_message_id": TEST_MESSAGE_ID if args.edit_existing else None}, ensure_ascii=False))
        return
    token = os.environ.get("FOOTBALL_NEWS_BOT_TOKEN", "").strip()
    try:
        route = validate_test_channel(DESTINATION, token)
    except TestChannelGuardError as exc:
        raise SystemExit(str(exc)) from None
    # Never retry a post automatically: an ambiguous network error might
    # occur after Telegram has already accepted the photo.
    data = {
        "chat_id": route["chat_id"],
        "caption": CAPTION,
        "parse_mode": "HTML",
        "reply_markup": json.dumps(KEYBOARD, ensure_ascii=False),
    }
    try:
        if args.edit_existing:
            data["message_id"] = TEST_MESSAGE_ID
            response = requests.post(
                f"https://api.telegram.org/bot{token}/editMessageCaption",
                data=data, timeout=(10, 60),
            )
        else:
            with POSTER.open("rb") as photo:
                response = requests.post(
                    f"https://api.telegram.org/bot{token}/sendPhoto",
                    data=data,
                    files={"photo": ("poster.png", photo, "image/png")},
                    timeout=(10, 60),
                )
        payload = response.json()
    except (requests.RequestException, ValueError):
        raise SystemExit("Réponse Telegram non vérifiable ; vérifier le canal avant tout nouvel envoi.") from None
    if args.edit_existing and isinstance(payload, dict) and payload.get("error_code") == 400 and "message is not modified" in str(payload.get("description", "")).lower():
        print(f"Publication déjà à jour : https://t.me/predict_mrxp/{TEST_MESSAGE_ID}")
        return
    if not isinstance(payload, dict) or payload.get("ok") is not True:
        raise SystemExit(f"Publication refusée par Telegram (HTTP {response.status_code}).")
    result = payload["result"]
    if result.get("chat", {}).get("id") != route["chat_id"] or not isinstance(result.get("message_id"), int):
        raise SystemExit("Publication reçue mais destination ou identifiant non vérifiable.")
    if args.edit_existing and result["message_id"] != TEST_MESSAGE_ID:
        raise SystemExit("Identifiant du message modifié non conforme.")
    link = f"https://t.me/predict_mrxp/{result['message_id']}"
    print(("Modification de test réussie : " if args.edit_existing else "Publication de test réussie : ") + link)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as output:
            output.write(f"### Publication Telegram de test réussie\n\n[Voir le message]({link})\n")


if __name__ == "__main__":
    main()

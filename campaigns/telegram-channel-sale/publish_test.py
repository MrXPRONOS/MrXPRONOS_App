#!/usr/bin/env python3
"""Send a single channel-sale promotion ONLY to the approved Telegram test channel."""

import argparse
import hashlib
import json
import os
from pathlib import Path
from urllib.parse import quote

import requests
from scripts.telegram_test_guard import TestChannelGuardError, validate_test_channel

DESTINATION = "@predict_mrxp"
POSTER = Path(__file__).with_name("poster.png")
POSTER_SHA256 = "4d6611cd39d1c7e140398c83a21414f7114afdc27d4433f11b6554d248b4c92e"
DRAFT = "Coucou, je veux voir les canaux Telegram disponibles et leurs prix."
CONTACT_URL = "https://t.me/mr_xpronos?text=" + quote(DRAFT, safe="")
CAPTION = (
    "<b>VENTE DE CANAUX TELEGRAM</b> 🔥\n\n"
    "<blockquote>🚀 <i>Lance ton projet avec une communauté déjà constituée, sans partir de zéro !</i></blockquote>\n\n"
    "👇 <b>Découvre les canaux disponibles et leurs prix.</b>"
)
KEYBOARD = {"inline_keyboard": [[{
    "text": "Voir les canaux et les prix",
    "url": CONTACT_URL,
    "style": "primary",
}]]}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    if hashlib.sha256(POSTER.read_bytes()).hexdigest() != POSTER_SHA256:
        raise SystemExit("Affiche manquante ou différente de la version validée.")
    if args.dry_run:
        print(json.dumps({"destination": DESTINATION, "caption": CAPTION,
                          "reply_markup": KEYBOARD}, ensure_ascii=False))
        return
    token = os.environ.get("FOOTBALL_NEWS_BOT_TOKEN", "").strip()
    try:
        route = validate_test_channel(DESTINATION, token)
    except TestChannelGuardError as exc:
        raise SystemExit(str(exc)) from None
    # Never retry a post automatically: an ambiguous network error might
    # occur after Telegram has already accepted the photo.
    try:
        with POSTER.open("rb") as photo:
            response = requests.post(
                f"https://api.telegram.org/bot{token}/sendPhoto",
                data={
                    "chat_id": route["chat_id"],
                    "caption": CAPTION,
                    "parse_mode": "HTML",
                    "reply_markup": json.dumps(KEYBOARD, ensure_ascii=False),
                },
                files={"photo": ("poster.png", photo, "image/png")},
                timeout=(10, 60),
            )
        payload = response.json()
    except (requests.RequestException, ValueError):
        raise SystemExit("Réponse Telegram non vérifiable ; vérifier le canal avant tout nouvel envoi.") from None
    if not isinstance(payload, dict) or payload.get("ok") is not True:
        raise SystemExit(f"Publication refusée par Telegram (HTTP {response.status_code}).")
    result = payload["result"]
    if result.get("chat", {}).get("id") != route["chat_id"] or not isinstance(result.get("message_id"), int):
        raise SystemExit("Publication reçue mais destination ou identifiant non vérifiable.")
    link = f"https://t.me/predict_mrxp/{result['message_id']}"
    print("Publication de test réussie : " + link)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as output:
            output.write(f"### Publication Telegram de test réussie\n\n[Voir le message]({link})\n")


if __name__ == "__main__":
    main()

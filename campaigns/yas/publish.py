import argparse
import getpass
import json
import os
import sys
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets"
CHAT = "@mrxpronosfr"
CODE = "AAXASCHR"
REFERRAL_URL = "https://digitalselfcare.app.link/xZplkbvfi8b"

CAPTION = (
    "🎁 <b>REJOINS-MOI SUR YAS APP ET PROFITE DE TON BONUS !</b>\n\n"
    "🆕 <b>Tu n’as pas encore Yas App ?</b>\n"
    "Clique sur mon lien de parrainage, télécharge l’application et inscris-toi "
    "pour bénéficier de <b>1 Go + 250 Mo</b>.\n\n"
    "📲 <b>Tu as déjà Yas App ?</b>\n"
    "Utilise le code <b>AAXASCHR</b> pour bénéficier de <b>250 Mo</b>.\n\n"
    "<blockquote>🔑 <b>Code de parrainage : AAXASCHR</b>\n"
    "🔗 <a href=\"https://digitalselfcare.app.link/xZplkbvfi8b\">Mon lien de parrainage</a></blockquote>\n\n"
    "🎡 Profite aussi de <b>Win Pizz</b> et <b>Secouez &amp; Gagnez</b> "
    "pour tenter de gagner encore plus de mégas.\n\n"
    "👇 <b>Appuie sur le bouton ci-dessous pour rejoindre Yas App !</b>\n\n"
    "<i>Bonus soumis aux conditions et à l’éligibilité de l’offre Yas. "
    "Les gains des jeux ne sont pas garantis.</i>"
)

KEYBOARD = {
    "inline_keyboard": [
        [{"text": "🎁 Rejoindre Yas App", "url": REFERRAL_URL}],
        [{"text": "📋 Copier le code AAXASCHR", "copy_text": {"text": CODE}}],
    ]
}

STEPS = [
    (1, "sendPhoto", "photo", "affiche.png", CAPTION, KEYBOARD),
    (
        2,
        "sendPhoto",
        "photo",
        "tutoriel.png",
        "📖 <b>COMMENT PROFITER DE TON BONUS ?</b>\n\n"
        "🆕 <b>Nouveau sur Yas App :</b> clique sur le lien, installe l’application "
        "et inscris-toi pour bénéficier de <b>1 Go + 250 Mo</b>.\n\n"
        "📲 <b>Déjà utilisateur :</b> utilise le code <b>AAXASCHR</b> "
        "pour bénéficier de <b>250 Mo</b>.\n\n"
        "🎡 Découvre aussi Win Pizz et Secouez &amp; Gagnez dans l’application.\n\n"
        "<i>Consulte le guide PDF ci-dessous. Bonus selon les conditions et l’éligibilité de l’offre Yas.</i>",
        KEYBOARD,
    ),
    (
        3,
        "sendDocument",
        "document",
        "Guide_Yas_App_AAXASCHR_V2.pdf",
        "📘 <b>GUIDE PRATIQUE YAS APP — VERSION ACTUALISÉE</b>\n\n"
        "Retrouve les étapes pour installer l’application, utiliser le code "
        "<b>AAXASCHR</b> et profiter des jeux.\n\n"
        "<i>À télécharger et à partager avec tes amis !</i>",
        None,
    ),
]

parser = argparse.ArgumentParser(description="Publication manuelle Yas App sur Telegram")
parser.add_argument("--from-step", type=int, choices=[1, 2, 3], default=1)
parser.add_argument("--dry-run", action="store_true")
args = parser.parse_args()

missing = [name for _, _, _, name, _, _ in STEPS if not (ASSETS / name).is_file()]
if missing:
    print("Fichiers médias manquants dans campaigns/yas/assets/:", file=sys.stderr)
    for name in missing:
        print(f"  - {name}", file=sys.stderr)
    print(
        "Ajoute les trois nouveaux fichiers dans campaigns/yas/assets/ avant de lancer la publication.",
        file=sys.stderr,
    )
    sys.exit(2)

if args.dry_run:
    print(f"Destination : {CHAT}")
    print(f"Lien affilié : {REFERRAL_URL}")
    print(f"Code : {CODE}")
    print(f"Départ à l’étape : {args.from_step}")
    for step, _, _, name, caption, keyboard in STEPS:
        if step >= args.from_step:
            path = ASSETS / name
            print(f"Étape {step} : {name} ({path.stat().st_size} octets)")
            print(caption)
            if keyboard:
                print(json.dumps(keyboard, ensure_ascii=False))
    print("Prévisualisation terminée : aucun message envoyé.")
    sys.exit(0)

token = os.getenv("TELEGRAM_BOT_TOKEN") or (
    getpass.getpass("Token du bot principal (masqué) : ") if sys.stdin.isatty() else ""
)
if not token:
    sys.exit("TELEGRAM_BOT_TOKEN absent.")

def api(method, data=None, files=None):
    try:
        response = requests.post(
            f"https://api.telegram.org/bot{token}/{method}",
            data=data,
            files=files,
            timeout=(15, 120),
        )
        payload = response.json()
    except (requests.RequestException, ValueError):
        raise SystemExit(
            f"{method}: réponse réseau incertaine. Vérifie le canal avant toute relance pour éviter un doublon."
        ) from None
    if not response.ok or not payload.get("ok"):
        detail = str(payload.get("description", "Erreur Telegram")).replace(token, "[masqué]")
        raise SystemExit(f"{method}: Telegram HTTP {response.status_code}: {detail}")
    return payload["result"]

bot = api("getMe")
member = api("getChatMember", {"chat_id": CHAT, "user_id": bot["id"]})
if member.get("status") not in ("administrator", "creator") or (
    member.get("status") == "administrator" and not member.get("can_post_messages")
):
    sys.exit("Le bot principal n’a pas les droits de publication dans @mrxpronosfr.")

print("Bot vérifié : @" + bot["username"], flush=True)

for step, method, field, name, caption, keyboard in STEPS:
    if step < args.from_step:
        continue
    data = {"chat_id": CHAT, "caption": caption, "parse_mode": "HTML"}
    if keyboard:
        data["reply_markup"] = json.dumps(keyboard, ensure_ascii=False)
    print(f"Envoi de l’étape {step}/3 : {name}", flush=True)
    mime = "application/pdf" if field == "document" else "image/png"
    with (ASSETS / name).open("rb") as media:
        message = api(method, data, {field: (name, media, mime)})
    print(f"Publié : https://t.me/{CHAT[1:]}/{message['message_id']}", flush=True)
    time.sleep(2)

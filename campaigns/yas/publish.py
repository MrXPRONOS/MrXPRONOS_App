import argparse
import getpass
import json
import os
import sys
import time
from pathlib import Path
from xml.etree import ElementTree

import requests

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / "assets"
CHAT = "@mrxpronosfr"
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

# Publication du 7 décembre 2026, exécution 47896912559. Les liens sont permanents.
MESSAGE_IDS = {1: 7198, 2: 7199, 3: 7200}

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
parser.add_argument("--update-existing", action="store_true",
                    help="Modifier les trois messages Yas en place, sans nouvel envoi")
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
            if args.update_existing:
                print(f"Modification de https://t.me/{CHAT[1:]}/{MESSAGE_IDS[step]}")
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
            allow_redirects=False,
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

def verify_edit(message, step, field, name, caption, keyboard, chat_id):
    plain = "".join(ElementTree.fromstring("<caption>" + caption + "</caption>").itertext())
    entities = {e["type"] for e in message.get("caption_entities", [])}
    expected = {"bold", "italic"} | ({"blockquote"} if step == 1 else set())
    if (message.get("chat", {}).get("id") != chat_id
            or message.get("message_id") != MESSAGE_IDS[step]
            or not message.get(field)
            or (field == "document" and message[field].get("file_name") != name)
            or message.get("caption", "").split() != plain.split()
            or not expected.issubset(entities)
            or message.get("reply_markup") != keyboard):
        sys.exit(f"Étape {step} : vérifier le message modifié avant toute autre action.")
    print(f"Vérifié : https://t.me/{CHAT[1:]}/{MESSAGE_IDS[step]} "
          f"({field}, {', '.join(sorted(entities))}, "
          f"{len(keyboard['inline_keyboard']) if keyboard else 0} boutons)", flush=True)


bot = api("getMe")
if args.update_existing:
    chat = api("getChat", {"chat_id": CHAT})
    if (chat.get("type") != "channel" or chat.get("username", "").lower() != CHAT[1:]
            or bot.get("username", "").lower() != "mrxpronos_canal_bot"):
        sys.exit("Le canal ou le bot ne correspond pas à la publication d’origine.")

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
    if args.update_existing:
        method = "editMessageMedia"
        media = {"type": field, "media": f"attach://{field}", "caption": caption,
                 "parse_mode": "HTML"}
        data = {"chat_id": chat["id"], "message_id": MESSAGE_IDS[step],
                "media": json.dumps(media, ensure_ascii=False)}
    if keyboard:
        data["reply_markup"] = json.dumps(keyboard, ensure_ascii=False)
    action = "Modification" if args.update_existing else "Envoi"
    print(f"{action} de l’étape {step}/3 : {name}", flush=True)
    mime = "application/pdf" if field == "document" else "image/png"
    with (ASSETS / name).open("rb") as media:
        message = api(method, data, {field: (name, media, mime)})
    if args.update_existing:
        verify_edit(message, step, field, name, caption, keyboard, chat["id"])
    else:
        print(f"Publié : https://t.me/{CHAT[1:]}/{message['message_id']}", flush=True)
    time.sleep(2)

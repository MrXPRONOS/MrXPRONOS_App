"""Production setup: extend only the verified principal bot's existing webhook."""
from datetime import datetime, timezone
import hashlib
import time
import json
import os
import urllib.request
import urllib.error

EXPECTED_ID = 8586885516
EXPECTED_NAME = "mrxpronos_canal_bot"
URL = "https://nhwafcpndlufzzxexikh.supabase.co/functions/v1/telegram-membership"
COMMANDS = [
    {"command":"menu","description":"Menu principal Mr XPRONOS"},
    {"command":"catalogue","description":"Gestion du catalogue de vente"},
    {"command":"listes","description":"Mes listes de diffusion"},
    {"command":"canaux","description":"Inventaire et permissions des canaux"},
    {"command":"liste_rapide","description":"Créer une liste avec sélection groupée"},
    {"command":"publication_rapide","description":"Publier dans une liste habituelle"},
    {"command":"relais_dynamique","description":"Garder les mêmes canaux pour de nouveaux films"},
    {"command":"relais_actu","description":"Films via @ActuCrypto24H et choix des annexes"},
    {"command":"relais_films","description":"Relayer un seul film via @mrxpronosfr et CinéRadar"},
    {"command":"films","description":"Publier des films avec archivage automatique"},
    {"command":"campagnes","description":"Gérer les publications récurrentes"},
    {"command":"tableau","description":"Tableau de bord des publications"},
    {"command":"creer_liste","description":"Créer une liste de diffusion"},
    {"command":"publier","description":"Publier dans une liste"},
    {"command":"relais","description":"Mes relais permanents et dynamiques"},
    {"command":"historique","description":"Historique des publications"},
    {"command":"programmations","description":"Publications actives et programmées"},
    {"command":"calendrier","description":"Calendrier des échéances"},
    {"command":"brouillons","description":"Brouillons sauvegardés"},
    {"command":"episodes","description":"Nombre attendu en archivage : /episodes 8"},
    {"command":"controle","description":"État et contrôle du gestionnaire"},
    {"command":"suspendre","description":"Suspendre les opérations"},
    {"command":"reprendre","description":"Reprendre les publications"},
    {"command":"archivage","description":"Archiver des affiches et vidéos"},
    {"command":"terminer","description":"Terminer le lot et lancer l’archivage"},
    {"command":"statut_archivage","description":"Voir le résultat de l’archivage"},
    {"command":"droits_archivage","description":"Vérifier les droits du bot"},
    {"command":"journal_archivage","description":"Historique des opérations d’archivage"},
    {"command":"actualiser_archives","description":"Vérifier et actualiser les anciennes affiches"},
    {"command":"signatures_source","description":"Signatures promotionnelles par canal"},
    {"command":"reprendre_archivage","description":"Reprendre un ancien lot partiel"},
    {"command":"associer","description":"Confirmer manuellement les titres ambigus"},
    {"command":"annuler_archivage","description":"Annuler le lot en attente"},
]

def post(url, payload, headers=None, timeout=25):
    request = urllib.request.Request(url, data=json.dumps(payload).encode(),
        headers={"Content-Type":"application/json", **(headers or {})}, method="POST")
    try:
        with urllib.request.urlopen(request,timeout=timeout) as result:
            return json.load(result)
    except urllib.error.HTTPError as exc:
        raise RuntimeError("HTTP "+str(exc.code)) from None
    except Exception:
        raise RuntimeError("Connexion indisponible") from None

def call(token, method, payload=None):
    result=post("https://api.telegram.org/bot"+token+"/"+method,payload or {})
    if result.get("ok") is not True:
        raise RuntimeError("Telegram "+method+" refusé")
    return result.get("result")

def main():
    token=None
    for name in ("TELEGRAM_BOT_TOKEN","FOOTBALL_NEWS_BOT_TOKEN","MRXPRONOS_CANAL_BOT_TOKEN"):
        candidate=os.getenv(name,"").strip()
        if not candidate:
            continue
        try:
            me=call(candidate,"getMe")
        except RuntimeError:
            continue
        if me.get("id")==EXPECTED_ID and me.get("username","").lower()==EXPECTED_NAME:
            token=candidate;break
    if not token:
        raise RuntimeError("Le bot principal exact n'est pas disponible")
    secret="mx_"+hashlib.sha256(token.encode()).hexdigest()[:48]
    current=call(token,"getWebhookInfo")
    if current.get("url") not in ("",URL):
        raise RuntimeError("Webhook différent : aucun remplacement automatique")
    report=post(URL,{"cinex_archive_preflight":True},{"X-Telegram-Bot-Api-Secret-Token":secret})
    if not report.get("ok") or not report.get("publish_ready") or report.get("bot","").lower()!=EXPECTED_NAME or report.get("source_count")!=12:
        raise RuntimeError("Prévol du webhook et inventaire non confirmés")
    print("CINEX_FILMS_PERMISSIONS",json.dumps(report.get("films_permissions",{"available":False})))
    admins=call(token,"getChatAdministrators",{"chat_id":"@CineXFilms_vf"})
    creators=[a["user"]["id"] for a in admins if a.get("status")=="creator" and not a["user"].get("is_bot")]
    if len(creators)!=1:
        raise RuntimeError("Propriétaire unique non confirmé")
    user=creators[0]
    scope={"type":"chat","chat_id":user}
    previous=call(token,"getMyCommands",{"scope":scope}) or []
    replacement={c["command"]:c for c in previous}
    replacement.update({c["command"]:c for c in COMMANDS})
    call(token,"setMyCommands",{"scope":scope,"commands":list(replacement.values())})
    call(token,"setChatMenuButton",{"chat_id":user,"menu_button":{"type":"commands"}})
    allowed=set(current.get("allowed_updates") or [])
    allowed.update(("chat_join_request","message","callback_query","channel_post","edited_channel_post","my_chat_member"))
    call(token,"setWebhook",{"url":URL,"secret_token":secret,
        "allowed_updates":sorted(allowed),"drop_pending_updates":False,"max_connections":1})
    verified=call(token,"getWebhookInfo")
    if verified.get("url")!=URL or not allowed.issubset(set(verified.get("allowed_updates") or [])):
        raise RuntimeError("Webhook non confirmé")
    confirmed=call(token,"getMyCommands",{"scope":scope}) or []
    if not {c["command"] for c in COMMANDS}.issubset({c["command"] for c in confirmed}):
        raise RuntimeError("Menu propriétaire non confirmé")
    # Only old dynamic film keyboards. The server computes IDs from validated receipts.
    if datetime.now(timezone.utc) < datetime(2026, 12, 28, 4, tzinfo=timezone.utc):
        def film_pass(mode):
            result = post(URL, {"cinex_film_cta_v3": mode},
                          {"X-Telegram-Bot-Api-Secret-Token": secret}, timeout=110)
            if not result.get("ok") or not isinstance(result.get("summary"), dict):
                raise RuntimeError("Contrôle des anciennes affiches indisponible")
            fields = ("mrx_main", "mrx_annex", "actu_main", "actu_annex", "pending",
                      "changed", "skipped", "unconfirmed", "denied", "limited")
            counts = {k:int(result["summary"][k]) for k in fields}
            print("CINEX_CTA", mode, json.dumps(counts), flush=True)
            return counts
        scan = film_pass("audit")
        if scan["pending"]:
            for _ in range(5 + scan["pending"]):
                batch = film_pass("apply")
                if batch["limited"]:
                    time.sleep(12)
                    continue
                if not batch["pending"] or not batch["changed"]:
                    break
        final = film_pass("audit")
        if any(final[k] for k in ("pending", "unconfirmed", "denied", "skipped")):
            print("CINEX_CTA_REVIEW")
    # Read back the dedicated route without sending a Telegram message.
    setup = post(URL, {"cinex_actu_relay_setup_v1":True},
                 {"X-Telegram-Bot-Api-Secret-Token":secret}, timeout=60)
    route = setup.get("actu") or {}
    if not setup.get("ok") or not route.get("status"):
        raise RuntimeError("Configuration du relais Actu Crypto non confirmée")
    print("CINEX_ACTU_RELAY", json.dumps({k:route.get(k) for k in ("status","created","annexes","eligible")}))
    print("MAIN_BOT_ARCHIVE_READY",json.dumps({"bot":"@"+EXPECTED_NAME,"source_count":report["source_count"],"configured_count":report["configured_count"],"destination_count":report["destination_count"],"allowed_updates":sorted(allowed),"commands_verified":True,"publish_ready":report.get("publish_ready"),"publish_channels":report.get("publish_channel_count"),"publish_archives":report.get("publish_archive_count"),"radar_stock_ready":report.get("radar_stock_ready"),"scheduler_configured":report.get("scheduler_configured")},ensure_ascii=False))
if __name__=="__main__":
    main()


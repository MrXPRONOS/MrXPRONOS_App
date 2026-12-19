"""Offre commune aux publications Telegram du guide et à leur aperçu."""
from datetime import date, datetime, timezone
from pathlib import Path


ASSETS = Path(__file__).resolve().parents[1] / "assets/marketing/telegram-ebook-2026-12"
SALE_START = date(2026, 12, 19)
SALE_END = date(2026, 12, 31)  # inclus, heure de Lomé (UTC)
GUIDE_URL = "https://mr-xpronos.myficsell.com/favxph7ge"
BUTTONS = {"inline_keyboard": [[{
    "text": "Télécharger mon guide", "url": GUIDE_URL, "style": "primary",
}]]}

REGULAR_CAPTION = (
    "🎬 <b>Tu suis déjà des chaînes Telegram. Et si tu créais la tienne ?</b>\n\n"
    "Apprends à attirer tes premiers abonnés et découvre <b>10 façons de monétiser "
    "ta chaîne</b>, de l’affiliation à la vente de produits numériques.\n\n"
    "📘 69 pages, des exemples en F CFA et un <b>plan d’action sur 30 jours</b>.\n"
    "🎁 En bonus, apprends à programmer tes publications avec Canal Manager X.\n\n"
    "👇 <b>Télécharge ton guide ci-dessous.</b>"
)
SALE_CAPTION = (
    "🎄 <b>PROMO NOËL &amp; FIN D’ANNÉE !</b> 🎁\n\n"
    "Et si Telegram devenait une source de revenus pour toi ? 💰\n\n"
    "📘 Découvre <b>10 méthodes pour gagner de l’argent sur Telegram</b>, "
    "même en partant de zéro.\n\n"
    "🔥 <b>Seulement 444 F CFA jusqu’au 31 décembre !</b>\n\n"
    "👇 Télécharge ton guide dès maintenant !"
)


def offer_for(day: date) -> tuple[Path, str]:
    """Choisir ensemble l’affiche et son texte pour éviter un prix périmé."""
    if SALE_START <= day <= SALE_END:
        return ASSETS / "affiche-promo-444-fcfa.jpg", SALE_CAPTION
    return ASSETS / "affiche-guide.jpg", REGULAR_CAPTION


POSTER, CAPTION = offer_for(datetime.now(timezone.utc).date())


def check_guide_button(markup: dict) -> None:
    rows = markup.get("inline_keyboard", [])
    if len(rows) != 1 or len(rows[0]) != 1:
        raise ValueError("Un seul bouton est attendu pour le guide")
    button = rows[0][0]
    if (button.get("url") != GUIDE_URL or button.get("style") != "primary"
            or button.get("text") != "Télécharger mon guide"):
        raise ValueError("Bouton de téléchargement du guide incorrect")

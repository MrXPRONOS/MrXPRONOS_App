"""Vérification locale des deux affiches et du formulaire destiné à Telegram."""
import json
import sys
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import Mock
from xml.etree import ElementTree

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import publish_ebook_campaign_test as preview
import send_cinema_ebook_and_folder as cinema
import send_ebook_cinema_daily as daily
import telegram_ebook_offer as offer


class EbookOfferTest(unittest.TestCase):
    def test_sale_ends_after_december_31(self):
        for day, active in [(date(2026, 12, 19), True), (date(2026, 12, 31), True),
                            (date(2027, 1, 1), False)]:
            with self.subTest(day=day):
                photo, caption = offer.offer_for(day)
                self.assertEqual(photo.name, "affiche-promo-444-fcfa.jpg" if active else "affiche-guide.jpg")
                with Image.open(photo) as image:
                    self.assertEqual(image.format, "JPEG")
                    image.verify()
                self.assertLessEqual(len(caption), 1024)
                for term in ("444 F CFA", "NOËL", "31 décembre"):
                    self.assertEqual(term in caption, active)
                self.assertNotIn("453 F CFA", caption)

    def test_christmas_telegram_formatting(self):
        _, caption = offer.offer_for(date(2026, 12, 25))
        html = ElementTree.fromstring(f"<caption>{caption}</caption>")
        self.assertEqual([tag.text for tag in html.findall("b")], [
            "PROMO NOËL & FIN D’ANNÉE !",
            "10 méthodes pour gagner de l’argent sur Telegram",
            "Télécharge ton guide",
        ])
        self.assertEqual([tag.text for tag in html.findall("i")], [
            "Et si Telegram devenait une source de revenus pour toi ?",
            "même en partant de zéro.",
        ])
        self.assertEqual([tag.text for tag in html.findall("blockquote/b")],
                         ["444 F CFA", "31 décembre"])
        self.assertEqual("".join(html.itertext()).split("\n\n"), [
            "🎄 PROMO NOËL & FIN D’ANNÉE ! 🎁",
            "Et si Telegram devenait une source de revenus pour toi ? 💰",
            "📘 Découvre 10 méthodes pour gagner de l’argent sur Telegram, même en partant de zéro.",
            "🔥 Seulement 444 F CFA jusqu’au 31 décembre !",
            "👇 Télécharge ton guide dès maintenant !",
        ])

    def test_single_paid_guide_button(self):
        expected = {"inline_keyboard": [[{
            "text": "Télécharger mon guide",
            "url": "https://mr-xpronos.myficsell.com/favxph7ge",
            "style": "primary",
        }]]}
        for markup in (preview.BUTTONS, daily.BUTTONS, cinema.EBOOK_BUTTONS):
            self.assertEqual(markup, expected)
        row = expected["inline_keyboard"][0]
        for rows in ([], [row, row], [row + row], [[dict(row[0], url="https://example.org/")]]):
            with self.assertRaises(ValueError):
                offer.check_guide_button({"inline_keyboard": rows})

    def test_telegram_form_without_network(self):
        bot = Mock()
        bot.base = "https://example.org/"
        response = bot.http.post.return_value
        response.status_code = 200
        response.json.return_value = {"ok": True, "result": {"message_id": 1}}
        self.assertEqual(cinema.Telegram.send_media(bot, -1, "ebook"), 1)
        bot.http.post.assert_called_once()
        args, kwargs = bot.http.post.call_args
        self.assertEqual(args[0], bot.base + "sendPhoto")
        self.assertEqual(kwargs["files"]["photo"][0], preview.POSTER.name)
        self.assertEqual(kwargs["data"]["parse_mode"], "HTML")
        self.assertEqual(kwargs["data"]["caption"], preview.CAPTION)
        self.assertEqual(json.loads(kwargs["data"]["reply_markup"]), preview.BUTTONS)

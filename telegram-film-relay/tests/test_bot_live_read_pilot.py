import importlib.util
from pathlib import Path
from types import SimpleNamespace as S
import unittest

path=Path(__file__).resolve().parents[2]/"scripts"/"cinex_bot_live_read_pilot.py"
spec=importlib.util.spec_from_file_location("pilot",path)
p=importlib.util.module_from_spec(spec)
spec.loader.exec_module(p)

class BotLiveReadPilotTests(unittest.TestCase):
    def test_exact_id_and_peer(self):
        m=S(id=4,peer_id=S(channel_id=1234567890),media=S(photo=True))
        self.assertIs(p.exact_message(S(messages=[m]),"-1001234567890",4),m)
        with self.assertRaises(RuntimeError):
            p.exact_message(S(messages=[m]),"-1001234567891",4)
        with self.assertRaises(RuntimeError):
            p.exact_message(S(messages=[m]),"-1001234567890",5)

    def test_no_empty_media_or_invalid_peer(self):
        with self.assertRaises(ValueError):
            p.channel_id("1234")
        m=S(id=4,peer_id=S(channel_id=1234567890),media=None)
        with self.assertRaises(RuntimeError):
            p.exact_message(S(messages=[m]),"-1001234567890",4)

    def test_urls_in_memory_only(self):
        markup=S(rows=[S(buttons=[S(url="https://example.org"),S(data=b"x"),S(url="https://example.org")])])
        self.assertEqual(p.urls_from_markup(markup),["https://example.org"])

"""Offline delivery tests. No credentials, D1 traffic or Telegram posts."""
from datetime import datetime, timedelta, timezone
import sqlite3
import unittest
from unittest.mock import Mock, patch

import requests
import bsd_v2_telegram as tg
from bsd_v2_combos import build_combos, combo_ledger_ref

NOW = datetime(2027, 1, 2, 12, tzinfo=timezone.utc)


def fixture(i, minutes=55, odds=1.20):
    dt = NOW + timedelta(minutes=minutes)
    return dict(id=f"bsd:{i}", source_event_id=i, source="bsd", category="vip",
                event_date=dt.isoformat(), date=dt.date().isoformat(), status="notstarted",
                home_team=f"Home {i}", away_team=f"Away {i}", league="Test",
                recommendation_eligible=True, prediction=dict(
                    selection_key="1X", confidence=80, odds=odds, odds_source="bsd_consensus",
                    recommendation_eligible=True))


class Delivery(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.execute("CREATE TABLE telegram_sent(kind TEXT, ref_id TEXT, ref_date TEXT)")
        self.ledger = Mock()
        self.ledger.query.side_effect = lambda sql, params: {
            "results": [dict(r) for r in self.db.execute(sql, params)]}
        self.ledger.claim.return_value = True
        self.ledger.release.return_value = True
        self.single = self.enter_patch("send_one", 1)
        self.combo = self.enter_patch("send_combo", 2)
        self.enter_patch("time.sleep", None)

    def enter_patch(self, name, value):
        mock = patch("bsd_v2_telegram." + name, return_value=value)
        self.addCleanup(mock.stop)
        return mock.start()

    def run_at(self, rows, now=NOW, dry=False):
        data = dict(source="bsd", model_version="bsd-v2-isolated", matches=rows)
        return tg.process(data, now, session=None, token="dummy", chat_ids=["chat"],
                          ledger=self.ledger, history=self.ledger, dry_run=dry)

    def test_pair_before_single_then_leftover(self):
        r = self.run_at([fixture(1), fixture(2, 60), fixture(3, 62, 1.50)])
        self.assertEqual((r["combos_sent"], r["fallback_sent"]), (1, 1))
        self.assertEqual(self.single.call_args.args[-1]["id"], "bsd:3")

    def test_estimated_and_boundary(self):
        row = fixture(1)
        row["prediction"].update(odds_source="mrxpronos_model", estimated_odds=True)
        self.assertEqual(self.run_at([row])["fallback_sent"], 1)
        self.assertIn("Cote estimée", tg.single_caption(row))
        self.assertEqual(self.run_at([fixture(2, odds=1.5)])["fallback_sent"], 1)
        self.assertEqual(self.run_at([fixture(3, odds=1.51)])["fallback_sent"], 0)

    def test_eligibility_and_kickoff(self):
        for change in ({"combo_only": True}, {"recommendation_eligible": False},
                       {"category": "simple"}, {"status": "finished"}, {"do_not_send_to_telegram": True}):
            self.assertEqual(self.run_at([{**fixture(1), **change}])["due"], 0)
        for change in ({"confidence": 78.99}, {"odds": 1.19}, {"odds_source": "unknown"},
                       {"recommendation_eligible": False}, {"selection_key": "UNDER_45"}):
            m = fixture(1)
            m["prediction"].update(change)
            self.assertEqual(self.run_at([m])["due"], 0)
        for minutes in (-5, 0, 14, 65):
            self.assertEqual(self.run_at([fixture(1, minutes)])["due"], 0)
        self.assertEqual(self.run_at([fixture(1, 20), fixture(2, 100)])["combos_sent"], 1)

    def test_history_prevents_reuse_after_first_leg_disappears(self):
        pair = build_combos([fixture(1), fixture(2, 150)])[0]
        self.db.execute("INSERT INTO telegram_sent VALUES(?,?,?)",
                        (tg.COMBO_KIND, combo_ledger_ref("chat", pair), pair["date"]))
        r = self.run_at([fixture(2, 150)], NOW+timedelta(minutes=100))
        self.assertEqual((r["sent"], r["previously_used"]), (0, 1))
        self.ledger.claim.assert_not_called()

    def test_prior_single_cannot_be_combined_and_other_chats_are_separate(self):
        self.db.executemany("INSERT INTO telegram_sent VALUES(?,?,?)", [
            (tg.KIND, "chat:bsd:1", "2027-01-02"), (tg.KIND, "other:bsd:2", "2027-01-02")])
        r = self.run_at([fixture(1), fixture(2)])
        self.assertEqual((r["combos_sent"], r["fallback_sent"]), (0, 1))
        self.assertEqual(self.single.call_args.args[-1]["id"], "bsd:2")

    def test_history_failure_and_claim_conflict_block_delivery(self):
        self.ledger.query.side_effect = RuntimeError()
        self.assertEqual(self.run_at([fixture(1)])["errors"], 1)
        self.ledger.query.side_effect = None
        self.ledger.query.return_value = {"results": []}
        self.ledger.claim.return_value = False
        self.assertEqual(self.run_at([fixture(1)])["already_claimed"], 1)
        self.single.assert_not_called()

    def test_release_only_before_post_or_confirmed_rejection(self):
        reject = Mock(status_code=429)
        reject.json.return_value = {"ok": False, "error_code": 429}
        self.single.side_effect = [tg.PreparationFailed(), requests.HTTPError(response=reject),
                                   requests.Timeout(), requests.HTTPError(response=Mock(status_code=502))]
        for expected in (1, 1, 0, 0):
            r = self.run_at([fixture(1)])
            self.assertEqual((r["errors"], r["released"]), (1, expected))
        self.assertEqual(self.ledger.release.call_count, 2)
        self.ledger.mark.side_effect = RuntimeError()
        self.single.side_effect = None
        self.assertEqual(self.run_at([fixture(1)])["released"], 0)
        self.assertEqual(self.ledger.release.call_count, 2)

    def test_preview_never_touches_network(self):
        r = self.run_at([fixture(1)], dry=True)
        self.assertEqual(r["preview"][0]["type"], "fallback")
        self.assertEqual(self.ledger.mock_calls, [])
        self.single.assert_not_called()
        self.combo.assert_not_called()

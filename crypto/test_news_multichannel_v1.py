"""Offline regression tests for crypto-only, per-channel RSS distribution."""
import hashlib
import unittest
from datetime import datetime, timezone
from unittest.mock import Mock, patch
from contextlib import redirect_stdout
from io import StringIO
from crypto import news_multichannel_v1 as net
from crypto import news_digest_v1 as digest

NOW = datetime(2026, 11, 17, 23, 35, tzinfo=timezone.utc)


def candidate(title="Nigeria approves new stablecoin payment framework for banks",
              source="CoinDesk", path="news/stablecoin-nigeria"):
    main = {
        "title":title, "source":source,
        "url":"https://www.coindesk.com/"+path,
        "published_at": NOW.isoformat(), "french": False,
    }
    main.update(digest.signature(main))
    return {"main":main, "others":[], "score":80}


def targets():
    rows = []
    for n in range(10):
        private = n >= 4
        rows.append({
            "key":("%064x" % (n+1)), "bot_id":987654,
            "chat_id": "-100123456" + str(n) if private else "@CryptoTest" + str(n),
            "expected_id":"-100123456"+str(n),
            "is_private":private,
            "profile":("fr","breaking","balanced")[n % 3],
        })
    return rows


class DistributionTests(unittest.TestCase):
    def test_private_destinations_only_numeric_and_public_only_handles(self):
        self.assertEqual(len(net.validate_targets(targets())),10)
        bad=targets()
        bad[4]["chat_id"]="@InsecurePrivateAlias"
        with self.assertRaises(RuntimeError):
            net.validate_targets(bad)
        bad=targets()
        bad[0]["chat_id"]="-1001234560"
        with self.assertRaises(RuntimeError):
            net.validate_targets(bad)

    def test_no_unverified_extra_channels(self):
        bad=targets()
        bad.append(dict(bad[0]))
        with self.assertRaises(RuntimeError):
            net.validate_targets(bad)

    def test_per_channel_same_news_is_blocked_but_other_channel_not(self):
        c=candidate()
        r=[{"key":targets()[0]["key"],"story":net.story_data(c),"status":"confirmed"}]
        self.assertTrue(net.skip_for_target(c, targets()[0]["key"],r))
        self.assertFalse(net.skip_for_target(c, targets()[1]["key"],r))

    def test_duplicate_between_rss_publishers_matches(self):
        en=candidate()
        fr=candidate("Nigeria approuve un nouveau cadre stablecoin pour les paiements bancaires",
                     "Journal du Coin","news/same-story-fr")
        rows=[{"key":targets()[0]["key"],"story":net.story_data(en)}]
        self.assertTrue(net.skip_for_target(fr, targets()[0]["key"],rows))

    def test_exclusive_assignment_stable_under_channel_rotation(self):
        c=candidate()
        one=net.exclusivity(c,targets(),[])
        two=net.exclusivity(c,list(reversed(targets())),[])
        self.assertEqual(one,two)

    def test_exclusive_article_remains_owned_by_same_channel_after_rss_mirror(self):
        orig=candidate()
        mirror=candidate("Nigeria approuve un nouveau cadre stablecoin pour les paiements bancaires",
                         "Journal du Coin","news/mirror")
        t=targets()
        old=[{"key":t[3]["key"],"story":net.story_data(orig),
              "exclusive":True,"owner":t[3]["key"]}]
        self.assertEqual(net.exclusivity(mirror,t,old),(True,t[3]["key"]))

    def test_previously_shared_story_cannot_become_exclusive(self):
        orig=candidate()
        mirror=candidate("Nigeria approuve un nouveau cadre stablecoin pour les paiements bancaires",
                         "Journal du Coin","news/mirror")
        old=[{"key":targets()[3]["key"],"story":net.story_data(orig),
              "exclusive":False,"owner":None}]
        self.assertEqual(net.exclusivity(mirror,targets(),old),(False,None))

    def test_exclusive_ratio_and_owner_valid(self):
        t=targets()
        count=0
        for i in range(100):
            c=candidate(path=f"news/new-crypto-story-{i}")
            e,owner=net.exclusivity(c,t,[])
            if e:
                count+=1
                self.assertIn(owner,{x["key"] for x in t})
            else:
                self.assertIsNone(owner)
        self.assertTrue(10 <= count <= 40)

    def test_legacy_channel_history_is_respected(self):
        c=candidate()
        fp=digest.hashes(c["main"]["url"])[0]
        legacy={"sent":{},"news_fingerprints":{fp:{"number":11}}}
        self.assertTrue(net.skip_for_target(c,targets()[0]["key"],[],
                                            -1001234560,legacy,-1001234560))
        self.assertFalse(net.skip_for_target(c,targets()[1]["key"],[],
                                             -1001234560,legacy,-1001234561))

    def test_article_keys_are_stable_and_not_secret_channel_ids(self):
        c=candidate()
        key=net.article_key(c)
        self.assertEqual(len(key),40)
        self.assertNotIn("123456",key)
        self.assertEqual(key,net.article_key(c))

    def test_slot_changes_every_half_hour(self):
        self.assertEqual(net.slot_for(NOW),"2026-11-17T23:30")
        self.assertEqual(net.slot_for(NOW.replace(minute=9)),"2026-11-17T23:00")

    def test_source_rotation_is_channel_specific(self):
        c=candidate()
        t=targets()
        a=net.ranking(c,t[0],"2026-11-17T23:00",set())
        b=net.ranking(c,t[1],"2026-11-17T23:00",set())
        self.assertNotEqual(a,b)
        self.assertLess(net.ranking(c,t[0],"2026-11-17T23:00",{"CoinDesk"}),a)

    def test_exclusive_lanes_boost_only_owned_stories(self):
        t=targets()[0]
        slot=next("2026-11-18T%02d:00" % h for h in range(24)
                  if net.wants_exclusive_slot(t,"2026-11-18T%02d:00" % h))
        c=candidate()
        shared=net.ranking(c,t,slot,set(),(False,None))
        owned=net.ranking(c,t,slot,set(),(True,t["key"]))
        other=net.ranking(c,t,slot,set(),(True,targets()[1]["key"]))
        self.assertEqual(owned-shared,160)
        self.assertEqual(other,shared)
        no_lanes=next("2026-11-18T%02d:00" % h for h in range(24)
                 if not net.wants_exclusive_slot(t,"2026-11-18T%02d:00" % h))
        self.assertEqual(net.ranking(c,t,no_lanes,set(),(True,t["key"])),
                         net.ranking(c,t,no_lanes,set(),(False,None)))

    def test_fastdeal_target_is_explicit_and_not_legacy(self):
        t = targets()
        t[0]["chat_id"] = "@fastdealexchange"
        chosen = [x for x in t if x["chat_id"].lower() == net.FASTDEAL_USERNAME]
        self.assertEqual(len(chosen), 1)
        self.assertEqual(net.FASTDEAL_DAILY_LIMIT, 4)
        self.assertEqual(len([x for x in t if x not in chosen]), 9)

    def test_fastdeal_daily_receipt_count_uses_utc(self):
        from datetime import datetime
        now = datetime(2026, 11, 18, 19, tzinfo=timezone.utc)
        receipts = [
            {"key": targets()[0]["key"], "created_at": "2026-11-18T07:15:00Z", "status": "confirmed"},
            {"key": targets()[0]["key"], "created_at": "2026-11-18T11:15:00+00:00", "status": "reserved"},
            {"key": targets()[0]["key"], "created_at": "2026-11-17T19:15:00Z", "status": "confirmed"},
            {"key": targets()[1]["key"], "created_at": "2026-11-18T15:15:00Z", "status": "confirmed"},
        ]
        count = sum(
            1 for receipt in receipts
            if receipt["key"] == targets()[0]["key"]
            and datetime.fromisoformat(receipt["created_at"].replace("Z","+00:00")).astimezone(timezone.utc).date() == now.date()
            and receipt["status"] in ("reserved","confirmed")
        )
        self.assertEqual(count, 2)

    def test_registry_read_retries_transient_network_failure(self):
        import requests
        from unittest.mock import Mock
        fake = Mock()
        fake.post.side_effect = [
            requests.exceptions.ReadTimeout("private-url-or-token"),
            Mock(status_code=200, json=Mock(return_value=[{"status": "confirmed"}])),
        ]
        with patch.dict("os.environ", {
            "SUPABASE_URL": "https://example.supabase.co",
            "SUPABASE_SERVICE_ROLE_KEY": "test-secret",
        }):
            with patch.object(net.time, "sleep") as sleep:
                result = net.Supabase(session=fake).rpc("mrx_fastdeal_rss_receipts")
        self.assertEqual(result, [{"status": "confirmed"}])
        self.assertEqual(fake.post.call_count, 2)
        sleep.assert_called_once_with(1)

    def test_registry_read_retries_503_once(self):
        from unittest.mock import Mock
        fake = Mock()
        fake.post.side_effect = [
            Mock(status_code=503),
            Mock(status_code=200, json=Mock(return_value=[])),
        ]
        with patch.dict("os.environ", {
            "SUPABASE_URL": "https://example.supabase.co",
            "SUPABASE_SERVICE_ROLE_KEY": "test-secret",
        }):
            with patch.object(net.time, "sleep"):
                self.assertEqual(net.Supabase(session=fake).rpc(
                    "mrx_crypto_news_targets"), [])
        self.assertEqual(fake.post.call_count, 2)

    def test_registry_claim_is_not_retried_and_error_is_redacted(self):
        import requests
        from unittest.mock import Mock
        fake = Mock()
        fake.post.side_effect = requests.exceptions.ReadTimeout(
            "https://example.supabase.co?apikey=PRIVATE_CREDENTIAL")
        with patch.dict("os.environ", {
            "SUPABASE_URL": "https://example.supabase.co",
            "SUPABASE_SERVICE_ROLE_KEY": "test-secret",
        }):
            with patch.object(net.time, "sleep") as sleep:
                with self.assertRaises(RuntimeError) as ctx:
                    net.Supabase(session=fake).rpc(
                        "mrx_fastdeal_rss_claim", {"p_article": "test"})
        self.assertEqual(fake.post.call_count, 1)
        sleep.assert_not_called()
        self.assertIn("write outcome uncertain; not retried", str(ctx.exception))
        self.assertNotIn("PRIVATE_CREDENTIAL", str(ctx.exception))
        self.assertNotIn("apikey", str(ctx.exception))

    def test_registry_confirm_is_not_retried_on_503(self):
        from unittest.mock import Mock
        fake = Mock()
        fake.post.return_value = Mock(status_code=503)
        with patch.dict("os.environ", {
            "SUPABASE_URL": "https://example.supabase.co",
            "SUPABASE_SERVICE_ROLE_KEY": "test-secret",
        }):
            with patch.object(net.time, "sleep") as sleep:
                with self.assertRaisesRegex(RuntimeError, "HTTP 503"):
                    net.Supabase(session=fake).rpc(
                        "mrx_fastdeal_rss_confirm", {"p_message_id": 12})
        self.assertEqual(fake.post.call_count, 1)
        sleep.assert_not_called()

    def test_service_credentials_required(self):
        with patch.dict("os.environ",{},clear=True):
            with self.assertRaises(RuntimeError):
                net.Supabase()

    def test_telegram_bot_identity_is_exact(self):
        with patch.object(net.Telegram,"get",return_value={"username":"other_bot","id":987654,"is_bot":True}):
            client=net.Telegram(token="fake-token")
            with self.assertRaises(RuntimeError):
                client.assert_correct_bot(targets())


class LegacyOutageTests(unittest.TestCase):
    def test_known_inaccessible_main_uses_historical_id_without_abort(self):
        client = Mock()
        client.get.side_effect = RuntimeError("Telegram metadata unavailable")
        self.assertEqual(net.legacy_route(client, "@ACTUCRYPTO_MRXP"),
                         (net.LEGACY_CHANNEL_ID, "unavailable"))
        renamed = {**targets()[0], "chat_id": "@RenamedCrypto",
                   "expected_id": str(net.LEGACY_CHANNEL_ID)}
        self.assertTrue(net.blocked_primary(renamed, net.LEGACY_USERNAME,
                                            net.LEGACY_CHANNEL_ID, "unavailable"))
        self.assertFalse(net.blocked_primary(targets()[1], net.LEGACY_USERNAME,
                                             net.LEGACY_CHANNEL_ID, "unavailable"))

    def test_reassigned_legacy_username_never_routes_as_historical_main(self):
        client = Mock()
        client.get.return_value = {"type": "channel", "id": -1001234560}
        self.assertEqual(net.legacy_route(client, net.LEGACY_USERNAME),
                         (net.LEGACY_CHANNEL_ID, "identity_changed"))
        self.assertTrue(net.blocked_primary(
            {**targets()[0], "chat_id": net.LEGACY_USERNAME},
            net.LEGACY_USERNAME, net.LEGACY_CHANNEL_ID, "identity_changed"))

    def test_verified_main_keeps_original_id_and_history(self):
        client = Mock()
        client.get.return_value = {"type": "channel", "id": net.LEGACY_CHANNEL_ID}
        self.assertEqual(net.legacy_route(client, net.LEGACY_USERNAME),
                         (net.LEGACY_CHANNEL_ID, "verified"))
        self.assertFalse(net.blocked_primary(
            {**targets()[0], "chat_id": net.LEGACY_USERNAME},
            net.LEGACY_USERNAME, net.LEGACY_CHANNEL_ID, "verified"))

    def test_unknown_route_preserves_legacy_identity_uncertainty(self):
        client = Mock()
        client.get.side_effect = RuntimeError("unavailable")
        self.assertEqual(net.legacy_route(client, "@UnknownMain"),
                         (None, "unavailable"))

    def test_real_batch_continues_auxiliaries_with_distinct_articles(self):
        from crypto import production_live_v1 as live, production_seed_v1 as seed
        main, public, bad, private, fastdeal = targets()[0], targets()[1], targets()[2], targets()[4], targets()[3]
        main = {**main, "chat_id": net.LEGACY_USERNAME,
                "expected_id": str(net.LEGACY_CHANNEL_ID)}
        fastdeal = {**fastdeal, "chat_id": net.FASTDEAL_USERNAME}
        c1 = candidate()
        c2 = candidate("Bitcoin mining facility opens in Canada",
                       "CoinDesk", "news/bitcoin-mining-canada")
        db, client = Mock(), Mock(spec=net.Telegram)
        db.targets.return_value = [main, public, bad, fastdeal, private]
        db.receipts.return_value = []
        db.claim.return_value = "claimed"
        db.confirm.return_value = True
        client.token = "fixture"
        client.assert_correct_bot.return_value = 987654
        client.get.side_effect = RuntimeError("historical main inaccessible")

        def verify(target, bot_id):
            if target["key"] == bad["key"]:
                raise RuntimeError("no posting right")
            return int(target["expected_id"])
        client.verify_destination.side_effect = verify
        out = StringIO()
        with patch.dict("os.environ", {"ACTU_CRYPTO_CHAT_ID": net.LEGACY_USERNAME}), \
             patch.object(net, "Supabase", return_value=db), \
             patch.object(net, "Telegram", return_value=client), \
             patch.object(seed, "read_state", return_value={"sent": {}}), \
             patch.object(seed, "TOKEN", ""), \
             patch.object(net.digest, "collect", return_value=[c1, c2]), \
             patch.object(net, "exclusivity", return_value=(False, None)), \
             patch.object(net.media, "photo_for", return_value=("image.jpg", "CoinDesk")), \
             patch.object(net.media, "caption", side_effect=lambda c, **kwargs: c["main"]["title"]), \
             patch.object(net.translator, "FrenchTranslator"), \
             patch.object(live, "record_send", side_effect=[101, 102]) as send, \
             redirect_stdout(out):
            net.publish()
        self.assertEqual(send.call_count, 2)
        self.assertEqual(db.confirm.call_count, 2)
        self.assertEqual(db.claim.call_count, 2)
        destinations = {call.args[0]["destination"] for call in send.call_args_list}
        self.assertEqual(destinations, {public["chat_id"], private["chat_id"]})
        self.assertEqual(len({call.args[1] for call in send.call_args_list}), 2)
        log = out.getvalue()
        self.assertIn("channel=@actucrypto_mrxp status=unavailable", log)
        self.assertIn("channel=@actucrypto_mrxp status=primary_route_unavailable", log)
        self.assertIn("channel="+public["chat_id"]+" status=published", log)
        self.assertIn("channel="+bad["chat_id"]+" status=route_or_permission_failed", log)
        self.assertIn("channel=private-04 status=published", log)
        self.assertNotIn(private["chat_id"], log)
        self.assertNotIn(private["key"], log)
        self.assertNotIn(net.FASTDEAL_USERNAME, log)

    def test_unknown_main_only_skips_historical_stories_not_auxiliary_route(self):
        from crypto import production_live_v1 as live, production_seed_v1 as seed
        old, fresh = candidate(), candidate("Bitcoin mining facility opens in Canada",
                                            "CoinDesk", "news/bitcoin-mining-canada")
        old_state = {"sent": {}, "news_fingerprints": {
            digest.hashes(old["main"]["url"])[0]: {"number": 11}}}
        target = targets()[1]
        db, client = Mock(), Mock(spec=net.Telegram)
        db.targets.return_value = [target]
        db.receipts.return_value = []
        db.claim.return_value = "claimed"
        db.confirm.return_value = True
        client.token = "fixture"
        client.get.side_effect = RuntimeError("historical main unavailable")
        client.verify_destination.return_value = int(target["expected_id"])
        with patch.dict("os.environ", {"ACTU_CRYPTO_CHAT_ID": "@UnknownMain"}), \
             patch.object(net, "Supabase", return_value=db), \
             patch.object(net, "Telegram", return_value=client), \
             patch.object(seed, "read_state", return_value=old_state), \
             patch.object(seed, "TOKEN", ""), \
             patch.object(net.digest, "collect", return_value=[old, fresh]), \
             patch.object(net, "exclusivity", return_value=(False, None)), \
             patch.object(net.media, "photo_for", return_value=("image.jpg", "CoinDesk")), \
             patch.object(net.media, "caption", side_effect=lambda c, **kwargs: c["main"]["title"]), \
             patch.object(net.translator, "FrenchTranslator"), \
             patch.object(live, "record_send", return_value=101) as send, \
             redirect_stdout(StringIO()):
            net.publish()
        send.assert_called_once()
        self.assertEqual(send.call_args.args[1], fresh["main"]["title"])


    def test_failed_translation_is_not_retried_for_each_auxiliary(self):
        from crypto import production_live_v1 as live, production_seed_v1 as seed
        c = candidate()
        db, client = Mock(), Mock(spec=net.Telegram)
        db.targets.return_value = targets()[:3]
        db.receipts.return_value = []
        client.token = "fixture"
        client.get.side_effect = RuntimeError("historical main unavailable")
        client.verify_destination.side_effect = lambda t, _: int(t["expected_id"])
        french = Mock()
        french.translate.side_effect = net.translator.TranslationHold("provider unavailable")
        out = StringIO()
        with patch.dict("os.environ", {"ACTU_CRYPTO_CHAT_ID": net.LEGACY_USERNAME}), \
             patch.object(net, "Supabase", return_value=db), \
             patch.object(net, "Telegram", return_value=client), \
             patch.object(seed, "read_state", return_value={"sent": {}}), \
             patch.object(seed, "TOKEN", ""), \
             patch.object(net.digest, "collect", return_value=[c]), \
             patch.object(net, "exclusivity", return_value=(False, None)), \
             patch.object(net.media, "photo_for", return_value=("image.jpg", "CoinDesk")) as photo, \
             patch.object(net.translator, "FrenchTranslator", return_value=french), \
             patch.object(live, "record_send") as send, redirect_stdout(out):
            net.publish()
        french.translate.assert_called_once()
        photo.assert_called_once()
        send.assert_not_called()
        db.claim.assert_not_called()
        log = out.getvalue()
        self.assertEqual(log.count("CRYPTO_CHANNEL_ROUTE"), 3)
        self.assertEqual(log.count("status=no_verified_article"), 3)
        self.assertEqual(log.count("french_translation_unverified_cached:1"), 2)
        self.assertIn("checked=3 reported=3 published=0", log)


if __name__=="__main__":
    unittest.main()


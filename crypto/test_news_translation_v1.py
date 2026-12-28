"""No-network safeguards for French translation failover and Telegram editorial format."""
import json
import os
import unittest
from unittest.mock import patch

from crypto import news_translation_v1 as tr
from crypto import news_media_v1 as media

ENGLISH = {
    "title": "Coinbase launches a new USDT crypto payment service in Ghana",
    "summary": "Coinbase says the new crypto payments service reaches 500 companies in Ghana.",
    "category": "PAIEMENTS & ADOPTION", "source": "CoinDesk",
}
FR = {
    "title_fr": "Coinbase lance un nouveau service de paiement crypto en USDT au Ghana",
    "summary_fr": "Coinbase indique que ce nouveau service de paiements crypto dessert 500 entreprises au Ghana.",
}

class FakeResponse:
    status_code = 200
    content = b"valid-translation"
    def __init__(self, payload=None, status=200):
        self.payload = payload if payload is not None else FR
        self.status_code = status
    def json(self):
        return {"choices":[{"message":{"content":self.payload if isinstance(self.payload,str) else json.dumps(self.payload,ensure_ascii=False)}}]}


class FrenchNewsTests(unittest.TestCase):
    def setUp(self):
        guard=patch.dict(os.environ, {"GOOGLE_TRANSLATE_API_KEY":"", "CLOUDFLARE_TRANSLATION_TOKEN":"",
                                      "CLOUDFLARE_ACCOUNT_ID":"", "NVIDIA_API_KEY":""})
        guard.start()
        self.addCleanup(guard.stop)

    def test_french_translation_and_per_run_cache(self):
        calls = []
        def fake_post(*args, **kwargs):
            calls.append(kwargs)
            self.assertEqual(kwargs["json"]["model"],tr.MODELS[0])
            return FakeResponse()
        worker = tr.FrenchTranslator(api_key="fake-secret",google_key="",post=fake_post,
                                     get=lambda *a, **k: self.fail("No external fallback"))
        one = worker.translate(ENGLISH)
        two = worker.translate(ENGLISH)
        self.assertEqual(one,FR)
        self.assertEqual(two,FR)
        self.assertEqual(len(calls),1)
        self.assertNotIn("fake-secret",str(one))
        self.assertEqual(worker.last_provider,tr.MODELS[0])

    def test_only_french_already_is_not_sent_to_nvidia(self):
        a={"title":"Coinbase annonce un nouveau service de paiements crypto au Ghana",
           "summary":"Coinbase indique que ce service permet de payer en cryptomonnaies dans plusieurs entreprises au Ghana."}
        def should_not_call(*args,**kwargs):
            self.fail("French original incorrectly called external API")
        self.assertEqual(tr.FrenchTranslator(api_key="",post=should_not_call).translate(a),
                         {"title_fr":a["title"],"summary_fr":a["summary"]})

    def test_missing_key_never_posts_english(self):
        def bad_get(*args, **kwargs):
            return FakeResponse(status=503)
        with self.assertRaisesRegex(tr.TranslationHold,"all_translation_providers_unverified"):
            tr.FrenchTranslator(api_key="", google_key="", get=bad_get).translate(ENGLISH)

    def test_english_output_refused(self):
        with self.assertRaises(tr.TranslationHold):
            tr.validate(ENGLISH["title"],ENGLISH["summary"],
                        ENGLISH["title"],ENGLISH["summary"])

    def test_source_numbers_must_survive_translation(self):
        with self.assertRaisesRegex(tr.TranslationHold,"summary_numbers_changed"):
            tr.validate(ENGLISH["title"],ENGLISH["summary"],
                        FR["title_fr"],FR["summary_fr"].replace("500","600"))

    def test_crypto_tickers_must_survive_translation(self):
        with self.assertRaisesRegex(tr.TranslationHold,"tickers_changed"):
            tr.validate(ENGLISH["title"],ENGLISH["summary"],
                        FR["title_fr"].replace("USDT","dollars"),FR["summary_fr"])

    def test_brand_names_must_survive_translation(self):
        with self.assertRaisesRegex(tr.TranslationHold,"entity_changed"):
            tr.validate(ENGLISH["title"],ENGLISH["summary"],
                        FR["title_fr"].replace("Coinbase","La société"),FR["summary_fr"])

    def test_french_caption_begins_with_actual_headline(self):
        article={"main":dict(ENGLISH),"others":[]}
        legend=media.caption(article,translated=FR,require_french=True)
        self.assertTrue(legend.startswith("<b>"+FR["title_fr"]+"</b>"))
        self.assertIn("<blockquote>"+FR["summary_fr"]+"</blockquote>",legend)
        self.assertLess(legend.index("🏷️ <i>Catégorie :"),
                        legend.index("🗞️ <i>Source : CoinDesk</i>"))
        self.assertTrue(legend.endswith("🗞️ <i>Source : CoinDesk</i>"))
        self.assertNotIn("ACTU CRYPTO</b>",legend)
        self.assertNotIn("🕒",legend)
        self.assertNotIn("https://",legend)
        self.assertNotIn(ENGLISH["title"],legend)
        self.assertLessEqual(len(legend),1024)

    def test_require_french_blocks_english_fallback(self):
        with self.assertRaises(ValueError):
            media.caption({"main":ENGLISH},require_french=True)

    def test_bad_model_json_is_held(self):
        class Bad(FakeResponse):
            def json(self):
                return {"choices":[{"message":{"content":"I cannot answer"}}]}
        def bad_post(*args,**kwargs):
            return Bad()
        with self.assertRaises(tr.TranslationHold):
            tr.FrenchTranslator(api_key="mock-key", google_key="", post=bad_post,
                                get=lambda *a, **k: FakeResponse(status=503)).translate(ENGLISH)

    def test_unavailable_model_falls_back_to_documented_backup(self):
        seen=[]
        def fake_post(*args,**kwargs):
            seen.append(kwargs["json"]["model"])
            return FakeResponse(status=503) if len(seen)==1 else FakeResponse()
        self.assertEqual(
            tr.FrenchTranslator(api_key="mock-key",post=fake_post).translate(ENGLISH),
            FR)
        self.assertEqual(seen,[tr.MODELS[0],tr.MODELS[1]])

    def test_three_nvidia_models_fall_through_on_unavailable_or_invalid_output(self):
        seen=[]
        def fake_post(*args, **kwargs):
            model = kwargs["json"]["model"]
            seen.append(model)
            if model == tr.MODELS[0]:
                return FakeResponse(status=503)
            if model == tr.MODELS[1]:
                return FakeResponse({**FR,"summary_fr":FR["summary_fr"].replace("500","600")})
            return FakeResponse()
        worker = tr.FrenchTranslator(api_key="mock-key", google_key="", post=fake_post,
                                     get=lambda *a, **k: self.fail("External fallback called"))
        self.assertEqual(worker.translate(ENGLISH), FR)
        self.assertEqual(seen, list(tr.MODELS))
        self.assertEqual(worker.last_provider, tr.MODELS[2])
        self.assertEqual(worker.translate(ENGLISH), FR)
        self.assertEqual(len(seen), 3)

    def test_all_nvidia_fail_then_official_google(self):
        seen=[]
        class Google(FakeResponse):
            def json(self):
                return {"data":{"translations":[{"translatedText":FR["title_fr"]},
                                                 {"translatedText":FR["summary_fr"]}]}}
        def post(url, **k):
            if url == tr.GOOGLE_ENDPOINT:
                self.assertEqual(k["headers"]["X-Goog-Api-Key"], "google-test")
                self.assertEqual(k["json"]["q"],[ENGLISH["title"],ENGLISH["summary"]])
                return Google()
            seen.append(k["json"]["model"])
            return FakeResponse(status=503)
        worker = tr.FrenchTranslator(api_key="mock-key",google_key="google-test",post=post,
                                     get=lambda *a, **k: self.fail("MyMemory unnecessarily called"))
        self.assertEqual(worker.translate(ENGLISH), FR)
        self.assertEqual(seen,list(tr.MODELS))
        self.assertEqual(worker.last_provider,"google_cloud")

    def test_mymemory_works_without_any_api_key(self):
        seen=[]
        class MyMemory(FakeResponse):
            def json(self):
                return {"responseStatus":200,"responseData":{"translatedText":self.payload}}
        def get(url, **k):
            self.assertEqual(url,tr.MYMEMORY_ENDPOINT)
            self.assertEqual(k["params"]["langpair"],"en|fr")
            seen.append(k["params"]["q"])
            return MyMemory(FR["title_fr"] if seen[-1]==ENGLISH["title"] else FR["summary_fr"])
        worker=tr.FrenchTranslator(api_key="",google_key="",get=get,
                                   post=lambda *a, **k: self.fail("No credentials"))
        self.assertEqual(worker.translate(ENGLISH),FR)
        self.assertEqual(seen,[ENGLISH["title"],ENGLISH["summary"]])
        self.assertEqual(worker.last_provider,"mymemory")

    def test_mymemory_fact_changes_and_quota_cannot_be_published(self):
        class MyMemory(FakeResponse):
            def json(self):
                return self.payload
        def get(url, **k):
            value = FR["title_fr"] if k["params"]["q"]==ENGLISH["title"] else FR["summary_fr"].replace("500","600")
            return MyMemory({"responseStatus":200,"responseData":{"translatedText":value}})
        with self.assertRaises(tr.TranslationHold):
            tr.FrenchTranslator(api_key="",google_key="",get=get).translate(ENGLISH)
        def over_quota(*a, **k):
            return MyMemory({"responseStatus":429,"responseData":{"translatedText":"Quota exceeded"}})
        worker=tr.FrenchTranslator(api_key="",google_key="",get=over_quota)
        with self.assertRaises(tr.TranslationHold):
            worker.translate(ENGLISH)
        self.assertIn("mymemory",worker.disabled)

    def test_provider_outage_not_repeated_for_each_article(self):
        seen=[]
        def post(url, **k):
            seen.append(k["json"]["model"])
            return FakeResponse(status=503)
        worker=tr.FrenchTranslator(api_key="fake",google_key="",post=post,
                                   get=lambda *a, **k: FakeResponse(status=503))
        for item in (ENGLISH,{**ENGLISH,"title":ENGLISH["title"]+" today"}):
            with self.assertRaises(tr.TranslationHold):
                worker.translate(item)
        self.assertEqual(seen,list(tr.MODELS))

    def test_external_fallback_after_nvidia_and_google_failure(self):
        seen=[]
        class MyMemory(FakeResponse):
            def json(self):
                return {"responseStatus":200,"responseData":{"translatedText":self.payload}}
        def post(url, **k):
            seen.append(k["json"].get("model","google_cloud"))
            return FakeResponse(status=503)
        def get(url, **k):
            return MyMemory(FR["title_fr"] if k["params"]["q"]==ENGLISH["title"] else FR["summary_fr"])
        worker=tr.FrenchTranslator(api_key="fake",google_key="fake",post=post,get=get)
        self.assertEqual(worker.translate(ENGLISH),FR)
        self.assertEqual(seen,[*tr.MODELS,"google_cloud"])
        self.assertEqual(worker.last_provider,"mymemory")

    def test_cloudflare_translation_after_all_nvidia_fail(self):
        seen=[]
        class Cloudflare(FakeResponse):
            def json(self):
                return {"success":True,"result":{"translated_text":self.payload}}
        def post(url, **k):
            if url == tr.ENDPOINT:
                seen.append(k["json"]["model"])
                return FakeResponse(status=503)
            self.assertTrue(url.endswith("/ai/run/"+tr.CLOUDFLARE_MODEL))
            self.assertEqual(k["headers"]["Authorization"],"Bearer cf-test")
            self.assertEqual(k["json"]["target_lang"],"fr")
            return Cloudflare(FR["title_fr"] if k["json"]["text"]==ENGLISH["title"] else FR["summary_fr"])
        worker=tr.FrenchTranslator(api_key="fake",google_key="",cloudflare_token="cf-test",
                                   cloudflare_account="a"*32,post=post,
                                   get=lambda *a, **k: self.fail("Unneeded public fallback"))
        self.assertEqual(worker.translate(ENGLISH),FR)
        self.assertEqual(seen,list(tr.MODELS))
        self.assertEqual(worker.last_provider,"cloudflare_workers_ai")


if __name__=="__main__":
    unittest.main()

"""RSS Actu Crypto #11: verified, diversified distribution to crypto channels.

All recipients are taken from a service-role-only RPC, which decodes encrypted
private channel IDs inside Supabase Vault. The bot and owner must both be admins.
An article has an independent anti-duplicate history per channel, with 25% of
fresh items reserved exclusively for one destination. A successful Telegram
photo is confirmed in Supabase; uncertain sends are never automatically retried.

Other production modes (#01-#10) are unchanged and keep their original channel.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import time
from pathlib import Path
from collections import Counter
from datetime import datetime, timezone, timedelta
from urllib.parse import urlsplit

import requests

from crypto import news_digest_v1 as digest
from crypto import news_media_v1 as media
from crypto import news_translation_v1 as translator

UTC = timezone.utc
EXPECTED_BOT = "mrxpronos_canal_bot"
MAX_TARGETS = 25
MAX_CANDIDATES = 60
MAX_PER_TARGET_PER_RUN = 1
FASTDEAL_USERNAME = '@fastdealexchange'
# Historical public channel identity confirmed in scripts/send_folder_promo_daily.py.
LEGACY_USERNAME = '@actucrypto_mrxp'
LEGACY_CHANNEL_ID = -1003902962214
FASTDEAL_DAILY_LIMIT = 4
# Database also enforces 6 reserved/confirmed deliveries per channel per 24h.
TOKEN_TIMEOUT = (8, 20)

# Safe to retry only these side-effect-free reads.
# Claim/confirm requests can succeed even when their HTTP response is lost.
READ_ONLY_RPCS = frozenset({
    "mrx_crypto_news_targets", "mrx_crypto_news_receipts",
    "mrx_fastdeal_rss_receipts",
})


def digest_number(s: str) -> int:
    return int(hashlib.sha256(s.encode("utf-8")).hexdigest()[:16], 16)


def article_key(candidate) -> str:
    return hashlib.sha256(candidate["main"]["url"].encode("utf-8")).hexdigest()[:40]


def story_data(candidate):
    m = candidate["main"]
    return {k: m[k] for k in ("title", "source", "url", "published_at",
                             "category", "tokens", "countries", "actors", "figures") if k in m}


def slot_for(now):
    minute = 0 if now.minute < 30 else 30
    return now.astimezone(UTC).strftime("%Y-%m-%dT%H:") + f"{minute:02d}"


def validate_targets(raw):
    if not isinstance(raw, list) or len(raw) > MAX_TARGETS:
        raise RuntimeError("invalid number of crypto-only authorized targets")
    clean = []
    for row in raw:
        if not isinstance(row, dict):
            raise RuntimeError("invalid secure target record")
        key = row.get("key")
        chat = row.get("chat_id")
        channel_id = str(row.get("expected_id") or "")
        private = row.get("is_private")
        profile = row.get("profile")
        if (not isinstance(key, str) or not re.fullmatch("[0-9a-f]{64}", key)
                or private is not True and private is not False
                or not re.fullmatch(r"-100[0-9]{5,16}", channel_id)
                or profile not in ("fr", "breaking", "balanced")
                or not isinstance(row.get("bot_id"), int)):
            raise RuntimeError("invalid encrypted target metadata")
        if private:
            if str(chat) != channel_id:
                raise RuntimeError("private channel must route by Telegram numeric ID")
        elif not isinstance(chat, str) or not re.fullmatch("@[A-Za-z0-9_]{5,32}", chat):
            raise RuntimeError("public channel must route by @username")
        clean.append(dict(row))
    if len({x["key"] for x in clean}) != len(clean):
        raise RuntimeError("duplicate private inventory keys")
    return sorted(clean, key=lambda a: a["key"])


def skip_for_target(candidate, target_key, receipts, legacy_id=None, legacy_state=None,
                    target_id=None):
    main = candidate["main"]
    if legacy_id is not None and target_id == legacy_id and legacy_state:
        if digest.already_sent(main, legacy_state):
            return True
    # Cross-media duplicate protection, not merely identical article URLs.
    for old in receipts:
        if old.get("key") == target_key and isinstance(old.get("story"), dict):
            try:
                if digest.same_event(main, old["story"]):
                    return True
            except (KeyError, ValueError, TypeError):
                continue
    return False


def exclusivity(candidate, targets, receipts):
    """Freeze an event's assignment after its first recorded publication.

    A previously shared story cannot become exclusive later just because a
    different publisher becomes the lead. Exclusive ownership follows the
    verified channel key, never the external article's source.
    """
    main = candidate["main"]
    past = [r for r in receipts if isinstance(r, dict)
            and isinstance(r.get("story"), dict)
            and digest.same_event(main, r["story"])]
    exclusive = [r for r in past if r.get("exclusive") is True and r.get("owner")]
    if exclusive:
        owner = exclusive[0]["owner"]
        return True, owner
    if past:
        return False, None
    key = article_key(candidate)
    is_exclusive = digest_number("exclusive:v1:" + key) % 100 < 25
    if not is_exclusive:
        return False, None
    ordered = sorted(targets, key=lambda x: x["key"])
    return True, ordered[digest_number("owner:v1:" + key) % len(ordered)]["key"]


def wants_exclusive_slot(target, slot):
    """Give one in three per-channel time slots an exclusive editorial lane."""
    return digest_number("exclusive-lane:v1:" + slot + ":" + target["key"]) % 3 == 0


def ranking(candidate, target, slot, used_sources, assignment=(False, None)):
    main = candidate["main"]
    k = article_key(candidate)
    score = candidate.get("score", 0)
    score += digest_number("mix:" + target["key"] + ":" + slot + ":" + k) % 61
    if target["profile"] == "fr" and main.get("french"):
        score += 30
    if target["profile"] == "breaking" and main.get("category") in ("SÉCURITÉ","RÉGLEMENTATION"):
        score += 20
    if main.get("source") in used_sources:
        score -= 22
    # The boost never removes the one-channel-only invariant: it applies
    # exclusively when this exact verified channel owns the editorial story.
    if assignment == (True, target["key"]) and wants_exclusive_slot(target, slot):
        score += 160
    return score


class Supabase:
    def __init__(self, session=None):
        base = (os.environ.get("SUPABASE_URL") or "").rstrip("/")
        key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY") or ""
        if (urlsplit(base).scheme != "https" or not base.endswith(".supabase.co")
                or not key):
            raise RuntimeError("Missing secure Supabase server credentials")
        self.base = base + "/rest/v1/rpc/"
        self.session = session or requests.Session()
        self.session.headers.update({
            "apikey": key, "Authorization": "Bearer " + key,
            "Content-Type": "application/json"
        })

    def rpc(self, name, data=None):
        read_only = name in READ_ONLY_RPCS
        attempts = 2 if read_only else 1
        for attempt in range(attempts):
            try:
                r = self.session.post(self.base + name, json=data or {},
                                      timeout=(8, 35))
            except requests.RequestException as exc:
                if read_only and attempt + 1 < attempts:
                    time.sleep(1)
                    continue
                # Never include exception text: it may contain a URL, token or ID.
                kind = type(exc).__name__
                if kind not in ("ReadTimeout", "ConnectTimeout", "ConnectionError",
                                "Timeout", "ChunkedEncodingError"):
                    kind = "RequestException"
                suffix = (" (read retry exhausted)" if read_only
                          else " (write outcome uncertain; not retried)")
                raise RuntimeError("Secure registry RPC " + name +
                                   " network " + kind + suffix) from None
            if r.status_code != 200:
                # Retrying a read is safe; a claim/confirm is NEVER replayed.
                if read_only and attempt + 1 < attempts and r.status_code in (502, 503, 504):
                    time.sleep(1)
                    continue
                # Do not dump PostgREST errors or headers with private IDs.
                raise RuntimeError("Secure registry RPC " + name + " HTTP " +
                                   str(r.status_code))
            try:
                return r.json()
            except ValueError:
                raise RuntimeError("Secure registry RPC " + name +
                                   " returned invalid JSON") from None
        raise RuntimeError("Secure registry read unavailable")  # defensive

    def targets(self):
        return validate_targets(self.rpc("mrx_crypto_news_targets"))

    def receipts(self):
        obj = self.rpc("mrx_crypto_news_receipts")
        if not isinstance(obj, list) or len(obj) > 5000:
            raise RuntimeError("Secure publication history unavailable")
        return obj

    def claim(self, target, candidate, exclusive, owner, slot):
        return self.rpc("mrx_crypto_news_claim", {
            "p_key": target["key"], "p_article": article_key(candidate),
            "p_story": story_data(candidate), "p_exclusive": exclusive,
            "p_owner": owner, "p_slot": slot,
        })

    def confirm(self, target, candidate, message_id):
        return self.rpc("mrx_crypto_news_confirm", {
            "p_key": target["key"], "p_article": article_key(candidate),
            "p_message_id": message_id,
        })


class Telegram:
    def __init__(self, token=None, session=None):
        self.token = token or os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
        if not self.token:
            raise RuntimeError("Exact target Telegram bot token is missing")
        self.session = session or requests.Session()
        self.base = "https://api.telegram.org/bot" + self.token + "/"

    def get(self, method, params=None):
        try:
            response = self.session.get(self.base + method, params=params or {},
                                        timeout=TOKEN_TIMEOUT)
            data = response.json()
        except (requests.RequestException, ValueError):
            raise RuntimeError("Telegram metadata request unavailable") from None
        if not isinstance(data, dict) or data.get("ok") is not True:
            raise RuntimeError("Telegram membership verification unavailable")
        return data["result"]

    def assert_correct_bot(self, targets):
        bot = self.get("getMe")
        if (bot.get("username","").lower() != EXPECTED_BOT
                or bot.get("is_bot") is not True
                or not isinstance(bot.get("id"), int)):
            raise RuntimeError("Configured token is not @mrxpronos_canal_bot")
        if any(t["bot_id"] != bot["id"] for t in targets):
            raise RuntimeError("Registered bot ID does not match production token")
        return bot["id"]

    def verify_destination(self, target, bot_id):
        actual = self.get("getChat", {"chat_id": target["chat_id"]})
        if (actual.get("type") != "channel" or
                str(actual.get("id")) != str(target["expected_id"])):
            raise RuntimeError("Telegram channel identity changed")
        member = self.get("getChatMember", {
            "chat_id": target["chat_id"], "user_id": bot_id
        })
        if member.get("status") not in ("administrator","creator"):
            raise RuntimeError("Exact bot is no longer a channel administrator")
        if (member.get("status") != "creator" and
                member.get("can_post_messages") is not True):
            raise RuntimeError("Bot no longer has posting permission")
        return int(actual["id"])


def legacy_route(client, original):
    """Resolve the historical channel without making it a network-wide dependency.

    The old public identity is pinned to a previously confirmed Telegram ID; a
    username that has been reassigned must never be used as the historical route.
    For an unknown/unresolved configured route, preserve legacy deduplication
    across *all* channels until the identity can be established.
    """
    known = not original or original.casefold() in (
        LEGACY_USERNAME, str(LEGACY_CHANNEL_ID)
    )
    fallback_id = LEGACY_CHANNEL_ID if known else None
    if not original:
        return fallback_id, "not_configured"
    try:
        info = client.get("getChat", {"chat_id": original})
        if info.get("type") != "channel" or not re.fullmatch(
                r"-100[0-9]{5,16}", str(info.get("id", ""))):
            return fallback_id, "identity_unverified"
        resolved = int(info["id"])
        if known and resolved != LEGACY_CHANNEL_ID:
            return fallback_id, "identity_changed"
        if original.startswith("-100") and str(resolved) != original:
            return fallback_id, "identity_changed"
        return resolved, "verified"
    except (RuntimeError, ValueError, TypeError, KeyError, AttributeError):
        return fallback_id, "unavailable"


def target_reference(target, index):
    # Public handles may be shown; never expose private titles, chat IDs or keys.
    return ("private-%02d" % index) if target["is_private"] else target["chat_id"]


def blocked_primary(target, original, original_id, status):
    if status == "verified":
        return False
    return (
        (original_id is not None and str(target["expected_id"]) == str(original_id))
        or (bool(original) and str(target["chat_id"]).casefold() == original.casefold())
        or str(target["chat_id"]).casefold() == LEGACY_USERNAME
        or str(target["expected_id"]) == str(LEGACY_CHANNEL_ID)
    )


def publish():
    """One scheduled run: zero or one verified source photo per selected channel."""
    from crypto import production_live_v1 as live
    from crypto import production_seed_v1 as seed

    now = datetime.now(UTC)
    slot = slot_for(now)
    db = Supabase()
    targets = db.targets()
    # The public Fast Deal channel has a separate dedicated scheduler.
    targets = [t for t in targets if str(t.get("chat_id", "")).lower() != FASTDEAL_USERNAME]
    if not targets:
        print("CRYPTO_MULTICHANNEL_NO_ACTIVE_CRYPTO_TARGETS", flush=True)
        return
    receipts = db.receipts()
    client = Telegram()
    bot_id = client.assert_correct_bot(targets)
    seed.TOKEN = client.token
    source_state = seed.read_state()
    original = (os.environ.get("ACTU_CRYPTO_CHAT_ID") or "").strip()
    original_id, primary_status = legacy_route(client, original)
    public_primary = original if re.fullmatch(r"@[A-Za-z0-9_]{5,32}", original) else (
        LEGACY_USERNAME if original_id == LEGACY_CHANNEL_ID else "private_or_unconfigured"
    )
    print("CRYPTO_PRIMARY_ROUTE", "channel="+public_primary,
          "status="+primary_status, "auxiliary_continues=true", flush=True)

    counts = Counter()
    eligible = []
    refs = {}
    reported = set()

    def report(target, status, reasons=None):
        key = target["key"]
        reported.add(key)
        counts["status_" + status] += 1
        fields = ["CRYPTO_CHANNEL_RESULT", "channel="+refs[key], "status="+status]
        if reasons:
            fields.append("reasons="+",".join(
                name+":"+str(value) for name, value in sorted(reasons.items())
            ))
        print(*fields, flush=True)

    # Check every registered channel independently, even if RSS yields no stories.
    for index, target in enumerate(targets, 1):
        key = target["key"]
        refs[key] = target_reference(target, index)
        if blocked_primary(target, original, original_id, primary_status):
            report(target, "primary_route_unavailable")
            continue
        try:
            destination_id = client.verify_destination(target, bot_id)
        except RuntimeError:
            counts["destination_verification_failed"] += 1
            report(target, "route_or_permission_failed")
            continue
        eligible.append((target, destination_id))
        print("CRYPTO_CHANNEL_ROUTE", "channel="+refs[key],
              "status=verified", flush=True)

    # Collect once; never globally block previously posted stories unless the
    # original identity is unknown and protecting historical dedup requires it.
    try:
        candidates = digest.collect({"sent": {}}, now)[:MAX_CANDIDATES] if eligible else []
    except RuntimeError:
        for target, _ in eligible:
            report(target, "rss_unavailable")
        raise RuntimeError("Verified RSS collection unavailable; no news sent") from None
    if original_id is None:
        candidates = [c for c in candidates if not digest.already_sent(c["main"], source_state)]
    if not candidates:
        print("CRYPTO_MULTICHANNEL_NO_VERIFIED_NEW_RSS_NEWS", flush=True)

    # A new story may be assigned only to a currently verified destination;
    # previously committed exclusive owners remain immutable via receipts.
    verified_targets = [target for target, _ in eligible]
    assignments = {
        article_key(c): exclusivity(c, verified_targets, receipts) for c in candidates
    } if verified_targets else {}
    used_keys, used_sources = {}, set()
    photo_cache = {}
    translation_cache = translator.FrenchTranslator()
    # A failed validation is definitive for this article in this batch only.
    # Do not spend the whole job repeating the same provider failures per channel.
    failed_translation_keys = set()
    if eligible:
        shift = digest_number("channel-turn:" + slot) % len(eligible)
        eligible = eligible[shift:] + eligible[:shift]

    for target, destination_id in eligible:
        target_key = target["key"]
        reasons = Counter()
        applicable = []
        for cand in candidates:
            k = article_key(cand)
            if k in used_keys or any(digest.same_event(cand["main"], old)
                                      for old in used_keys.values()):
                reasons["used_this_batch"] += 1
                continue
            if skip_for_target(cand, target_key, receipts, original_id,
                               source_state, destination_id):
                reasons["duplicate"] += 1
                continue
            is_exclusive, owner = assignments[k]
            if is_exclusive and owner != target_key:
                reasons["exclusive_other_channel"] += 1
                continue
            applicable.append(cand)
        ranked = sorted(
            applicable,
            # Prefer original French sources to avoid unnecessary translation calls;
            # exclusive ownership and per-channel dedup are still mandatory.
            key=lambda cand: (bool(cand["main"].get("french")),
                             ranking(cand, target, slot, used_sources,
                                     assignments[article_key(cand)])),
            reverse=True,
        )
        status = "no_eligible_article" if candidates else "no_verified_news"
        for cand in ranked[:12]:
            status = "no_verified_article"
            k = article_key(cand)
            is_exclusive, owner = assignments[k]
            if k not in photo_cache:
                unique_path = media.OUTPUT.parent / ("article_" + k + ".jpg")
                photo_cache[k] = media.photo_for(cand, dest=unique_path)
            photo = photo_cache[k]
            if photo is None:
                counts["no_real_source_image"] += 1
                reasons["no_real_source_image"] += 1
                continue
            image, photo_source = photo
            if k in failed_translation_keys:
                reasons["french_translation_unverified_cached"] += 1
                continue
            try:
                french = translation_cache.translate(cand["main"])
                cap = media.caption(cand, image_source=photo_source,
                                    translated=french, require_french=True)
            except (translator.TranslationHold, ValueError):
                failed_translation_keys.add(k)
                counts["french_translation_unverified"] += 1
                reasons["french_translation_unverified"] += 1
                continue
            try:
                claim = db.claim(target, cand, is_exclusive, owner, slot)
            except RuntimeError:
                # The write may have succeeded; never retry an uncertain claim.
                status = "reservation_unconfirmed"
                used_keys[k] = cand["main"]
                break
            if claim != "claimed":
                reasons["reservation_rejected"] += 1
                if claim == "daily_cap":
                    status = "daily_cap"
                    break
                continue
            # Reserve this story in the batch even when Telegram or DB confirms
            # cannot be trusted, so nothing is blindly replayed to another channel.
            used_keys[k] = cand["main"]
            try:
                message_id = live.record_send(
                    {"id": destination_id, "destination": target["chat_id"]},
                    cap, image, parse_mode="HTML"
                )
            except (RuntimeError, ValueError):
                counts["telegram_delivery_unconfirmed"] += 1
                status = "delivery_unconfirmed"
                break
            try:
                confirmed = db.confirm(target, cand, message_id) is True
            except RuntimeError:
                confirmed = False
            if not confirmed:
                counts["db_confirm_failed"] += 1
                status = "telegram_sent_registry_unconfirmed"
                break
            receipts.append({
                "key": target_key, "story": story_data(cand),
                "exclusive": is_exclusive, "owner": owner, "status": "confirmed",
            })
            used_sources.add(cand["main"]["source"])
            counts["published"] += 1
            counts["private_published" if target["is_private"] else "public_published"] += 1
            counts["exclusive_published" if is_exclusive else "shared_published"] += 1
            print("CRYPTO_MULTICHANNEL_PUBLISHED", "photo_confirmed=1",
                  "private="+str(target["is_private"]).lower(),
                  "exclusive="+str(is_exclusive).lower(), flush=True)
            status = "published"
            break
        report(target, status, reasons)

    print("CRYPTO_MULTICHANNEL_BATCH",
          "checked="+str(len(targets)),
          "reported="+str(len(reported)),
          "published="+str(counts["published"]),
          "public="+str(counts["public_published"]),
          "private="+str(counts["private_published"]),
          "exclusive="+str(counts["exclusive_published"]),
          "delivery_unconfirmed="+str(counts["telegram_delivery_unconfirmed"]),
          "confirm_failed="+str(counts["db_confirm_failed"]),
          "verification_failed="+str(counts["destination_verification_failed"]),
          "french_unverified="+str(counts["french_translation_unverified"]),
          flush=True)
    if (counts["db_confirm_failed"] or counts["telegram_delivery_unconfirmed"]
            or counts["status_reservation_unconfirmed"]):
        raise RuntimeError("One or more Telegram deliveries need a manual audit")


if __name__ == "__main__":
    publish()


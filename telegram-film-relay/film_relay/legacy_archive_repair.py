"""Repair safely recognizable legacy CinéX media across configured channels.

Default is read-only. In apply mode, create/verify a PRIVATE poster+video and
EDIT the EXISTING PUBLIC photo in place to point to that saved video. Never
repost the public photo. If Telegram denies edits, leave the old public video
untouched. Rotation alone may delete after verifying the original photo.
"""
from __future__ import annotations

import argparse
import asyncio
import io
import logging
import os

from .bot_http import BotHTTPClient, url_button
from .original_poster_edit import edit_original_cover, preflight_original_editability
from .unified_download import UnifiedLibrary
from .legacy_neighbor_matching import find_neighbor_pair, identity_for_pair
from .legacy_media_identity import (
    compatible, find_legacy_poster, poster_identity, video_identity, youtube_url_for,
    multipart_identity, collection_heading,
)
from .public_video_archive import (
    is_video_message, has_verified_button, video_document_id, video_title,
)
from .publication import film_folder_url, library_button_rows, make_button_keyboard, rich_caption
from .rescue_channels import rescue_link_for
from .text import clean_caption, private_message_link
from .ten_video_rotation import (category_targets, split_recent_and_old, movie_button_target,
    movie_button_targets, pinned_archive_order, load_public_history, is_rotatable_video)

LOG = logging.getLogger("cinex.legacy_archive_repair")
MAX_HISTORY = 4000


def cover_caption(poster, video, category: str, *, identity=None, extra_text: str = "") -> str:
    """Preserve original description, inserting episode/part identity above it."""
    ident = identity or identity_for_pair(video, poster, category, extra_text)
    raw = clean_caption(getattr(poster, "raw_text", "") or "").strip()
    if extra_text.strip():
        raw = (raw + "\n" + clean_caption(extra_text)).strip()
    if ident.kind == "unknown":
        symbol = "📺" if category in ("anime", "series") else "🎬"
        prefix = f"{symbol} {ident.title}"
    elif ident.kind == "episode":
        prefix = f"📺 {ident.title} — S{ident.season:02d}E{ident.episode:02d}"
    elif ident.kind == "film_part":
        prefix = f"🎬 {ident.title} — Partie {ident.part}"
    elif ident.kind == "season_pack":
        prefix = f"📺 {ident.title} — Saison {ident.season} intégrale"
    else:
        prefix = f"🎬 {ident.title}"
    # Source caption may have a generic title; the explicit media identity
    # first is what keeps multiple parts and episodes distinct.
    return (prefix + "\n" + raw)[:790]


def find_verified_public_link(posts, video, category: str, private_id: int,
                              private_video_id: int, rescue_url: str, *, reference=None):
    target = private_message_link(private_id, private_video_id)
    found = []
    for post in posts:
        if not getattr(post, "photo", None):
            continue
        if movie_button_target(post, private_id) != private_video_id:
            continue
        if compatible(reference or video_identity(video, category),
                      poster_identity(post, category)) < 0.95:
            continue
        if all(has_verified_button(post, link)
               for link in (target, rescue_url, film_folder_url())):
            found.append(post)
    return found[0] if len(found) == 1 else None


def pending_private_cover_rows(public):
    """Verified temporary links; a CineRadar download link is NEVER invented."""
    from .rescue_channels import public_username
    from .cinex_v4_policy import is_main_relay
    from .publication import FILM_FOLDER_BUTTON_TEXT
    handle = public_username(public)
    if not handle or not is_main_relay(handle):
        raise RuntimeError("Vidéothèque legacy : canal public non vérifié")
    return [[("📢 REJOINDRE LE CANAL", "https://t.me/" + handle.lstrip("@"))],
            [(FILM_FOLDER_BUTTON_TEXT, film_folder_url())]]


def private_cover_links_verified(photo, *, public=None, rescue_url=None, folder_url=None):
    """A historic rescue+folder pair or new main-channel+folder pair is valid."""
    from .rescue_channels import public_username
    handle = public_username(public) if public is not None else None
    main_url = "https://t.me/" + handle.lstrip("@") if handle else None
    folder = folder_url if folder_url is not None else film_folder_url()
    return bool(
        getattr(photo, "photo", None)
        and has_verified_button(photo, folder)
        and ((main_url and has_verified_button(photo, main_url))
             or (rescue_url and has_verified_button(photo, rescue_url)))
    )


def find_verified_private_pair(private_messages, video, category: str, *, rescue_url=None, reference=None, public=None):
    """Prefer exact Telegram document ID, never a same-title substitute."""
    expected = video_document_id(video)
    if not expected:
        return None
    paired = []
    photos = [m for m in private_messages if getattr(m, "photo", None)]
    from .private_media_contract import renamed_receipt_matches
    for item in private_messages:
        if not is_video_message(item):
            continue
        for photo in photos:
            if not (0 < item.id - photo.id <= 3):
                continue
            proof = poster_identity(photo, category)
            if (video_document_id(item) != expected
                    and not renamed_receipt_matches(
                        video, item,
                        title=cover_caption(photo, video, category, identity=reference),
                        poster=photo)):
                continue
            if (compatible(reference or video_identity(video, category), proof) >= 0.95
                    and (not reference or reference.part is None or proof.part == reference.part)
                    and (not rescue_url and public is None
                         or private_cover_links_verified(photo, public=public,
                                                        rescue_url=rescue_url))): 
                paired.append((item, photo))
    return paired[0] if len(paired) == 1 else None


def public_buttons(url: str, public, poster, *, category: str,
                   extra_text: str = "", download_url: str | None = None,
                   part: int | None = None):
    from types import SimpleNamespace
    from .rescue_channels import add_rescue_button_row
    name = "📺 REGARDER L'ÉPISODE" if category in ("anime", "series") else "🎬 VOIR LE FILM"
    if part is not None:
        name = f"🎬 VOIR LA PARTIE {part}"
    result = [[url_button(name, url, style="success")]]
    if download_url:
        from .radar_download_registry import is_bot_download_url
        if not is_bot_download_url(download_url):
            raise ValueError("Téléchargement CinéRadar invalide.")
        label = f"⬇️ TÉLÉCHARGER PARTIE {part}" if part is not None else "⬇️ TÉLÉCHARGER LA VIDÉO"
        result.append([url_button(label, download_url, style="success")])
    youtube = youtube_url_for(poster) or youtube_url_for(
        SimpleNamespace(raw_text=extra_text, buttons=None))
    if youtube:
        result.append([url_button("▶️ YouTube", youtube, style="primary")])
    result = add_rescue_button_row(result, public)
    result.append([url_button("📁 Rejoindre le dossier", film_folder_url(), style="primary")])
    return result


def public_poster_verified(message, video, category, url: str, public,
                           *, reference=None, download_url=None):
    rescue = rescue_link_for(public)
    return bool(
        getattr(message, "photo", None)
        and compatible(reference or video_identity(video, category),
                       poster_identity(message, category)) >= 0.95
        and rescue
        and all(has_verified_button(message, link)
                for link in (url, rescue, film_folder_url())
                + ((download_url,) if download_url else ()))
    )


def original_public_poster_verified(message, source_poster, video, category,
                                   url, public, *, all_messages=(),
                                   reference=None, download_url=None,
                                   extra_text=""):
    """Verify the exact original post, not a newly published copy."""
    from .legacy_neighbor_matching import find_neighbor_pair
    if not message or not getattr(message, "photo", None):
        return False
    if message.id != source_poster.id:
        return False
    if getattr(message.photo, "id", None) != getattr(source_poster.photo, "id", None):
        return False
    before = str(getattr(source_poster, "raw_text", "") or "")
    after = str(getattr(message, "raw_text", "") or "")
    if not after.startswith(before):
        return False
    if extra_text.strip() and extra_text.strip() not in after:
        return False
    nearby = find_neighbor_pair(video, all_messages, category) if all_messages else None
    association = (bool(multipart_identity(video, message, category))
                   or compatible(reference or video_identity(video, category),
                              poster_identity(message, category)) >= 0.95
                   or bool(nearby and nearby.poster.id == source_poster.id))
    rescue = rescue_link_for(public)
    return bool(association and rescue and all(
        has_verified_button(message, link)
        for link in (url, rescue, film_folder_url())
        + ((download_url,) if download_url else ())
    ))


def shared_legacy_cover(video, poster, old, posters, category, messages) -> bool:
    """True when one legacy cover ambiguously describes two older videos.

    This read-only preflight MUST run before copying an image, uploading video,
    or registering a download token; false positives fail closed for review.
    """
    for other in old:
        if other.id == video.id:
            continue
        candidate = find_legacy_poster(other, posters, category)
        if candidate is None:
            adjacent = find_neighbor_pair(other, messages, category)
            candidate = adjacent.poster if adjacent else None
        if candidate and candidate.id == poster.id:
            return True
    return False



def multipart_members(poster, messages, posters, category):
    """Return explicit, unique part identities; reject ambiguous shared covers."""
    members = {}
    documents = set()
    for candidate in messages:
        if not is_rotatable_video(candidate, category) or candidate.id <= poster.id:
            continue
        ident = multipart_identity(candidate, poster, category)
        if ident is None:
            # A generic video that would otherwise match this same shared cover
            # is not evidence of an additional numbered part.
            other = find_legacy_poster(candidate, posters, category)
            if other is not None and other.id == poster.id:
                return None
            continue
        chosen = find_legacy_poster(candidate, posters, category)
        if chosen is None:
            return None
        if chosen.id != poster.id:
            continue
        doc = video_document_id(candidate)
        if not doc or ident.part in members or doc in documents:
            return None
        members[ident.part] = (candidate, ident)
        documents.add(doc)
    return members


async def verified_multipart_links(client, private, private_id, poster, category,
                                   members, rescue):
    """Check every existing library URL, including earlier rotated parts.

    Unknown/conflicting links block editing, not removal of old buttons.
    """
    verified = {}
    targets = movie_button_targets(poster, private_id)
    if len(targets) > 10:
        raise RuntimeError("Trop de liens d'archives pour une affiche multipartie")
    for mid in sorted(targets):
        item = await client.get_messages(private, ids=mid)
        ident = multipart_identity(item, poster, category) if is_video_message(item) else None
        if not ident or ident.part in verified:
            raise RuntimeError("Lien historique multipartie non vérifié")
        if ident.part in members and video_document_id(item) != video_document_id(members[ident.part][0]):
            from .private_media_contract import renamed_receipt_matches
            source_video, source_ident = members[ident.part]
            title = cover_caption(poster, source_video, category, identity=source_ident)
            if not renamed_receipt_matches(
                    source_video, item, title=title, poster=poster, description=title):
                raise RuntimeError("Lien historique vers un document différent")
        prior = await client.get_messages(private, ids=list(range(max(1, mid - 3), mid)))
        proofs = []
        for photo in prior or []:
            if not getattr(photo, "photo", None):
                continue
            proof = poster_identity(photo, category)
            if (proof.part == ident.part and compatible(ident, proof) >= 0.95
                    and all(has_verified_button(photo, url) for url in (rescue, film_folder_url()))):
                proofs.append(photo)
        if len(proofs) != 1:
            raise RuntimeError("Affiche privée multipartie non vérifiée")
        verified[ident.part] = private_message_link(private_id, mid)
    return verified


def existing_download_button(post) -> bool:
    """A private t.me/c link is a WATCH link, not a CineRadar download."""
    from .radar_download_registry import is_bot_download_url
    for row in getattr(post, "buttons", None) or ():
        for button in row:
            url = getattr(button, "url", None) or getattr(
                getattr(button, "button", None), "url", None)
            if is_bot_download_url(url):
                return True
    return False


def fully_linked_legacy_poster(poster, private_id, private_video_id, rescue_url, folder_url, *, extra_text="") -> bool:
    """Existing fully verified posters must not consume the new-edit budget."""
    target = private_message_link(private_id, private_video_id)
    return bool(
        getattr(poster, "photo", None)
        and movie_button_target(poster, private_id) == private_video_id
        and all(has_verified_button(poster, url) for url in
                (target, rescue_url, folder_url))
        and existing_download_button(poster)
        and (not extra_text.strip() or extra_text.strip() in
             str(getattr(poster, "raw_text", "") or ""))
    )


def bot_can_edit_original(permission) -> bool:
    """Bot must hold channel edit rights before copying archived media."""
    return bool(getattr(permission, "is_creator", False) or (
        getattr(permission, "is_admin", False)
        and getattr(permission, "post_messages", False)
        and getattr(permission, "edit_messages", False)
    ))


def verified_owner_pair(video, poster, category: str) -> bool:
    """Owner-selected IDs do not replace evidence of the same actual movie.

    Matching title or explicit episode/part is mandatory. One photo may not
    secretly stand for several different films; shared covers remain blocked
    by shared_legacy_cover in the caller.
    """
    if not video or not poster or not getattr(poster, "photo", None):
        return False
    if not is_video_message(video) or getattr(video, "noforwards", False):
        return False
    if getattr(poster, "noforwards", False):
        return False
    if not 0 < int(video.id) - int(poster.id) <= MAX_HISTORY:
        return False
    return compatible(video_identity(video, category),
                      poster_identity(poster, category)) >= 0.95


def optional_legacy_central_library(client, *, apply: bool):
    """Keep verified category archives working when D1 free-tier reads expire.

    Never guess a central chat ID or publish a CineRadar download link without
    its real verified registry receipt. Other D1 failures are not swallowed.
    """
    if not apply:
        return None, False
    from .radar_download_registry import RadarDailyQuotaError
    try:
        return UnifiedLibrary(client), False
    except RadarDailyQuotaError:
        LOG.warning("CINEX_D1_QUOTA_FALLBACK: quota D1 7500, "
                    "archives de catégorie seulement, pas de faux téléchargement central")
        return None, True


async def optional_legacy_central_store(unified, video, *, category, title,
                                        public, poster, description):
    if unified is None or getattr(unified, "_d1_quota_exhausted", False):
        return None
    from .radar_download_registry import RadarDailyQuotaError
    try:
        return await unified.store(
            video, category=category, title=title, public=public,
            poster=poster, description=description)
    except RadarDailyQuotaError:
        # It may expire mid-run, after successfully resolving the channel.
        # Do not retry, create a fake download link, or stop verified category
        # copies that are protected by Telegram's own media/cover receipts.
        unified._d1_quota_exhausted = True
        LOG.warning("CINEX_D1_QUOTA_FALLBACK: quota D1 atteinte pendant le cycle; "
                    "continuation sans téléchargement central")
        return None


async def repair_channel(client, bot, category: str, public, private,
                         *, apply: bool, max_repaired: int = 2,
                         history: int = MAX_HISTORY, unified=None,
                         manual_pair: tuple[int, int] | None = None,
                         central_quota_unavailable: bool = False):
    from telethon import utils
    public_id, private_id = utils.get_peer_id(public), utils.get_peer_id(private)
    if public_id == private_id or not str(private_id).startswith("-100"):
        raise RuntimeError("L'archive doit rester un canal privé distinct")
    messages = await load_public_history(client, public, history)
    recent, old = split_recent_and_old(messages, category)
    posters = [m for m in messages if getattr(m, "photo", None)]
    if manual_pair:
        manual_video_id, manual_poster_id = manual_pair
        chosen_video = next((m for m in old if int(m.id) == manual_video_id), None)
        chosen_poster = next((m for m in posters if int(m.id) == manual_poster_id), None)
        if not chosen_video or not chosen_poster:
            raise RuntimeError("Paire manuelle introuvable ou vidéo protégée par la rotation des dix dernières.")
        if not verified_owner_pair(chosen_video, chosen_poster, category):
            raise RuntimeError("Paire manuelle non vérifiable par titre, identité ou distance.")
    report = {
        "category": category, "public": public_id, "private": private_id,
        "protected": len(recent), "older": len(old), "recognized": 0,
        "private_existing": 0, "private_created": 0, "public_linked": 0,
        "public_already_linked": 0,
        "public_edited": 0, "public_edit_failed": 0,
        "unmatched": 0, "adjacent_recognized": 0, "ambiguous": 0, "skipped": 0,
        "private_pair_unverified": 0, "central_cover_unverified": 0, "preflight_failed": 0,
        "preflight_budget_exhausted": 0, "errors": 0,
        "mode": "apply" if apply else "simulation",
        "central_quota_fallback": int(central_quota_unavailable),
    }
    if len(recent) < 10 and not manual_pair:
        return report
    rescue = rescue_link_for(public)
    if apply and not rescue:
        raise RuntimeError(f"{category}: invitation Secours non vérifiée")
    if apply:
        me = await client.get_me()
        for destination in (public, private):
            perm = await client.get_permissions(destination, me)
            if not (getattr(perm, "is_creator", False) or
                    (getattr(perm, "is_admin", False)
                     and getattr(perm, "post_messages", False))):
                raise RuntimeError(f"{category}: droits d'envoi insuffisants")
        bot_me = await bot.get_me()
        for destination in (public, private):
            perm = await bot.get_permissions(destination, bot_me)
            if not (getattr(perm, "is_creator", False) or
                    (getattr(perm, "is_admin", False)
                     and getattr(perm, "post_messages", False))):
                raise RuntimeError(f"{category}: droits de publication du bot insuffisants")
            if destination == public and not bot_can_edit_original(perm):
                # Telegram may refuse an edit even with this right, but without
                # it a copy-first repair is known to produce orphan archives.
                raise RuntimeError(
                    f"{category}: bot sans droit edit_messages; aucune archive copiée")
    private_messages = ([m async for m in client.iter_messages(private, limit=history)]
                        if apply else [])
    edit_probes = 0
    probe_budget = min(25, max(4, max_repaired * 5))
    for video in pinned_archive_order(old, messages, category):
        if manual_pair and int(video.id) != manual_pair[0]:
            continue
        if report["public_edited"] >= max_repaired:
            break
        if apply and edit_probes >= probe_budget:
            report["preflight_budget_exhausted"] = 1
            LOG.warning("%s : budget de vérifications atteint ; prochain passage requis", category)
            break
        identity = video_identity(video, category)
        poster = chosen_poster if manual_pair else find_legacy_poster(video, posters, category)
        neighbor = None
        if poster is None:
            neighbor = find_neighbor_pair(video, messages, category)
            if neighbor:
                poster = neighbor.poster
                identity = neighbor.identity
                report["adjacent_recognized"] += 1
        if poster is None or not identity.safe:
            report["unmatched"] += 1
            continue
        extra = neighbor.extra_text if neighbor else ""
        multipart = multipart_identity(video, poster, category) if not manual_pair else None
        identity = multipart or identity_for_pair(video, poster, category, extra)
        if not identity.safe:
            report["unmatched"] += 1
            continue
        if getattr(video, "noforwards", False) or getattr(poster, "noforwards", False):
            report["skipped"] += 1
            continue
        # A shared historic poster cannot be bound to multiple videos.
        # Reject it BEFORE any private upload or bot download registration.
        # The previous placement of this check occurred after creating media
        # and caused orphaned duplicate private copies on each repair run.
        members = multipart_members(poster, messages, posters, category) if multipart else None
        if (multipart and (not members or multipart.part not in members)) or (
                not multipart and shared_legacy_cover(video, poster, recent + old, posters, category, messages)):
            report["ambiguous"] += 1
            LOG.warning("%s : affiche #%s associée à plusieurs vidéos; "
                        "aucun nouvel archivage ni modification sans appariement manuel",
                        category, poster.id)
            continue
        if multipart:
            group = collection_heading(poster, category)
            total = group[1] if group else None
            LOG.info("Affiche épinglée #%s : parties présentes %s, total annoncé %s",
                     poster.id, sorted(members), total)
        report["recognized"] += 1
        if not apply:
            LOG.info("[SIMULATION] %s old video #%s -> poster #%s (%s)",
                     category, video.id, poster.id, identity)
            continue
        # If this exact document was previously uploaded in the central
        # Telegram stock without an adjacent real cover, stop BEFORE making
        # any new private video/cover copy that could become orphaned.
        if unified is not None and unified.target_id is not None:
            await unified.prepare(public=public)
            doc=video_document_id(video)
            if doc and int(doc) in unified.index and not unified.verified_cover_for(doc):
                report["central_cover_unverified"] += 1
                LOG.warning("%s : stock central existant sans affiche vérifiée ; "
                            "aucune nouvelle archive du document", category)
                continue
        # Avoid exhausting the edit budget and Telegram bot quota on a post
        # that ALREADY has a verified photo/video pair and every required link.
        # Verify the exact private document before trusting the old buttons.
        existing_pair = find_verified_private_pair(
            private_messages, video, category, rescue_url=rescue,
            reference=identity, public=public)
        # A verified CineRadar button already present on the public poster
        # must NEVER be silently removed during a D1 quota fallback.
        if ((central_quota_unavailable or
             getattr(unified, "_d1_quota_exhausted", False))
                and existing_download_button(poster)):
            report["skipped"] += 1
            LOG.warning("%s : fiche #%s déjà dotée d'un téléchargement CineRadar ; "
                        "quota D1 indisponible, affiche et liens inchangés",
                        category, poster.id)
            continue
        if not multipart and existing_pair and fully_linked_legacy_poster(
                poster, private_id, existing_pair[0].id, rescue,
                film_folder_url(), extra_text=extra):
            report["private_existing"] += 1
            report["public_already_linked"] += 1
            report["public_linked"] += 1
            continue
        # A rights check alone is insufficient: Telegram may reject editing
        # old messages authored by another bot. Probe with unchanged markup
        # before uploading any private photo/video or registering a token.
        edit_probes += 1
        verified_part_urls = {}
        try:
            if multipart:
                verified_part_urls = await verified_multipart_links(
                    client, private, private_id, poster, category, members, rescue)
                if multipart.part in verified_part_urls and not existing_pair:
                    raise RuntimeError("Partie déjà liée mais copie privée non confirmée dans l historique")
            await preflight_original_editability(client, bot, public, poster)
        except Exception as exc:
            if type(exc).__name__ in ("FloodWaitError", "PeerFloodError"):
                raise
            report["preflight_failed"] += 1
            LOG.warning("%s : affiche historique non éditable, aucune nouvelle copie", category)
            continue
        try:
            pair = find_verified_private_pair(private_messages, video, category,
                                              rescue_url=rescue, reference=identity,
                                              public=public)
            if pair:
                verified_photo = pair[1]
                private_video_id = pair[0].id
                report["private_existing"] += 1
            else:
                # A copy of this exact document with an unverified/missing
                # poster is not a new item to resend. Quarantine for manual
                # association, instead of multiplying the same private video.
                document = video_document_id(video)
                from .private_media_contract import marker_for, source_marker_from_message
                if any(is_video_message(item) and (
                            video_document_id(item) == document or
                            source_marker_from_message(item) == marker_for(video))
                       for item in private_messages):
                    report["private_pair_unverified"] += 1
                    LOG.warning("%s : archive privée non vérifiable pour vidéo #%s ; "
                                "aucune copie supplémentaire", category, video.id)
                    continue
                caption = cover_caption(poster, video, category,
                                        identity=identity, extra_text=extra)
                raw = await client.download_media(poster.media, file=bytes)
                if not raw:
                    raise RuntimeError("Affiche inaccessible")
                # Resume an interrupted copy only when the very last private
                # message is a matching, button-verified photo. Any competing
                # message defeats the retry, preventing accidental mispairing.
                latest_private = sorted(private_messages, key=lambda m: m.id, reverse=True)
                pending = next((item for item in latest_private[:1]
                    if getattr(item, "photo", None)
                    and compatible(identity,
                                   poster_identity(item, category)) >= 0.95
                    and all(has_verified_button(item, link) for link in
                            (rescue, film_folder_url()))), None)
                if pending:
                    verified_photo = pending
                    LOG.info("%s : photo privée inachevée #%s reprise",
                             category, pending.id)
                else:
                    private_image = io.BytesIO(raw)
                    private_image.name = "cinex_archivage.jpg"
                    private_photo = await bot.send_file(
                        private, private_image,
                        caption=rich_caption(caption, private=True),
                        parse_mode="html",
                        buttons=make_button_keyboard(pending_private_cover_rows(public)),
                    )
                    verified_photo = await client.get_messages(private, ids=private_photo.id)
                    if verified_photo:
                        private_messages.append(verified_photo)
                if not getattr(verified_photo, "photo", None):
                    raise RuntimeError("Photo privée non vérifiée")
                await asyncio.sleep(12)
                from .private_media_contract import (
                    send_named_private_video, renamed_receipt_matches,
                )
                verified_video = await send_named_private_video(
                    client, private, video, title=caption,
                    caption=caption.splitlines()[0],
                    private_cover_id=int(verified_photo.id),
                    poster=poster, description=caption,
                )
                if (not renamed_receipt_matches(
                        video, verified_video, title=caption,
                        poster=poster, description=caption)
                        or not 0 < verified_video.id - verified_photo.id <= 3):
                    raise RuntimeError("Vidéo privée avec nom incorrect ou affiche non adjacente")
                private_video_id = verified_video.id
                if not any(int(m.id) == int(verified_photo.id) for m in private_messages):
                    private_messages.append(verified_photo)
                private_messages.append(verified_video)
                report["private_created"] += 1
            target = private_message_link(private_id, private_video_id)
            descriptive_caption = cover_caption(
                poster, video, category, identity=identity, extra_text=extra)
            download_url = await optional_legacy_central_store(
                unified, video, category=category, title=descriptive_caption,
                public=public, poster=poster, description=descriptive_caption)
            if unified is not None and getattr(unified, "_d1_quota_exhausted", False):
                report["central_quota_fallback"] = 1
            # The legacy photo is created before the central download exists.
            # Only AFTER the real CineRadar receipt is verified may its private
            # keyboard receive the third, exact download button. No placeholder.
            if not download_url and existing_download_button(poster):
                # D1 could also expire after a private media upload. Preserve
                # the already published download URL; never delete a working
                # button or replace it with an invented central link.
                report["skipped"] += 1
                LOG.warning("%s : CineRadar indisponible pendant la copie ; "
                            "affiche #%s inchangée, vidéo privée conservée",
                            category, poster.id)
                continue
            if download_url and not pair:
                from .radar_download_registry import is_bot_download_url
                if not is_bot_download_url(download_url):
                    raise RuntimeError("Lien CineRadar legacy non vérifié")
                checked_private = await client.get_messages(private, ids=verified_photo.id)
                if (not getattr(checked_private, "photo", None)
                        or getattr(checked_private.photo, "id", None)
                           != getattr(verified_photo.photo, "id", None)
                        or not private_cover_links_verified(
                            checked_private, public=public, rescue_url=rescue)):
                    raise RuntimeError("Affiche privée changée : aucun bouton ajouté")
                await bot.edit_reply_markup(
                    private, verified_photo.id,
                    buttons=make_button_keyboard(library_button_rows(public, download_url)),
                )
                updated_private = await client.get_messages(private, ids=verified_photo.id)
                main_url = "https://t.me/" + str(getattr(public, "username")).lstrip("@").lower()
                if (not getattr(updated_private, "photo", None)
                        or getattr(updated_private.photo, "id", None)
                           != getattr(verified_photo.photo, "id", None)
                        or not all(has_verified_button(updated_private, u) for u in
                                   (main_url, film_folder_url(), download_url))):
                    raise RuntimeError("Boutons privés de téléchargement non vérifiés")
                private_messages = [
                    updated_private if item.id == updated_private.id else item
                    for item in private_messages
                ]
            # NEVER create a new photo in the public channel. The historical
            # photo's ID, location, description and links must be preserved.
            required = (target, rescue, film_folder_url()) + (
                (download_url,) if download_url else ())
            if all(has_verified_button(poster, link) for link in required) and (
                not extra.strip() or extra.strip() in (poster.raw_text or "")):
                report["public_linked"] += 1
                report["public_already_linked"] += 1
                continue
            verified_public = await edit_original_cover(
                client, bot, public, poster, video,
                buttons=public_buttons(
                    target, public, poster, category=category,
                    extra_text=extra, download_url=download_url,
                    part=multipart.part if multipart else None),
                private_video_url=target,
                extra_text=extra,
                verified_part_urls=tuple(verified_part_urls.values()),
            )
            if not original_public_poster_verified(
                    verified_public, poster, video, category, target, public,
                    all_messages=messages, reference=identity,
                    download_url=download_url, extra_text=extra):
                raise RuntimeError(
                    "L'affiche originale ou ses boutons n'ont pas été vérifiés")
            posters = [verified_public if item.id == poster.id else item for item in posters]
            messages = [verified_public if item.id == poster.id else item for item in messages]
            report["public_linked"] += 1
            report["public_edited"] += 1
            LOG.info("%s : vidéo #%s archivée privée #%s ; fiche originale #%s modifiée",
                     category, video.id, private_video_id, poster.id)
            await asyncio.sleep(30)
        except Exception as exc:
            if type(exc).__name__ in ("FloodWaitError", "PeerFloodError"):
                raise
            report["errors"] += 1
            report["public_edit_failed"] += 1
            LOG.exception("%s : ancienne fiche non modifiée pour vidéo #%s, "
                          "vidéo publique conservée pour réparation", category, video.id)
    LOG.info("BILAN RATTRAPAGE %s", report)
    return report


def legacy_repair_completion(reports):
    """Never label a successful GitHub run as a completed historical migration.

    The remaining public posts can be unsafe, uneditable or unidentifiable.
    A partial classification is useful even when zero API exceptions occur.
    """
    totals = {
        name: sum(int(row.get(name, 0) or 0) for row in reports)
        for name in ("older", "public_linked", "public_edited",
                     "public_already_linked", "private_created",
                     "central_cover_unverified",
                     "unmatched", "ambiguous", "private_pair_unverified",
                     "preflight_failed", "errors", "preflight_budget_exhausted",
                     "central_quota_fallback")
    }
    # Conservative coverage only: repair stops at max_repaired, so we cannot
    # assert these items are all broken; they were not verified in this pass.
    totals["unresolved"] = max(0, totals["older"] - totals["public_linked"])
    totals["complete"] = (totals["unresolved"] == 0
                           and totals["errors"] == 0
                           and totals["preflight_budget_exhausted"] == 0
                           and totals["central_quota_fallback"] == 0)
    return totals


async def execute(*, apply=False, max_repaired=2, history=MAX_HISTORY,
                  manual_category=None, manual_video_id=None, manual_poster_id=None,
                  only_films=False):
    if apply:
        from .manager_interlock import require_legacy_mutation
        require_legacy_mutation()
    from telethon import TelegramClient
    from telethon.sessions import StringSession
    from .runner import resolve_peer
    if only_films and manual_category is not None:
        raise RuntimeError("Les modes archive ciblée et appariement manuel sont incompatibles")
    manual_values=(manual_category, manual_video_id, manual_poster_id)
    if any(value is not None for value in manual_values) and not all(
            value is not None for value in manual_values):
        raise RuntimeError("La catégorie, la vidéo et l'affiche doivent toutes être précisées.")
    if manual_category is not None:
        if manual_category not in ("films","series","anime","action","comedie","desir"):
            raise RuntimeError("Catégorie manuelle inconnue.")
        if (not isinstance(manual_video_id,int) or not isinstance(manual_poster_id,int)
                or manual_video_id<1 or manual_poster_id<1):
            raise RuntimeError("Identifiants Telegram manuels invalides.")
        max_repaired=1
    if apply and not all(os.getenv(k, "").lower() == "true" for k in (
        "CINEX_ARCHIVE_ENABLED", "CINEX_ARCHIVE_DELETE_APPROVED",
        "CINEX_RIGHTS_VERIFIED",
    )):
        raise RuntimeError("Trois confirmations administrateur requises")
    creds = (os.getenv("TG_API_ID"), os.getenv("TG_API_HASH"),
             os.getenv("TG_STRING_SESSION") or os.getenv("TG_SESSION_STRING")
             or os.getenv("TG_STREAM_SESSION"))
    if not all(creds):
        raise RuntimeError("Session Telegram absente")
    bot_token = os.getenv("CINEX_BOT_TOKEN")
    if apply and not bot_token:
        raise RuntimeError("Bot de publication CineX absent")
    client = TelegramClient(StringSession(creds[2]), int(creds[0]), creds[1],
                            request_retries=1, flood_sleep_threshold=0)
    await client.connect()
    reports = []
    try:
        if not await client.is_user_authorized():
            raise RuntimeError("Session Telegram expirée")
        bot = BotHTTPClient(bot_token, client) if apply else None
        unified, central_quota_unavailable = optional_legacy_central_library(
            client, apply=apply)
        selected=[t for t in category_targets() if
                  (manual_category is None or t[0]==manual_category)
                  and (not only_films or (t[0]=="films" and t[1].casefold()=="@cinexfilms_vf"))]
        if only_films and len(selected)!=1:
            raise RuntimeError("Canal principal Films requis pour archivage ciblé")
        if manual_category is not None and len(selected)!=1:
            raise RuntimeError("Canal sélectionné absent de la configuration.")
        for category, public_username, private_id in selected:
            try:
                public = await resolve_peer(client, public_username)
                private = await resolve_peer(client, str(private_id))
                reports.append(await repair_channel(
                    client, bot, category, public, private, apply=apply,
                    max_repaired=max_repaired, history=history,
                    unified=unified,
                    central_quota_unavailable=central_quota_unavailable,
                    manual_pair=(
                        (manual_video_id,manual_poster_id)
                        if manual_category is not None else None),
                ))
            except Exception as exc:
                if type(exc).__name__ in ("FloodWaitError", "PeerFloodError"):
                    raise
                LOG.exception("%s: réparation interrompue sans suppression", category)
                reports.append({"category": category, "errors": 1})
    finally:
        await client.disconnect()
    LOG.info("RÉSULTAT GLOBAL RATTRAPAGE %s", reports)
    completion = legacy_repair_completion(reports)
    LOG.info("CINEX_REPAIR_VERIFICATION %s", {
        "complete": completion["complete"], "unresolved": completion["unresolved"],
        "edited": completion["public_edited"], "errors": completion["errors"],
        "central_quota_fallback": completion["central_quota_fallback"]})
    summary_path = os.getenv("GITHUB_STEP_SUMMARY", "").strip()
    if summary_path:
        with open(summary_path, "a", encoding="utf-8") as summary:
            summary.write("\n### CinéX — Rattrapage sûr des anciennes vidéos\n")
            if completion["central_quota_fallback"]:
                summary.write("**CineRadar D1 : quota journalière atteinte.** "
                              "Rattrapage des vidéothèques privées par catégorie seulement ; "
                              "aucun faux bouton de téléchargement central.\n\n")
            summary.write("| Canal | Anciennes | Fiches originales liées | Nouvelles copies privées | Sans paire fiable | Affiches ambiguës | Édition refusée | Copies privées incertaines | Stock central sans affiche | Erreurs |\n")
            summary.write("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|\n")
            for row in reports:
                summary.write("| {category} | {older} | {public_linked} | {private_created} | {unmatched} | {ambiguous} | {preflight_failed} | {private_pair_unverified} | {central_cover_unverified} | {errors} |\n".format(
                    **{k: row.get(k, 0) for k in (
                        "category", "older", "public_linked", "private_created",
                        "unmatched", "ambiguous", "preflight_failed",
                        "private_pair_unverified", "central_cover_unverified", "errors")}))
            summary.write(
                "\n**Vérification : " + ("COMPLÈTE" if completion["complete"] else "PARTIELLE") +
                "** — anciennes fiches non validées pendant ce passage : " + str(completion["unresolved"]) +
                ", éditions originales confirmées : " + str(completion["public_edited"]) +
                ". Les affiches ambiguës ou interdites par Telegram ne sont pas modifiées.\n"
            )
    if manual_category is not None and any(
            row.get("errors",0)>0 or row.get("recognized",0)!=1 or
            (apply and row.get("public_linked",0)!=1)
            for row in reports):
        raise RuntimeError("Paire manuelle non vérifiée : aucune autre vidéo ne doit être traitée.")
    if any(row.get("errors", 0) for row in reports):
        raise RuntimeError("Réparation partielle : examiner les journaux avant une relance")
    return reports


def main():
    parser = argparse.ArgumentParser(description="CineX : réparer l'archivage ancien")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--max-repaired", type=int, default=2)
    parser.add_argument("--history", type=int, default=MAX_HISTORY)
    parser.add_argument("--only-films", action="store_true",
                        help="Réparer uniquement les vidéos du canal principal Films")
    parser.add_argument("--manual-category", choices=("films","series","anime","action","comedie","desir"))
    parser.add_argument("--manual-video-id", type=int)
    parser.add_argument("--manual-poster-id", type=int)
    args = parser.parse_args()
    if not 1 <= args.max_repaired <= 10:
        parser.error("--max-repaired doit être compris entre 1 et 10")
    if not 100 <= args.history <= 20000:
        parser.error("--history doit être compris entre 100 et 20000")
    logging.basicConfig(level=logging.INFO,
                        format="%(asctime)s %(levelname)s %(message)s")
    asyncio.run(execute(apply=args.apply,
                        max_repaired=args.max_repaired, history=args.history,
                        manual_category=args.manual_category,
                        manual_video_id=args.manual_video_id,
                        manual_poster_id=args.manual_poster_id,
                        only_films=args.only_films))


if __name__ == "__main__":
    main()

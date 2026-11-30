"""Process the owner-forwarded archive inbox, without scanning or deleting sources.

The verified original Telegram messages (not captions typed by another user)
are the authority. Group order is explicit; titles, parts and episodes must
still agree. Existing category archive / central CineRadar contracts are
reused. An ambiguous or interrupted write is never blindly retried.
"""
from __future__ import annotations

import asyncio
import copy
import io
import logging
import os

from .bot_http import BotHTTPClient, url_button
from .legacy_archive_repair import (
    cover_caption, find_verified_private_pair, private_cover_links_verified,
    pending_private_cover_rows, public_buttons, bot_can_edit_original,
)
from .legacy_media_identity import compatible, poster_identity, video_identity, multipart_identity
from .original_poster_edit import (
    edit_original_cover, preflight_original_editability, safe_buttons,
)
from .private_media_contract import (
    marker_for, source_marker_from_message, send_named_private_video, renamed_receipt_matches,
)
from .public_video_archive import is_video_message, video_document_id, has_verified_button
from .publication import film_folder_url, library_button_rows, make_button_keyboard, rich_caption
from .radar_download_registry import RadarRegistry, is_bot_download_url
from .rescue_channels import rescue_link_for
from .ten_video_rotation import category_targets, movie_button_targets
from .text import private_message_link
from .unified_download import UnifiedLibrary

LOG = logging.getLogger("cinex.owner_archive")
APPROVED = {
    "films": "cinexfilms_vf", "series": "seriesvf_cinex",
    "anime": "cinexanimefr", "comedie": "cinexcomediefr",
    "desir": "cinexdesirfr", "action": "filmsaction2026vf",
}


class Review(RuntimeError):
    """No inference or destructive recovery; owner review is necessary."""


def plan_groups(rows):
    """The owner chat message order, not webhook arrival order, defines groups."""
    groups, orphans, seen = [], [], set()
    current = None
    for row in sorted(rows, key=lambda r: int(r["owner_message"])):
        key = (str(row["source_chat"]), int(row["source_message"]))
        if key in seen:
            continue
        seen.add(key)
        if row["kind"] == "poster":
            current = {"poster": row, "videos": []}
            groups.append(current)
        elif row["kind"] == "video":
            if (current is None
                or str(current["poster"]["source_chat"]) != key[0]
                or current["poster"]["category"] != row["category"]
                or key[1] <= int(current["poster"]["source_message"])):
                orphans.append(row)
                current = None
            else:
                current["videos"].append(row)
    return groups, orphans


def identity_label(identity):
    if identity.episode is not None:
        return f"S{identity.season:02d}E{identity.episode:02d}"
    if identity.part is not None:
        return f"Partie {identity.part}"
    return None


def validate_group(poster, videos, category):
    """An unpinned owner-selected cover may use the existing multipart parser.
    The local copy is never sent or pinned on Telegram. For shared covers,
    each file must have an independently verifiable episode or part number.
    """
    if (not poster or not getattr(poster, "photo", None)
            or getattr(poster, "noforwards", False) or not videos):
        raise Review("Affiche ou vidéos originales non accessibles")
    reference = poster_identity(poster, category)
    local_cover = copy.copy(poster)
    local_cover.pinned = True  # explicit owner selection only; not a Telegram action
    identities, documents, labels = [], set(), set()
    for video in videos:
        if (not video or not is_video_message(video)
                or getattr(video, "noforwards", False)
                or not 0 < int(video.id) - int(poster.id) <= 20000):
            raise Review("Vidéo ou ordre original non vérifiable")
        ident = multipart_identity(video, local_cover, category) or video_identity(video, category)
        if not ident.safe or (compatible(ident, reference) < .95
                and multipart_identity(video, local_cover, category) is None):
            raise Review("Titre vidéo/affiche non concordant")
        doc = video_document_id(video)
        label = identity_label(ident)
        if not doc or doc in documents:
            raise Review("Document dupliqué ou indéterminé")
        if len(videos) > 1 and (not label or label in labels):
            raise Review("Plusieurs vidéos sans numéros distincts vérifiables")
        documents.add(doc)
        labels.add(label)
        identities.append(ident)
    if len(videos) > 1 and len({i.kind for i in identities}) != 1:
        raise Review("Épisodes et parties de films mélangés")
    return identities


def can_post(permission):
    return bool(getattr(permission, "is_creator", False) or
                (getattr(permission, "is_admin", False) and
                 getattr(permission, "post_messages", False)))


async def archive_group(client, bot, central, configured, group):
    from telethon import utils
    from .runner import resolve_peer

    item = group["poster"]
    category = item["category"]
    if category not in APPROVED or category not in configured:
        raise Review("Vidéothèque de cette catégorie non encore configurée")
    handle, private_id = configured[category]
    if handle.lstrip("@").casefold() != APPROVED[category]:
        raise Review("Canal source hors liste approuvée")
    public = await resolve_peer(client, handle)
    private = await resolve_peer(client, str(private_id))
    if (str(utils.get_peer_id(public)) != str(item["source_chat"])
            or getattr(public, "username", "").casefold() != APPROVED[category]
            or getattr(public, "noforwards", False)
            or not getattr(public, "broadcast", False)
            or utils.get_peer_id(private) != private_id
            or private_id == utils.get_peer_id(public)
            or not getattr(private, "broadcast", False)
            or getattr(private, "username", None)
            or getattr(private, "noforwards", False)):
        raise Review("Identité ou confidentialité des canaux non vérifiée")
    me, bot_me = await client.get_me(), await bot.get_me()
    for peer in (public, private):
        if not can_post(await client.get_permissions(peer, me)):
            raise Review("Session principale sans droit de publication")
        if not bot_can_edit_original(await bot.get_permissions(peer, bot_me)):
            raise Review("Bot principal sans droits de publication/édition")
    rescue, folder = rescue_link_for(public), film_folder_url()
    if not rescue or not folder or central.target_id is None:
        raise Review("Configuration de secours ou stock central non vérifiée")
    poster = await client.get_messages(public, ids=int(item["source_message"]))
    videos = [await client.get_messages(public, ids=int(row["source_message"]))
              for row in group["videos"]]
    identities = validate_group(poster, videos, category)
    await central.prepare(public=public)
    # The original photo must be editable without changing its caption/buttons.
    await preflight_original_editability(client, bot, public, poster)
    private_history = [m async for m in client.iter_messages(private, limit=4000)]
    pairs = [find_verified_private_pair(private_history, v, category,
             rescue_url=rescue, reference=i, public=public) for v, i in zip(videos, identities)]
    existing_targets = {int(pair[0].id) for pair in pairs if pair}
    if set(movie_button_targets(poster, private_id)) - existing_targets:
        raise Review("Affiche déjà liée à une autre vidéo : transmettre le lot complet")
    # Validate every item before the first copy. Never duplicate a known file
    # whose adjacent cover cannot be proven.
    for video, pair in zip(videos, pairs):
        if not pair and any(is_video_message(m) and (
                video_document_id(m) == video_document_id(video)
                or source_marker_from_message(m) == marker_for(video))
                for m in private_history):
            raise Review("Copie privée existante sans preuve d'affiche")
        doc = video_document_id(video)
        if doc and int(doc) in central.index and not central.verified_cover_for(doc):
            raise Review("Copie centrale existante sans preuve d'affiche")
    raw = await client.download_media(poster.media, file=bytes)
    if not raw:
        raise Review("Affiche originale inaccessible")
    all_buttons, targets, downloads = [], [], []
    for video, ident, pair in zip(videos, identities, pairs):
        caption = cover_caption(poster, video, category, identity=ident)
        if pair:
            archived, photo = pair
        else:
            # Resume only a last, correctly identified cover with verified links.
            latest = max(private_history, key=lambda m: m.id, default=None)
            proof = poster_identity(latest, category) if latest and getattr(latest, "photo", None) else None
            if (proof and compatible(ident, proof) >= .95
                    and identity_label(proof) == identity_label(ident)
                    and private_cover_links_verified(latest, public=public, rescue_url=rescue)):
                photo = latest
            else:
                image = io.BytesIO(raw)
                image.name = "cinex_archivage.jpg"
                sent = await bot.send_file(private, image, caption=rich_caption(caption, private=True),
                    parse_mode="html", buttons=make_button_keyboard(pending_private_cover_rows(public)))
                photo = await client.get_messages(private, ids=sent.id)
                if not photo or not getattr(photo, "photo", None):
                    raise Review("Affiche privée non confirmée")
                private_history.append(photo)
            await asyncio.sleep(12)
            archived = await send_named_private_video(client, private, video, title=caption,
                caption=caption.splitlines()[0], private_cover_id=int(photo.id),
                poster=poster, description=caption)
            if (not renamed_receipt_matches(video, archived, title=caption, poster=poster,
                    description=caption) or not 0 < archived.id - photo.id <= 3):
                raise Review("Fichier privé ou adjacency non vérifié")
            private_history.append(archived)
        target = private_message_link(private_id, archived.id)
        download = await central.store(video, category=category, title=caption, public=public,
            poster=poster, description=caption)
        if not is_bot_download_url(download):
            raise Review("Téléchargement CineRadar non confirmé")
        expected_private = ("https://t.me/" + APPROVED[category], folder, download)
        fresh = await client.get_messages(private, ids=photo.id)
        if (not fresh or not getattr(fresh, "photo", None)
                or fresh.photo.id != photo.photo.id
                or str(fresh.raw_text or "") != str(photo.raw_text or "")):
            raise Review("Affiche privée modifiée pendant le traitement")
        if not all(has_verified_button(fresh, link) for link in expected_private):
            combined = safe_buttons(fresh, make_button_keyboard(library_button_rows(public, download)), target)
            await bot.edit_reply_markup(private, fresh.id, buttons=combined)
        verified = await client.get_messages(private, ids=photo.id)
        if (not verified or not getattr(verified, "photo", None)
                or verified.photo.id != photo.photo.id
                or str(verified.raw_text or "") != str(photo.raw_text or "")
                or not all(has_verified_button(verified, link) for link in expected_private)):
            raise Review("Boutons privés non confirmés")
        rows = public_buttons(target, public, poster, category=category,
                               download_url=download, part=ident.part)
        if ident.episode is not None:
            label = identity_label(ident)
            rows[0] = [url_button("📺 REGARDER " + label, target, style="success")]
            rows[1] = [url_button("⬇️ TÉLÉCHARGER " + label, download, style="success")]
        all_buttons.extend(rows)
        targets.append(target)
        downloads.append(download)
        await asyncio.sleep(12)
    # Keep original photo and all existing URLs. One edit only after every
    # archive and download has been confirmed; no new public post.
    edited = await edit_original_cover(client, bot, public, poster, videos[0],
        buttons=all_buttons, private_video_url=targets[0], verified_part_urls=targets[1:])
    if not all(has_verified_button(edited, link) for link in (*targets, *downloads, rescue, folder)):
        raise Review("Tous les boutons de l'affiche originale ne sont pas confirmés")
    return len(videos)


def query(registry, sql, params=()):
    return registry._query(sql, params)


async def process_queue():
    registry = RadarRegistry()
    if not query(registry, "SELECT name FROM sqlite_master WHERE type='table' AND name='cine_owner_archive_batches'").get("results"):
        LOG.info("Aucun lot : réception non initialisée")
        return
    # A crashed write may have succeeded on Telegram. No automatic replay.
    query(registry, "UPDATE cine_owner_archive_batches SET state='review',result='Traitement interrompu ; réconciliation requise.',updated_at=CURRENT_TIMESTAMP WHERE state='processing' AND updated_at<datetime('now','-4 hours')")
    batches = query(registry, "SELECT b.id,b.owner_id FROM cine_owner_archive_batches b JOIN admin_users a ON a.user_id=b.owner_id AND a.role='owner' WHERE b.state='queued' AND b.closed_at<=datetime('now','-1 minute') ORDER BY b.closed_at LIMIT 1").get("results") or []
    if not batches:
        LOG.info("Aucun lot prêt")
        return
    if not all(os.getenv(k, "").lower() == "true" for k in (
            "CINEX_ARCHIVE_ENABLED", "CINEX_ARCHIVE_DELETE_APPROVED", "CINEX_RIGHTS_VERIFIED")):
        raise RuntimeError("Autorisations d'archivage manquantes ; lot conservé en attente")
    creds = (os.getenv("TG_API_ID"), os.getenv("TG_API_HASH"), os.getenv("TG_STRING_SESSION"))
    token = os.getenv("CINEX_BOT_TOKEN")
    if not all(creds) or not token:
        raise RuntimeError("Session ou bot principal absent ; lot conservé")
    from telethon import TelegramClient
    from telethon.sessions import StringSession
    client = TelegramClient(StringSession(creds[2]), int(creds[0]), creds[1],
                            request_retries=1, flood_sleep_threshold=0)
    configured = {category: (handle, private) for category, handle, private in category_targets()}
    await client.connect()
    try:
        if not await client.is_user_authorized():
            raise RuntimeError("Session expirée ; lot conservé")
        central = UnifiedLibrary(client)
        if central.target_id is None:
            raise RuntimeError("Stock central non configuré ; lot conservé")
        batch = batches[0]
        batch_id = batch["id"]
        lock = query(registry, "UPDATE cine_owner_archive_batches SET state='processing',updated_at=CURRENT_TIMESTAMP WHERE id=? AND state='queued' AND EXISTS(SELECT 1 FROM admin_users WHERE user_id=cine_owner_archive_batches.owner_id AND role='owner')", (batch_id,))
        if int(lock.get("meta", {}).get("changes", 0)) != 1:
            return
        done, pending, notices = 0, 0, []
        try:
            rows = query(registry, "SELECT owner_message,source_chat,source_message,category,kind FROM cine_owner_archive_items WHERE batch_id=? ORDER BY owner_message", (batch_id,)).get("results") or []
            groups, orphans = plan_groups(rows)
            pending = len(orphans)
            if orphans:
                notices.append("Vidéos sans affiche du même canal : " + str(len(orphans)))
            bot = BotHTTPClient(token, client)
            for group in groups:
                count = len(group["videos"])
                try:
                    if not count:
                        raise Review("Affiche sans vidéo")
                    done += await archive_group(client, bot, central, configured, group)
                except Review as exc:
                    pending += max(1, count)
                    notices.append(group["poster"]["category"] + " : " + str(exc))
                query(registry, "UPDATE cine_owner_archive_batches SET result=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND state='processing'", (f"{done} vidéos confirmées, {pending} éléments à vérifier.", batch_id))
            state = "complete" if done and not pending else "partial" if done else "review"
            summary = f"{done} vidéos archivées et boutons vérifiés. {pending} éléments à vérifier. Aucune suppression."
            if notices:
                summary += "\n" + "\n".join(notices[:12])
            query(registry, "UPDATE cine_owner_archive_batches SET state=?,result=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND state='processing'", (state, summary[:3000], batch_id))
            LOG.info("Lot traité : %d vidéos confirmées, %d éléments à vérifier", done, pending)
        except Exception as exc:
            # Unknown Telegram/D1 outcome: no retry of a potentially sent copy.
            query(registry, "UPDATE cine_owner_archive_batches SET state='review',result=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND state='processing'", (f"{done} vidéos confirmées avant interruption ({type(exc).__name__}). Réconciliation requise ; aucune suppression.", batch_id))
            raise
    finally:
        await client.disconnect()


def main():
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    asyncio.run(process_queue())


if __name__ == "__main__":
    main()

"""Replace only the existing scheduled Yas relay, with its original link and targets."""
import copy
import datetime
import json
import os
from pathlib import Path
import sys
import time
from uuid import UUID, uuid4

import requests

DB = 'https://nhwafcpndlufzzxexikh.supabase.co/rest/v1/cinex_publish_settings'
GUIDE = 'https://t.me/mrxpronosfr/7198'
ART = Path(__file__).parent / 'assets' / 'affiche-relais.png'
BUTTON = 'Voir le guide'
STAGE = -1004366833281  # @predict_mrxp
PREFIX = 'campaign_payload:'
META = 'campaign_meta:'


def require(ok, reason):
    if not ok:
        raise SystemExit('YAS_' + reason)


def db(params, method='GET', body=None):
    key = os.environ['SUPABASE_SERVICE_ROLE_KEY']
    headers = {'apikey': key, 'Authorization': 'Bearer ' + key,
               'Prefer': 'resolution=merge-duplicates,return=representation' if method == 'POST' else 'return=representation'}
    resp = requests.request(method, DB, params=params, json=body, headers=headers,
                            allow_redirects=False, timeout=(5, 15))
    require(200 <= resp.status_code < 300, 'SETTINGS_' + str(resp.status_code))
    return resp.json()


def read(key):
    rows = db({'key': 'eq.' + key, 'select': 'value', 'limit': 1})
    require(len(rows) == 1, 'SETTING_MISSING')
    return rows[0]['value']


def tg(method, data=None, files=None):
    token = os.environ['TELEGRAM_BOT_TOKEN']
    response = requests.post('https://api.telegram.org/bot' + token + '/' + method,
                             data=data, files=files, timeout=(8, 55), allow_redirects=False)
    data = response.json()
    require(response.ok and data.get('ok'), 'TELEGRAM_' + method + '_' + str(response.status_code))
    return data['result']


def active():
    require(read('manager_paused') == 'false' and int(read('telegram_cooldown_until')) <= time.time()*1000,
            'MANAGER_HOLD')


def lease(before, after):
    r = db({'key': 'eq.manager_lease', 'value': 'eq.' + before, 'select': 'key'},
           'PATCH', {'value': after})
    require(len(r) == 1, 'BUSY')


def routing(main_id):
    rows = db({'key': 'like.campaign_payload:*', 'value': 'ilike.*' + GUIDE + '*',
               'select': 'key,value', 'limit': 2})
    require(len(rows) == 1, 'NOT_UNIQUE')
    p = json.loads(rows[0]['value'])
    cid = str(UUID(p['id']))
    require(rows[0]['key'] == PREFIX + cid, 'ID_MISMATCH')
    meta = json.loads(read(META + cid))
    owner = read('manager_owner_id')
    require(owner.isdigit() and int(owner) > 0 and meta['id'] == cid
            and str(meta['owner_id']) == str(p['owner_id']) == owner, 'OWNER_MISMATCH')
    require(meta.get('status') == 'active' and meta.get('next_at'), 'NOT_ACTIVE')
    config = p['config']
    require(config['mode'] == 'simple' and config['targets']
            and str(main_id) not in map(str, config['targets'])
            and str(main_id) not in map(str, meta.get('target_ids', [])), 'BAD_TARGETS')
    snapshot = {PREFIX + cid: p, META + cid: meta}
    edits = []
    for item in p['items']:
        buttons = list(item.get('custom_buttons') or [])
        if not config.get('clean'):
            for row in (item.get('markup') or {}).get('inline_keyboard', []):
                buttons.extend(row)
        matched = [b for b in buttons if (b.get('url') or '').lower().rstrip('/') == GUIDE]
        if not matched:
            continue
        require(len(matched) == len(buttons) == 1 and item['kind'] == 'poster'
                and item.get('media_type') != 'document' and item.get('file')
                and item.get('unique'), 'UNEXPECTED_LAYOUT')
        if item.get('relay_card_id'):
            rid = str(UUID(item['relay_card_id']))
            key = 'relay_card_v1:' + owner + ':' + rid
            card = json.loads(read(key))
            require(card['id'] == rid and str(card['owner_id']) == owner
                    and card['source'] == item['relay_source']
                    and card['photo']['unique'] == item['unique'], 'CARD_CHANGED')
            source = card['source']
            require(str(source['chat_id']) == str(main_id) and source['message_id'] == 7198
                    and source['username'].lower() == 'mrxpronosfr', 'SOURCE_CHANGED')
            snapshot[key] = card
            edits.append((item, matched[0], card))
        else:
            edits.append((item, matched[0], None))
    require(len(edits) == 1, 'UNEXPECTED_MATCH')
    return snapshot, meta, edits[0]


def update(snapshot, meta, edit, photo):
    item, button, card = edit
    item.update(file=photo['file_id'], unique=photo['file_unique_id'])
    if 'size' in item:
        item['size'] = photo['file_size']
    button['text'] = BUTTON
    if card is not None:
        card['photo'].update(file=item['file'], unique=item['unique'])
        card['button'] = BUTTON
    stamp = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    meta['content_revision'] = str(uuid4())
    meta['updated_at'] = stamp
    meta['audit'] = (meta.get('audit') or [])[-99:] + [{'at': stamp, 'changes': ['content_revision']}]
    return [{'key': key, 'value': json.dumps(value, ensure_ascii=False, separators=(',', ':'))}
            for key, value in snapshot.items()]


def upload():
    # Telegram file IDs are scoped to a bot. Stage the upload in the verified test channel.
    markup = {'inline_keyboard': [[{'text': BUTTON, 'url': GUIDE}]]}
    with ART.open('rb') as image:
        m = tg('sendPhoto', {'chat_id': STAGE, 'disable_notification': 'true',
                             'reply_markup': json.dumps(markup)},
               {'photo': (ART.name, image, 'image/png')})
    require(m['chat']['id'] == STAGE and m['reply_markup'] == markup and m['photo'], 'UPLOAD_CHECK')
    require(isinstance(m.get('message_id'), int) and m['message_id'] > 0, 'STAGE_RECEIPT')
    print('YAS_PREVIEW https://t.me/predict_mrxp/' + str(m['message_id']), flush=True)
    return m['photo'][-1]


def main(apply):
    require(ART.read_bytes()[:8] == b'\x89PNG\r\n\x1a\n', 'BAD_MEDIA')
    active()
    me = tg('getMe')
    require(me['username'].lower() == 'mrxpronos_canal_bot', 'BOT')
    src = tg('getChat', {'chat_id': '@mrxpronosfr'})
    require(src['type'] == 'channel' and src['username'].lower() == 'mrxpronosfr', 'MAIN')
    initial = copy.deepcopy(routing(src['id'])[0])
    test = tg('getChat', {'chat_id': STAGE})
    require(test['id'] == STAGE and test['type'] == 'channel' and
            test['username'].lower() == 'predict_mrxp', 'STAGING')
    member = tg('getChatMember', {'chat_id': STAGE, 'user_id': me['id']})
    require(member.get('can_post_messages') or member.get('status') == 'creator', 'NO_STAGING_ACCESS')
    print('YAS_READY')
    if not apply:
        return
    photo = upload()
    for n in range(16):
        before = read('manager_lease')
        if json.loads(before)['until'] <= time.time()*1000:
            break
        if n == 15:
            raise SystemExit('YAS_BUSY')
        time.sleep(2)
    lock = json.dumps({'token': str(uuid4()), 'until': int(time.time()*1000)+600000}, separators=(',', ':'))
    lease(before, lock)
    try:
        active()
        snapshot, meta, edit = routing(src['id'])
        require(snapshot == initial, 'CONCURRENT_CHANGE')
        rows = update(snapshot, meta, edit, photo)
        require(read('manager_lease') == lock, 'LOCK_LOST')
        # The existing scheduler uses this same atomic upsert for campaign content and revision.
        saved = db({'on_conflict': 'key', 'select': 'key'}, 'POST', rows)
        require({r['key'] for r in saved} == set(snapshot), 'SAVE_UNCERTAIN')
        require(routing(src['id'])[0] == snapshot, 'RECEIPT_UNCERTAIN')
        print('YAS_PRODUCTION_VERIFIED')
    finally:
        lease(lock, '{"token":"","until":0}')


if __name__ == '__main__':
    try:
        require(os.environ.get('GITHUB_RUN_ATTEMPT') == '1' and
                os.environ.get('GITHUB_REF') == 'refs/heads/campaign/yas-relay-20261221', 'SCOPE')
        main(sys.argv[1:] == ['--apply'])
    except Exception as exc:
        raise SystemExit('YAS_STOP ' + type(exc).__name__) from None

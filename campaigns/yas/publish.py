import os, json, sys, getpass, argparse, time
from pathlib import Path
import requests

ROOT = Path(__file__).resolve().parent
CHAT = '@mrxpronosfr'
CODE = 'AAXASCHR'
KEYBOARD = {'inline_keyboard': [
    [{'text': '🤖 Télécharger sur Android', 'url': 'https://play.google.com/store/apps/details?id=com.yas.selfcare.app'}],
    [{'text': '🍎 Télécharger sur iPhone', 'url': 'https://apps.apple.com/app/id6743745301'}],
    [{'text': '📋 Copier le code AAXASCHR', 'copy_text': {'text': CODE}}],
]}
CAPTION = (
    '🎁 <b>TENTE DE GAGNER DES MÉGAS GRATUITS AVEC YAS APP !</b>\n\n'
    '🎡 <b>Win Pizz</b> : 3 tours par jour pour tenter de gagner 50, 100 ou 150 Mo.\n'
    '🎄 <b>Secouez &amp; Gagnez</b> : tente de gagner jusqu’à 100 Mo.\n\n'
    '<blockquote>🎉 Après inscription, utilise le code de parrainage <b>AAXASCHR</b> pour profiter des récompenses.</blockquote>\n'
    '👇 <b>Télécharge Yas App dès maintenant !</b>\n'
    '<i>Tutoriel et PDF juste en dessous. Gains non garantis.</i>'
)
parser = argparse.ArgumentParser()
parser.add_argument('--from-step', type=int, choices=[1,2,3], default=1)
parser.add_argument('--dry-run', action='store_true')
args = parser.parse_args()
for name in ('affiche.png','tutoriel.png','Guide_Yas_App_AAXASCHR.pdf'):
    if not (ROOT/name).is_file(): sys.exit(f'Fichier manquant : {name}')
if args.dry_run:
    print(CHAT, CAPTION, json.dumps(KEYBOARD, ensure_ascii=False), sep='\n'); sys.exit(0)
token = os.getenv('TELEGRAM_BOT_TOKEN') or (getpass.getpass('Token du bot principal (masqué) : ') if sys.stdin.isatty() else '')
if not token: sys.exit('TELEGRAM_BOT_TOKEN absent.')

def api(method, data=None, files=None):
    try:
        r = requests.post(f'https://api.telegram.org/bot{token}/{method}', data=data, files=files, timeout=(15,120))
        response = r.json()
    except (requests.RequestException, ValueError):
        raise SystemExit(f'{method}: réponse réseau incertaine. Vérifiez le canal avant de relancer pour éviter un doublon.') from None
    if not r.ok or not response.get('ok'):
        raise SystemExit(f'{method}: Telegram HTTP {r.status_code}: {str(response.get("description", "Erreur")).replace(token, "[masqué]")}')
    return response['result']

bot = api('getMe')
member = api('getChatMember', {'chat_id':CHAT,'user_id':bot['id']})
if member.get('status') not in ('administrator','creator') or (member.get('status') == 'administrator' and not member.get('can_post_messages')):
    sys.exit('Le bot ne dispose pas du droit de publier dans ce canal.')
print('Bot vérifié : @'+bot['username'], flush=True)
steps = [(1,'sendPhoto','photo','affiche.png',CAPTION,KEYBOARD),
         (2,'sendPhoto','photo','tutoriel.png','📖 <b>Tutoriel Yas App en 5 étapes</b>\n<i>Suis les étapes et tente ta chance chaque jour !</i>',None),
         (3,'sendDocument','document','Guide_Yas_App_AAXASCHR.pdf','📥 <b>Guide complet Yas App (PDF)</b>\n<i>À télécharger et à partager avec tes amis.</i>',None)]
for step,method,field,name,caption,keyboard in steps:
    if step < args.from_step: continue
    data = {'chat_id': CHAT, 'caption':caption, 'parse_mode':'HTML'}
    if keyboard: data['reply_markup'] = json.dumps(keyboard,ensure_ascii=False)
    print(f'Envoi étape {step}/3',flush=True)
    with (ROOT/name).open('rb') as f:
        msg = api(method,data,{field:(name,f,'application/pdf' if field=='document' else 'image/png')})
    print(f'OK étape {step} : https://t.me/{CHAT[1:]}/{msg["message_id"]}',flush=True)
    time.sleep(2)

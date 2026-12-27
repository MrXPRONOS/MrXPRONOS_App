"""Preview a single approved poster with a blue deep link in the Telegram test channel."""
import os
import json
from hashlib import sha256
from pathlib import Path

import requests
from telegram_test_guard import validate_test_channel

TEST = "@predict_mrxp"
TEST_ID = -1004366833281
BASE = Path(__file__).resolve().parent
PDF = BASE / "20_business_a_lancer_en_2027.pdf"
ART = BASE / "affiche.png"
FIRST = "GUIDE 100 % GRATUIT !"
TITLE = "20 BUSINESS À LANCER EN 2027"
LINE = "Même si tu n’as presque pas d’argent !"
COST = "0 à 5 000 F CFA"
QUOTE = f"📱 Ton téléphone et un budget de {COST} peuvent suffire pour commencer."
CTA = "Télécharge gratuitement ton guide !"
CAPTION = (
    f"🎁 {FIRST}\n\n🚀 {TITLE}\n{LINE}\n\n{QUOTE}\n\n"
    "💡 Découvre quoi vendre, à quel prix et comment trouver tes premiers clients.\n\n"
    f"👇 {CTA}"
)

def check(condition, reason):
    if not condition:
        raise SystemExit("GUIDE27_STOP " + reason)

def units(s):
    return len(s.encode("utf-16-le")) // 2

def span(style, fragment):
    check(CAPTION.count(fragment)==1, "ambiguous span")
    return dict(type=style, offset=units(CAPTION.split(fragment)[0]), length=units(fragment))

ENTITIES = [span("bold",FIRST), span("bold",TITLE), span("italic",LINE),
            span("blockquote",QUOTE), span("bold",COST), span("bold",CTA)]

def preflight():
    check(sha256(ART.read_bytes()).hexdigest()=="1a3e6112b04801efdf950421d76961c9fe49e2101d760979ed1218cd4a1e7e55", "poster")
    check(sha256(PDF.read_bytes()).hexdigest()=="c4b0f5a41f4783aa6a99ef3b251ce7d410349f064643813004a25c2ab89957b3", "document")
    check(units(CAPTION)<=1024 and len(ENTITIES)==6,"caption")

def send(token, path, params):
    check(path in (PDF,ART), "unknown file")
    method,field,mime = ("sendDocument","document","application/pdf") if path==PDF else ("sendPhoto","photo","image/png")
    try:
        response = requests.post("https://api.telegram.org/bot"+token+"/"+method,
             data={**params,"chat_id":str(TEST_ID)},
             files={field:(path.name,path.read_bytes(),mime)},timeout=(8,80),allow_redirects=False)
        payload=response.json()
    except (requests.RequestException,ValueError):
        raise SystemExit("GUIDE27_UNCERTAIN "+method+" - check before retry") from None
    check(response.ok and payload.get("ok") is True,method+" HTTP "+str(response.status_code))
    msg=payload["result"]
    check(msg["chat"]["id"]==TEST_ID and msg["message_id"]>0,"unconfirmed destination")
    link="https://t.me/predict_mrxp/"+str(msg["message_id"])
    print("GUIDE27_"+field.upper(),link,flush=True)
    return msg,link

def main():
    check(os.getenv("GITHUB_REF")=="refs/heads/campaign/business-2027-preview-20261227" and
          os.getenv("GITHUB_RUN_ATTEMPT")=="1" and os.getenv("GITHUB_EVENT_NAME")=="push","scope")
    preflight()
    token=os.environ["PREVIEW_TOKEN"].strip()
    check(os.getenv("TEST_CHANNEL",TEST).strip() in (TEST,str(TEST_ID)) and token,"configuration")
    dest=validate_test_channel(TEST,token)
    check(dest["chat_id"]==TEST_ID and dest["username"]==TEST[1:] and dest["can_post"], "route")
    print("GUIDE27_TEST_ONLY",TEST,flush=True)
    doc,url=send(token, PDF, {"disable_notification":"true"})
    check(doc["document"]["file_name"]==PDF.name and doc["document"]["file_size"]==PDF.stat().st_size, "file receipt")
    markup={"inline_keyboard":[[{"text":"Voir le guide","style":"primary","url":url}]]}
    msg,_=send(token,ART,{"caption":CAPTION,"caption_entities":json.dumps(ENTITIES),
                           "reply_markup":json.dumps(markup,ensure_ascii=False)})
    def spans(rows):
        return sorted((r["type"],r["offset"],r["length"]) for r in rows)
    photo=bool(msg.get("photo"))
    text_ok=msg.get("caption")==CAPTION
    formatted=spans(msg.get("caption_entities") or [])==spans(ENTITIES)
    button=msg.get("reply_markup")==markup
    print("GUIDE27_CHECK photo",photo,"caption",text_ok,"format",formatted,"primary_link",button,flush=True)
    check(photo and text_ok and formatted and button,"receipt, do not repost")
    print("GUIDE27_VERIFIED 1 blue button / bold italic blockquote / PDF")

if __name__=="__main__":
    try:
        main()
    except Exception as exc:
        raise SystemExit("GUIDE27_STOP "+type(exc).__name__) from None

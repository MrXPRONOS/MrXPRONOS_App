"""Two linked film previews only in the verified test channel, using one already published film."""
import json, re, os
from existing import TEST_ID, STAMP, BOT_ID, SESSION, BASE, db, d1, tg, read, verify, check, run

TITLE="IP MAN (4)"
KEY=STAMP+"-test-only"
PUBLIC="https://t.me/predict_mrxp/"
TEXT="🎬 IP MAN 4\n\n🥋 À San Francisco, Ip Man va devoir se battre pour bien plus que son honneur."
def markup(text,url):
    return {"inline_keyboard":[[{"text":text,"url":url,"style":"success"}]]}

def media():
    released=d1("SELECT token,source_key,items_json FROM cine_archive_bundles WHERE title=? AND rights_attested=1 AND status='published' AND json_array_length(items_json)=1 ORDER BY updated_at DESC LIMIT 1",[TITLE])
    check(len(released)==1 and re.fullmatch(r"[a-zA-Z0-9_-]{24}",released[0]["token"]),"approved title")
    row=released[0]
    check(d1("SELECT 1 FROM bot_settings WHERE setting_key='cine_delivery_enabled' AND value='1'",[]),"download service")
    source=re.fullmatch(r"(-100\d{6,}):([1-9]\d*)",row["source_key"])
    check(source,"poster key")
    src,original=source.groups()
    item=json.loads(row["items_json"])[0]
    check(item.get("label")=="Film" and int(item["message"])>0,"single film")
    key=os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    headers={"apikey":key,"Authorization":"Bearer "+key}
    path=BASE.removesuffix("publish_")+"archive_receipts"
    r=SESSION.get(path,headers=headers,params={"source_chat":"eq."+src,"source_poster":"eq."+original,
       "destination_chat":"eq."+str(item["chat"]),"archive_video":"eq."+str(item["message"]),
       "stage":"in.(saved,published,deleted)","select":"archive_photo,source_unique,proof","limit":2},
       timeout=(5,18),allow_redirects=False)
    check(r.status_code==200 and len(r.json())==1,"poster proof")
    receipt=r.json()[0]
    proof=receipt.get("proof") or {}
    check(receipt.get("source_unique") and receipt["archive_photo"]>0 and proof.get("private_ready") and proof.get("photo_unique"),"media proof")
    check(str(item["chat"])!=str(TEST_ID) and str(item["chat"])!=src,"archive")
    bot=d1("SELECT radar_bot_id FROM cine_private_stock_config WHERE ready=1 AND singleton=1",[])
    check(len(bot)==1,"radar")
    member=tg("getChatMember",{"chat_id":item["chat"],"user_id":int(bot[0]["radar_bot_id"])})
    check(member["user"]["is_bot"] and member["user"]["username"].lower()=="cineradarfr_bot" and member["status"] in ("administrator","member","creator"),"bot access")
    health=SESSION.get("https://cinecanaux-bot.cinecanaux-xpronos.workers.dev/health",timeout=(6,14),allow_redirects=False)
    check(health.ok and health.json().get("database") and health.json().get("archiveBundles"),"service")
    return src,int(original),proof["photo_unique"],"https://t.me/CineRadarFr_Bot?start=ab_"+row["token"]

def stamp(old,new):
    changed=db("settings",{"key":"eq."+KEY,"value":"eq."+old,"select":"key"},{"value":new},"PATCH")
    check(len(changed)==1 and read(KEY)==new,"reservation")

def poster(src,mid,unique,buttons,label):
    check(len(buttons["inline_keyboard"])==1 and label in ("fiche","relais"),"buttons")
    x=tg("copyMessage",{"chat_id":TEST_ID,"from_chat_id":src,"message_id":mid,"disable_notification":True,
             "caption":"🎬 IP MAN 4 · TEST","reply_markup":buttons})
    new=x["message_id"]
    check(isinstance(new,int) and new>0,"message")
    print("MOVIE_PREVIEW",label,PUBLIC+str(new),flush=True)
    stamp(label+"-reserved",label+"-"+str(new))
    suffix="⬇️ Télécharge le film avec CinéRadar." if label=="fiche" else "👇 Ouvre la fiche du film."
    caption=TEXT+"\n\n"+suffix+"\n\n🧪 Test du parcours · "+label
    def style(name,piece):
        units=lambda x:len(x.encode("utf-16-le"))//2
        return {"type":name,"offset":units(caption.split(piece)[0]),"length":units(piece)}
    entities=[style("bold","IP MAN 4"),style("italic",TEXT.split("\n\n")[1]),style("bold",suffix)]
    # Only edit the message just created here. The Bot API returns its photo and final keyboard.
    r=SESSION.post("https://api.telegram.org/bot"+os.environ["TELEGRAM_BOT_TOKEN"]+"/editMessageCaption",
          json={"chat_id":TEST_ID,"message_id":new,"caption":caption,"caption_entities":entities,"reply_markup":buttons},
          timeout=(7,28),allow_redirects=False)
    check(r.ok and r.json().get("ok"),"preview")
    m=r.json()["result"]
    check(m["message_id"]==new and m["chat"]["id"]==TEST_ID and m["caption"]==caption and
          m.get("reply_markup")==buttons and len(m.get("caption_entities",[]))==3 and
          unique in [v.get("file_unique_id") for v in [*(m.get("photo") or []),m.get("document") or {}]],"photo or button")
    print("MOVIE_VERIFIED",label,"approved image, styled caption and green button",flush=True)
    return new

def preview():
    verify()
    src,mid,unique,download=media()
    check(not db("settings",{"key":"eq."+STAMP,"select":"key"}),"existing relay")
    print("MOVIE_READY single approved film with active CineRadar download",flush=True)
    check(len(db("settings",{"on_conflict":"key","select":"key"},{"key":KEY,"value":"fiche-reserved"},"POST"))==1,"duplicate")
    page=poster(src,mid,unique,markup("⬇️ Télécharger le film",download),"fiche")
    stamp("fiche-"+str(page),"relais-reserved")
    relay=poster(TEST_ID,page,unique,markup("🎬 Voir le film",PUBLIC+str(page)),"relais")
    stamp("relais-"+str(relay),"done-"+str(page)+"-"+str(relay))
    print("MOVIE_PATH",PUBLIC+str(relay),PUBLIC+str(page),"-> CineRadarFr_Bot. Test only.")

if __name__=="__main__":run(preview)

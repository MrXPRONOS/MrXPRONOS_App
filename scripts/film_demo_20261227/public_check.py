"""Check the public view only, without any Telegram account or token."""
import re, time, requests
from bs4 import BeautifulSoup

def main():
    count=0
    eligible=set()
    visible=set()
    for query in ("film","Télécharger",""):
        before=0
        for _ in range(3 if query else 2):
            params={"q":query} if query else {}
            if before:
                params["before"]=before
            r=requests.get("https://t.me/s/mrxpronosfr",params=params,timeout=(6,16))
            if r.status_code!=200:
                print("MOVIE_PUBLIC_VIEW_HTTP",r.status_code)
                return
            ids=[]
            for p in BeautifulSoup(r.content,"html.parser").select("[data-post]"):
                post=p.get("data-post","")
                if not re.fullmatch(r"mrxpronosfr/[1-9]\d*",post,re.I):continue
                mid=int(post.split("/")[1])
                ids.append(mid)
                visible.add(mid)
                buttons=[a.get("href","") for a in p.select("a[href]")]
                if any(re.fullmatch(r"https://t\.me/CineRadarFr_Bot\?start=(ab|d)_[a-zA-Z0-9_-]{24}",url,re.I) for url in buttons):
                    count+=1
                    if not any(url.startswith("https://t.me/c/") for url in buttons):
                        eligible.add(mid)
            if not ids or before==min(ids):break
            before=min(ids)
            time.sleep(1.1)
    print("MOVIE_PUBLIC_VIEW",len(visible),"visible posts. Eligible public permalinks",sorted(eligible,reverse=True)[:4],"links",count)

if __name__=="__main__":main()

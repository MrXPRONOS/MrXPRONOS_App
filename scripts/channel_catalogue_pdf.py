"""Buyer PDF. Only the public card fields are accepted. No embedded inventory."""
from dataclasses import dataclass
from io import BytesIO
from urllib.parse import quote
import re
import unicodedata
from reportlab.pdfgen.canvas import Canvas
from reportlab.pdfbase import pdfmetrics as fonts
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.colors import HexColor
from pypdf import PdfReader

SELLER='mr_xpronos'
W,H=390,800
INK='#102744'
SUB='#435F79'
PAPER='#EFF4FA'
WHITE='#FFFFFF'
BLUE='#075CD5'
MINT='#69E5C3'
THEMES={'Films':('Films et séries','#653BC3','#F1EBFF'),
        'Actu foot':('Actualités foot','#087558','#DDF8EC'),
        'Crypto':('Cryptomonnaies','#135BC2','#E2EFFF'),
        'Autres':('Autres canaux','#874811','#FFF1DE')}
FONTS='/usr/share/fonts/truetype/dejavu/'
for key,suffix in [('R',''),('B','-Bold')]:
    fonts.registerFont(TTFont(key,FONTS+'DejaVuSans'+suffix+'.ttf'))

@dataclass(frozen=True)
class Card:
    code:str
    theme:str
    title:str
    description:str
    subscribers:int
    views:int | None
    price:int
    visit:str

def fr(n):
    return f'{n:,}'.replace(',',' ')

def dm(message):
    return 'https://t.me/'+SELLER+'?text='+quote(message,safe='')

def offer(card):
    return dm(f'Bonjour, je souhaite acheter le canal {card.title} ({card.code}), affiché à {fr(card.price)} FCFA. Mon offre en FCFA est de ')

def safe_title(raw):
    raw=unicodedata.normalize('NFKC',raw)
    raw=re.sub(r'(https?://|t\.me/|@)\S+',' ',raw,flags=re.I)
    raw=''.join(c if ord(c) in fonts.getFont('B').face.charToGlyph and
                unicodedata.category(c)[0] not in 'CS' else ' ' for c in raw)
    return ' '.join(raw.split()).strip(' -|/•·')

def description(theme,title):
    s=''.join(c for c in unicodedata.normalize('NFKD',title.lower()) if not unicodedata.combining(c))
    if theme=='Autres':
        return 'Découvre les publications et le public de ce canal sur Telegram.'
    rules={
        'Films':[
            ('manga|anime|jujutsu|one piece|bleach|jojo|apothicaire|black clover|naruto','Pour les fans de mangas et de séries animées.'),
            ('africa|afrique|africain','Des films et séries du cinéma africain.'),
            ('k.drama|coree','Pour les amateurs de séries coréennes.'),
            ('comedie|humour','Des comédies pour les amateurs d’humour.'),
            ('romanti|amour|desir','Une sélection centrée sur les histoires d’amour.'),
            ('action|thriller','Action et suspense pour les fans de sensations fortes.'),
            ('serie|saison|lupin','Un rendez-vous pour les amateurs de séries.'),
            ('hollywood','Du cinéma américain pour les fans de Hollywood.')],
        'Actu foot':[
            ('mercato|transfert','Le marché des transferts et les mouvements des joueurs.'),
            ('barca|barcelone','Un canal pour les supporters du FC Barcelone.'),
            ('real madrid','Un canal consacré à l’actualité du Real Madrid.'),
            ('psg|paris saint','Les nouvelles du Paris Saint-Germain.'),
            ('afri','L’actualité du football africain et de ses équipes.'),
            ('score|resultat','Pour suivre les scores et les résultats des matchs.'),
            ('premier league','L’actualité des clubs du championnat anglais.')],
        'Crypto':[
            ('btc|bitcoin','Les nouvelles du Bitcoin et de son marché.'),
            ('airdrop','Pour suivre les annonces de distributions de jetons.'),
            ('blockchain|web3','Les projets blockchain et les usages du Web3.'),
            ('trading|marche','Les tendances et mouvements du marché crypto.')]}
    for pattern,line in rules[theme]:
        if re.search(pattern,s):return line
    return {'Films':'Cinéma et divertissement pour les passionnés de films.',
            'Actu foot':'Pour suivre les clubs, les joueurs et les matchs.',
            'Crypto':'Pour suivre les nouvelles du marché des cryptomonnaies.'}[theme]

def make_pdf(cards,date_label):
    if not cards:raise ValueError('NoCards')
    data=BytesIO()
    c=Canvas(data,pagesize=(W,H),pageCompression=1)
    c.setTitle('Canaux Telegram à vendre • '+date_label)
    c.setAuthor('@'+SELLER)
    def fill(color):c.setFillColor(HexColor(color))
    def rect(x,y,w,h,color,r=0):
        fill(color)
        c.roundRect(x,H-y-h,w,h,r,fill=1,stroke=0)
    def txt(x,y,t,size,color=INK,b=False,right=False,center=False):
        fill(color)
        c.setFont('B' if b else 'R',size)
        (c.drawRightString if right else c.drawCentredString if center else c.drawString)(x,H-y,str(t))
    def lines(t,w,size,b=False):
        result=[]
        cur=''
        for token in t.split():
            if fonts.stringWidth((cur+' '+token).strip(),'B' if b else 'R',size)>w:
                if cur:result.append(cur)
                cur=''
            while fonts.stringWidth(token,'B' if b else 'R',size)>w:
                i=1
                while fonts.stringWidth(token[:i+1],'B' if b else 'R',size)<=w:i+=1
                result.append(token[:i])
                token=token[i:]
            cur=(cur+' '+token).strip()
        if cur:result.append(cur)
        return result
    def para(x,y,t,w,size,lead,color=SUB,b=False,maxrows=2):
        parts=lines(t,w,size,b)
        if len(parts)>maxrows:
            parts=parts[:maxrows]
            parts[-1]=parts[-1][:-2]+'…'
        for i,line in enumerate(parts):txt(x,y+i*lead,line,size,color,b)
    def link(x,y,w,h,url):
        box=(x,H-y-h,x+w,H-y)
        if url.startswith('#'):c.linkRect('',url[1:],box,relative=0,thickness=0)
        else:c.linkURL(url,box,relative=0,thickness=0)
    def button(x,y,w,h,label,url,bg,fg):
        rect(x,y,w,h,bg,10)
        txt(x+w/2,y+h/2+4,label,11.5,fg,True,center=True)
        link(x,y,w,h,url)
    def top(mark,heading):
        rect(0,0,W,H,PAPER)
        rect(0,0,W,90,INK)
        txt(19,26,mark,10,MINT,True)
        txt(18,62,heading,22,WHITE,True)
        button(293,25,80,34,'Sommaire','#index','#294461',WHITE)
    def footer():
        txt(18,781,'@'+SELLER,11,BLUE,True)
        link(16,760,104,34,'https://t.me/'+SELLER)
        txt(192,781,date_label,10,SUB,center=True)
        txt(372,781,f'{c.getPageNumber()} / {pages}',10,INK,True,right=True)
        c.showPage()
    def icon(x,y,key,col):
        c.saveState()
        c.translate(x,H-y)
        c.setStrokeColor(HexColor(col));c.setLineWidth(2);c.setLineJoin(1);c.setLineCap(1)
        if key=='Films':
            c.roundRect(-13,-10,26,20,4,stroke=1,fill=0)
            path=c.beginPath();path.moveTo(-3,-5);path.lineTo(5,0);path.lineTo(-3,5);path.close()
            fill(col);c.drawPath(path,fill=1,stroke=0)
        elif key=='Actu foot':
            c.circle(0,0,13)
            p=c.beginPath();p.moveTo(0,6)
            for a,b in [(6,2),(4,-5),(-4,-5),(-6,2)]:p.lineTo(a,b)
            p.close();fill(col);c.drawPath(p,stroke=0,fill=1)
            for a,b in [(0,6),(6,2),(4,-5),(-4,-5),(-6,2)]:c.line(a,b,a*2,b*2)
        else:
            for a,b,d in [(-9,-8,7),(0,-3,11),(9,-11,4)]:
                c.line(a,b-3,a,d+2);c.setLineWidth(5);c.line(a,b,a,d);c.setLineWidth(2)
        c.restoreState()
    groups={k:sorted([a for a in cards if a.theme==k],key=lambda a:(a.price,a.code)) for k in THEMES}
    groups={k:v for k,v in groups.items() if v}
    pages=2+sum((len(g)+2)//3 for g in groups.values())
    c.bookmarkPage('index')
    rect(0,0,W,H,PAPER)
    rect(0,0,W,236,INK)
    txt(22,34,'CATALOGUE    /    '+date_label,10,MINT,True)
    txt(21,85,'Canaux Telegram',32,WHITE,True)
    txt(21,125,'à vendre',32,MINT,True)
    para(22,163,'Choisis un thème, visite le canal et propose ton prix directement sur Telegram.',345,14.5,21,WHITE,maxrows=3)
    txt(20,268,f'{len(cards)} '+('canaux disponibles' if len(cards)>1 else 'canal disponible'),17,INK,True)
    txt(20,292,'Tous les prix sont négociables et exprimés en FCFA.',12,SUB)
    for i,(cat,items) in enumerate(groups.items()):
        label,col,light=THEMES[cat]
        y=304+i*64 if len(groups)>3 else 311+i*83
        if len(groups)>3:
            rect(16,y,358,59,WHITE,12)
            icon(50,y+30,cat,col)
            txt(86,y+24,label,14,INK,True)
            txt(86,y+44,f'{len(items)} '+('canaux' if len(items)>1 else 'canal')+'  ·  dès '+fr(items[0].price)+' F',11,SUB)
            txt(352,y+37,'›',24,col,True,right=True)
            link(16,y,358,59,'#'+cat)
            continue
        rect(16,y,358,74,WHITE,13)
        rect(29,y+13,48,48,light,13);icon(53,y+37,cat,col)
        txt(91,y+31,label,15,INK,True)
        txt(91,y+53,f'{len(items)} '+('canaux' if len(items)>1 else 'canal')+'  ·  dès '+fr(items[0].price)+' F',12,SUB)
        txt(354,y+46,'›',26,col,True,right=True)
        link(16,y,358,74,'#'+cat)
    rect(16,565,358,122,INK,16)
    txt(32,592,'Après l’achat',16,MINT,True)
    para(32,615,'Fais connaître ton nouveau canal grâce à une campagne de promotion sur notre réseau.',327,12,17,WHITE)
    txt(32,666,'Découvrir les formules   →',12,WHITE,True)
    link(16,565,358,122,'#promo')
    button(16,702,358,43,'Écrire à @'+SELLER,dm('Bonjour, je cherche un canal Telegram à acheter. Mon budget est de '),BLUE,WHITE)
    footer()
    for cat,items in groups.items():
        label,col,light=THEMES[cat]
        c.bookmarkPage(cat)
        c.addOutlineEntry(label,cat)
        for start in range(0,len(items),3):
            top('CANAUX À VENDRE   /   '+str(start+1)+'–'+str(min(start+3,len(items)))+' SUR '+str(len(items)),label)
            for i,a in enumerate(items[start:start+3]):
                y=103+i*208
                rect(13,y,364,198,WHITE,15)
                rect(27,y+12,74,20,light,8)
                txt(64,y+26,a.code,10,col,True,center=True)
                txt(361,y+26,fr(a.subscribers)+' abonnés',12,INK,True,right=True)
                height=15 if len(lines(a.title,334,15,True))<=2 else 12.5
                para(28,y+51,a.title,334,height,17,INK,True)
                para(28,y+88,a.description,334,11.5,14,SUB)
                txt(27,y+133,fr(a.price)+' F',20,INK,True)
                txt(362,y+132,'À négocier',12,col,True,right=True)
                button(27,y+147,154,37,'Visiter le canal',a.visit,'#E9F2FF',BLUE)
                button(189,y+147,173,37,'Faire une offre',offer(a),BLUE,WHITE)
            txt(18,745,'Après l’achat   /   Voir les offres de promotion  →',12,BLUE,True)
            link(15,723,354,36,'#promo')
            footer()
    c.bookmarkPage('promo');c.addOutlineEntry('Promotion après achat','promo')
    top('APRÈS L’ACHAT','Promouvoir le canal')
    para(19,120,'Choisis une formule en option. Nous convenons ensemble des canaux de diffusion, du calendrier et du prix avant toute publication.',350,13,19,INK,maxrows=4)
    packs=[
        ('01','Annonce unique','Une publication avec une présentation de ton canal et un lien pour le rejoindre.','Demander un devis'),
        ('02','Campagne sur 7 jours','Trois publications réparties sur une semaine, avec un lien dédié pour suivre les adhésions.','Demander un devis'),
        ('03','Campagne sur mesure','Choisis le public à toucher, la durée et ton budget. Nous te proposons un plan de diffusion adapté.','Parler de mon projet')]
    for i,(number,name,body,label) in enumerate(packs):
        y=185+i*159
        rect(14,y,362,148,WHITE,14)
        txt(29,y+28,number,13,BLUE,True);txt(60,y+28,name,16,INK,True)
        para(29,y+53,body,330,12,16,SUB,maxrows=3)
        msg='Bonjour, je souhaite promouvoir mon canal après achat. Formule « '+name+' ». Quel tarif proposes-tu ? Mon canal est '
        button(28,y+98,334,36,label,dm(msg),BLUE,WHITE)
    para(20,693,'Les abonnés rejoignent le canal volontairement. Aucun nombre d’adhésions n’est garanti. La promotion fait l’objet d’un devis séparé.',346,12,17,SUB,maxrows=4)
    footer()
    c.save()
    result=data.getvalue()
    pdf=PdfReader(BytesIO(result))
    if len(pdf.pages)!=pages:raise ValueError('PageCount')
    urls=[]
    for page in pdf.pages:
        for ref in page.get('/Annots',[]):
            obj=ref.get_object()
            if '/A' in obj:urls.append(str(obj['/A']['/URI']))
            elif '/Dest' not in obj:raise ValueError('BrokenNavigation')
    for card in cards:
        if urls.count(card.visit)!=1 or urls.count(offer(card))!=1:
            raise ValueError('MissingBuyerLink')
    if any(not url.startswith('https://t.me/') for url in urls):
        raise ValueError('ExternalLink')
    return result

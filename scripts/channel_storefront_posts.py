"""Telegram posts contain buyer fields only. Page identifiers stay fixed."""
from html import escape
import re
if __package__:
    from .channel_catalogue_pdf import THEMES,SELLER,dm,offer,fr
else:
    from channel_catalogue_pdf import THEMES,SELLER,dm,offer,fr

HANDLE='CanauxMrXpronos'
TITLE='Canaux Telegram à vendre | MR XPRONOS'
ABOUT=('Visite les canaux, compare les prix et fais une offre à @'+SELLER+
       '. Prix négociables en FCFA. Promotion après achat sur devis.')
SECTIONS={'Films':('🎬','F'), 'Actu foot':('⚽','A'), 'Crypto':('🪙','C'), 'Autres':('📌','D')}
LIMIT=5
MIN_SUBSCRIBERS=100

def eligible(cards):
    return {k:c for k,c in cards.items() if (c.subscribers or 0)>=MIN_SUBSCRIBERS}


def button(url,text,style='primary'):
    if not re.fullmatch(r'https://t\.me/[^\s<>"]+',url) or style not in ('primary','success'):
        raise ValueError('InvalidTelegramButton')
    return f'<tg-button type="url" style="{style}" url="{escape(url,quote=True)}">{escape(text)}</tg-button>'

def row(*buttons):
    if not 1<=len(buttons)<=3:raise ValueError('ButtonRowSize')
    return '<tg-button-row align="center">'+''.join(buttons)+'</tg-button-row>'

def jump(mid,label,style='primary'):
    return button(f'https://t.me/{HANDLE}/{int(mid)}',label,style)

def slots(items):
    result={}
    for theme,(_,prefix) in SECTIONS.items():
        codes=[item['code'] for item in items if item['theme']==theme]
        for i in range(0,len(codes),LIMIT):
            result[prefix+str(i//LIMIT+1)]=(theme,codes[i:i+LIMIT])
    return result

def start(key):
    return '#MX'+key

def line(a):
    details=f'{fr(a.views)} vues médianes' if a.views is not None else 'Vues récentes indisponibles'
    return (f'<p><b>{escape(a.title)}</b>  ·  <code>{a.code}</code><br/>'
            f'<i>{escape(a.description)}</i></p>'
            f'<blockquote>👥 {fr(a.subscribers)} abonnés   ·   👁 {details}<br/>'
            f'💰 <b>{fr(a.price)} FCFA</b>  ·  <i>À négocier</i></blockquote>'
            +row(button(a.visit,'🔵 Visiter le canal'),button(offer(a),'🟢 Faire une offre','success')))

def render(items,cards,ids,day):
    cards=eligible(cards)
    groups=slots(items)
    result={}
    menu=[]
    active=[k for k,(_,codes) in groups.items() if any(code in cards for code in codes)]
    for theme,(icon,prefix) in SECTIONS.items():
        pages=[k for k in active if k.startswith(prefix)]
        if not pages:continue
        available=[cards[c] for k in pages for c in groups[k][1] if c in cards]
        count=len(available)
        unit='canal' if count==1 else 'canaux'
        menu.append(f'<p>{icon} <b>{THEMES[theme][0]}</b><br/>{count} {unit}  ·  dès <b>{fr(min(a.price for a in available))} FCFA</b></p>')
        for i in range(0,len(pages),3):
            menu.append(row(*(jump(ids[k],('🔵 ' if prefix in ('F','C') else '🟢 ')+'Page '+k[1:], 'primary' if prefix in ('F','C') else 'success') for k in pages[i:i+3])))
    for key,(theme,codes) in groups.items():
        available=[cards[x] for x in codes if x in cards]
        icon=SECTIONS[theme][0]
        head=f'<h3>{icon} {THEMES[theme][0]} · Page {int(key[1:])}</h3>'
        nav=[jump(ids['Menu'],'🔵 Sommaire')]
        if available:
            index=active.index(key)
            if index+1<len(active):nav.append(jump(ids[active[index+1]],'🟢 Suite →','success'))
            body='<hr/>'.join(line(a) for a in available)
        else:
            body='<blockquote><i>Aucune offre disponible sur cette page pour le moment.</i></blockquote>'
        result[key]=head+body+'<hr/>'+row(*nav)+row(jump(ids['Pub'],'📣 Promotion après achat'))
    result['Pub']=('<h3>📣 Promouvoir ton canal après l’achat</h3>'
        '<blockquote><i>Choisis ta formule et demande un devis avant toute diffusion.</i></blockquote>'
        '<p>📢 <b>Annonce unique</b><br/>Une publication présente ton canal et invite les lecteurs à le rejoindre.</p>'
        +row(button(dm('Bonjour, je souhaite un devis pour une annonce. Mon canal est '),'🟢 Demander un devis','success'))+
        '<hr/><p>📅 <b>Campagne de 7 jours</b><br/>Trois publications en une semaine et un lien dédié pour suivre les adhésions.</p>'
        +row(button(dm('Bonjour, je souhaite un devis pour une campagne de 7 jours. Mon canal est '),'🟢 Demander un devis','success'))+
        '<hr/><p>🎯 <b>Campagne sur mesure</b><br/>Précise ton budget, la durée et le public que tu veux toucher.</p>'
        +row(button(dm('Bonjour, je souhaite une promotion sur mesure. Mon budget est de '),'🟢 Présenter mon projet','success'))+
        '<p><i>La promotion est facultative et facturée séparément. Les adhésions sont volontaires, sans nombre garanti.</i></p>'
        +row(jump(ids['Menu'],'🔵 Sommaire')))
    result['Menu']=('<h2>🛍 Canaux Telegram à vendre</h2>'
        +f'<p><b>{len(cards)} '+('canaux disponibles' if len(cards)!=1 else 'canal disponible')+'</b>  ·  <i>'+day+'</i></p>'
        '<blockquote>Choisis une page puis appuie sur <b>Visiter le canal</b>. Pour négocier, appuie sur <b>Faire une offre</b> et ajoute ton montant en FCFA.</blockquote>'
        +(''.join(menu) or '<p>Les offres sont momentanément indisponibles.</p>')+
        '<hr/><p>💰 <b>Tous les prix sont négociables.</b><br/><i>Les vues indiquent la médiane de 20 publications au maximum, âgées de 24 h à 30 jours.</i></p>'
        +row(jump(ids['Pub'],'📣 Promouvoir mon canal après l’achat'))
        +row(button('https://t.me/'+SELLER,'🟢 Écrire à @'+SELLER,'success')))
    return result

def guard(text):
    plain=re.sub(r'<[^>]*>','',text)
    if len(plain.encode('utf-16-le'))//2>3950 or text.count('<tg-button ')>50:
        raise ValueError('PostTooLong')
    if '<a ' in text or text.count('<tg-button-row')!=text.count('</tg-button-row>'):
        raise ValueError('InvalidButtons')

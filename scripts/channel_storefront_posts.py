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

def link(url,text):
    if not url.startswith('https://t.me/'):raise ValueError('InvalidTelegramLink')
    return '<a href="'+escape(url,quote=True)+'">'+escape(text)+'</a>'

def jump(mid,label):
    return link(f'https://t.me/{HANDLE}/{int(mid)}',label)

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
    details=(f'{fr(a.views)} vues médianes' if a.views is not None else 'Vues récentes indisponibles')
    return (f'<b>{escape(a.title)}</b>  ·  <code>{a.code}</code>\n'
            f'{escape(a.description)}\n'
            f'{fr(a.subscribers)} abonnés  ·  {details}\n'
            f'<b>{fr(a.price)} FCFA</b>  ·  À négocier\n'
            +link(a.visit,'Visiter le canal')+'   ›   '+link(offer(a),'Faire une offre'))

def render(items,cards,ids,day):
    groups=slots(items)
    result={}
    entries=[]
    active=[key for key,(_,codes) in groups.items() if any(code in cards for code in codes)]
    for key,(theme,codes) in groups.items():
        available=[cards[x] for x in codes if x in cards]
        icon=SECTIONS[theme][0]
        label=THEMES[theme][0]
        head=f'{icon} <b>{label}</b>   ·   {start(key)}\n'
        nav=[jump(ids['Menu'],'Sommaire')]
        if available:
            index=active.index(key)
            if index+1<len(active):nav.append(jump(ids[active[index+1]],'Suite →'))
            entries.append(icon+' '+jump(ids[key],label+' · '+key[1:])+f'   —   {len(available)} offre'+('s' if len(available)>1 else '')+' dès '+fr(min(a.price for a in available))+' F')
            body='\n\n'.join(line(a) for a in available)
        else:
            body='Aucune offre disponible sur cette page pour le moment.'
        nav.append(jump(ids['Pub'],'Promotion'))
        result[key]=head+'\n'+body+'\n\n'+'   •   '.join(nav)
    result['Pub']=('📣 <b>Faire connaître ton canal après l’achat</b>\n\n'
        '<b>Une annonce</b>\nUne présentation de ton canal et un lien pour le rejoindre.\n'
        +link(dm('Bonjour, je souhaite un devis pour une annonce. Mon canal est '),'Demander un devis')+
        '\n\n<b>Une semaine de promotion</b>\nTrois publications sur sept jours et un lien dédié pour suivre les adhésions.\n'
        +link(dm('Bonjour, je souhaite un devis pour une campagne de 7 jours. Mon canal est '),'Demander un devis')+
        '\n\n<b>Une campagne sur mesure</b>\nIndique ton budget, la durée et le public à toucher.\n'
        +link(dm('Bonjour, je souhaite une promotion sur mesure. Mon budget est de '),'Présenter mon projet')+
        '\n\nCes services sont facultatifs et facturés séparément. Les abonnés choisissent de rejoindre le canal. Aucun nombre d’adhésions n’est garanti.\n\n'
        +jump(ids['Menu'],'← Sommaire')+'   ·   '+start('Pub'))
    result['Menu']=('🛍 <b>Canaux Telegram à vendre</b>\n'
        +f'<b>{len(cards)} '+('canaux disponibles' if len(cards)!=1 else 'canal disponible')+'</b>   ·   '+day+
        '\n\nChoisis une page, visite les canaux et appuie sur « Faire une offre ». Complète le montant dans ton message avant de l’envoyer.\n\n'
        +('\n'.join(entries) or 'Les offres sont momentanément indisponibles.')+
        '\n\nTous les prix sont négociables, en FCFA. Les vues indiquent la médiane de 20 publications au maximum, âgées de 24 h à 30 jours.\n\n'
        +jump(ids['Pub'],'📣 Promouvoir mon canal après l’achat')+
        '\n'+link('https://t.me/'+SELLER,'💬 Écrire à @'+SELLER)+'   ·   '+start('Menu'))
    return result

def guard(text):
    plain=re.sub(r'<[^>]*>','',text)
    if len(plain.encode('utf-16-le'))//2>3950 or text.count('<a ')>50:
        raise ValueError('PostTooLong')

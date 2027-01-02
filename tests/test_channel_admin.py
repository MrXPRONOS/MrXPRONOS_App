import unittest
from types import SimpleNamespace as Obj
from unittest.mock import patch
from scripts.channel_sale_rules import admin,role,topic,retained,audit
from scripts.channel_storefront import live_identity,code_for,digest
from scripts.channel_catalogue_pdf import Card,make_pdf
from scripts.channel_storefront_posts import render,slots,guard
from io import BytesIO
from pypdf import PdfReader

def channel(name,user=None,index=33):
    return Obj(creator=False,admin_rights=Obj(invite_users=True),broadcast=True,id=index,title=name,username=user)

class Stock(unittest.TestCase):
    def test_admin_control(self):
        ch=channel('ACTU FOOT ⚽','actufootfr')
        item=dict(id=ch.id,theme=topic(ch,{}),code=code_for(ch),title=digest(ch.title),private=False)
        self.assertEqual(item['theme'],'Actu foot')
        self.assertFalse(live_identity(item,ch))
        item['admin_approved']=True
        self.assertTrue(live_identity(item,ch))
        ch.admin_rights=None
        self.assertFalse(live_identity(item,ch))
    def test_retain(self):
        for name in ['MR XPRONOS Coupons gratuits','MR-X Pronos COUPONS LIVE','FAST DEAL EXCHANGE','CinéX Stock privé','CinéX Secours','Test partage','MRX Formation - Transit Technique','Vidéothèque','Canaux Telegram à vendre | MR XPRONOS']:
            self.assertTrue(retained(channel(name)),name)
        with patch.dict('os.environ',{'TG_PRIVATE_CHANNEL':'-10033'}):
            self.assertTrue(retained(channel('Films')))
        ch=channel('Film TV')
        state={'items':[]}
        rows=[dict(title=ch.title,handle='',cat='Films',n=9555)]
        audit(state,[ch],rows)
        self.assertIn(ch.id,state['never'])
        rows[0]['n']=10022
        audit(state,[ch],rows)
        self.assertIn(ch.id,state['never'])
    def test_public_and_pdf(self):
        cards={}
        for i,t in enumerate(['Films','Crypto','Actu foot','Autres']*18):
            key='C-'+str(100000+i)
            cards[key]=Card(key,t,'Titre '+str(i),'Voici le canal.',1100,None,9000,'https://t.me/test'+str(i))
        items=[dict(code=k,theme=v.theme) for k,v in cards.items()]
        ids={k:i+1 for i,k in enumerate([*slots(items),'Pub','Menu'])}
        posts=render(items,cards,ids,'02/01/2027')
        for body in posts.values():guard(body)
        self.assertIn('72 canaux disponibles',posts['Menu'])
        self.assertIn('Actualités foot',posts['Menu'])
        self.assertIn('indisponibles',posts['A1'])
        data=make_pdf(list(cards.values()),'02.01.2027')
        self.assertEqual(len(PdfReader(BytesIO(data)).pages),26)

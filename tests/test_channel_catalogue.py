import asyncio
import unittest
from io import BytesIO
from types import SimpleNamespace as Obj
from pypdf import PdfReader
from scripts.channel_catalogue import select,valid,direct_invite,code_for
from scripts.channel_catalogue_pdf import make_pdf,Card,offer

class Catalogue(unittest.TestCase):
    def setUp(self):
        self.channel=Obj(creator=True,broadcast=True,title='Films VF',id=123,username=None)
        self.row=dict(owner=True,handle='',title='Films VF',cat='Films',n=1000,views=[90,95,100,110,115],
                      confirmed=False,age=2,reserve=False,review=False,error=False)
    def test_selection(self):
        for change in [dict(owner=False),dict(reserve=True),dict(views=[]),dict(cat='À classer'),dict(error=True)]:
            self.assertFalse(select([dict(self.row,**change)],[self.channel],set())[0])
        self.assertFalse(select([self.row],[self.channel,self.channel],set())[0])
        self.assertFalse(select([self.row],[self.channel],{code_for(self.channel)})[0])
        self.channel.creator=False
        self.assertFalse(select([self.row],[self.channel],set())[0])
    def test_buyer_only(self):
        fields=select([self.row],[self.channel],set())[0][0][1]
        a=Card(**fields,visit='https://t.me/+Example123')
        self.assertEqual(a.price,7500)
        self.assertIn('mr_xpronos?text=',offer(a))
        self.assertIn(a.code,offer(a))
        payload=make_pdf([a],'02.01.2027')
        pages=PdfReader(BytesIO(payload)).pages
        self.assertEqual(len(pages),3)
        text=' '.join(p.extract_text() for p in pages)
        for phrase in ('7 500 F','À négocier','Faire une offre','Visiter le canal','7 jours'):
            self.assertIn(phrase,text)
        for phrase in ('5 000 F','6 250','plancher','PRIVÉE','Cible'):
            self.assertNotIn(phrase,text)
    def test_reuse_direct_invitation(self):
        ch=self.channel
        code=code_for(ch)
        label='Catalogue '+code
        invite=Obj(link='https://t.me/+Demo123',title=label,request_needed=False)
        for key in ('request_needed','revoked','expire_date','subscription_pricing','usage_limit'):
            self.assertFalse(valid(Obj(**{**vars(invite),key:True}),label))
        args=[]
        def export(**kw):
            args.append(kw)
            return invite
        api=Obj(types=Obj(InputUserSelf=lambda:'me'),functions=Obj(messages=Obj(
            GetExportedChatInvitesRequest=lambda **kw:Obj(invites=[invite] if args else []),
            ExportChatInviteRequest=export)))
        async def fake(request):return request
        self.assertEqual(asyncio.run(direct_invite(fake,ch,code,api)),(invite.link,True))
        self.assertEqual(asyncio.run(direct_invite(fake,ch,code,api)),(invite.link,False))
        self.assertEqual(args,[dict(peer=ch,request_needed=False,title=label)])
        ch.creator=False
        with self.assertRaises(ValueError):asyncio.run(direct_invite(fake,ch,code,api))

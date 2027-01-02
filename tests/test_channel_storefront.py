import unittest
from types import SimpleNamespace as Obj
from scripts.channel_storefront import live_identity,code_for,digest,manage
from scripts.channel_storefront_posts import render,guard,slots,start
from scripts.channel_catalogue_pdf import Card

class StorefrontTests(unittest.TestCase):
    def test_hold(self):
        state={'items':[dict(code='C-000AAA')],'hidden':[]}
        manage(state,'hide','C-000AAA')
        self.assertEqual(state['hidden'],['C-000AAA'])
        manage(state,'restore','c-000aaa')
        self.assertFalse(state['hidden'])
        with self.assertRaises(ValueError):manage(state,'hide','C-FALSE')
    def test_owner(self):
        ch=Obj(id=44,username=None,creator=True,title='Films',broadcast=True)
        item=dict(code=code_for(ch),title=digest(ch.title),id=44,private=True)
        self.assertTrue(live_identity(item,ch))
        for k,val in [('id',23),('creator',False),('username','changed'),('title','changed'),('broadcast',False)]:
            self.assertFalse(live_identity(item,Obj(**{**vars(ch),k:val})))
    def test_no_duplicate_and_no_price_leaks(self):
        items=[dict(code=f'C-{n:06d}',theme='Films' if n<23 else 'Crypto') for n in range(34)]
        cards={v['code']:Card(v['code'],v['theme'],'A <B> & C','Nom du canal',1000,100,7500,
                              'https://t.me/+EXAMPLE'+v['code']) for v in items}
        ids={k:i+1 for i,k in enumerate([*slots(items),'Pub','Menu'])}
        posts=render(items,cards,ids,'02/01/2027')
        self.assertEqual(len(posts),10)
        for k,text in posts.items():
            guard(text)
            self.assertNotIn('<a ',text)
            self.assertIn('<tg-button-row',text)
            self.assertIn('<blockquote>',text)
            self.assertIn('<i>',text)
            self.assertIn('<b>',text)
        body='\n'.join(posts.values())
        self.assertEqual(body.count('>👀 Visiter le canal</tg-button>'),34)
        self.assertEqual(body.count('>💬 Faire une offre</tg-button>'),34)
        self.assertNotIn('<B>',body)
        self.assertNotIn('plancher',body)
        self.assertIn('34 canaux disponibles',posts['Menu'])
        del cards['C-000000']
        revised=render(items,cards,ids,'03/01/2027')
        self.assertNotIn('C-000000',str(revised))
        self.assertEqual([k for k in posts if posts[k]!=revised[k]],['F1','Menu'])
        self.assertIn('33 canaux disponibles',revised['Menu'])

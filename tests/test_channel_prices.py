import unittest
from types import SimpleNamespace as Obj
from datetime import datetime, timezone, timedelta
from scripts.channel_prices import measure, report, load_report

class ChannelPricing(unittest.TestCase):
    def setUp(self):
        self.now=datetime.now(timezone.utc)
        self.ch=Obj(id=45,creator=True,title='Ciné & séries',username=None)
        self.msgs=[Obj(date=self.now-timedelta(days=i),views=1000,id=i,message='') for i in range(32)]
    def test_sample(self):
        self.msgs[1].grouped_id=self.msgs[2].grouped_id=35
        row=measure(self.ch,self.msgs[:5],10000,self.now)
        self.assertEqual(len(row['views']),3)
        self.assertEqual(row['cat'],'Films')
        self.assertEqual(len(measure(self.ch,self.msgs,10000,self.now)['views']),20)
        self.assertFalse(measure(self.ch,self.msgs[31:],10000,self.now)['views'])
    def test_themes(self):
        for title,cat in [('ACTU FOOT','Actu foot'),('Crypto 24H','Crypto'),('Autres','À classer')]:
            self.ch.title=title
            self.assertEqual(measure(self.ch,self.msgs,10000,self.now)['cat'],cat)
    def test_self_report(self):
        self.ch.title='Films </script><script>alert(12)</script>'
        row=measure(self.ch,self.msgs,10000,self.now)
        page,caption,total=report([row],'2027-01-02')
        self.assertEqual(load_report(page,"2027-01-02"),[row])
        self.assertNotIn('<script>alert',page)
        self.assertIn('30 000 / 25 000 / 20 000',caption)
        self.assertEqual(total,1)
        row['owner']=False
        self.assertEqual(report([row],'2027-01-02')[2],0)
        row.update(owner=True,reserve=True)
        self.assertEqual(report([row],'2027-01-02')[2],0)

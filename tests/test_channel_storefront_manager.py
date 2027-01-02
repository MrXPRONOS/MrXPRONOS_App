import unittest
from types import SimpleNamespace
from scripts.channel_storefront_manager import snapshot,pending,finish,INBOX,SNAPSHOT
from scripts.channel_storefront import manage
import json

class DB:
    def __init__(self):self.rows={}
    def read(self,table,**kw):
        v=self.rows.get(kw['key'][3:]);return [{'value':v}] if v is not None else []
    def put(self,table,rows,conflict):
        for row in rows:self.rows[row['key']]=row['value']
    def call(self,method,table,**kw):
        k=kw['params']['key'][3:]
        if self.rows[k]!=kw['params']['value'][3:]:return []
        self.rows[k]=kw['json']['value'];return [{'key':k}]

class Manager(unittest.TestCase):
    def test_permanent_hide_restore_and_no_private_link_storage(self):
        state={'items':[{'id':1,'code':'C-ABCDEF','theme':'Films','visit':'hash'}],'hidden':[]}
        card=SimpleNamespace(title='Film',price=5000,subscribers=100,visit='https://t.me/+secret')
        db=DB()
        db.rows[INBOX]=json.dumps(dict(status='pending',owner='123',id='a'*32,action='hide',code='C-ABCDEF'))
        with self.assertRaises(RuntimeError):pending(db,'124')
        req=pending(db,'123')
        manage(state,'hide',req[1]['code'])
        finish(db,state,{},[],123,req)
        self.assertEqual(json.loads(db.rows[INBOX])['status'],'done')
        self.assertEqual(json.loads(db.rows[SNAPSHOT])['items'][0]['status'],'hidden')
        self.assertIsNone(pending(db,'123'))
        manage(state,'restore','C-ABCDEF')
        out=snapshot(state,{'C-ABCDEF':card},[],{},123)
        self.assertEqual(out['items'][0]['status'],'available')
        self.assertNotIn('secret',str(out))
        state['never']=[1]
        self.assertFalse(snapshot(state,{'C-ABCDEF':card},[],{},123)['items'])

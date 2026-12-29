import json, unittest, tempfile, uuid, shutil, sys, sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[2]/'pilot'
sys.path.insert(0,str(ROOT))
from orders import Store,Problem

def rid():return str(uuid.uuid4())
def line(n=6,i='406'):return dict(id=i,qty=n)

class Scenarios(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.file=Path(tmp.name)/'catalog.json'
        shutil.copy(ROOT/'catalog.json',self.file)
        self.db=Store(str(self.file.with_suffix('.sqlite')),self.file)
        clock=patch('orders.now',return_value=datetime(2026,12,24,15,30,tzinfo=timezone.utc))
        self.clock=clock.start()
        self.addCleanup(clock.stop)
        self.initial=dict(requestId=rid(),staff='Test Barista',date='2026-12-24',items=[line()])
        self.o=self.db.write('barista','create',self.initial)
    def do(self,action,**kw):
        p=dict(orderId=self.o['id'],version=self.o['version'],requestId=rid())
        if action=='correct':p['staff']='Shift Lead'
        if action in ('pick','deliver'):p['productId']='406'
        self.o=self.db.write('barista' if action=='correct' else 'driver',action,{**p,**kw})
        self.l=self.o['lines'][0]
    def short(self):
        self.do('pick',qty=3,reason='Out of stock')
    def drop(self,qty=3):
        self.do('deliver',qty=qty,reason='Damaged' if qty<3 else '')
        self.do('finish')
    def test_same_day_only(self):
        payload=dict(requestId=rid(),staff='Test Barista',items=[line()])
        for supplied in ['2026-12-23','2026-12-25','2026-12-24T00:00:00Z','',None,42]:
            with self.subTest(date=supplied), self.assertRaisesRegex(Problem,'today only'):
                self.db.write('barista','create',dict(payload,date=supplied))
        order=self.db.write('barista','create',payload)
        self.assertEqual(order['date'],'2026-12-24')
        self.assertEqual(order['createdAt'],'2026-12-24T15:30:00.000Z')
    def test_anchorage_cutoff_and_retries(self):
        # AKST is UTC-9, AKDT is UTC-8. Local midnight opens the new day.
        for month,offset in [(12,9),(7,8)]:
            with self.subTest(month=month):
                start=datetime(2026,month,24,offset,tzinfo=timezone.utc)
                def time_at(hour):
                    self.clock.return_value=start+timedelta(hours=hour)
                def request():
                    return dict(requestId=rid(),staff='Test Barista',items=[line()])
                for hour in [0,7,9]:
                    time_at(hour)
                    self.assertEqual(self.db.write('barista','create',request())['date'],f'2026-{month:02}-24')
                self.clock.return_value=start+timedelta(hours=15,microseconds=-1)
                self.assertFalse(self.db.read('barista')['orderingClosed'])
                payload=request()
                self.o=self.db.write('barista','create',payload)
                time_at(15)
                state=self.db.read('barista')
                self.assertTrue(state['orderingClosed'])
                self.assertEqual(state['orderDate'],f'2026-{month:02}-24')
                self.assertIsNone(state['morningDraft'])
                late=request()
                saved=self.db.write('barista','create',late)
                self.assertTrue(saved['draftSaved'])
                draft=saved['morningDraft']
                self.assertEqual(draft['version'],late['requestId'])
                self.assertEqual(draft['forDate'],f'2026-{month:02}-25')
                self.assertEqual(self.db.write('barista','create',payload),self.o)
                self.do('correct',items=[line(7)])
                self.assertEqual(self.l['qty'],7)
                self.clock.return_value=start+timedelta(days=1,seconds=-1)
                self.assertTrue(self.db.read('barista')['orderingClosed'])
                time_at(24)
                second=Store(self.db.path,self.file)
                self.assertEqual(second.write('barista','create',late),saved)
                morning=second.read('barista')
                self.assertFalse(morning['orderingClosed'])
                self.assertEqual(morning['orderDate'],draft['forDate'])
                self.assertEqual(morning['morningDraft'],draft)
                self.assertEqual(len(morning['orders']),len(state['orders']))
                confirm=dict(request(),draftVersion=draft['version'])
                submitted=second.write('barista','create',confirm)
                self.assertEqual(submitted['date'],draft['forDate'])
                self.assertEqual(self.db.write('barista','create',confirm),submitted)
                self.assertIsNone(self.db.read('barista')['morningDraft'])
                with self.assertRaises(Problem) as exc:
                    self.db.write('barista','create',late)
                self.assertEqual(exc.exception.status,409)
                self.assertEqual(len(self.db.read('driver')['orders']),len(state['orders'])+1)
    def test_shared_draft_is_private_to_shop_baristas_and_uses_catalog(self):
        self.clock.return_value=datetime(2027,1,1,1,tzinfo=timezone.utc) # Dec 31, 4 PM
        p=dict(requestId=rid(),draftVersion=None,items=[dict(line(),name='forged')],notes='  Stock check  ')
        product=next(i for i in self.db.read('barista')['products'] if i['id']=='406')
        draft=dict(version=p['requestId'],forDate='2027-01-01',items=[dict(product,qty=6)],notes='Stock check')
        saved=self.db.write('barista','saveDraft',p)
        self.assertEqual(saved,dict(draftSaved=True,morningDraft=draft))
        self.assertEqual(Store(self.db.path,self.file).read('barista')['morningDraft'],draft)
        for who in ('manager','driver'):
            view=self.db.read(who)
            self.assertNotIn('morningDraft',view)
            self.assertEqual(view['orders'],[self.o])
            with self.assertRaises(Problem) as exc:
                self.db.write(who,'saveDraft',p)
            self.assertEqual(exc.exception.status,403)
        with patch('orders.SHOP','Huffman'):
            self.assertIsNone(self.db.read('barista')['morningDraft'])
            self.db.write('barista','saveDraft',dict(requestId=rid(),items=[],notes='Local only'))
        with self.assertRaises(Problem) as exc:
            self.db.write('barista','saveDraft',dict(p,shop='Huffman'))
        self.assertEqual(exc.exception.status,403)
        self.assertEqual(self.db.read('barista')['morningDraft'],draft)
    def test_notes_draft_and_clear_do_not_resurrect_on_retry(self):
        start=dict(requestId=rid(),items=[],notes='Call the office')
        first=self.db.write('barista','saveDraft',start)
        self.assertEqual(first['morningDraft']['forDate'],'2026-12-24')
        self.assertEqual(self.db.write('barista','saveDraft',start),first)
        add=dict(requestId=rid(),items=[line()],draftVersion=start['requestId'])
        second=self.db.write('barista','saveDraft',add)
        clear=dict(requestId=rid(),items=[],notes='',draftVersion=add['requestId'])
        for invalid in [dict(clear,draftVersion=None),dict(clear,draftVersion=start['requestId']),
                        dict(add,items=[line(8)]),start]:
            with self.assertRaises(Problem) as exc:
                self.db.write('barista','saveDraft',invalid)
            self.assertEqual(exc.exception.status,409)
        self.assertEqual(self.db.read('barista')['morningDraft'],second['morningDraft'])
        for _ in range(2):
            self.assertEqual(self.db.write('barista','saveDraft',clear),dict(draftSaved=True,morningDraft=None))
        for stale in (start,add):
            self.assertRaises(Problem,self.db.write,'barista','saveDraft',stale)
        self.assertIsNone(self.db.read('barista')['morningDraft'])
    def test_invalid_updates_and_failed_create_preserve_draft(self):
        saved=self.db.write('barista','saveDraft',dict(requestId=rid(),items=[line()]))['morningDraft']
        p=dict(self.initial,draftVersion=saved['version'])
        for action in ('saveDraft','create'):
            with self.assertRaises(Problem) as exc:
                self.db.write('barista',action,dict(self.initial,requestId=rid()))
            self.assertEqual(exc.exception.status,409)
            for invalid in [None,[line(0)],[line(10000)],[line(True)],[line(),line()],[line(1,'000')]]:
                self.assertRaises(Problem,self.db.write,'barista',action,dict(p,requestId=rid(),items=invalid))
        self.assertRaises(Problem,self.db.write,'barista','create',dict(p,requestId=rid(),staff='unlisted'))
        catalog=json.loads(self.file.read_text())
        next(i for i in catalog['products'] if i['id']=='406')['active']=False
        self.file.write_text(json.dumps(catalog))
        for action in ('create','saveDraft'):
            self.assertRaises(Problem,self.db.write,'barista',action,dict(p,requestId=rid()))
        self.assertEqual(self.db.read('barista')['morningDraft'],saved)
    def test_concurrent_saves_and_submission_cannot_overwrite_one_another(self):
        first=dict(requestId=rid(),items=[line()])
        with ThreadPoolExecutor(4) as pool:
            results=list(pool.map(lambda _:self.db.write('barista','saveDraft',first),range(4)))
        self.assertTrue(all(value==results[0] for value in results))
        def race(action):
            p=dict(self.initial,requestId=rid(),draftVersion=first['requestId'])
            try:
                return self.db.write('barista',action,p)
            except Problem as error:
                return error.status
        with ThreadPoolExecutor(4) as pool:
            attempts=list(pool.map(race,['saveDraft','create']*2))
        self.assertEqual(attempts.count(409),3)
        winner=next(r for r in attempts if r!=409)
        state=self.db.read('barista')
        self.assertEqual(state['morningDraft'],winner.get('morningDraft'))
        self.assertEqual(state['orders'],[winner,self.o] if 'id' in winner else [self.o])
    def test_autosaves_only_keep_one_draft_and_a_start_receipt(self):
        version=None
        for qty in range(1,16):
            p=dict(requestId=rid(),draftVersion=version,items=[line(qty)])
            version=self.db.write('barista','saveDraft',p)['morningDraft']['version']
        with sqlite3.connect(self.db.path) as db:
            self.assertEqual(db.execute('SELECT count(*) FROM morning_drafts').fetchone()[0],1)
            self.assertEqual(db.execute('SELECT count(*) FROM receipts WHERE order_id IS NULL').fetchone()[0],1)
    def test_increase_before_departure(self):
        self.short()
        self.do('correct',items=[line(7)])
        self.assertEqual((self.l['previous'],self.l['qty'],self.l['picked']),(6,7,3))
        self.assertRaises(Problem,self.do,'depart')
        self.do('ack')
        self.do('depart')
        self.drop()
        self.assertEqual((self.l['stockShort'],self.l['lateQty'],self.l['delivered'],self.l['finalShort']),(4,0,3,4))
        self.assertEqual([e['type'] for e in self.o['events']],['create','pick','correct','ack','depart','deliver','finish'])
        self.assertTrue(all(e['at'].endswith('Z') for e in self.o['events']))
        self.assertEqual(self.db.read('manager')['orders'][0],self.o)
        self.assertRaises(Problem,self.do,'correct',items=[line(8)])
    def test_six_product_rehearsal(self):
        start={'18':2,'140':3,'295':1,'7':6,'8':2,'425':2}
        payload=dict(self.initial,requestId=rid(),items=[line(q,key) for key,q in start.items()])
        self.o=self.db.write('barista','create',payload)
        self.assertEqual(self.db.write('barista','create',payload),self.o)
        self.do('pick',productId='7',qty=4,reason='Out of stock')
        self.assertEqual(next(l for l in self.o['lines'] if l['id']=='7')['stockShort'],2)
        self.do('correct',items=[line(4,'7'),line(1,'48'),line(0,'295')])
        lines={l['id']:l for l in self.o['lines']}
        self.assertEqual({k:l['original'] for k,l in lines.items()},{**start,'48':0})
        self.assertEqual({k:l['qty'] for k,l in lines.items()},{**start,'7':4,'295':0,'48':1})
        self.assertEqual((lines['7']['picked'],lines['7']['stockShort']),(4,0))
        self.assertEqual(lines['48']['addedAt'],self.o['events'][-1]['at'])
        self.assertEqual(lines['295']['changedAt'],self.o['events'][-1]['at'])
        self.do('ack')
        for k in ('18','140','8','425','48'):
            self.do('pick',productId=k,qty=lines[k]['qty'])
        self.do('depart')
        for k,l in lines.items():
            if l['qty']:
                self.do('deliver',productId=k,qty=l['qty'])
        self.do('finish')
        archived=Store(self.db.path,self.file).read('manager')['orders'][0]
        self.assertEqual(archived,self.o)
        self.assertEqual(sum(l['finalShort'] or 0 for l in archived['lines']),0)
    def test_repeated_late_changes(self):
        self.short()
        self.do('depart')
        for qty in (7,9,8):
            self.do('correct',items=[line(qty)],lateConfirmed=True)
        updates=[e for e in self.o['events'] if e['type']=='correct']
        self.assertEqual([(e['changes'][0]['from'],e['changes'][0]['to']) for e in updates],
                         [(6,7),(7,9),(9,8)])
        self.assertTrue(all(e['late'] and e['actor']=='Shift Lead' and e['at'] for e in updates))
        self.do('deliver',qty=3)
        self.assertRaises(Problem,self.do,'finish')
        self.do('ack')
        self.do('finish')
        self.assertEqual((self.l['lateQty'],self.l['stockShort'],self.l['finalShort']),(2,3,5))
    def test_late_increase(self):
        self.short()
        self.do('depart')
        self.assertRaises(Problem,self.do,'correct',items=[line(7)])
        self.do('correct',items=[line(7)],lateConfirmed=True)
        self.assertTrue(self.o['events'][-1]['late'])
        self.assertRaises(Problem,self.do,'pick',qty=7)
        self.do('ack')
        self.drop()
        self.assertEqual((self.l['stockShort'],self.l['lateQty'],self.l['delivered'],self.l['finalShort']),(3,1,3,4))
    def test_late_vs_damage(self):
        self.short()
        self.do('depart')
        self.do('correct',items=[line(7)],lateConfirmed=True)
        self.do('ack')
        self.drop(2)
        self.assertEqual((self.l['stockShort'],self.l['lateQty'],self.l['deliveryGap'],self.l['finalShort']),(3,1,1,5))
    def test_add_after_departure(self):
        self.short()
        self.do('depart')
        self.do('correct',items=[line(1,'7')],lateConfirmed=True)
        self.do('ack')
        self.do('deliver',qty=3)
        self.assertRaises(Problem,self.do,'finish')
        self.do('deliver',productId='7',qty=0)
        self.do('finish')
        ice=self.o['lines'][1]
        self.assertEqual((ice['lateQty'],ice['stockShort'],ice['delivered']),(1,0,0))
        self.assertEqual(ice['addedAt'],self.o['events'][3]['at'])
    def test_full_pick_stays_fixed(self):
        self.do('pick',qty=6)
        self.do('correct',items=[line(7)])
        self.do('ack')
        self.assertEqual(self.l['picked'],6)
        self.assertRaises(Problem,self.do,'depart')
        self.do('pick',qty=6,reason='Could not locate')
        self.assertEqual(self.l['stockShort'],0)
    def test_decrease_and_remove(self):
        self.short()
        self.do('correct',items=[line(2),line(3,'7')])
        self.do('ack')
        self.do('pick',productId='7',qty=3)
        self.assertRaises(Problem,self.do,'depart')
        self.do('pick',qty=2)
        self.do('correct',items=[line(0)])
        self.do('ack')
        self.assertRaises(Problem,self.do,'depart')
        self.do('pick',qty=0)
        self.do('depart')
        self.assertEqual(self.l['stockShort'],0)
    def test_concurrent_retry_and_stale_version(self):
        p=dict(orderId=self.o['id'],version=1,requestId=rid(),staff='Shift Lead',items=[line(7)])
        with ThreadPoolExecutor(4) as pool:
            result=list(pool.map(lambda _:self.db.write('barista','correct',p),range(4)))
        self.assertTrue(all(o['revision']==2 and len(o['events'])==2 for o in result))
        self.assertRaises(Problem,self.do,'pick',qty=6)
        self.assertRaises(Problem,self.db.write,'barista','correct',dict(p,items=[line(8)]))
        self.assertEqual(len(self.db.read('manager')['orders']),1)
    def test_roles_and_catalog(self):
        for who in ('manager','driver'):
            self.assertRaises(Problem,self.db.write,who,'create',self.initial)
        for changes in [dict(shop='Boniface'),dict(staff='unlisted'),dict(items=[line(1,'317')]),dict(items=[line(1,'000')]),dict(items=[line(0)]),dict(items=[line(),line()])]:
            self.assertRaises(Problem,self.db.write,'barista','create',dict(self.initial,requestId=rid(),**changes))
        data=json.loads(self.file.read_text(encoding='utf-8'))
        p=next(i for i in data['products'] if i['id']=='406')
        for key,value in [('shops',['Huffman']),('active',False),('category','Disabled')]:
            old=p.get(key)
            p[key]=value
            self.file.write_text(json.dumps(data))
            self.assertNotIn('406',[i['id'] for i in self.db.read('barista')['products']])
            self.assertRaises(Problem,self.do,'correct',items=[line(7)])
            self.assertRaises(Problem,self.db.write,'barista','create',dict(self.initial,requestId=rid()))
            if old is None:del p[key]
            else:p[key]=old
    def test_new_products_follow_local_calendar_and_stay_out_of_receipts(self):
        def highlights(role='barista'):
            products=Store(self.db.path,self.file).read(role)['products']
            return {p['id']:p['newSince'] for p in products if 'newSince' in p}
        self.assertEqual(highlights(),{})
        catalog=json.loads(self.file.read_text(encoding='utf-8'))
        products=catalog['products']
        products.reverse()
        products[0]['name']='Renamed'
        products.append(dict(products[0],id='seasonal',name='Seasonal muffin'))
        self.file.write_text(json.dumps(catalog))
        self.assertEqual(highlights('manager'),{})
        # The first barista refresh is Dec 24 at 11:59 PM in Anchorage.
        self.clock.return_value=datetime(2026,12,25,8,59,tzinfo=timezone.utc)
        expected={'seasonal':'2026-12-24'}
        self.assertEqual(highlights(),expected)
        self.clock.return_value=datetime(2026,12,25,15,tzinfo=timezone.utc)
        order=self.db.write('barista','create',dict(requestId=rid(),staff='Test Barista',items=[line(1,'seasonal')]))
        self.assertNotIn('newSince',order['lines'][0])
        self.clock.return_value=datetime(2026,12,31,8,59,tzinfo=timezone.utc)
        self.assertEqual(highlights(),expected)
        self.clock.return_value=datetime(2026,12,31,9,tzinfo=timezone.utc)
        self.assertEqual(highlights(),{})
        self.assertEqual(highlights(),{})
    def test_new_products_only_after_shop_approval_and_reactivation(self):
        catalog=json.loads(self.file.read_text(encoding='utf-8'))
        item=dict(catalog['products'][0],id='seasonal',active=False,shops=['Huffman'])
        catalog['products'].append(item)
        def refresh():
            self.file.write_text(json.dumps(catalog))
            return {p['id']:p['newSince'] for p in self.db.read('barista')['products'] if 'newSince' in p}
        self.assertEqual(refresh(),{})
        item['active']=True
        self.assertEqual(refresh(),{})
        with patch('orders.SHOP','Huffman'):
            self.assertEqual(refresh(),{})
        item['shops'].append('Lake Otis')
        self.assertEqual(refresh(),{'seasonal':'2026-12-24'})
        item['active']=False
        self.assertEqual(refresh(),{})
        self.clock.return_value=datetime(2026,12,26,15,tzinfo=timezone.utc)
        item['active']=True
        self.assertEqual(refresh(),{'seasonal':'2026-12-26'})
    def test_idempotent_order_and_bounds(self):
        self.assertEqual(self.db.write('barista','create',self.initial),self.o)
        items=[line(1,i['id']) for i in self.db.read('barista')['products'][:101]]
        self.assertRaises(Problem,self.db.write,'barista','create',dict(self.initial,requestId=rid(),items=items))
        o=self.db.write('barista','create',dict(self.initial,requestId=rid(),items=items[:100]))
        self.assertEqual(len(o['lines']),100)
if __name__=='__main__':unittest.main()

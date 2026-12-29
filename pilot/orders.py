"""Lake Otis experiment. All state stays in a local SQLite file."""
import json
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

SHOP = 'Lake Otis'
ANCHORAGE = ZoneInfo('America/Anchorage')
ACTIONS = {'barista': {'create','correct'}, 'driver': {'ack','pick','depart','deliver','finish'}, 'manager': set()}
REASONS = {'Out of stock','Could not locate','Other','Unknown'}

class Problem(ValueError):
    def __init__(self, message, status=400):
        super().__init__(message)
        self.status=status

def check(ok, message, status=400):
    if not ok:
        raise Problem(message,status)

def number(n, minimum=0):
    check(type(n) is int and minimum <= n <= 9999, f'Use a whole number between {minimum} and 9999.')
    return n

def text(value, limit=500):
    check(isinstance(value,str) and len(value)<=limit, f'Use text up to {limit} characters.')
    return value.strip()

def now():
    return datetime.now(timezone.utc)

def approved(catalog,shop):
    valid={}
    for product in catalog['products']:
        if not product['active'] or product['category'] not in catalog['categories']:
            continue
        if shop not in product.get('shops',catalog['shops']):
            continue
        check(product['id'] not in valid,'Duplicate catalog ID. Review the catalog before ordering.',409)
        valid[product['id']]={k:product[k] for k in ('id','name','category','unit','pack','brand','variant')}
    return valid

def mark_new_products(db,shop,products):
    # One snapshot per shop. A null date means already known, an absent ID is new.
    row=db.execute('SELECT data FROM catalog_snapshots WHERE shop=?',(shop,)).fetchone()
    previous=json.loads(row[0]) if row else {}
    today=now().astimezone(ANCHORAGE).date()
    first_day=(today-timedelta(days=6)).isoformat()
    last_day=today.isoformat()
    active={}
    for key,product in products.items():
        since=previous.get(key,last_day if row else None)
        if since and first_day<=since<=last_day:
            product['newSince']=since
        active[key]=product.get('newSince')
    if not row or active!=previous:
        db.execute('INSERT INTO catalog_snapshots VALUES (?,?) ON CONFLICT(shop) DO UPDATE SET data=excluded.data',
                   (shop,json.dumps(active)))

def recalculate(line):
    # Units added after departure never contribute to the warehouse stock shortage.
    requested = line['qty']
    before = line.get('qtyAtDeparture',requested)
    line['lateQty']=max(requested-before,0)
    picked=line['picked']
    delivered=line['delivered']
    line['stockShort']=max(0,min(requested,before)-picked) if picked is not None and line['reason']=='Out of stock' else 0
    line['pickShort']=None if picked is None else max(0,min(requested,before)-picked)
    line['deliveryGap']=None if delivered is None else (picked or 0)-delivered
    line['finalShort']=None if delivered is None else max(0,requested-delivered)
    line['overDelivered']=None if delivered is None else max(0,delivered-requested)

def change_request(order,p,products,initial,stamp):
    items=p.get('items')
    check(isinstance(items,list) and 0<len(items)<=100,'Select at least one item. Maximum 100 per submission.')
    seen=set()
    changes=[]
    lines={l['id']:l for l in order['lines']}
    for item in items:
        check(isinstance(item,dict),'Invalid item.')
        key=text(item.get('id'))
        check(key not in seen,'Each item may appear only once.')
        seen.add(key)
        qty=number(item.get('qty'),1 if initial else 0)
        line=lines.get(key)
        if qty:
            check(key in products,'This item is no longer available for this shop. Review the catalog.',409)
        if not line:
            check(qty,'Choose an existing item to remove.')
            line=dict(products[key],original=qty if initial else 0,qty=0,picked=None,delivered=None,
                      reason='',deliveryReason='',addedAt=stamp,changedAt=stamp,previous=0,changedRevision=order['revision'])
            if order['departedAt']:
                line['qtyAtDeparture']=0
                line['picked']=0
            lines[key]=line
            order['lines'].append(line)
        old=line['qty']
        if qty==old:
            continue
        changes.append(dict(id=key,name=line['name'],unit=line['unit'],category=line['category'],**{'from':old,'to':qty}))
        line.update(previous=old,qty=qty,changedRevision=order['revision'],changedAt=stamp)
        if not order['departedAt'] and line['picked'] is not None and qty<=line['picked']:
            line['reason']=''
        recalculate(line)
    check(changes,'Change at least one quantity first.')
    check(sum(l['qty']>0 for l in order['lines'])<=100,'Keep up to 100 current product lines.')
    return changes

def apply(order,action,p,catalog):
    instant=now()
    stamp=instant.isoformat(timespec='milliseconds').replace('+00:00','Z')
    author='Test Driver'
    if action in ('create','correct'):
        author=text(p.get('staff'))
        check(author in catalog['staff'],'Choose an approved staff member.',403)
    if action=='create':
        # The delivery date, deadline and audit timestamp all use one server clock reading.
        local=instant.astimezone(ANCHORAGE)
        today=local.date().isoformat()
        # The public deadline is 7 AM. Keep the two-hour grace period server-side.
        check(local.hour < 9,'Ordering is closed for today. Orders must be in by 7 AM Anchorage time.')
        check(p.get('date',today)==today,'Delivery is for today only. Review the order and try again.')
        order=dict(id='LO-'+secrets.token_hex(5).upper(),shop=SHOP,staff=author,date=today,
                   notes=text(p.get('notes',''),2000),createdAt=stamp,revision=1,version=0,ackRevision=1,
                   departedAt=None,completedAt=None,lines=[],events=[])
    else:
        check(order and order['shop']==SHOP,'Order unavailable.',404)
        check(not order['completedAt'],'Delivery closed. Contact the office for follow-up.',409)
        check(type(p.get('version')) is int and p['version']==order['version'],
              'This order has changed. Refresh and review the latest update before saving.',409)
    late=bool(order['departedAt'] and action=='correct')
    event=dict(type=action,actor=author,at=stamp,late=late,changes=[])
    if action in ('create','correct'):
        if action=='correct':
            check(not late or p.get('lateConfirmed') is True,'Driver already left. Confirm that additions may not arrive.',409)
            order['revision']+=1
        event['changes']=change_request(order,p,approved(catalog,SHOP),action=='create',stamp)
    elif action=='ack':
        order['ackRevision']=order['revision']
        order['ackAt']=stamp
    elif action in ('pick','deliver'):
        line=next((l for l in order['lines'] if l['id']==p.get('productId')),None)
        check(line,'Choose a valid line.')
        qty=number(p.get('qty'))
        reason=text(p.get('reason',''))
        if action=='pick':
            check(not order['departedAt'],'The driver has left. Picking is locked.',409)
            check(qty<=line['qty'],'Pick no more than the current request.')
            check(qty==line['qty'] or reason in REASONS,'Choose why the pick is short.')
            if qty==line['qty']:
                reason=''
            old=line['picked']
            line.update(picked=qty,reason=reason,pickedAt=stamp)
        else:
            check(order['departedAt'],'Record departure first.',409)
            check(qty<=(line['picked'] or 0),'Delivery cannot exceed the recorded pick.')
            check(qty==(line['picked'] or 0) or reason,'Explain the difference from what was picked.')
            old=line['delivered']
            line.update(delivered=qty,deliveryReason=reason,deliveredAt=stamp)
        recalculate(line)
        event.update(productId=line['id'],name=line['name'],**{'from':old,'to':qty,'reason':reason})
    elif action in ('depart','finish'):
        check(order['ackRevision']==order['revision'],'Acknowledge the newest revision before continuing.',409)
        if action=='depart':
            check(not order['departedAt'],'Departure already recorded.',409)
            for line in order['lines']:
                check(line['picked'] is not None or not line['qty'],'Check every requested line before departure.')
                picked=line['picked'] or 0
                check(picked<=line['qty'],'Return extra units before departure.')
                check(picked==line['qty'] or line['reason'] in REASONS,'Record the reason for every shortage.')
                line['qtyAtDeparture']=line['qty']
            order['departedAt']=stamp
        else:
            check(order['departedAt'],'Record departure first.')
            check(all(l['delivered'] is not None for l in order['lines'] if l['qty'] or l['picked']),
                  'Record actual delivered quantities, including zero for items that did not arrive.')
            order['completedAt']=stamp
    order['version']+=1
    order['updatedAt']=stamp
    event.update(revision=order['revision'],version=order['version'])
    order['events'].append(event)
    return order

class Store:
    def __init__(self,path,catalog_path):
        self.path=path
        self.catalog_path=Path(catalog_path)
        with sqlite3.connect(self.path) as db:
            db.executescript('''
            CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS receipts(request TEXT PRIMARY KEY, signature TEXT, order_id TEXT);
            CREATE TABLE IF NOT EXISTS catalog_snapshots(shop TEXT PRIMARY KEY, data TEXT NOT NULL);
            ''')
    def read(self,role):
        check(role in ACTIONS,'Invalid role.',403)
        with sqlite3.connect(self.path) as db:
            if role=='barista':
                db.execute('BEGIN IMMEDIATE')
            c=json.loads(self.catalog_path.read_text(encoding='utf-8'))
            products=approved(c,SHOP) if role!='driver' else {}
            if role=='barista':
                mark_new_products(db,SHOP,products)
            orders=[json.loads(row[0]) for row in db.execute('SELECT data FROM orders ORDER BY rowid DESC')]
        return dict(shop=SHOP,shops=c['shops'],staff=c['staff'] if role=='barista' else [],
                    products=list(products.values()),
                    orders=[o for o in orders if o['shop']==SHOP])
    def write(self,role,action,p):
        check(isinstance(action,str) and action in ACTIONS.get(role,set()),'This role cannot do that.',403)
        check(isinstance(p,dict),'Invalid request.')
        check(p.get('shop',SHOP)==SHOP,'Wrong shop.',403)
        key=text(p.get('requestId'),100)
        check(len(key)>=8,'Missing request identifier.')
        signature=json.dumps([role,action,p],sort_keys=True)
        with sqlite3.connect(self.path) as db:
            db.execute('BEGIN IMMEDIATE')
            existing=db.execute('SELECT signature,order_id FROM receipts WHERE request=?',(key,)).fetchone()
            if existing:
                check(existing[0]==signature,'This request was already used. Review before saving.',409)
                return json.loads(db.execute('SELECT data FROM orders WHERE id=?',(existing[1],)).fetchone()[0])
            order=None
            if action!='create':
                oid=text(p.get('orderId'))
                row=db.execute('SELECT data FROM orders WHERE id=?',(oid,)).fetchone()
                check(row,'Order unavailable.',404)
                if action=='correct':
                    latest=db.execute('SELECT id FROM orders ORDER BY rowid DESC LIMIT 1').fetchone()
                    check(latest[0]==oid,'A newer order exists. Reopen corrections to review it.',409)
                order=json.loads(row[0])
            updated=apply(order,action,p,json.loads(self.catalog_path.read_text(encoding='utf-8')))
            db.execute('INSERT INTO orders VALUES (?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data',
                       (updated['id'],json.dumps(updated)))
            db.execute('INSERT INTO receipts VALUES (?,?,?)',(key,signature,updated['id']))
        return updated

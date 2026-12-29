const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const {readFileSync}=require('node:fs');
const {resolve}=require('node:path');
const {execFileSync}=require('node:child_process');
const source=file=>readFileSync(resolve(__dirname,'../../admin',file+'.js'),'utf8');
const {files,parse}=vm.runInNewContext(source('lists')+'\n'+source('sales')+'\n({files:SalesFiles,parse:QuickLists.parse})');
const line=(fields={})=>({id:'1',name:'Vanilla',brand:'Example',unit:'bottle',pack:'750 mL',qty:6,picked:6,delivered:6,reason:'',...fields});
const order=(fields={})=>({id:'NW-ABC12345-AB67',shop:'North',date:'2026-12-29',revision:3,
  completedAt:'2026-12-29T19:00:00Z',lines:[line()],...fields});
const lists=(customers=['North'],items=['Vanilla'])=>({customers:files.index(customers),items:files.index(items)});
const choices=()=>({customers:new Map(),items:new Map()});
const match=(o,library=lists(),picks=choices(),orders=[o])=>files.match(o,library,picks,orders);
function blocked(o,m=match(o)){
  assert.ok(m.issue);
  for(const fmt of ['csv','xml']) assert.throws(()=>files.sales(o,m,fmt));
}
// Independent standard readers verify the actual downloaded bytes, including
// quoting, field order, XML entity handling and the number of transactions.
const read=(body,code)=>JSON.parse(execFileSync('python3',['-c',
  'import csv,sys,json,io,xml.etree.ElementTree as ET\ns=sys.stdin.buffer.read().decode("utf-8-sig")\n'+code],
  {input:body,encoding:'utf8'}));
const csv=body=>read(body,'print(json.dumps(list(csv.DictReader(io.StringIO(s),strict=True))))');
const xml=body=>read(body,`
root=ET.fromstring(s)
assert root.tag=='QBXML'
msgs,=root
assert msgs.tag=='QBXMLMsgsRq' and msgs.get('onError')=='stopOnError'
rq,=msgs
assert rq.tag=='SalesOrderAddRq'
so,=rq
assert so.tag=='SalesOrderAdd'
lines=so.findall('SalesOrderLineAdd')
assert [e.tag for e in so]==['CustomerRef','TxnDate','RefNumber','Memo']+['SalesOrderLineAdd']*len(lines)
assert all([e.tag for e in l]==['ItemRef','Quantity'] for l in lines)
print(json.dumps(dict(customer=so.findtext('CustomerRef/FullName'),date=so.findtext('TxnDate'),
    ref=so.findtext('RefNumber'),memo=so.findtext('Memo'),
    items=[[l.findtext('ItemRef/FullName'),int(l.findtext('Quantity'))] for l in lines])))
`);

test('an imported list resolves exact customer and item paths, never partial or inactive names',()=>{
  const imported=parse('!CUST\tNAME\tHIDDEN\nCUST\tRetail:North\tN\nCUST\tNorth\tY\n'+
    '!INVITEM\tNAME\tHIDDEN\nINVITEM\tSyrups:Café\tN\nINVITEM\tOther:Café\tN\nINVITEM\tVanilla\tY');
  const names=lists(imported.customers,imported.items), picks=choices(), o=order();
  blocked(o,match(o,names,picks));
  picks.customers.set(o.shop,'Retail:North');
  const m=match(o,names,picks);
  assert.equal(m.customer,'Retail:North');
  assert.equal(m.items[0],'');
  blocked(o,m);
  o.lines[0].itemHint='syrups: Cafe\u0301';
  const resolved=match(o,names,picks);
  assert.equal(resolved.issue,'');
  assert.equal(resolved.items[0],'Syrups:Café');
  picks.items.set(files.keyFor(o.lines[0]),'');
  blocked(o,match(o,names,picks));
  picks.items.set(files.keyFor(o.lines[0]),'Other:Café');
  assert.equal(match(o,names,picks).items[0],'Other:Café');
  blocked(o,match(o,lists(['Retail:North'],['Syrups:Café']),picks));
  assert.equal(match(o,lists(['Retail:North','RETAIL:North']),picks).customer,'');
});

test('manual choices stay tied to product identity, brand, pack and unit',()=>{
  const o=order(), picks=choices(), names=lists(['North'],['Syrup:Vanilla']);
  picks.items.set(files.keyFor(o.lines[0]),'Syrup:Vanilla');
  assert.equal(match(o,names,picks).issue,'');
  for(const key of ['id','name','brand','pack','unit']){
    const changed=order({lines:[line({[key]:'changed'})]});
    blocked(changed,match(changed,names,picks));
  }
  const two=order({lines:[line(),line({id:'2',name:'Vanilla by case',itemHint:'Vanilla'})]});
  blocked(two);
  blocked(o,match(o,lists([],[])));
  blocked(o,match(o,lists(['North'],['Vanilla','VANILLA'])));
});

test('pending and confirmed zero stay distinct, and unresolved or excess delivery blocks both formats',()=>{
  const o=order({completedAt:null,lines:[line({picked:null,delivered:null}),
    line({id:'2',name:'Lemon',qty:2,picked:0,delivered:0,reason:'Out of stock'})]});
  const review=files.review(o,match(o));
  assert.ok(review.startsWith('\uFEFF'));
  const [pending,zero]=csv(review);
  assert.deepEqual([pending.Delivery,pending.Picked,pending.Delivered,pending.Short],['Open','Pending','Pending','Pending']);
  assert.deepEqual([zero.Requested,zero.Delivered,zero.Short,zero.Reason],['2','0','2','Out of stock']);
  blocked(o);
  blocked(order({completedAt:null}));
  for (const delivered of [null,undefined,-1,0,7,2.5,'2',NaN]) blocked(order({lines:[line({delivered})]}));
  const over=order({lines:[line({delivered:7})]});
  assert.equal(files.short(over.lines[0]),0);
  assert.throws(()=>files.sales(over,match(order()),'xml'));
  assert.throws(()=>files.sales(order(),match(order()),'iif'));
});

test('CSV and SDK files each group one delivery, use delivered units and leave pricing to QuickBooks',()=>{
  const o=order({staff:'Private signer',signature:'Private signature',lines:[
    line({qty:6,picked:5,delivered:4,reason:'Delivery short'}),
    line({id:'2',name:'Lemon',qty:2,picked:0,delivered:0,reason:'Out of stock'}),
    line({id:'3',name:'Tea',qty:1,picked:1,delivered:1})
  ]});
  const m=match(o,lists(['North'],['Vanilla','Tea']));
  assert.equal(m.issue,'');
  assert.equal(m.filled,2);
  const review=files.review(o,m), body=files.sales(o,m,'csv'), request=files.sales(o,m,'xml');
  for(const output of [review,body,request])assert.doesNotMatch(output,/Private|<Rate>|<Amount>|<InvoiceAdd/);
  const summary=csv(review);
  assert.equal(summary.length,3);
  assert.ok(summary.every(row=>row.RefNumber===files.ref(o)));
  assert.deepEqual(summary.map(row=>[row.Requested,row.Picked,row.Delivered,row.Short]),
    [['6','5','4','2'],['2','0','0','2'],['1','1','1','0']]);
  const rows=csv(body), parsed=xml(request);
  assert.deepEqual(Object.keys(rows[0]),['RefNumber','Customer','TxnDate','Item','Quantity','Memo']);
  assert.ok(rows.every(r=>r.RefNumber===files.ref(o) && r.TxnDate==='12/29/2026' && r.Customer==='North' && r.Memo===parsed.memo));
  assert.deepEqual(rows.map(r=>[r.Item,Number(r.Quantity)]),[['Vanilla',4],['Tea',1]]);
  assert.deepEqual(parsed.items,[['Vanilla',4],['Tea',1]]);
  assert.deepEqual([parsed.customer,parsed.date,parsed.ref],['North',o.date,files.ref(o)]);
  for (const part of [o.id,'Rev 3','Vanilla 4/6','Lemon 0/2']) assert.ok(parsed.memo.includes(part));
});

test('XML and CSV preserve exact special characters without creating more fields or XML elements',()=>{
  const customer='Retail:O’Neil & "Co", West', product="Coffee:Café & <Tea> '12 oz' ☕";
  const o=order({shop:customer,lines:[line({name:product,delivered:2})]});
  const names=parse('Customer,Item\n"Retail:O’Neil & ""Co"", West","'+product+'"');
  const m=match(o,lists(names.customers,names.items));
  const request=xml(files.sales(o,m,'xml'));
  assert.equal(request.customer,customer);
  assert.deepEqual(request.items,[[product,2]]);
  assert.ok(request.memo.includes(product));
  const [row]=csv(files.sales(o,m,'csv'));
  assert.deepEqual([row.Customer,row.Item,row.Memo],[customer,product,request.memo]);
});

test('review CSV protects formula prefixes, control characters and embedded quotes',()=>{
  const o=order({lines:[line({name:'=SUM(2,3)',brand:' \t+55',pack:'＠danger',unit:'\u200B-8',
    reason:'"\r\n",=1+2',id:'@danger'})]});
  const review=files.review(o,match(o));
  assert.equal(review.split('\r\n').length,3);
  const [row]=csv(review);
  for(const key of ['Product','Brand','Pack','Unit','Product ID'])assert.ok(row[key].startsWith("'"));
  assert.equal(row.Reason,'"  ",=1+2');
});

test('references are stable, compact and collision checked against the entire queue',()=>{
  const o=order({id:'NW-TEST-ABC12345-AB67'}), other=order({id:'NW-FFF12345-AB67'});
  assert.equal(files.label(o.id),'NW-ABC12345-AB67');
  assert.match(files.ref(o),/^[a-z0-9]{1,11}$/i);
  assert.equal(files.ref(o),files.ref({...o,revision:4}));
  assert.equal(files.ref(o),files.ref(other));
  blocked(o,match(o,lists(),choices(),[o,other]));
  assert.equal(files.ref(order({id:'AB-12'})),'AB12');
});

test('long shortage lists stay in the review even when the memo must be abbreviated',()=>{
  const missing=Array.from({length:35},(_,i)=>line({id:'M'+i,name:'Unavailable item '+i,picked:0,delivered:0}));
  const o=order({lines:[line(),...missing]}), m=match(o);
  const request=xml(files.sales(o,m,'xml'));
  assert.ok(request.memo.length<=400 && request.memo.includes(o.id));
  assert.match(request.memo,/35 shortages.*CSV/);
  assert.equal(request.items.length,1);
  assert.equal(csv(files.review(o,m)).length,36);
});

test('a verified addition preserves product choices and exports the exact selected muffin path',()=>{
  const QuickLists=vm.runInNewContext(source('lists')+'\nQuickLists');
  const o=order({lines:[line(),line({id:'2',name:'Blueberry muffin',qty:1,delivered:1})]});
  const picked=choices();
  picked.customers.set('North','Retail:North');
  picked.items.set(files.keyFor(o.lines[0]),'Syrups:Vanilla');
  const before=['Syrups:Vanilla','Retail:Blueberry'];
  const next=QuickLists.extendItems(before,'Bakery:Muffins:Blueberry');
  const names=lists(['Retail:North'],next.items);
  blocked(o,match(o,names,picked));
  picked.items.set(files.keyFor(o.lines[1]),'Bakery:Muffins:Blueberry');
  const m=match(o,names,picked);
  const data=csv(files.sales(o,m,'csv'));
  assert.deepEqual(data.map(r=>r.Item),['Syrups:Vanilla','Bakery:Muffins:Blueberry']);
  assert.equal(xml(files.sales(o,m,'xml')).items[1][0],'Bakery:Muffins:Blueberry');
  assert.equal(data[1].Customer,'Retail:North');
});

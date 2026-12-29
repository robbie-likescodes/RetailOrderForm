const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const catalog = require('../../pilot/catalog.json');
const source = readFileSync(join(__dirname, '../../bound-script/PilotEvents.gs'), 'utf8');
const apply = vm.runInNewContext(source + '\npilotApply_', {});
const item = (qty = 6, id = '406') => ({id, qty});
const initial = {staff:'Test Barista', date:'2026-12-28', items:[item()]};
function step(order, action, fields = {}, products = catalog) {
  const version = order?.version || 0;
  const base = action === 'create' ? initial : {orderId:order.id, version};
  if (action === 'correct') base.staff = 'Shift Lead';
  const stamp = new Date(Date.UTC(2026, 11, 28, 23, 0, version)).toISOString();
  const before = JSON.stringify(order);
  try {
    return structuredClone(apply(order, action, {...base, ...fields}, products, stamp, 'LO-TEST', 'Test session'));
  } finally {
    assert.equal(JSON.stringify(order), before, 'transition modified the input snapshot');
  }
}
const create = changes => step(null, 'create', changes);
const short = order => step(order,'pick',{productId:'406', qty:3, reason:'Out of stock'});
const status = code => error => error.status === code;

test('six product order keeps identities through a partial pull and corrections', () => {
  const start = {'18':2,'140':3,'295':1,'7':6,'8':2,'425':2};
  let o = create({items:Object.entries(start).map(([id,n]) => item(n,id))});
  assert.equal(o.lines.length, 6);
  assert.notEqual(o.lines.find(l => l.id === '18').category, o.lines.find(l => l.id === '140').category);
  o = step(o,'pick',{productId:'7', qty:4, reason:'Out of stock'});
  const ice = () => o.lines.find(l => l.id === '7');
  assert.equal(ice().stockShort, 2);
  assert.equal(ice().finalShort, null);
  o = step(o,'correct',{items:[item(4,'7'),item(1,'48'),item(0,'295')]});
  assert.deepEqual([ice().original, ice().qty, ice().picked, ice().stockShort], [6,4,4,0]);
  assert.equal(o.lines.find(l => l.id === '48').original, 0);
  assert.equal(o.lines.find(l => l.id === '295').qty, 0);
  assert.deepEqual(o.events.at(-1).changes.map(c => [c.from,c.to]), [[6,4],[0,1],[1,0]]);
  assert.equal(o.events.at(-1).actor, 'Shift Lead');
  assert.equal(o.events.at(-1).verifiedActor, 'Test session');
  assert.throws(() => step(o, 'depart'), status(409));
  o = step(o,'ack');
  for (const line of o.lines.filter(l => l.qty && l.id !== '7')) {
    o = step(o,'pick',{productId:line.id,qty:line.qty});
  }
  o = step(o,'depart');
  for (const line of o.lines.filter(l => l.qty)) {
    o = step(o,'deliver',{productId:line.id,qty:line.qty});
  }
  o = step(o,'finish');
  assert.equal(o.events.length, o.version);
  assert.equal(o.completedAt, o.events.at(-1).at);
  assert.equal(o.lines.reduce((n,l) => n + l.finalShort, 0), 0);
  assert.throws(() => step(o,'correct',{items:[item(1)]}),status(409));
});

test('late increase, stock shortage and damaged bottle stay separate', () => {
  let o = step(short(create()),'depart');
  assert.throws(() => step(o,'pick',{productId:'406',qty:2}), status(409));
  for (const lateConfirmed of [false,1,'true']) {
    assert.throws(() => step(o,'correct',{items:[item(7)],lateConfirmed}), status(409));
  }
  o = step(o,'correct',{items:[item(7),item(1,'7')],lateConfirmed:true});
  assert.equal(o.events.at(-1).late,true);
  assert.throws(() => step(o,'deliver',{productId:'406',qty:4}), status(400));
  assert.throws(() => step(o,'deliver',{productId:'406',qty:2}), status(400));
  o = step(o,'deliver',{productId:'406',qty:2,reason:'Damaged'});
  assert.throws(() => step(o,'finish'), status(409));
  o = step(o,'ack');
  assert.throws(() => step(o,'finish'), status(400));
  o = step(o,'deliver',{productId:'7',qty:0});
  o = step(o,'finish');
  const [peach,ice] = o.lines;
  assert.deepEqual([peach.stockShort, peach.lateQty, peach.deliveryGap, peach.finalShort], [3,1,1,5]);
  assert.deepEqual([ice.original, ice.qtyAtDeparture, ice.picked, ice.delivered, ice.lateQty, ice.stockShort], [0,0,0,0,1,0]);
});

test('a shortage before departure is distinct from a late change', () => {
  let o = step(short(create()), 'correct', {items:[item(7)]});
  assert.deepEqual([o.lines[0].stockShort,o.lines[0].lateQty], [4,0]);
  o = step(o,'ack');
  o = step(o,'depart');
  o = step(o,'correct',{items:[item(2)],lateConfirmed:true});
  o = step(o,'deliver',{productId:'406',qty:3});
  assert.deepEqual([o.lines[0].stockShort,o.lines[0].overDelivered,o.lines[0].finalShort], [0,1,0]);
});

test('stale edits, inactive items, unacknowledged changes and excess picks fail safely', () => {
  let o = short(create());
  const partial = {items:[item(2),item(3,'7')]};
  assert.throws(() => step(o,'correct',{...partial,version:1}),status(409));
  assert.throws(() => step(o,'correct',{...partial,orderId:'different'}),status(404));
  assert.throws(() => step(o,'correct',partial,{...catalog,products:catalog.products.filter(l => l.id !== '7')}),status(409));
  o = step(o,'correct',partial);
  o = step(o,'pick',{productId:'7',qty:0,reason:'Could not locate'});
  assert.equal(o.lines[1].stockShort,0);
  assert.equal(o.lines[1].pickShort,3);
  assert.throws(() => step(o,'depart'),status(409));
  o = step(o,'ack');
  assert.throws(() => step(o,'depart'),/Return extra units/);
  o = step(o,'pick',{productId:'406',qty:2});
  assert.equal(step(o,'depart').version,o.version + 1);
});

test('rejects untrusted fields, invalid dates, quantities, shop, role and duplicate IDs', () => {
  for (const change of [
    {items:[]},{items:[item(),item()]},{items:[{...item(),name:'invented'}]},
    {items:[item(1,406)]},{notes:null},{verifiedActor:'admin'},{date:'2026-02-29'},
    {date:'2026-04-31'},{date:'2026-1-01'},{notes:'x'.repeat(2001)},
    ...[null,true,'1',1.3,0,-1,NaN,Infinity,10000].map(qty => ({items:[item(qty)]})),
  ]) assert.throws(() => create(change),status(400));
  assert.throws(() => create({shop:'Muldoon'}),status(403));
  assert.throws(() => create({staff:'Unknown'}),status(403));
  assert.throws(() => create({items:[item(1,'317')]}),status(409));
  assert.throws(() => step(create(),'delete'), status(403));
  assert.throws(() => step(create(),'pick',{productId:'406',qty:3,reason:'invented'}), status(400));
  const items = catalog.products.slice(0,101).map(l => item(1,l.id));
  assert.throws(() => create({items}),status(400));
  const o = create({items:items.slice(0,100)});
  assert.equal(o.lines.length,100);
  assert.throws(() => step(o,'correct',{items:items.slice(100)}),status(400));
});

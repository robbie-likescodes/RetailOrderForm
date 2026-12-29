const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const vm = require('node:vm');

const source = path => readFileSync(resolve(__dirname, '../..', path), 'utf8');
const generate = vm.runInNewContext(source('tools/manager_sample.js') + '\nmanagerSample');
const raw = JSON.parse(source('pilot/catalog.json'));
const products = raw.products.filter(p => p.active && raw.categories.includes(p.category) &&
  (p.shops || raw.shops).includes('Lake Otis')).map(({id,name,category,unit,pack,brand,variant}) =>
    Object.freeze({id,name,category,unit,pack,brand,variant}));
const catalog = Object.freeze({products:Object.freeze(products)});
const sample = generate(catalog, '2026-12-28');
const month = sample.orders.filter(o => o.date >= '2026-12-01');

test('comparison samples cover two complete years and the current year across the five shops', () => {
  assert.equal(sample.sample, true);
  assert.equal(sample.products, catalog.products);
  assert.deepEqual(Array.from(sample.shops), raw.shops);
  assert.equal(sample.coverageStart, '2024-01-01');
  assert.equal(sample.coverageEnd, '2026-12-28');
  assert.ok(sample.orders.some(o => o.date === '2024-02-29'));
  assert.equal(new Set(sample.orders.map(o => o.id)).size, sample.orders.length);
  const ids = new Set(products.map(p => p.id));
  for (const order of sample.orders) {
    assert.match(order.id, /^SAMPLE-/);
    assert.ok(order.date >= sample.coverageStart && order.date <= sample.coverageEnd);
    assert.ok(order.lines.length > 0);
    assert.equal(new Set(order.lines.map(l => l.id)).size, order.lines.length);
    assert.ok(order.lines.every(l => ids.has(l.id) && Number.isInteger(l.qty) && l.qty > 0));
    assert.equal(order.version, order.events.length);
    assert.equal(order.version, 3 + 2 * order.lines.length);
    assert.ok(order.events.every((e, i) => e.version === i + 1 && e.at.startsWith(order.date)
      && Number.isFinite(Date.parse(e.at)) && (!i || order.events[i-1].at < e.at)));
  }
  for (const shop of sample.shops) {
    assert.equal(month.filter(o => o.shop === shop).length, 8);
    assert.equal(sample.orders.filter(o => o.shop === shop && o.date.startsWith('2025')).length, 104);
  }
});

test('category and single-product comparisons show distinct, reproducible sample counts', () => {
  const byShop = match => Array.from(sample.shops, shop =>
    month.filter(o => o.shop === shop).flatMap(o => o.lines).filter(match).reduce((n,l) => n + l.qty, 0));
  assert.deepEqual(byShop(l => l.category === 'Syrups'), [122,133,127,188,89]);
  assert.deepEqual(byShop(l => l.id === '376'), [26,31,28,68,12]);
  for (const id of ['348','412','290','1','8']) assert.ok(byShop(l => l.id === id).every(n => n > 0));
  const shortages = month.flatMap(o => o.lines).filter(l => l.stockShort);
  assert.equal(shortages.length, 3);
  assert.ok(shortages.every(l => l.reason === 'Out of stock' && l.delivered === l.picked &&
    l.stockShort === l.qty - l.picked && l.stockShort === l.finalShort));
  const later = generate({products:products.filter(p => p.id === '376')}, '2027-01-08');
  assert.ok(later.orders.every(o => o.lines.length === 1 && o.lines[0].id === '376'));
  for (const o of month) {
    const same = later.orders.find(next => next.id === o.id);
    assert.equal(same.lines[0].qty, o.lines.find(l => l.id === '376').qty);
  }
});

test('a sample shortage replays through the same transitions used by the Lake Otis pilot', () => {
  const order = month.find(o => o.shop === 'Lake Otis' && o.lines.some(l => l.stockShort));
  const apply = vm.runInNewContext(source('bound-script/PilotEvents.gs') + '\npilotApply_');
  const pilot = {products,staff:[order.staff]};
  let replay;
  for (const e of order.events) {
    const payload = e.type === 'create'
      ? {date:order.date, staff:order.staff, items:e.changes.map(c => ({id:c.id,qty:c.to}))}
      : {orderId:order.id,version:replay.version};
    if (e.productId) Object.assign(payload, {productId:e.productId, qty:e.to, reason:e.reason});
    replay = apply(replay,e.type,payload,pilot,e.at,order.id);
  }
  const plain = value => JSON.parse(JSON.stringify(value));
  const expected = plain(order);
  for (const e of expected.events) if (e.type !== 'create') e.actor = 'Test Driver';
  assert.deepEqual(plain(replay),expected);
});

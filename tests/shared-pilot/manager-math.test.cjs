const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const vm = require('node:vm');

// Exercise the same functions the manager report uses, without a transport or DOM.
const source = file => readFileSync(resolve(__dirname, '../..', file), 'utf8');
const {period, score, total, matches, measure} = vm.runInNewContext(
  source('manager/app.js') + '\nmanagerReportTools()', {window:{}}
);

function checkWindow(args, expected) {
  const result = period(...args);
  assert.ok(result, args.join(' '));
  const {from, to, priorFrom, priorTo} = result;
  assert.deepEqual([from, to, priorFrom, priorTo], expected, args.join(' '));
}

test('weeks start Monday and compare equal elapsed days across calendar boundaries', () => {
  checkWindow(['week','2026-01-01','2026-01-01'],
    ['2025-12-29','2026-01-01','2025-12-22','2025-12-25']);
  checkWindow(['week','2026-12-28','2026-12-28'],
    ['2026-12-28','2026-12-28','2026-12-21','2026-12-21']);
  // The spring clock change in Anchorage must not shorten this interval.
  checkWindow(['week','2026-03-08','2026-12-28'],
    ['2026-03-02','2026-03-08','2026-02-23','2026-03-01']);
});

test('a partial month stops at today, while a whole month compares the whole preceding month', () => {
  checkWindow(['month','2026-01-01','2026-01-14'],
    ['2026-01-01','2026-01-14','2025-12-01','2025-12-14']);
  checkWindow(['month','2026-03-15','2026-03-30'],
    ['2026-03-01','2026-03-30','2026-02-01','2026-02-28']);
  checkWindow(['month','2024-02-10','2026-12-28'],
    ['2024-02-01','2024-02-29','2024-01-01','2024-01-31']);
});

test('annual comparisons align calendar dates even around leap day', () => {
  checkWindow(['year','2024-01-01','2024-02-29'],
    ['2024-01-01','2024-02-29','2023-01-01','2023-02-28']);
  checkWindow(['year','2025-01-01','2025-03-01'],
    ['2025-01-01','2025-03-01','2024-01-01','2024-03-01']);
  checkWindow(['year','2024-06-01','2026-12-28'],
    ['2024-01-01','2024-12-31','2023-01-01','2023-12-31']);
});

test('custom windows count both endpoints and reject reversed, incomplete and impossible dates', () => {
  const custom = (from,to) => ['custom','2026-12-28','2026-12-28',from,to];
  checkWindow(custom('2026-01-01','2026-01-01'),
    ['2026-01-01','2026-01-01','2025-12-31','2025-12-31']);
  checkWindow(custom('2024-02-28','2024-03-01'),
    ['2024-02-28','2024-03-01','2024-02-25','2024-02-27']);
  for (const [a,b] of [['2026-11-02','2026-11-01'],['','2026-01-03'],
      ['2026-11-01',''],['2026-02-30','2026-03-05']]) {
    assert.equal(period(...custom(a,b)),null);
  }
});

test('store averages omit missing shops, keep zero quantities and retain the original order of flags', () => {
  const s = score([14,null,0,10,10]);
  assert.equal(s.mean,8.5);
  assert.equal(s.median,10);
  assert.deepEqual([...s.flags],[1,0,-1,0,0]);
  const even = score([10,4,8,6]);
  assert.equal(even.median,7);
  assert.equal(even.mean,7);
});

test('a comparison needs three reporting stores, a 40% gap and a material quantity gap', () => {
  const flags = (values,min) => [...score(values,min).flags];
  assert.deepEqual(flags([0,null,99]),[0,0,0]);
  assert.deepEqual(flags([null,null,null]),[0,0,0]);
  assert.deepEqual(flags([6,10,14]),[-1,0,1]);
  assert.deepEqual(flags([7,10,13]),[0,0,0]);
  assert.deepEqual(flags([1,3,5]),[0,0,0]);
  assert.deepEqual(flags([1,3,5],2),[-1,0,1]);
  assert.deepEqual(flags([0,0,0,2,3]),[0,0,0,0,1]);
});

test('totals count the current quantities once and keep outstanding picks and drops pending', () => {
  const corrected = {original:6,previous:6,qty:4,picked:4,delivered:3,lateQty:0};
  const open = {original:2,qty:2,picked:null,delivered:null,lateQty:0};
  const canceled = {original:5,qty:0,picked:null,delivered:null,lateQty:0};
  assert.equal(total([corrected,open,canceled],'qty'),6);
  assert.equal(total([corrected,open,canceled],'picked'),null);
  assert.equal(total([corrected,open,canceled],'delivered'),null);
  assert.equal(total([corrected,canceled],'picked'),4);
  assert.equal(total([corrected,canceled],'delivered'),3);
  assert.equal(total([{...open,picked:0,delivered:0}],'delivered'),0);
});

test('fully late additions take zero warehouse units and still require an explicit delivery count', () => {
  const late = {qty:3,lateQty:3,picked:null,delivered:null};
  assert.equal(total([late],'qty'),3);
  assert.equal(total([late],'picked'),0);
  assert.equal(total([{...late,picked:0}],'delivered'),null);
  assert.equal(total([{...late,picked:0,delivered:0}],'delivered'),0);
  assert.equal(total([{...late,lateQty:1}],'picked'),null);
  assert.equal(total([{qty:0,picked:2,delivered:null,lateQty:0}],'picked'),2);
});

test('pump labels take precedence over bottle sizes and keep pumpkin syrups in the count', () => {
  const products = JSON.parse(source('pilot/catalog.json')).products;
  const syrup = products.filter(p=>p.category==='Syrups' && p.active);
  assert.equal(syrup.filter(p=>measure(p)==='pump').length,5);
  for(const p of syrup.filter(p=>/pumpkin/i.test(p.name))) assert.equal(measure(p),'bottle');
});

test('vanilla syrup search combines product, category, brand, size and ID tokens', () => {
  const products = JSON.parse(source('pilot/catalog.json')).products;
  const vanilla = products.find(p=>p.id==='376');
  const sugarFree = products.find(p=>p.id==='412');
  const powder = {id:'test',name:'Vanilla powder',category:'Misc Powders',unit:'bag',brand:'',variant:'Vanilla'};
  assert.ok(matches(vanilla,'vanilla syrup'));
  assert.ok(matches(vanilla,'  SYRUP   Vanilla  '));
  assert.ok(matches(vanilla,'376 SHOTT liter'));
  assert.ok(matches(sugarFree,'vanilla glass sf'));
  assert.ok(!matches(vanilla,'vanilla glass sf'));
  assert.ok(!matches(powder,'vanilla syrup'));
  assert.ok(!matches(sugarFree,'376'));
  assert.ok(matches(powder,''));
});

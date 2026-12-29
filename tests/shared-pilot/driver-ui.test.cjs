const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const vm = require('node:vm');

const source = name => readFileSync(resolve(__dirname, '../..', name), 'utf8');
const driver = source('driver/app.js');
const apply = vm.runInNewContext(source('bound-script/PilotEvents.gs') + '\npilotApply_');
const catalog = {
  staff: ['Test Barista'],
  products: [{id: '7', name: 'Ice', category: 'Dairy', unit: 'bag', brand: '', variant: '', pack: ''}]
};
const date = '2026-12-28';
const stamp = date + 'T19:00:00Z';
const tick = () => new Promise(resolve => setImmediate(resolve));

// Exercise the driver's delegated input and click events with the pilot's actual
// state transitions. No browser layout, polling timer or Google service needed.
async function fixture({queue=false}={}) {
  let order = apply(null, 'create', {
    date, staff: catalog.staff[0], items: [{id: '7', qty: 6}]
  }, catalog, stamp, 'TEST-ORDER');
  const events = {}, calls = [];
  const row = {dataset: {line: '7'}, querySelector: () => field, scrollIntoView() {}};
  const field = {focus() {}, select() {}, scrollIntoView() {}};
  const app = {
    innerHTML: '',
    addEventListener(type, handler) { events[type] = handler; },
    querySelectorAll: () => [],
    querySelector: () => null
  };
  let counter = 0;
  const portal = {
    el: app, day: () => date, time: () => '10:00 AM',
    esc: text => String(text ?? ''), id: () => 'test-driver-' + ++counter, toast() {},
    orderLabel: id => id.replace(/^TEST-/, ''),
    read: async () => ({orders: [order]}),
    send: async (action, payload) => {
      calls.push({action, ...payload});
      order = apply(order, action, payload, catalog, stamp);
      return order;
    }
  };
  const ctx = vm.createContext({
    Portal: portal,
    document: {
      activeElement: null, addEventListener() {}, querySelector: () => null,
      getElementById: id => id === 'd-product-7' ? row : null
    },
    navigator: {onLine: true}, scrollY: 0, scrollTo() {}, scrollBy() {},
    addEventListener() {}, setInterval() {}, requestAnimationFrame(fn) { fn(); }
  });
  ctx.window = ctx;
  vm.runInContext(driver, ctx);
  await tick();

  const button = action => app.innerHTML.match(new RegExp('<button[^>]*data-action="' + action + '"[^>]*>'))?.[0];
  const enabled = action => !!button(action) && !/\bdisabled\b/.test(button(action));
  const target = data => ({
    dataset: data,
    closest(selector) {
      if (selector === '[data-action]') return this;
      if (selector === '[data-order]') return {dataset:{order:order.id}};
      if (selector === '[data-line]') return row;
      return null;
    }
  });
  async function click(action) {
    assert.ok(enabled(action), 'Expected an enabled ' + action + ' button');
    await events.click({target: target({action, jump:'d-product-7'})});
    await tick();
  }
  function input(name, value) {
    assert.ok(app.innerHTML.includes('data-field="' + name + '"'), 'Missing field ' + name);
    events.input({target: {...target({field: name}), value: String(value)}});
  }
  function correct(qty) {
    order = apply(order, 'correct', {
      orderId: order.id, version: order.version, staff: catalog.staff[0],
      items: [{id: '7', qty}], lateConfirmed: !!order.departedAt
    }, catalog, stamp);
  }
  if (!queue) await click('order');
  return {app, portal, calls, click, input, correct, enabled, order: () => order,
    line: () => order.lines[0], tap: action => events.click({target: target({action})})};
}

test('one open order stays in the queue and each subsequent stage leads with the store', async () => {
  const f = await fixture({queue:true});
  assert.match(f.app.innerHTML,/data-action="open" aria-pressed="true"/);
  assert.match(f.app.innerHTML,/<h2 class="d-store">Lake Otis<\/h2>/);
  assert.match(f.app.innerHTML,/aria-label="Pick list for Lake Otis,/);
  assert.doesNotMatch(f.app.innerHTML,/data-line=|class="d-id">TEST-/);
  await f.click('order');
  for (const [action, stage] of [[null,'Pick list'],['full','Pick list'],['review','Review load'],
    ['depart','Record delivery'],['drop','Record delivery'],['review','Review delivery'],['finish','Delivery summary']]) {
    if (action) await f.click(action);
    assert.match(f.app.innerHTML,/<h1 class="d-store" tabindex="-1">Lake Otis<\/h1>/);
    assert.ok(f.app.innerHTML.includes('<strong>'+stage+'</strong>'));
    assert.doesNotMatch(f.app.innerHTML,/>TEST-ORDER|d="undefined"/);
  }
  assert.equal(f.calls[0].orderId,'TEST-ORDER');
});

test('dispatch includes all open stores in time order and leaves completed orders in their own tab', async () => {
  const f = await fixture({queue:true});
  const orders = ['Muldoon','Huffman','Boniface','Camelot','Lake Otis'].map((shop,i)=>({
    ...f.order(),id:String(i),shop,createdAt:date+'T1'+i+':00:00Z'
  }));
  orders[1].completedAt=stamp;
  f.portal.read = async()=>({orders:orders.slice().reverse()});
  await f.click('refresh');
  const shown = () => [...f.app.innerHTML.matchAll(/<h2 class="d-store">([^<]+)<\/h2>/g)].map(m=>m[1]);
  assert.deepEqual(shown(),['Muldoon','Boniface','Camelot','Lake Otis']);
  await f.click('done');
  assert.deepEqual(shown(),['Huffman']);
  await f.click('open');
  f.portal.read=async()=>({orders:[]});
  await f.click('refresh');
  assert.match(f.app.innerHTML,/No open orders/);
  assert.doesNotMatch(f.app.innerHTML,/Lake Otis|practice|sample|pilot|<h2 class="d-store"/i);
  f.portal.read=async()=>({orders:[orders[0]]});
  await f.click('refresh');
  assert.deepEqual(shown(),['Muldoon']);
  assert.equal(f.enabled('order'),true);
});

test('a partial pick requires a valid total and a reason, then records the exact shortage', async () => {
  const f = await fixture();
  await f.click('partial');
  f.input('reason', 'Out of stock');
  for (const amount of ['', '-1', '2.5', '7']) {
    f.input('qty', amount);
    if (f.enabled('save')) await f.click('save');
    assert.equal(f.calls.length, 0);
    assert.equal(f.enabled('review'), false);
  }
  f.input('qty', 4);
  f.input('reason', '');
  if (f.enabled('save')) await f.click('save');
  assert.equal(f.calls.length, 0);
  f.input('reason', 'Out of stock');
  await f.click('save');
  assert.equal(f.calls.length, 1);
  assert.equal(f.line().picked, 4);
  assert.equal(f.line().stockShort, 2);
  assert.equal(f.enabled('review'), true);
});

test('unavailable is an explicit zero at pick and still needs a delivery count', async () => {
  const f = await fixture();
  await f.click('unavailable');
  assert.equal(f.calls.length, 0);
  f.input('reason', 'Could not locate');
  await f.click('save');
  assert.equal(f.line().picked, 0);
  assert.equal(f.line().reason, 'Could not locate');
  assert.equal(f.line().stockShort, 0);
  await f.click('review');
  assert.equal(f.order().departedAt, null);
  await f.click('depart');
  assert.equal(f.enabled('review'), false);
  await f.click('drop');
  assert.equal(f.line().delivered, 0);
  assert.equal(f.enabled('review'), true);
  await f.click('review');
  assert.equal(f.enabled('revise'), false);
  await f.click('finish');
  assert.match(f.app.innerHTML,/None delivered/);
});

test('an increase describes only what to add and review opens the saved count directly', async () => {
  const f = await fixture();
  await f.click('full');
  f.correct(8);
  await f.click('refresh');
  await f.click('ack');
  assert.match(f.app.innerHTML,/Add 2/);
  await f.click('full');
  assert.equal(f.line().picked,8);
  await f.click('review');
  await f.click('revise');
  assert.match(f.app.innerHTML,/data-field="qty"[^>]+value="8"/);
  assert.equal(f.enabled('depart'),false);
  await f.click('cancel');
  assert.equal(f.enabled('review'),true);
});

test('canceling an edit or backing out of review never changes a saved pick', async () => {
  const f = await fixture();
  await f.click('full');
  await f.click('partial');
  f.input('qty', 1);
  f.input('reason', 'Out of stock');
  assert.equal(f.enabled('review'), false);
  await f.click('cancel');
  await f.click('review');
  await f.click('back');
  assert.equal(f.line().picked, 6);
  assert.equal(f.line().reason, '');
  assert.equal(f.calls.length, 1);
  assert.equal(f.enabled('depart'), false);
  assert.equal(f.enabled('review'), true);
});

test('a shop edit preserves the open pick but requires review before overwriting', async () => {
  const f = await fixture();
  await f.click('partial');
  f.input('qty', 3);
  f.input('reason', 'Unknown');
  f.correct(4);
  await f.click('refresh');
  assert.equal(f.enabled('save'), false);
  await f.click('accept');
  await f.click('save');
  assert.equal(f.calls[0].version, 2);
  assert.equal(f.line().picked, 3);
  assert.equal(f.line().reason, 'Unknown');
  assert.equal(f.enabled('review'), false);
  await f.click('ack');
  assert.equal(f.order().ackRevision, 2);
  assert.equal(f.enabled('review'), true);
});

test('an intervening correction cancels confirmation and requires returning excess stock', async () => {
  const f = await fixture();
  await f.click('full');
  await f.click('review');
  assert.equal(f.enabled('depart'), true);
  f.correct(8);
  f.correct(0);
  await f.click('refresh');
  assert.equal(f.enabled('depart'), false);
  assert.match(f.app.innerHTML, /id="d-updates"/);
  await f.click('ack');
  assert.equal(f.order().ackRevision, 3);
  assert.equal(f.line().picked, 6);
  assert.equal(f.enabled('review'), false);
  await f.click('return');
  assert.equal(f.line().picked, 0);
  assert.equal(f.enabled('review'), true);
  await f.click('review');
  assert.match(f.app.innerHTML,/Confirm empty load/);
  await f.click('depart');
  await f.click('review');
  assert.match(f.app.innerHTML,/Close order/);
  await f.click('finish');
  assert.match(f.app.innerHTML,/Nothing was delivered/);
});

test('delivery uses the loaded count even after a late addition and locks after confirmation', async () => {
  const f = await fixture();
  await f.click('full');
  await f.click('review');
  await f.click('depart');
  f.correct(9);
  await f.click('refresh');
  await f.click('ack');
  assert.equal(f.line().lateQty, 3);
  await f.click('different');
  f.input('qty', 7);
  f.input('reason', 'Damaged');
  if (f.enabled('save')) await f.click('save');
  assert.equal(f.line().delivered, null);
  f.input('qty', 5);
  f.input('reason', '   ');
  if (f.enabled('save')) await f.click('save');
  assert.equal(f.calls.filter(c => c.action === 'deliver').length, 0);
  f.input('reason', 'Damaged');
  await f.click('save');
  assert.equal(f.line().deliveryGap, 1);
  assert.equal(f.line().finalShort, 4);
  assert.equal(f.line().stockShort, 0);
  await f.click('review');
  assert.equal(f.order().completedAt, null);
  await f.click('finish');
  assert.ok(f.order().completedAt);
  for (const action of ['drop', 'different', 'full', 'review', 'finish']) assert.equal(f.enabled(action), false);
});

test('an in-flight save ignores repeated taps and a delayed old read cannot undo the pick', async () => {
  const f = await fixture();
  const previous = f.order();
  const send = f.portal.send;
  const sent = [], release = {};
  f.portal.read = () => new Promise(resolve => { release.read = () => resolve({orders: [previous]}); });
  f.portal.send = (...args) => new Promise(resolve => {
    sent.push(args);
    release.send = () => resolve(send(...args));
  });
  const reading = f.tap('refresh');
  const first = f.tap('full');
  const second = f.tap('full');
  await tick();
  assert.equal(sent.length, 1);
  release.send();
  await Promise.all([first, second]);
  release.read();
  await reading;
  await tick();
  assert.equal(f.calls.length, 1);
  assert.equal(f.line().picked, 6);
  assert.equal(f.enabled('review'), true);
});

test('an unconfirmed save pauses writes until refresh and reuses the same request on retry', async () => {
  const f = await fixture();
  const {send, read} = f.portal;
  let attempted;
  f.portal.send = async (action, payload) => {
    attempted = {action, ...payload};
    throw Error('No response');
  };
  f.portal.read = async () => { throw Error('Still disconnected'); };
  await f.click('full');
  assert.ok(attempted);
  assert.equal(f.enabled('full'), false);
  assert.equal(f.enabled('review'), false);
  f.portal.read = read;
  f.portal.send = send;
  await f.click('refresh');
  await f.click('full');
  assert.deepEqual(f.calls, [attempted]);
});

// Run from the repository root: node --test tests/apps-script/*.test.cjs
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {offline, scripts, workbook} = require('./offline.cjs');

function order() {
  return {
    store: 'Lake Otis',
    placed_by: 'Fictional tester',
    timestamp: '2026-01-15T19:00:00-09:00',
    requested_date: '2026-01-17',
    items: [
      {sku:'DEMO-C', item_no:'102', name:'Sample Cups', unit:'case', category:'Supplies', qty:5},
      {sku:'DEMO-B', item_no:'101', name:'Sample Beans', unit:'bag', category:'Coffee', qty:2},
    ],
  };
}

function success(result) {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result;
}

function forbidden(result) {
  assert.equal(result.ok, false);
  assert.equal(result.error_code, 'FORBIDDEN');
}

test('Apps Script globals are declared once across the deployable files', () => {
  const defined = new Map();
  // Global functions may otherwise silently override one another when files are combined.
  for (const {name,code} of scripts) {
    for (const [,id] of code.matchAll(/^(?:const|let|var|function|class)\s+([\w$]+)/gm)) {
      assert.ok(!defined.has(id), id + ' defined in both ' + defined.get(id) + ' and ' + name);
      defined.set(id, name);
    }
  }
  for (const id of ['doGet','doPost','buildOrderHeaders_']) assert.ok(defined.has(id), 'Missing ' + id);
});

test('health and catalog read the marked test workbook and filter inactive rows', () => {
  const app = offline();
  const health = success(app.get('health'));
  assert.equal(health.action, 'health');
  assert.ok(health.counts.products >= 2);
  const {categories} = success(app.get('categories'));
  assert.deepEqual(categories.map(c => c.category), ['Coffee','Supplies']);
  const {products} = success(app.get('products'));
  assert.deepEqual(products.map(p => p.sku), ['DEMO-B','DEMO-C']);
  assert.equal(products[0].unit, 'bag');
  assert.equal(products[0].pack_size, '5 lb');
});

test('a saved order round trips through the original 311 columns without sending mail', () => {
  const app = offline();
  const receipt = success(app.post('submitOrder', order()));
  assert.ok(receipt.order_id);
  assert.equal(receipt.email_status, 'disabled');
  assert.deepEqual(app.sent, []);
  const [header,row] = app.sheets.Orders.rows;
  assert.equal(header.length, 311);
  assert.equal(row.length, 311);
  assert.deepEqual(header.slice(0,11), [
    'order_id', 'timestamp', 'store', 'placed_by', 'phone', 'email', 'notes',
    'items_json', 'items_summary', 'status', 'email_sent_at',
  ]);
  assert.deepEqual(header.slice(308), ['Product 100','Qty 100','Product 100 Status']);
  assert.equal(row[10], '');
  assert.deepEqual(row.slice(11,17), ['Sample Cups',5,'','Sample Beans',2,'']);
  const {orders,items} = success(app.get('listOrders'));
  assert.equal(orders.length, 1);
  assert.equal(orders[0].order_id, receipt.order_id);
  assert.equal(orders[0].store.toLowerCase(), 'lake otis');
  assert.equal(orders[0].created_at, order().timestamp);
  assert.equal(orders[0].requested_date, order().requested_date);
  assert.equal(orders[0].total_qty, 7);
  assert.equal(items.length, 2);
  assert.ok(items.every(i => i.order_id === receipt.order_id));
  assert.deepEqual(Object.fromEntries(items.map(i => [i.sku,i.qty])), {'DEMO-C':5, 'DEMO-B':2});
});

test('retrying a client ID confirms the original order but a changed payload conflicts', () => {
  const app = offline();
  const payload = {...order(), client_order_id:'f1c7e4b8-d62e-479e-818e-2a673625103d'};
  const submit = () => app.post('submitOrder', payload);
  const receipt = success(submit());
  const replay = success(submit());
  assert.equal(receipt.order_id, payload.client_order_id);
  assert.equal(replay.order_id, receipt.order_id);
  assert.equal(replay.duplicate, true);
  payload.items[0].qty++;
  assert.equal(submit().error_code, 'ORDER_ID_CONFLICT');
  assert.equal(app.sheets.Orders.getLastRow(), 2);
  assert.equal(app.sheets.Orders.rows[1][12], 5);
  assert.deepEqual(app.sent, []);
});

test('the last product slot survives a read and a 101st line is rejected before saving', () => {
  const app = offline();
  const payload = order();
  payload.items = Array.from({length:100}, (_, i) => ({name:'Fixture ' + i, qty:i + 1}));
  payload.items.forEach((item,i) => {
    app.sheets.Products.appendRow([String(i + 500), 'TEST-' + i, item.name, 'Supplies', 'each', '', '', i, true]);
  });
  success(app.post('submitOrder', payload));
  const {items} = success(app.get('listOrders'));
  assert.equal(items.length, 100);
  assert.equal(items.find(i => i.product_index === 100).qty, 100);
  payload.items.push({name:'One too many', qty:1});
  assert.equal(app.post('submitOrder', payload).error_code, 'INVALID_ITEM_COUNT');
  assert.equal(app.sheets.Orders.getLastRow(), 2);
});

test('a driver can persist pick and order status, with requested amounts intact', () => {
  const book = workbook();
  const barista = offline({book, email:'barista@example.test'});
  const driver = offline({book, email:'driver@example.test'});
  const manager = offline({book, email:'manager@example.test'});
  const {order_id} = success(barista.post('submitOrder', order()));
  const item = success(driver.get('listOrders')).items.find(i => i.name === 'Sample Cups');
  const change = {order_id, product_index:item.product_index, product_name:item.name};
  for (const status of ['Invalid', 'Partially Collected 4 of 6', 'Partially Collected 6 of 5']) {
    assert.equal(driver.post('updateOrderItemStatus', {...change, status}).ok, false);
  }
  success(driver.post('updateOrderItemStatus', {...change, status:'Partially Collected 2 of 5'}));
  success(driver.post('updateOrderStatus', {order_id, status:'In Progress'}));
  const {orders,items} = success(manager.get('listOrders'));
  assert.equal(orders[0].status, 'In Progress');
  const cups = items.find(i => i.name === 'Sample Cups');
  assert.equal(cups.qty, 5);
  assert.equal(cups.status, 'Partially Collected 2 of 5');
  assert.equal(items.find(i => i.name === 'Sample Beans').status, '');
  assert.deepEqual(barista.sent, []);
});

test('the owner can generate a single IIF sales order in memory', () => {
  const app = offline();
  const {order_id} = success(app.post('submitOrder', order()));
  const result = success(app.get('exportOrderIif', {order_id}));
  assert.deepEqual(result.missing_items, []);
  const lines = result.iif_text.trim().split(/\r?\n/);
  const transactions = lines.filter(s => s.startsWith('TRNS\tSALESORD\t'));
  assert.equal(transactions.length, 1);
  // The example lands on January 16 UTC but still belongs to January 15 in Anchorage.
  assert.equal(transactions[0].split('\t')[2], '01/15/2026');
  assert.equal(lines.at(-1), 'ENDTRNS');
  const splits = lines.filter(s => s.startsWith('SPL\t')).map(s => s.split('\t'));
  assert.deepEqual(splits.map(s => [s[5],s[6]]), [['5','Test:Cups'],['2','Test:Beans']]);
  assert.deepEqual(app.sent, []);
});

test('invalid order details and quantities never append an order', () => {
  const app = offline();
  const bad = order();
  bad.items[1].qty = 0;
  for (const payload of [bad, {...order(), items:[]}, {...order(), placed_by:''}, {...order(), store:'Other shop'}]) {
    assert.equal(app.post('submitOrder', payload).ok, false);
  }
  assert.equal(app.sheets.Orders.getLastRow(), 1);
  assert.deepEqual(app.sent, []);
});

test('a changed Orders header blocks a write instead of shifting saved columns', () => {
  const app = offline();
  app.sheets.Orders.rows[0][11] = 'Wrong column';
  assert.equal(app.post('submitOrder', order()).ok, false);
  assert.equal(app.sheets.Orders.getLastRow(), 1);
  assert.deepEqual(app.sent, []);
});

test('configuration and the exact workbook marker are required for reads and writes', () => {
  for (const failure of ['not configured', 'missing sheet', 'wrong marker']) {
    const app = offline({configured:failure !== 'not configured'});
    if (failure === 'missing sheet') delete app.sheets['Test Setup'];
    if (failure === 'wrong marker') app.sheets['Test Setup'].getRange('A1').setValue('UNVERIFIED');
    const before = JSON.stringify(app.sheets);
    assert.equal(app.get('products').ok, false);
    assert.equal(app.post('submitOrder', order()).ok, false);
    assert.equal(JSON.stringify(app.sheets), before, failure);
    assert.deepEqual(app.sent, []);
  }
});

test('unlisted or anonymous users cannot read or modify orders', () => {
  for (const email of ['', 'unlisted@example.test']) {
    const app = offline({email});
    const before = JSON.stringify(app.sheets);
    forbidden(app.get('listOrders'));
    forbidden(app.post('submitOrder', order()));
    assert.equal(JSON.stringify(app.sheets), before);
    assert.deepEqual(app.sent, []);
  }
});

test('each non-owner role is confined to its permitted actions', () => {
  const barista = offline({email:'barista@example.test'});
  const driver = offline({email:'driver@example.test'});
  const manager = offline({email:'manager@example.test'});
  for (const action of ['categories','products']) {
    success(barista.get(action));
    success(manager.get(action));
    forbidden(driver.get(action));
  }
  success(manager.get('health'));
  forbidden(barista.get('listOrders'));
  forbidden(barista.post('updateOrderItemStatus', {}));
  forbidden(manager.post('updateOrderStatus', {}));
  forbidden(manager.post('submitOrder', order()));
  forbidden(driver.post('submitOrder', order()));
  for (const app of [barista,driver,manager]) {
    forbidden(app.get('exportOrderIif', {order_id:'fictional'}));
    assert.equal(app.sheets.Orders.getLastRow(), 1);
    assert.deepEqual(app.sent, []);
  }
});

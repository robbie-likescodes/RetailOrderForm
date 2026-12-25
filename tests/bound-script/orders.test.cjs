// All orders, accounts, Google services and locks live in memory.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readdirSync, readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const {workbook} = require('../apps-script/offline.cjs');

const root = join(__dirname, '../../bound-script');
const owner = 'owner@example.test';
const user = email => ({getEmail: () => email});
const order = {store:'Lake Otis', placed_by:'Sample', timestamp:'2026-04-01T15:30:00Z',
  items:[{name:'White Peach',qty:6}]};

function portal({active = owner, configured = true, wrongBook = false} = {}) {
  const book = workbook();
  const calls = [];
  const logs = [];
  let serial = 0;
  let locked = false;
  book.getOwner = () => user(owner);
  book.getEditors = () => [user(owner),user('other@example.test')];
  book.getViewers = () => [user('reader@example.test')];
  const context = vm.createContext({
    console: {log: s => logs.push(s)},
    Session: {
      getActiveUser() {
        if (active === null) throw new Error('Account information unavailable');
        return user(active);
      },
      getEffectiveUser: () => user(owner),
      getScriptTimeZone: () => 'America/Anchorage',
    },
    Utilities: {getUuid: () => 'order-' + ++serial, formatDate: () => '04/01/2026'},
    ContentService: {
      MimeType: {JSON:'json'},
      createTextOutput: body => ({setMimeType() {return this;}, body}),
    },
    LockService: {getScriptLock: () => ({
      tryLock() { assert.equal(locked,false); locked = true; return true; },
      releaseLock() { assert.equal(locked,true); locked = false; },
    })},
    SpreadsheetApp: {
      getActiveSpreadsheet() { calls.push('active'); return book; },
      openById(id) {
        calls.push(id);
        assert.equal(id, 'test-id');
        if (wrongBook) return {getId: () => 'other-book'};
        return book;
      },
      flush() { assert.equal(locked,true); },
    },
  });
  const names = new Set();
  for (const file of readdirSync(root).filter(f => f.endsWith('.gs')).sort().reverse()) {
    let source = readFileSync(join(root,file),'utf8');
    if (configured) source = source.replaceAll('__RETAIL_OWNER_EMAIL__',owner)
      .replaceAll('__RETAIL_SPREADSHEET_ID__',book.getId());
    for (const [,name] of source.matchAll(/^function (\w+)\(/gm)) {
      assert.ok(!names.has(name), 'Duplicate global ' + name);
      names.add(name);
    }
    vm.runInContext(source, context, {filename:file});
  }
  book.insertSheet('Orders').appendRow(context.buildOrderHeaders_(100));
  const post = (action, data, type = 'application/json') => {
    const result = context.doPost({parameter:{action}, postData:{type,contents:JSON.stringify(data)}});
    assert.equal(locked,false);
    return JSON.parse(result.body);
  };
  const get = (action, params = {}) => JSON.parse(context.doGet({parameter:{action,...params}}).body);
  return {book, post, get, calls, logs, context};
}

test('public, wrong, unavailable and unconfigured identities cannot access any handler', () => {
  for (const options of [{active:''},{active:null},{active:'other@example.test'},{configured:false}]) {
    const {get, post, book, calls, logs, context} = portal(options);
    const spoof = {email:owner, role:'manager', store:'Lake Otis', token:'pretend'};
    for (const action of ['health','products','categories','order_history','listOrders','exportOrderIif','unknown']) {
      const result = get(action,spoof);
      assert.equal(result.error_code,'FORBIDDEN');
      assert.doesNotMatch(JSON.stringify(result), /example.test|test-id|Lake Otis|Account information/);
    }
    for (const action of ['submitOrder','updateOrderStatus','updateOrderItemStatus']) {
      assert.equal(post(action,{...order,...spoof}).error_code,'FORBIDDEN');
    }
    assert.throws(context.checkRetailSecurity,/Access denied/);
    assert.throws(context.addOrderChangesPlan,/Access denied/);
    assert.deepEqual(calls,[]);
    assert.deepEqual(logs,[]);
    assert.equal(book.sheets.Orders.getLastRow(),1);
  }
});

test('owner reads the catalog and saves a private order and partial pick without mail', () => {
  const {book, post, get, context} = portal({active:' Owner@Example.test '});
  const health = get('health');
  assert.equal(health.ok,true);
  assert.equal(health.sheet_id,undefined);
  assert.equal(get('categories').categories.length,2);
  assert.equal(get('products').products.length,2);
  const result = post('submitOrder',order,'application/json; charset=UTF-8');
  assert.equal(result.ok, true);
  assert.equal(result.email_status,'disabled');
  const [headers,row] = book.sheets.Orders.rows;
  assert.equal(row.length,311);
  const cell = column => row[headers.indexOf(column)];
  assert.equal(cell('order_id'),result.order_id);
  assert.notEqual(cell('timestamp'),order.timestamp);
  assert.ok(Number.isFinite(Date.parse(cell('timestamp'))));
  assert.equal(cell('email_sent_at'),'');
  const partial = 'Partially Collected 3 of 6';
  assert.equal(post('updateOrderItemStatus',{order_id:result.order_id, product_index:1,status:partial}).ok,true);
  assert.equal(cell('Product 1 Status'),partial);
  assert.equal(JSON.parse(cell('items_json'))[0].qty,6);
  assert.equal(post('updateOrderStatus',{order_id:result.order_id,status:'In Progress'}).ok,true);
  assert.equal(cell('status'),'In Progress');
  assert.match(context.testSendOrderEmail(), /disabled/);
  assert.equal(cell('email_sent_at'),'');
});

test('simple form and text posts are rejected before a spreadsheet is opened', () => {
  const {post,calls} = portal();
  for (const type of ['','text/plain;charset=utf-8','application/x-www-form-urlencoded',
                      'multipart/form-data','text/plain; application/json','application/jsonp']) {
    assert.equal(post('submitOrder',order,type).error_code,'FORBIDDEN');
  }
  assert.deepEqual(calls,[]);
});

test('history and IIF export exclude other stores, ambiguous orders and unrelated items', () => {
  const {book,post,get} = portal();
  const {order_id} = post('submitOrder',order);
  const sheet = book.sheets.Orders;
  const row = sheet.rows[1];
  row[5] = 'private@example.test';
  const other = [...row];
  other[0] = 'other-id';
  other[2] = 'other shop';
  other[11] = 'private product';
  sheet.appendRow(other);
  const lines = book.insertSheet('OrderItems');
  lines.appendRow(['order_id','item_name','store','qty']);
  lines.appendRow(['other-id','private line','other shop',2]);
  lines.appendRow([order_id,'private mismatch','other shop',2]);
  for (const action of ['listOrders','order_history']) {
    const result = get(action);
    assert.deepEqual(result.orders.map(o => o.order_id),[order_id]);
    assert.deepEqual(result.items.map(i => i.name),['White Peach']);
    assert.doesNotMatch(JSON.stringify([result.orders,result.items]),/private|other shop/);
  }
  assert.equal(get('exportOrderIif',{order_id:'other-id'}).ok,false);
  assert.match(get('exportOrderIif',{order_id}).iif_text,/White Peach/);
  sheet.appendRow([order_id,'','other shop']);
  assert.deepEqual(get('listOrders').orders,[]);
  assert.deepEqual(get('listOrders').items,[]);
  assert.equal(get('exportOrderIif',{order_id}).ok,false);
});

test('wrong workbook and underlying errors never expose identifiers or raw errors', () => {
  const app = portal({wrongBook:true});
  const failed = app.get('health');
  assert.equal(failed.error_code,'READ_FAILED');
  assert.doesNotMatch(JSON.stringify(failed),/other-book|test-id|Spreadsheet unavailable/);
  assert.equal(app.post('submitOrder',order).ok,false);
  assert.equal(app.book.sheets.Orders.getLastRow(),1);
  assert.doesNotMatch(JSON.stringify(app.get('query-with-private-text')),/private-text/);
});

test('the editor check reports counts and header readiness without names, writes or web routing', () => {
  const {get,post,book,context,logs} = portal();
  for (const action of ['addOrderChangesPlan','checkRetailSecurity','testSendOrderEmail']) {
    for (const result of [get(action),post(action,order)]) {
      assert.equal(result.error_code,'UNKNOWN_ACTION');
    }
  }
  const before = JSON.stringify(book.sheets);
  context.checkRetailSecurity();
  assert.equal(JSON.stringify(book.sheets),before);
  assert.match(logs[0], /Other listed editors: 1.*viewers and commenters: 1.*headers match/);
  assert.doesNotMatch(logs[0], /example.test|test-id/);
  book.sheets.Orders.rows[0][0] = 'moved';
  context.checkRetailSecurity();
  assert.match(logs[1], /Writes blocked/);
  book.getOwner = () => user('other@example.test');
  assert.throws(context.checkRetailSecurity,/owner/);
});

test('manifest is owner-only as caller, with no mail, Drive or external service permission', () => {
  const manifest = JSON.parse(readFileSync(join(root,'appsscript.json'),'utf8'));
  assert.deepEqual(manifest.webapp,{executeAs:'USER_ACCESSING',access:'MYSELF'});
  assert.deepEqual(manifest.oauthScopes,[
    'https://www.googleapis.com/auth/spreadsheets',
    'https://www.googleapis.com/auth/userinfo.email'
  ]);
  for (const file of readdirSync(root).filter(f => f.endsWith('.gs'))) {
    assert.doesNotMatch(readFileSync(join(root,file),'utf8'),
      /GmailApp|MailApp|UrlFetchApp|DriveApp|Access-Control-Allow-Origin|\.getEffectiveUser\(/);
  }
});

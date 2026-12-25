// Exercise write validation with an isolated spreadsheet. orders.test.cjs
// covers the actual access checks. Here we control their result and ordering.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const {workbook} = require('../apps-script/offline.cjs');

function fixture({owner = true, valid = true, busy = false, failFlush = false} = {}) {
  const book = workbook();
  const calls = [];
  const config = {spreadsheetId: book.getId(), store:'Lake Otis', sheets:{orders:'Orders'}};
  const script = vm.createContext({
    CONFIG:config,
    isOwner_: () => { calls.push('owner'); return owner; },
    validWriteRequest_: () => { calls.push('request'); return valid; },
    denied_: () => ({ok:false, error_code:'FORBIDDEN'}),
    getAction_: e => e.parameter.action,
    parseJson_: e => { calls.push('parse'); return JSON.parse(e.postData.contents); },
    jsonResponse: data => data,
    buildError_: (error,error_code,details) => ({ok:false,error,error_code,details}),
    buildSuccess_: data => ({ok:true,...data}),
    Utilities: {getUuid: () => 'mock-id'},
    LockService: {getScriptLock: () => ({
      tryLock() { calls.push('lock'); return !busy; },
      releaseLock() { calls.push('release'); },
    })},
    SpreadsheetApp: {
      openById: id => { calls.push('open'); return book; },
      flush() {
        calls.push('flush');
        if (failFlush) throw new Error('Private workbook details');
      },
    },
  });
  for (const name of ['Orders.gs','Sheets.gs','Delivery.gs']) {
    const file = join(__dirname, '../../bound-script', name);
    vm.runInContext(readFileSync(file,'utf8'), script, {filename:name});
  }
  const sheet = book.insertSheet('Orders');
  sheet.appendRow(script.buildOrderHeaders_(100));
  const post = (data, action = 'submitOrder') =>
    script.doPost({parameter:{action},postData:{contents:JSON.stringify(data)}});
  return {post, book, sheet, config, calls};
}

const order = {
  placed_by:'Sample staff', store:'Lake Otis', timestamp:'2026-03-01T07:00:00-09:00',
  items:[{name:'Sample Beans',qty:6}],
};

test('permission checks happen before parsing, locking and workbook access', () => {
  for (const flags of [{owner:false},{valid:false}]) {
    const app = fixture(flags);
    assert.equal(app.post(order).error_code, 'FORBIDDEN');
    assert.deepEqual(app.calls, flags.owner === false ? ['owner'] : ['owner','request']);
  }
});

test('malformed, oversized and formula-like inputs fail without a write or reflected payload', () => {
  const {post, sheet} = fixture();
  for (const input of [
    null, [], {...order,store:'Elsewhere'}, {...order,placed_by:['Sample']},
    {...order,placed_by:' =Private'}, {...order,notes:'\n\t+Private'},
    {...order,notes:'@Private'}, {...order,notes:'a'.repeat(2001)},
    {...order,notes:'a'.repeat(70000)}, {...order,timestamp:'2026-02-31T01:00:00Z'},
    {...order,items:[]}, {...order,items:Array(101).fill(order.items[0])},
    {...order,items:[{name:'-Private',qty:2}]}, {...order,items:[{name:['Private'],qty:2}]},
    ...[0,1.5,10000,'2',true,[2]].map(qty => ({...order,items:[{name:'Private',qty}]})),
  ]) {
    const result = post(input);
    assert.equal(result.ok, false);
    assert.doesNotMatch(JSON.stringify(result), /Private|Sample staff/);
  }
  assert.equal(sheet.getLastRow(), 1);
});

test('a write requires a configured matching workbook and exact header without auto-repair', () => {
  for (const mutate of [
    x => { x.config.spreadsheetId = ''; },
    x => { x.config.spreadsheetId = '__FIXTURE_ID__'; },
    x => { x.config.spreadsheetId = 'other-id'; },
    x => { delete x.book.sheets.Orders; },
    x => { x.sheet.rows[0].splice(10,1); },
    x => { x.sheet.rows[0][12] = 'Private header'; },
  ]) {
    const app = fixture();
    mutate(app);
    const before = JSON.stringify(app.book.sheets);
    const result = app.post(order);
    assert.equal(result.ok,false);
    assert.doesNotMatch(JSON.stringify(result), /Private header/);
    assert.equal(JSON.stringify(app.book.sheets), before);
  }
});

test('writes serialize, retain only required fields, and release even when flush fails', () => {
  const busy = fixture({busy:true});
  assert.equal(busy.post(order).error_code,'BUSY');
  assert.deepEqual(busy.calls.slice(-1),['lock']);
  assert.equal(busy.sheet.getLastRow(),1);
  const app = fixture({failFlush:true});
  const result = app.post({...order, phone:'private', email:'private', status:'Complete'});
  assert.equal(result.ok,false);
  assert.doesNotMatch(JSON.stringify(result), /Private workbook/);
  assert.deepEqual(app.calls.slice(-4),['lock','open','flush','release']);
  assert.equal(app.sheet.getLastRow(),2);
  assert.doesNotMatch(JSON.stringify(app.sheet.rows[1]), /private|Complete/);
});

test('edits require a unique matching order, product, shop and valid counts', () => {
  const {post, sheet} = fixture();
  const {order_id} = post({...order,items:[...order.items,...order.items]});
  assert.ok(order_id);
  const change = {order_id, product_name:'Sample Beans', status:'Pulled'};
  const update = input => post({...change,...input},'updateOrderItemStatus');
  for (const invalid of [
    {}, {product_index:true}, {product_index:3}, {product_index:1, product_name:'Wrong item'},
    {product_index:1,status:'Partially Collected 7 of 6'},
    {product_index:1,status:'Partially Collected 3 of 5'},
  ]) assert.equal(update(invalid).ok,false);
  const status = () => post({order_id,status:'Complete'},'updateOrderStatus');
  const row = sheet.rows[1];
  assert.equal(row[13],'');
  assert.equal(row[16],'');
  row[2] = 'Elsewhere';
  assert.equal(status().ok,false);
  assert.equal(update({product_index:1}).ok,false);
  row[2] = 'Lake Otis';
  sheet.appendRow([' ' + order_id + ' ', ...row.slice(1)]);
  assert.equal(status().ok,false);
  assert.equal(update({product_index:1}).ok,false);
  sheet.rows.pop();
  sheet.rows[0][13] = 'Unexpected header';
  assert.equal(status().ok,false);
  assert.equal(update({product_index:1}).ok,false);
  assert.equal(row[13],'');
  assert.equal(row[9],'Not Started');
});

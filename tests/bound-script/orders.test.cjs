// Only the in-memory argument passed to GmailApp is captured. No remote services.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readdirSync, readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');
const {workbook} = require('../apps-script/offline.cjs');

function portal({failEmail = false} = {}) {
  const book = workbook();
  const outbox = [];
  let serial = 0;
  const context = vm.createContext({
    Logger: {log() {}},
    Utilities: {getUuid: () => 'order-' + ++serial},
    ContentService: {
      MimeType: {JSON:'json'},
      createTextOutput: body => ({setMimeType() {return this;}, body}),
    },
    SpreadsheetApp: {getActiveSpreadsheet: () => book},
    GmailApp: {sendEmail(...args) {
      if (failEmail) throw new Error('Simulated mail failure');
      outbox.push(args);
    }},
  });
  const root = join(__dirname, '../../bound-script');
  const names = new Set();
  // Nothing may depend on the order of the script files.
  for (const file of readdirSync(root).filter(f => f.endsWith('.gs')).sort().reverse()) {
    const source = readFileSync(join(root,file),'utf8');
    for (const [,name] of source.matchAll(/^function (\w+)\(/gm)) {
      assert.ok(!names.has(name), 'Duplicate global ' + name);
      names.add(name);
    }
    vm.runInContext(source, context, {filename:file});
  }
  const post = (action, data) => JSON.parse(context.doPost({
    parameter:{action}, postData:{type:'application/json',contents:JSON.stringify(data)}
  }).body);
  const get = action => JSON.parse(context.doGet({parameter:{action}}).body);
  return {book, post, get, outbox};
}

const order = {store:'Example', placed_by:'Sample', timestamp:'2026-04-01T15:30:00Z',
  items:[{name:'White Peach',qty:6}]};

test('original handlers span modules and preserve the 311 columns, partial pick and email stamp', () => {
  const {book, post, get, outbox} = portal();
  assert.equal(get('health').ok,true);
  assert.equal(book.sheets.Orders, undefined);
  const result = post('submitOrder',order);
  assert.equal(result.ok, true);
  assert.equal(result.email_status,'sent');
  assert.equal(outbox.length,1);
  assert.equal(outbox[0][0],'fictional@example.invalid');
  const [headers,row] = book.sheets.Orders.rows;
  assert.equal(row.length,311);
  const cell = column => row[headers.indexOf(column)];
  assert.equal(cell('order_id'),result.order_id);
  assert.ok(cell('email_sent_at'));
  const partial = 'Partially Collected 3 of 6';
  assert.equal(post('updateOrderItemStatus',{order_id:result.order_id, product_index:1,status:partial}).ok,true);
  assert.equal(cell('Product 1 Status'),partial);
  assert.equal(JSON.parse(cell('items_json'))[0].qty,6);
  assert.equal(post('updateOrderStatus',{order_id:result.order_id,status:'In Progress'}).ok,true);
  assert.equal(cell('status'),'In Progress');
  assert.equal(outbox.length,1);
});

test('a mail failure retains the original order and warning without marking mail sent', () => {
  const {book, post} = portal({failEmail:true});
  const result = post('submitOrder',order);
  assert.equal(result.ok,true);
  assert.equal(result.warnings[0].code,'EMAIL_FAILED');
  assert.equal(book.sheets.Orders.rows.length,2);
  const [headers,row] = book.sheets.Orders.rows;
  assert.equal(row[headers.indexOf('email_sent_at')],'');
});

test('the planning helper is unreachable through the web order endpoints', () => {
  const {get, post, book, outbox} = portal();
  for (const result of [get('addOrderChangesPlan'),post('addOrderChangesPlan',order)]) {
    assert.equal(result.error_code,'UNKNOWN_ACTION');
  }
  assert.equal(book.sheets['Changes and shortages'],undefined);
  assert.equal(book.sheets.Orders,undefined);
  assert.equal(outbox.length,0);
});

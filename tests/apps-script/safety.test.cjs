const {test} = require('node:test');
const assert = require('node:assert/strict');
const {offline, workbook, scripts} = require('./offline.cjs');
const manifest = require('../../apps-script/appsscript.json');

function emptyTemplate() {
  const book = workbook();
  book.sheets.Contacts.rows.pop();
  for (const tab of ['OrderItems','OrderErrors','OrderChanges','Deliveries']) book.insertSheet(tab).appendRow(['order_id']);
  return book;
}

function sample() {
  return {
    store:'LAKE OTIS', placed_by:'Test Barista', timestamp:'2026-06-12T20:45:00Z',
    requested_date:'2026-06-14', items:[{name:'Sample Beans', sku:'DEMO-B', item_no:'101', qty:6}],
  };
}

test('bound setup binds one owner, sets Anchorage time and preserves later test orders on a repeat', () => {
  const book = emptyTemplate();
  const app = offline({book, configured:false});
  assert.match(app.setup(), /TEST ready .*3 products .*3 categories .*311 order columns/);
  assert.equal(book.timeZone, 'America/Anchorage');
  assert.equal(app.properties.TEST_SPREADSHEET_ID, book.getId());
  assert.equal(app.properties.TEST_OWNER_EMAIL, 'owner@example.test');
  assert.equal(app.post('',sample()).ok, true);
  const rows = JSON.stringify(book.sheets);
  app.setup();
  assert.equal(JSON.stringify(book.sheets), rows);
  app.properties.TEST_OWNER_EMAIL = 'different@example.test';
  assert.throws(app.setup, /different/);
  app.properties.TEST_OWNER_EMAIL = 'owner@example.test';
  app.properties.TEST_SPREADSHEET_ID = 'another-id';
  assert.throws(app.setup, /different/);
});

test('first setup rejects a renamed book, missing tab, changed column, real contacts or existing orders', () => {
  for (const change of [
    b => b.getName = () => 'Retail Order Form Database',
    b => delete b.sheets.OrderItems,
    b => b.sheets.Orders.rows[0][247] = 'wrong',
    b => b.sheets.Contacts.appendRow(['demo@example.invalid']),
    b => b.sheets.Orders.appendRow(['another-order']),
  ]) {
    const book = emptyTemplate();
    const app = offline({book,configured:false});
    change(book);
    assert.throws(app.setup);
    assert.deepEqual(app.properties,{});
    assert.equal(book.timeZone, undefined);
  }
});

test('retired, duplicate, unlisted or mislabeled products cannot be ordered', () => {
  const app = offline();
  for (const items of [[{name:'Retired',qty:2}], [...sample().items,...sample().items],
                       [{name:'Other',qty:4}], [{...sample().items[0],item_no:'102'}]]) {
    assert.equal(app.post('submitOrder',{...sample(),items}).error_code, 'INVALID_ITEMS');
  }
  app.sheets.Categories.rows[3][3] = false;
  assert.deepEqual(app.get('products').products.map(p=>p.name), ['Sample Cups']);
  assert.equal(app.post('submitOrder', sample()).error_code,'INVALID_ITEMS');
  assert.equal(app.sheets.Orders.getLastRow(),1);
});

test('a different shop stays out of driver, manager and export results', () => {
  const book = workbook();
  const app = offline({book});
  const {order_id} = app.post('submitOrder', sample());
  book.sheets.Orders.rows[1][2] = 'Other';
  assert.equal(app.get('order_history').orders.length,0);
  assert.equal(app.get('exportOrderIif',{order_id}).ok,false);
  const driver = offline({book,email:'driver@example.test'});
  assert.equal(driver.get('listOrders').items.length,0);
  assert.equal(driver.post('updateOrderStatus',{order_id,status:'Complete'}).ok,false);
  assert.equal(driver.post('updateOrderItemStatus',{order_id,product_index:1,status:'Pulled'}).ok,false);
  assert.equal(book.sheets.Orders.rows[1][13],'');
});

test('malformed submissions retain distinct legacy error codes', () => {
  const {call} = offline();
  for (const [postData,error] of [[null,'MISSING_JSON_BODY'],
    [{contents:'{',type:'application/json'},'INVALID_JSON_BODY'],
    [{contents:'{}',type:'application/xml'},'UNSUPPORTED_CONTENT_TYPE']]) {
    assert.equal(call('doPost',{postData}).error_code,error);
  }
});

test('the test project excludes mail and deployment permissions and escapes formula input', () => {
  assert.equal(manifest.timeZone,'America/Anchorage');
  assert.deepEqual(manifest.oauthScopes, ['https://www.googleapis.com/auth/spreadsheets','https://www.googleapis.com/auth/userinfo.email']);
  for (const {code} of scripts) assert.doesNotMatch(code,/GmailApp|MailApp|UrlFetchApp/);
  const app = offline();
  assert.equal(app.post('',{...sample(),notes:'=1+2'}).ok,true);
  assert.equal(app.sheets.Orders.rows[1][6],"'=1+2");
});

test('the private catalog check finds the expected 406 product without writing an order', () => {
  const {products, categories} = require('../../pilot/catalog.json');
  const book = emptyTemplate();
  const app = offline({book,configured:false});
  book.sheets.Categories.rows.length = 1;
  book.sheets.Products.rows.length = 1;
  categories.forEach((name,i) => book.sheets.Categories.appendRow([name,name,i+1,true]));
  products.forEach((p,i) => book.sheets.Products.appendRow([p.id,'TEST-'+p.id,p.name,p.category,p.unit,p.pack,'',i+1,p.active]));
  app.setup();
  assert.equal(app.catalog(),'TEST catalog OK | 427 active products | 30 active categories | 406 White Peach');
  assert.equal(book.sheets.Orders.getLastRow(),1);
  assert.equal(app.sent.length,0);
});

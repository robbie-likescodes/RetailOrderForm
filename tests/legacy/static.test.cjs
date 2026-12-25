const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const vm = require('node:vm');

const source = file => readFileSync(resolve(__dirname, '../..', file), 'utf8');
const pages = ['index.html', 'history.html', 'delivery.html'];
const sensitive = [
  'orderportal_meta_v2', 'orderportal_quantities_v2', 'orderportal_orders_v1',
  'orderportal_orders_v2', 'orderportal_delivery_state_v1', 'orderportal_catalog_v3',
  'orderportal_categories_v2', 'orderportal_products_v2'
];

function load(storage) {
  const warning = {hidden: true};
  let fetches = 0;
  const context = vm.createContext({
    document: {getElementById: id => id === 'storageWarning' ? warning : null},
    window: {
      location: {search: '?debug=true&store=LAKE%20OTIS&view=reports'},
      APPS_SCRIPT_URL: 'https://example.invalid/exec',
      localStorage: storage
    },
    fetch() { fetches++; throw new Error('Unexpected request'); }
  });
  vm.runInContext(source('shared.js'), context);
  return {client: context.window.AppClient, warning, fetches: () => fetches};
}

test('Old bookmarks display an offline notice without activating legacy screens', () => {
  for (const file of pages) {
    const html = source(file);
    const [visible, archived] = html.split('<template id="legacyLayout">');
    assert.match(visible, /Private pilot unavailable/);
    assert.match(visible, /connect-src 'none'/);
    assert.match(visible, /form-action 'none'/);
    assert.doesNotMatch(visible, /<(input|textarea|select|button|form)\b/i);
    assert.match(archived, /<\/template>/);
    assert.deepEqual([...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]),
                     ['shared.js?v=private-pilot']);
  }
});

test('Transport rejects old calls even with a configured override', async () => {
  const {client, fetches} = load({removeItem() {}});
  assert.equal(client.available, false);
  for (const call of [
    () => client.apiFetch('health'),
    () => client.apiFetch('submitOrder', {method: 'POST', body: {notes: 'sample'}}),
    () => client.apiFetch('exportOrderIif'),
    () => client.refreshCategoriesAndProducts(),
    () => client.refreshOrders(),
    () => client.updateOrderStatus('sample', 'Complete'),
    () => client.updateOrderItemStatus({orderId: 'sample', status: 'Pulled'})
  ]) {
    await assert.rejects(call, /Private pilot unavailable/);
  }
  assert.equal(fetches(), 0);
});

test('Only named sensitive legacy caches are removed without reading orders', () => {
  const keep = ['unrelated', 'orderportal_position_v2', 'orderportal_future',
                'lake-otis.barista.v1.Lake Otis.pending'];
  const values = new Set([...sensitive, ...keep]);
  const attempts = [];
  const storage = {
    removeItem(key) { values.delete(key); },
    getItem() { attempts.push('read'); },
    setItem() { attempts.push('write'); },
    clear() { attempts.push('clear'); }
  };
  const {client, warning} = load(storage);
  assert.equal(warning.hidden, true);
  assert.deepEqual([...values], keep);
  client.saveOrders({orders: [{notes: 'Test note'}]});
  client.saveCatalog({categories: [], products: []});
  const reload = load(storage);
  assert.equal(reload.client.loadOrders(), null);
  assert.equal(reload.client.loadCatalog(), null);
  assert.deepEqual(attempts, []);
});

test('A browser storage restriction surfaces a warning and leaves the app disabled', () => {
  const {client, warning} = load({removeItem() { throw new Error('Storage denied'); }});
  assert.equal(warning.hidden, false);
  assert.equal(client.available, false);
});

test('No direct transport, credential override, persistent writes or debug logging remain', () => {
  for (const file of ['app.js', 'history.js', 'delivery.js', 'shared.js']) {
    const script = source(file);
    new vm.Script(script, {filename: file});
    assert.doesNotMatch(script, /\bfetch\s*\(|XMLHttpRequest|script\.google|APPS_SCRIPT_URL|console\./);
    assert.doesNotMatch(script, /(?:local|session)Storage\.(?:getItem|setItem|clear)\(/);
    if (file !== 'shared.js') assert.match(script, /if \(window\.AppClient\?\.available\) init\(\);/);
  }
});

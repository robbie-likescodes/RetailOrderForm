// Run from the repository root: node --test tests/bound-script/plan.test.cjs
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../../bound-script/OrderChangesPlan.gs'), 'utf8');
const required = ['Project Plan', 'Barista Flow', 'Driver Flow', 'Manager Flow'];
const plan = 'Changes and shortages';

function fixture({owner = true, id = 'fixture-book', busy = false, failFlush = false} = {}) {
  const tabs = new Map(required.map(name => [name, Object.freeze({name})]));
  const state = {tabs, locked:false, releases:0, inserts:0, deletes:0, messages:[], formats:{}};
  const lock = {
    tryLock() { state.locked = !busy; return state.locked; },
    releaseLock() {
      assert.ok(state.locked);
      state.locked = false;
      state.releases++;
    },
  };
  const sheet = {
    setFrozenRows(n) { state.frozen = n; },
    setHiddenGridlines() {}, setTabColor() {}, setColumnWidth() {}, setRowHeights() {}, setRowHeight() {},
    getRange(address) {
      const format = state.formats[address] ??= {};
      const range = {
        setValues(rows) {
          assert.equal(address, 'A1:H34');
          state.rows = structuredClone(rows);
          return range;
        },
      };
      for (const method of ['merge','setWrap','setVerticalAlignment','setFontFamily','setFontSize',
                            'setFontColor','setFontLine','setFontWeight','setBackground']) {
        range[method] = value => { format[method] = value; return range; };
      }
      return range;
    },
  };
  const book = {
    getId: () => id,
    getSheetByName: name => tabs.get(name),
    toast: message => state.messages.push(message),
    insertSheet(name) {
      assert.ok(state.locked && !tabs.has(name));
      state.inserts++;
      tabs.set(name, sheet);
      return sheet;
    },
    deleteSheet(tab) {
      assert.ok(state.locked);
      assert.equal(tab, sheet);
      state.deletes++;
      tabs.delete(plan);
    },
  };
  const context = {
    CONFIG: {spreadsheetId: "fixture-book"},
    isOwner_: () => owner,
    LockService: {getDocumentLock: () => lock},
    SpreadsheetApp: {
      getActiveSpreadsheet: () => book,
      flush() {
        assert.ok(state.locked);
        if (failFlush) {
          failFlush = false;
          throw new Error('Simulated write failure');
        }
      },
    },
  };
  vm.runInNewContext(source, context);
  assert.equal(state.inserts, 0, 'Loading the file must leave the spreadsheet alone');
  state.run = context.addOrderChangesPlan;
  return state;
}

test('a different workbook or a missing planning tab prevents insertion', () => {
  const wrong = fixture({id:'other-book'});
  assert.throws(wrong.run, /original/i);
  assert.equal(wrong.inserts, 0);
  for (const name of required) {
    const app = fixture();
    app.tabs.delete(name);
    assert.throws(app.run, new RegExp(name));
    assert.equal(app.inserts, 0);
    assert.equal(app.releases, 1);
  }
});

test('a busy document stays unchanged and the other lock stays held', () => {
  const app = fixture({busy:true});
  assert.throws(app.run, /lock/i);
  assert.equal(app.inserts, 0);
  assert.equal(app.releases, 0);
});

test('the plan preserves the timed correction, actual counts and separate shortage formulas', () => {
  const app = fixture();
  app.run();
  assert.equal(app.frozen, 4);
  assert.equal(app.rows.length, 34);
  assert.ok(app.rows.every(row => row.length === 8));
  assert.match(app.rows[15][0], /Anchorage/);
  assert.deepEqual(app.rows[19].slice(0,7), ['9:04 AM','Late increase','White Peach',6,7,3,'Pending']);
  assert.deepEqual(app.rows[21].slice(4,7), [7,3,3]);
  assert.equal(app.formats.D20.setFontLine, 'line-through');
  assert.equal(app.formats.D20.setFontColor, '#a7211b');
  assert.equal(app.formats.E20.setFontWeight, 'bold');
  for (const n of [25,26,27]) {
    const [late, stock, net] = app.rows[n-1].slice(5);
    assert.ok(late.includes(`MAX(0,C${n}-B${n})`));
    assert.ok(stock.includes(`MAX(0,MIN(B${n},C${n})-D${n})`));
    assert.ok(net.includes(`MAX(0,C${n}-E${n})`));
    for (const formula of [late, stock, net]) {
      assert.match(formula, /^=IF\(COUNT\(.+,""\)$/, 'Missing inputs must leave the result blank');
    }
  }
  assert.match(app.messages.at(-1), /added/i);
  assert.equal(app.releases, 1);
});

test('repeating the installer preserves edits to an existing tab', () => {
  const app = fixture();
  app.run();
  app.rows[0][0] = 'Edited locally';
  app.run();
  assert.equal(app.rows[0][0], 'Edited locally');
  assert.equal(app.inserts, 1);
  assert.equal(app.deletes, 0);
  assert.equal(app.releases, 2);
  assert.match(app.messages.at(-1), /unchanged/i);
});

test('a failed write removes only the new tab, releases the lock and permits retry', () => {
  const app = fixture({failFlush:true});
  const original = new Map(app.tabs);
  assert.throws(app.run, /unfinished tab was removed/);
  assert.doesNotMatch(app.messages.join(' '), /Simulated write failure/);
  assert.deepEqual(app.tabs, original);
  assert.equal(app.deletes, 1);
  assert.equal(app.releases, 1);
  app.run();
  assert.ok(app.tabs.has(plan));
  assert.equal(app.releases, 2);
});

test('only the signed-in owner can add the planning tab', () => {
  const app = fixture({owner:false});
  assert.throws(app.run, /access denied/i);
  assert.equal(app.inserts, 0);
  assert.equal(app.releases, 0);
});

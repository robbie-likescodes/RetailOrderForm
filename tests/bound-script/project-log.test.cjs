const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

function setup({owner = true, original = true, busy = false, failFlush = false} = {}) {
  const values = new Map();
  const props = new Map();
  const info = {created:0, menu:0, locked:false, writes:0, owner};
  const tab = {
    getSheetId: () => 453,
    setTabColor() {}, setHiddenGridlines() {}, setColumnWidth() {}, setRowHeight() {},
    setFrozenRows(rows) { info.frozen = rows; },
    setRowHeights() {},
    getLastRow: () => Math.max(0, ...[...values.keys()].filter(Number.isInteger)),
    getMaxRows: () => 1000,
    getRange(address, column, height, width) {
      const range = {
        setValues(rows) {
          assert.ok(info.locked);
          info.writes++;
          if (address === 'A4:E4') values.set(address, structuredClone(rows));
          else {
            assert.equal(column,1);
            assert.equal(width,5);
            assert.equal(height,rows.length);
            rows.forEach((row,i) => {
              assert.equal(row.length,5);
              assert.ok(!values.has(address+i));
              values.set(address+i, structuredClone(row));
            });
          }
          return range;
        },
        setValue(text) { values.set(address,text); return range; },
        getValues() { return values.get(address); },
        setFormula(text) { values.set(address, text); return range; },
      };
      for (const name of ['setBackground','setFontSize','setBackgrounds','setFontWeight',
          'setFontColor','setFontFamily','setNumberFormat','setHorizontalAlignment','merge',
          'setVerticalAlignment','setWrap']) range[name] = () => range;
      return range;
    }
  };
  const book = {
    getId: () => original ? 'original' : 'other',
    getSheetByName: name => info.created && name === 'Project log' ? tab : null,
    getSheets: () => info.created ? [tab] : [],
    insertSheet(name) {
      assert.equal(name,'Project log');
      assert.ok(info.locked && !info.created);
      info.created++;
      return tab;
    },
    toast() {},
  };
  const context = vm.createContext({
    CONFIG: {spreadsheetId:'original', ownerEmail:'owner@example.test'},
    Session:{getActiveUser: () => ({getEmail: () => info.owner ? 'owner@example.test' : ''})},
    SpreadsheetApp: {
      getActiveSpreadsheet: () => book,
      getUi: () => ({
        createMenu: () => ({
          addItem(name,fn) { info.menuFunction = fn; return this; },
          addToUi() { info.menu++; }
        })
      }),
      flush() { if (failFlush) throw new Error('failed'); }
    },
    LockService: {getDocumentLock: () => ({
      tryLock() { info.locked = !busy; return info.locked; },
      releaseLock() { info.locked = false; },
    })},
    PropertiesService: {getDocumentProperties: () => ({
      getProperty: k => props.get(k) || null,
      setProperty: (k,v) => props.set(k,v),
    })},
  });
  for (const file of ['Web.gs','ProjectLog.gs']) {
    vm.runInContext(readFileSync(join(__dirname,'../../bound-script',file),'utf8'),context);
  }
  return {info,values,open: () => context.onOpen({source:book}),run:context.updateProjectLog,context};
}

test('first owner open adds six dated entries once and preserves manual edits', () => {
  const {info,values,open,run} = setup();
  assert.equal(info.created,0);
  open();
  assert.equal(info.created,1);
  assert.equal(info.frozen,4);
  assert.match(values.get('C3'),/E5:E/);
  for (let i = 5; i <= 10; i++) {
    assert.equal(values.get(i)[0],Date.UTC(2026,11,24)/86400000+25569);
    assert.equal(values.get(i).length,5);
  }
  assert.match(values.get(6)[3],/3 picked and 3 delivered/);
  assert.match(values.get(10)[2],/No new deployment/);
  assert.match(values.get(10)[4],/Archive the old Web app/);
  values.get(10)[2] = 'Owner note';
  open();
  assert.match(run(),/up to date/);
  assert.equal(values.get(10)[2],'Owner note');
  assert.equal(info.writes,2);
  assert.equal(info.locked,false);
});

test('limited identity leaves an owner-only menu and copies cannot write', () => {
  const a = setup({owner:false});
  a.open();
  assert.equal(a.info.menuFunction,'updateProjectLog');
  assert.equal(a.info.created,0);
  assert.throws(a.run,/denied/);
  a.info.owner = true;
  a.run();
  assert.equal(a.info.created,1);
  const b = setup({original:false});
  b.open();
  assert.throws(b.run,/Wrong workbook/);
  assert.equal(b.info.created,0);
  assert.equal(b.info.menu,0);
});

test('updates append after user notes, follow tab ID, and never replace a missing tab', () => {
  const {context,values,open,run,info} = setup();
  open();
  const data = context.projectLogData_();
  values.set(11,['Manual entry']);
  context.projectLogData_ = () => data;
  data.rows.push(['2026-12-29','Next session','Update','Check','Continue']);
  open();
  open();
  assert.deepEqual(values.get(11),['Manual entry']);
  assert.equal(values.get(12)[1],'Next session');
  info.created = 0;
  data.rows.push(['2026-12-30','Another','Update','Check','Continue']);
  assert.throws(run,/Project log changed/);
  assert.equal(info.created,0);
});

test('foreign tabs, unavailable locks and interrupted writes do not cause duplicate records', () => {
  const a = setup();
  a.info.created = 1;
  assert.match(a.run(),/untouched/);
  assert.equal(a.info.writes,0);
  const b = setup({busy:true});
  assert.throws(b.run,/busy/);
  assert.equal(b.info.created,0);
  const c = setup({failFlush:true});
  c.open();
  assert.equal(c.info.locked,false);
  assert.throws(c.run,/unconfirmed/);
  assert.equal(c.info.created,1);
  assert.equal(c.info.writes,2);
});

// Small in-memory stand-ins for only the Apps Script methods used by the portal.
// Each test gets fresh sheets, a fresh global namespace and a mail capture.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const directory = path.resolve(__dirname, '../../apps-script');
const files = fs.readdirSync(directory).filter(name => name.endsWith('.gs')).sort();
const scripts = files.map(name => ({name, code: fs.readFileSync(path.join(directory, name), 'utf8')}));

class Sheet {
  constructor(rows = []) { this.rows = rows; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return Math.max(0, ...this.rows.map(row => row.length)); }
  getDataRange() { return this.getRange(1, 1, this.getLastRow(), this.getLastColumn()); }
  appendRow(row) { this.rows.push([...row]); }
  insertColumnBefore(column) {
    for (const row of this.rows) row.splice(column - 1, 0, '');
  }
  getRange(row, column, height = 1, width = 1) {
    if (row === 'A1') return this.getRange(1, 1);
    if (row < 1 || column < 1) throw new RangeError('Sheet coordinates start at one');
    const getValues = () => Array.from({length: height}, (_, i) =>
      Array.from({length: width}, (_, j) => this.rows[row - 1 + i]?.[column - 1 + j] ?? ''));
    const setValues = values => {
      if (values.length !== height || values.some(r => r.length !== width)) {
        throw new RangeError('Write does not fit the selected range');
      }
      values.forEach((cells, i) => {
        const target = this.rows[row - 1 + i] ??= [];
        cells.forEach((value, j) => { target[column - 1 + j] = value; });
      });
    };
    return {getValues, setValues, getValue: () => getValues()[0][0], setValue: v => setValues([[v]])};
  }
}

function formatDate(date, zone, pattern) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23',
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map(p => [p.type, p.value]));
  const tokens = {yyyy:parts.year, MM:parts.month, dd:parts.day, HH:parts.hour, mm:parts.minute, ss:parts.second};
  return pattern.replace(/yyyy|MM|dd|HH|mm|ss/g, token => tokens[token]);
}

function workbook() {
  const sheets = {
    'Test Setup': new Sheet([['RETAIL_ORDER_TEST_V1']]),
    Categories: new Sheet([
      ['category', 'display_name', 'sort', 'active'],
      ['Supplies', 'Test supplies', 2, true],
      ['Hidden', 'Retired', 3, false],
      ['Coffee', 'Test coffee', 1, true],
    ]),
    Products: new Sheet([
      ['item_no', 'sku', 'item_name', 'category', 'unit', 'pack_size', 'qb_list', 'sort', 'active'],
      ['101', 'DEMO-B', 'Sample Beans', 'Coffee', 'bag', '5 lb', 'Test:Beans', 1, true],
      ['102', 'DEMO-C', 'Sample Cups', 'Supplies', 'case', '24', 'Test:Cups', 2, true],
      ['103', 'DEMO-X', 'Retired', 'Supplies', 'each', '', '', 3, false],
    ]),
    Contacts: new Sheet([['email', 'active'], ['fictional@example.invalid', true]]),
  };
  return {
    sheets,
    getId: () => 'test-id',
    setSpreadsheetTimeZone(zone) { this.timeZone = zone; },
    getName: () => 'Retail Order Form - TEST',
    getSheetByName: name => sheets[name] ?? null,
    insertSheet: name => sheets[name] = new Sheet(),
  };
}

function offline({email = 'owner@example.test', configured = true, book = workbook()} = {}) {
  const properties = configured ? {
    TEST_SPREADSHEET_ID: 'test-id', TEST_OWNER_EMAIL: 'owner@example.test',
    TEST_BARISTA_EMAILS: 'alternate@example.test, barista@example.test',
    TEST_DRIVER_EMAILS: 'driver@example.test', TEST_MANAGER_EMAILS: 'manager@example.test',
  } : {};
  const sent = [];
  const mail = {sendEmail: (...args) => sent.push(args)};
  let uuid = 0;
  let held = false;
  const lock = {
    waitLock() {
      if (held) throw new Error('Previous request left the lock held');
      held = true;
    },
    releaseLock() { held = false; },
  };
  const context = vm.createContext({
    ContentService: {
      MimeType: {JSON:'application/json'},
      createTextOutput: text => ({setMimeType() { return this; }, getContent: () => text}),
    },
    Logger: {log() {}},
    GmailApp: mail,
    MailApp: mail,
    PropertiesService: {getScriptProperties: () => ({getProperty: key => properties[key] ?? null,
      setProperties: data => Object.assign(properties, data)})},
    Session: {getActiveUser: () => ({getEmail: () => email}), getScriptTimeZone: () => 'America/Anchorage'},
    SpreadsheetApp: {
      getActiveSpreadsheet: () => book,
      openById(id) {
        if (id !== book.getId()) throw new Error('Unexpected workbook ID');
        return book;
      },
      flush() {},
    },
    LockService: {getScriptLock: () => lock},
    Utilities: {
      getUuid: () => '00000000-0000-4000-8000-' + String(++uuid).padStart(12, '0'),
      formatDate,
    },
  });
  for (const {name, code} of scripts) vm.runInContext(code, context, {filename:name});
  if (!book.sheets.Orders) book.insertSheet('Orders').appendRow(context.buildOrderHeaders_(100));

  function call(handler, event) {
    const response = context[handler](event);
    if (held) throw new Error(handler + ' returned without releasing the script lock');
    return JSON.parse(response.getContent());
  }
  const get = (action, params = {}) => call('doGet', {parameter:{action, ...params}});
  const post = (action, payload) => call('doPost', {
    parameter:{action},
    postData:{type:'text/plain;charset=utf-8', contents:JSON.stringify(payload)},
  });
  return {get, post, call, properties, setup: () => context.setupLakeOtisTest(),
    catalog: () => context.checkLakeOtisCatalog(), sheets:book.sheets, sent};
}

module.exports = {offline, scripts, workbook};

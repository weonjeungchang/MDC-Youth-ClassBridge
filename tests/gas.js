// 로컬 테스트용 Google Apps Script 대역. 시트는 메모리의 2차원 배열이다.
const fs = require('node:fs');
const path = require('node:path');

const SRC = path.join(__dirname, '../src');

class Sheet {
  constructor(name) { this.name = name; this.rows = []; this.max = 1000; this.failWrites = false; }
  getName() { return this.name; }
  getLastRow() { return this.rows.length; }
  getMaxRows() { return this.max; }
  insertRowsAfter(_, n) { this.max += n; }
  setFrozenRows() {}
  getRange(row, col, count, width) {
    const sheet = this;
    return {
      getValues: () => Array.from({ length: count }, (_, r) =>
        Array.from({ length: width }, (_, c) => sheet.rows[row - 1 + r]?.[col - 1 + c] ?? '')),
      setValues(values) {
        if (sheet.failWrites) throw new Error('write failed');
        values.forEach((v, r) => { sheet.rows[row - 1 + r] = [...v]; });
        return this;
      },
      setNumberFormat() { return this; },
      setFontWeight() { return this; },
    };
  }
}

function createGas(now = '2027-01-03T03:00:00Z') {
  const sheets = {};
  const props = {};
  const cache = {};
  const clock = { now: Date.parse(now) };
  const lock = { available: true };
  const book = {
    getId: () => 'BOOK',
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => (sheets[n] = new Sheet(n)),
  };
  class FakeDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(clock.now++); }
    static now() { return clock.now; }
  }
  const globals = {
    Date: FakeDate,
    console: { error() {}, log() {} },
    SpreadsheetApp: {
      openById: () => book, flush() {},
      getUi() { throw new Error('Cannot call SpreadsheetApp.getUi() from this context.'); },
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => props[k] ?? null, setProperty: (k, v) => { props[k] = v; } }) },
    CacheService: { getScriptCache: () => ({
      get: (k) => cache[k] ?? null, put: (k, v) => { cache[k] = v; } }) },
    LockService: { getScriptLock: () => ({ tryLock: () => lock.available, releaseLock() {} }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } }),
    },
    Utilities: {
      getUuid: () => crypto.randomUUID(),
      formatDate: (d) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' '),
    },
  };
  const source = fs.readdirSync(SRC).filter((f) => f.endsWith('.gs'))
    .map((f) => fs.readFileSync(path.join(SRC, f), 'utf8')).join('\n');
  const names = [...source.matchAll(/^function (\w+)/gm)].map((m) => m[1]);
  const app = new Function(...Object.keys(globals), `${source}\nreturn { ${names.join(', ')} };`)(
    ...Object.values(globals));
  return { app, book, sheets, clock, lock };
}

module.exports = { createGas };

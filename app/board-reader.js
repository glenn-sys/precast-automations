// Reads the workbooks (read only) without loading the whole file into memory.
// An .xlsx file is a zip of XML files: we open only the sheets we need and stop at the last row we need.
// Used for:
//   - the Production Board: panels, cast dates and budget hours (same rules as scripts/pilot-budget-check)
//   - the Reo Digital Planning Board: history entries and the staff on each team each day
const JSZip = require('jszip');
const { SaxesParser } = require('saxes');

const EPOCH_MS = Date.UTC(1899, 11, 30);
const STOP = new Error('stop');

function colIndex(ref) {
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    const ch = ref.charCodeAt(i);
    if (ch < 65 || ch > 90) break;
    n = n * 26 + (ch - 64);
  }
  return n - 1;
}

function colLetter(i) {
  let s = '';
  i += 1;
  while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
  return s;
}

function parseXml(xml, handlers) {
  const p = new SaxesParser();
  if (handlers.open) p.on('opentag', handlers.open);
  if (handlers.close) p.on('closetag', handlers.close);
  if (handlers.text) p.on('text', handlers.text);
  try { p.write(xml).close(); } catch (e) { if (e !== STOP) throw e; }
}

function localName(n) {
  const i = n.indexOf(':');
  return i >= 0 ? n.slice(i + 1) : n;
}

async function openBook(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  async function file(p) {
    const f = zip.file(p);
    return f ? f.async('string') : null;
  }
  // Sheet names -> XML paths
  const rels = {};
  parseXml(await file('xl/_rels/workbook.xml.rels') || '', {
    open: function (t) { if (localName(t.name) === 'Relationship') rels[t.attributes.Id] = t.attributes.Target; }
  });
  const sheets = [];
  parseXml(await file('xl/workbook.xml') || '', {
    open: function (t) {
      if (localName(t.name) !== 'sheet') return;
      const rid = t.attributes['r:id'] || t.attributes.id;
      let target = rels[rid] || '';
      target = target.charAt(0) === '/' ? target.slice(1) : 'xl/' + target.replace(/^\.\//, '');
      sheets.push({ name: t.attributes.name, path: target });
    }
  });
  let shared = null;
  async function sharedStrings() {
    if (shared) return shared;
    shared = [];
    let cur = null; let inT = false; let skip = 0;
    parseXml(await file('xl/sharedStrings.xml') || '', {
      open: function (t) {
        const n = localName(t.name);
        if (n === 'si') cur = '';
        else if (n === 'rPh') skip++;
        else if (n === 't' && skip === 0) inT = true;
      },
      close: function (t) {
        const n = localName(t.name);
        if (n === 'si') { shared.push(cur); cur = null; }
        else if (n === 'rPh') skip--;
        else if (n === 't') inT = false;
      },
      text: function (s) { if (inT && cur !== null) cur += s; }
    });
    return shared;
  }
  return { sheets: sheets, file: file, sharedStrings: sharedStrings };
}

// Returns rows[r][c] (both from 0) for rows 1..maxRow and columns A..maxCol (0 = no limit).
async function readSheet(book, name, maxRow, maxCol) {
  const sh = book.sheets.filter(function (s) { return s.name === name; })[0];
  if (!sh) throw new Error('The workbook has no tab called "' + name + '".');
  const xml = await book.file(sh.path);
  const ss = await book.sharedStrings();
  const rows = [];
  let row = null; let cell = null; let inV = false; let inIs = false; let inT = false; let text = '';
  parseXml(xml, {
    open: function (t) {
      const n = localName(t.name);
      if (n === 'row') {
        const r = Number(t.attributes.r) - 1;
        if (r >= maxRow) throw STOP;
        row = rows[r] = [];
      } else if (n === 'c') {
        cell = { c: colIndex(t.attributes.r || ''), t: t.attributes.t || 'n' };
        text = '';
      } else if (n === 'v') { inV = true; text = ''; }
      else if (n === 'is') { inIs = true; text = ''; }
      else if (n === 't' && inIs) inT = true;
    },
    close: function (t) {
      const n = localName(t.name);
      if (n === 'v') inV = false;
      else if (n === 't') inT = false;
      else if (n === 'is') inIs = false;
      else if (n === 'c') {
        if (row && cell && (maxCol === 0 || cell.c < maxCol)) {
          let v = null;
          if (cell.t === 's') v = text === '' ? null : (ss[Number(text)] === undefined ? null : ss[Number(text)]);
          else if (cell.t === 'str' || cell.t === 'inlineStr') v = text;
          else if (cell.t === 'b') v = text === '1';
          else if (cell.t === 'e') v = null;
          else v = text === '' ? null : Number(text);
          if (v !== null && v !== '') row[cell.c] = v;
        }
        cell = null;
      } else if (n === 'row') row = null;
    },
    text: function (s) { if (inV || inT) text += s; }
  });
  return rows;
}

// ---------- value helpers (same as the extract script used for the history load) ----------
function asDate(v) {
  if (typeof v === 'number' && v > 40000 && v < 60000) return new Date(EPOCH_MS + Math.floor(v) * 86400000).toISOString().slice(0, 10);
  return null;
}

function num(v) {
  if (typeof v === 'number') return v;
  if (v === null || v === undefined || typeof v === 'boolean') return null;
  const s = String(v).trim();
  if (s === '') return null;
  const n = Number(s);
  return isNaN(n) ? null : n;
}

function text(v) {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function r4(n) { return Math.round(n * 10000) / 10000; }

// ---------- Production Board ----------
const PB_SHEET = 'Production Board 2023';
const PB_FIRST_DATE = '2026-08-04';
const PB_LAST_ROW = 95;
const PB_NUMS = ['m3', 'cb', 'fix', 'chip', 'pro', 'fin', 'yard', 'dollars', 'reo_kg', 'lm'];

// Day blocks of 12 columns, cast date in row 1, beds in rows 4-95.
function extractProductionBoard(rows) {
  const dates = rows[0] || [];
  const items = [];
  const issues = [];
  for (let c = 0; c < dates.length; c++) {
    const d = asDate(dates[c]);
    if (!d || d < PB_FIRST_DATE) continue;
    for (let r = 3; r < PB_LAST_ROW; r++) {
      const row = rows[r] || [];
      const job = text(row[c]);
      const ref = text(row[c + 1]);
      if (job === '' && ref === '') continue;
      if (job.toUpperCase().replace(/ /g, '') === 'SETUP') continue;
      const cell = colLetter(c) + (r + 1);
      if (ref === '' && !/^\d{4}/.test(job)) continue; // a label or note on the board, not a cast item
      if (job === '' || ref === '') {
        issues.push({ cast_date: d, cell: cell, reason: job === '' ? 'Ref without Job #' : 'Job # without Ref', contents: job + '|' + ref });
        continue;
      }
      const rec = { cast_date: d, bed_row: r + 1, job: job, ref: ref, source_cell: cell };
      const bad = [];
      PB_NUMS.forEach(function (name, k) {
        const v = row[c + 2 + k];
        if (v === undefined || v === null || text(v) === '' || text(v) === '-') { rec[name] = null; return; }
        const n = num(v);
        if (n === null) { bad.push(name + '=' + text(v)); rec[name] = null; } else rec[name] = r4(n);
      });
      if (bad.length) issues.push({ cast_date: d, cell: cell, reason: 'Text in a number cell', contents: bad.join('; ') });
      items.push(rec);
    }
  }
  return { items: items, issues: issues };
}

async function readProductionBoard(buffer) {
  const book = await openBook(buffer);
  const rows = await readSheet(book, PB_SHEET, PB_LAST_ROW, 0);
  const out = extractProductionBoard(rows);
  if (out.items.length === 0) throw new Error('No panels found on the "' + PB_SHEET + '" tab. Has the layout changed?');
  return out;
}

// ---------- Reo Digital Planning Board ----------
// Week tabs named dd.mm.yy. 63 rows per day (Mon-Sat). Entry rows have a time in column B.
// Each team block: Budget, Est, Actual, Rework (columns c..c+3), then their bars with the Ref in c+4..c+7, KG in c+8.
// Rework is its own bar for its own panel (Ref in c+7), so it becomes its own entry even when it shares a row with a Budget.
// Staff names sit in row 3 of each day, across the team block.
const REO_BUDGET_COLS = [2, 11, 20, 29, 38, 47, 56, 66, 75];
const REO_TEAMS = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const REO_DAY_ROWS = 63;
const REO_STAFF_ROW = 2;   // row 3 of each day, counted from 0: staff names
const REO_LABOUR_ROW = 60; // row 61 of each day: each person's labour hours (from BioTime), under their name
const REO_STAFF_WIDTH = 4; // up to 4 people per team: names sit over the Budget, Est, Actual and Rework columns

function weekOfTab(name) {
  const m = /^(\d{1,2})\.(\d{2})\.(\d{2})$/.exec(String(name).trim());
  if (!m) return null;
  const iso = '20' + m[3] + '-' + m[2] + '-' + (m[1].length === 1 ? '0' : '') + m[1];
  const dt = new Date(iso);
  return isNaN(dt) || dt.getUTCDay() !== 1 ? null : iso;
}

function addDaysIso(iso, n) {
  return new Date(new Date(iso).getTime() + n * 86400000).toISOString().slice(0, 10);
}

function hhmm(v) {
  if (typeof v !== 'number' || !(v > 0 && v < 1)) return null;
  const mins = Math.round(v * 24 * 60);
  const h = Math.floor(mins / 60); const m = mins % 60;
  return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
}

function refOf(row, c) {
  for (let k = 4; k <= 6; k++) {
    const v = text(row[c + k]);
    if (v && !/ hrs$/.test(v)) return v;
  }
  return '';
}

function reworkRefOf(row, c) {
  const v = text(row[c + 7]);
  return v && !/ hrs$/.test(v) ? v : '';
}

// What's typed around a rework bar that has no panel number on its own row.
function nearbyText(rows, r, c) {
  const out = [];
  for (let i = Math.max(0, r - 3); i <= r + 3; i++) {
    for (let k = 0; k <= 8; k++) { const v = text((rows[i] || [])[c + k]); if (v) out.push(colLetter(c + k) + (i + 1) + '=' + v); }
  }
  return out.join(' ').slice(0, 300);
}

function looksLikeName(s) {
  // Staff cells hold first names; skip numbers, times and headings.
  return s !== '' && /[A-Za-z]/.test(s) && !/^(staff|budget|est|actual|rework|kg|team\b)/i.test(s) && s.length <= 40;
}

function extractReoWeek(tabName, rows) {
  const week = weekOfTab(tabName);
  const entries = [];
  const crew = [];
  if (!week) return { week: null, entries: entries, crew: crew };
  for (let day = 0; day < 6; day++) {
    const base = day * REO_DAY_ROWS;
    const staffRow = rows[base + REO_STAFF_ROW] || [];
    const labourRow = rows[base + REO_LABOUR_ROW] || [];
    REO_BUDGET_COLS.forEach(function (c, k) {
      const members = [];
      for (let j = 0; j < REO_STAFF_WIDTH; j++) {
        const s = text(staffRow[c + j]);
        if (!looksLikeName(s)) continue;
        const l = num(labourRow[c + j]);
        members.push({ name: s, labour: l !== null && l > 0 ? r4(l) : null });
      }
      if (members.length) crew.push({ work_date: addDaysIso(week, day), team_id: REO_TEAMS[k], members: members });
    });
    for (let r = base; r < base + REO_DAY_ROWS; r++) {
      const row = rows[r] || [];
      const start = hhmm(row[1]);
      if (!start) continue;
      REO_BUDGET_COLS.forEach(function (c, k) {
        const nums = [num(row[c]), num(row[c + 1]), num(row[c + 2]), num(row[c + 3]), num(row[c + 8])]
          .map(function (x) { return x !== null && x > 0 ? x : null; });
        if (nums.every(function (x) { return x === null; })) return;
        const put = function (ref, n, col) {
          entries.push({
            week_monday: week, work_date: addDaysIso(week, day), start_time: start, team_id: REO_TEAMS[k], ref: ref,
            budget_hours: n[0] === null ? null : r4(n[0]), est_hours: n[1], actual_hours: n[2], rework_hours: n[3], reo_kg: n[4],
            source_cell: "'" + String(tabName).trim() + "'!" + colLetter(col) + (r + 1)
          });
        };
        const other = [nums[0], nums[1], nums[2], nums[4]].some(function (x) { return x !== null; });
        if (other) put(refOf(row, c), [nums[0], nums[1], nums[2], null, nums[4]], c);
        if (nums[3] !== null) {
          put(reworkRefOf(row, c) || refOf(row, c), [null, null, null, nums[3], null], other ? c + 3 : c);
          const e = entries[entries.length - 1];
          if (!e.ref) e.near = nearbyText(rows, r, c); // so an import can report what it couldn't name
        }
      });
    }
  }
  // A week with no budget hours at all is a blank template.
  if (!entries.some(function (e) { return e.budget_hours; })) return { week: week, entries: [], crew: crew, blank: true };
  return { week: week, entries: entries, crew: crew };
}

async function readReoBoard(buffer) {
  const book = await openBook(buffer);
  const weeks = [];
  for (let i = 0; i < book.sheets.length; i++) {
    const name = book.sheets[i].name;
    if (!weekOfTab(name)) continue;
    const rows = await readSheet(book, name, 6 * REO_DAY_ROWS, 84);
    weeks.push(extractReoWeek(name, rows));
  }
  if (weeks.length === 0) throw new Error('No week tabs (like 7.12.26) found. Is this the Reo Digital Planning Board?');
  return weeks;
}

// The "Rework Log" tab: one line per rework (Week, Date, Day, Project, Cast item, Issue, Who, Who (2), Hours).
// Returns null if the workbook has no such tab or its headings have changed, so an old copy in the app is never wiped by mistake.
async function readReworkLog(buffer) {
  const book = await openBook(buffer);
  const tab = book.sheets.filter(function (s) { return /^rework log$/i.test(String(s.name).trim()); })[0];
  if (!tab) return null;
  const rows = await readSheet(book, tab.name, 5000, 9);
  let head = -1;
  for (let r = 0; r < 12; r++) {
    const x = rows[r] || [];
    if (/^date$/i.test(text(x[1])) && /^cast item$/i.test(text(x[4])) && /^issue$/i.test(text(x[5])) && /^hours$/i.test(text(x[8]))) { head = r; break; }
  }
  if (head < 0) return null;
  const out = [];
  for (let r = head + 1; r < rows.length; r++) {
    const x = rows[r] || [];
    const serial = num(x[1]);
    if (serial === null || serial < 40000 || serial > 80000) continue;
    const ref = text(x[4]);
    const issue = text(x[5]).replace(/^\d+\.\s*/, ''); // a heading picked as the reason: "3. Drawings and specifications"
    const hours = num(x[8]);
    if (!ref && !issue && !hours) continue;
    out.push({ work_date: new Date(EPOCH_MS + Math.floor(serial) * 86400000).toISOString().slice(0, 10), project: text(x[3]), ref: ref, issue: issue,
      who: [text(x[6]), text(x[7])].filter(Boolean).join(', '), hours: hours === null ? 0 : r4(hours) });
  }
  return out;
}

module.exports = {
  openBook: openBook, readSheet: readSheet, colLetter: colLetter,
  extractProductionBoard: extractProductionBoard, readProductionBoard: readProductionBoard, PB_SHEET: PB_SHEET,
  extractReoWeek: extractReoWeek, readReoBoard: readReoBoard, readReworkLog: readReworkLog, weekOfTab: weekOfTab
};

// Reo Planner demo app.
// Pages:
//   /          Plan screen (Emerson): pick day, team and panel; budget comes from the Production Board
//   /week      Week view: whole week, all teams side by side, flags shown
//   /status    Database check + counts
//   /load      Load the history files (production_items.csv, reo_plan_entries.csv, sync_issues.csv)
// API (the screens use these; the AI agent can use the same named functions later):
//   GET    /api/plan?week=YYYY-MM-DD           week entries + budget checks
//   GET    /api/search?week=&team=&q=          Production Board panels to pick from
//   POST   /api/entries                        add an entry
//   PUT    /api/entries/:id                    change an entry
//   DELETE /api/entries/:id                    remove an entry
// Every add, change and remove is written to audit_log.
// The app reaches the database with its own Azure identity (no password).
const http = require('http');
const fs = require('fs');
const path = require('path');
const sql = require('mssql');

const dbConfig = {
  server: 'precast-demo-sql-glenn.database.windows.net',
  database: process.env.DB_NAME || 'reo-demo-test',
  authentication: { type: 'azure-active-directory-msi-app-service', options: {} },
  options: { encrypt: true },
  requestTimeout: 120000
};

// ---------- budget check rules: all in one place, so Paul's feedback is quick to apply ----------
// Same rules as the Power Automate pilot (scripts/pilot-budget-check).
const RULES = {
  matchTolerance: 0.1,   // hours: a gap this small or less counts as a match
  nearWeeks: 1,          // prefer cast dates in the plan week plus this many weeks either side
  lookBackWeeks: 4,      // otherwise take the nearest cast date, searching back this far...
  lookAheadWeeks: 8,     // ...and forward this far
  cbTeamId: 9            // Cut & Bend uses the Production Board's C&B hours; Teams 1-8 use FIX hours
};

let poolPromise = null;
function getPool() {
  if (!poolPromise) {
    poolPromise = sql.connect(dbConfig).catch(function (e) { poolPromise = null; throw e; });
  }
  return poolPromise;
}

// ---------- helpers ----------
function esc(s) {
  return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function isoDate(d) {
  return d ? new Date(d).toISOString().slice(0, 10) : '';
}

function addDays(iso, n) {
  return isoDate(new Date(new Date(iso).getTime() + n * 86400000));
}

function dayDiff(a, b) {
  return Math.round((new Date(a) - new Date(b)) / 86400000);
}

function isMonday(iso) {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && new Date(iso).getUTCDay() === 1;
}

function r2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function fmtNum(v) {
  if (v === null || v === undefined) return '';
  return String(r2(v));
}

function toHHMM(t) {
  if (!t) return '';
  const d = new Date(t);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
}

function shortTime(hhmm) {
  if (!hhmm) return '';
  return hhmm.charAt(0) === '0' ? hhmm.slice(1) : hhmm;
}

function timeValue(s) {
  const t = String(s || '').trim().split(':');
  if (t.length < 2 || t[0] === '' || isNaN(Number(t[0])) || isNaN(Number(t[1]))) return null;
  return new Date(Date.UTC(1970, 0, 1, Number(t[0]), Number(t[1])));
}

function num(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(v);
  return isNaN(n) ? null : n;
}

function deptOf(teamId) {
  return Number(teamId) === RULES.cbTeamId ? 'C&B' : 'FIX';
}

function refKey(ref) {
  return String(ref || '').trim().toUpperCase();
}

const TEAM_IDS = { 'Team 1': 1, 'Team 2': 2, 'Team 3': 3, 'Team 4': 4, 'Team 5': 5, 'Team 6': 6, 'Team 7': 7, 'Team 8': 8, 'C&B': 9 };
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    const chunks = [];
    req.on('data', function (c) {
      size += c.length;
      if (size > limit) { reject(new Error('Upload too big')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}

function parseCsv(text) {
  // Simple CSV reader: handles quoted fields, commas and doubled quotes inside quotes.
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  if (rows.length === 0) return [];
  const head = rows[0].map(function (h) { return h.trim(); });
  return rows.slice(1).map(function (r) {
    const o = {};
    for (let k = 0; k < head.length; k++) o[head[k]] = r[k] === undefined ? '' : r[k];
    return o;
  });
}

// ---------- Production Board (read only; cached until the next history load) ----------
let boardCache = null;

async function getBoard() {
  if (boardCache) return boardCache;
  const pool = await getPool();
  const r = await pool.request().query(
    'SELECT id, cast_date, job_number, ref, fix_hrs, cb_hrs, reo_kg FROM production_items WHERE removed = 0 ORDER BY cast_date, bed_row');
  const items = [];
  const byRef = {};
  r.recordset.forEach(function (x) {
    const it = {
      id: x.id, cast: isoDate(x.cast_date), job: x.job_number, ref: String(x.ref).trim(), key: refKey(x.ref),
      fix: Number(x.fix_hrs) || 0, cb: Number(x.cb_hrs) || 0, kg: x.reo_kg === null ? null : r2(x.reo_kg)
    };
    items.push(it);
    if (!byRef[it.key]) byRef[it.key] = [];
    byRef[it.key].push(it);
  });
  boardCache = { items: items, byRef: byRef };
  return boardCache;
}

function hrsFor(item, dept) {
  return dept === 'C&B' ? item.cb : item.fix;
}

// The Production Board budget for one Ref in one plan week (pilot rules).
function boardBudget(board, key, dept, week) {
  const hits = board.byRef[key];
  if (!hits || hits.length === 0) return null;
  const nearStart = addDays(week, -7 * RULES.nearWeeks);
  const nearEnd = addDays(week, 6 + 7 * RULES.nearWeeks);
  let use = hits.filter(function (h) { return h.cast >= nearStart && h.cast <= nearEnd; });
  let outside = false;
  if (use.length === 0) {
    const farStart = addDays(week, -7 * RULES.lookBackWeeks);
    const farEnd = addDays(week, 6 + 7 * RULES.lookAheadWeeks);
    const far = hits.filter(function (h) { return h.cast >= farStart && h.cast <= farEnd; });
    if (far.length === 0) return null;
    let best = far[0];
    far.forEach(function (h) { if (Math.abs(dayDiff(h.cast, week)) < Math.abs(dayDiff(best.cast, week))) best = h; });
    use = far.filter(function (h) { return h.cast === best.cast; });
    outside = true;
  }
  let hrs = 0;
  let kg = 0;
  use.forEach(function (h) { hrs += hrsFor(h, dept); kg += h.kg || 0; });
  return { hrs: r2(hrs), job: use[0].job, cast: use[0].cast, itemId: use[0].id, kg: r2(kg), outside: outside };
}

// ---------- named functions (the screens and, later, the AI agent call these) ----------
async function getStatus() {
  const pool = await getPool();
  const r = await pool.request().query(
    'SELECT (SELECT COUNT(*) FROM reo_teams) AS teams,' +
    ' (SELECT COUNT(*) FROM jobs) AS jobs,' +
    ' (SELECT COUNT(*) FROM production_items) AS items,' +
    ' (SELECT COUNT(*) FROM reo_plan_entries) AS entries,' +
    ' (SELECT COUNT(DISTINCT week_monday) FROM reo_plan_entries) AS weeks,' +
    ' (SELECT MIN(cast_date) FROM production_items) AS first_cast,' +
    ' (SELECT MAX(cast_date) FROM production_items) AS last_cast,' +
    " (SELECT COUNT(*) FROM audit_log WHERE table_name = 'reo_plan_entries') AS changes");
  return r.recordset[0];
}

async function getTeams() {
  const pool = await getPool();
  const r = await pool.request().query('SELECT id, name, dept FROM reo_teams ORDER BY id');
  return r.recordset;
}

// Weeks with entries, plus the week after the latest so a new week can be planned.
async function getPlannerWeeks() {
  const pool = await getPool();
  const r = await pool.request().query('SELECT DISTINCT week_monday FROM reo_plan_entries ORDER BY week_monday');
  const weeks = r.recordset.map(function (x) { return isoDate(x.week_monday); });
  if (weeks.length > 0) weeks.push(addDays(weeks[weeks.length - 1], 7));
  return weeks;
}

function entryOut(e, week) {
  return {
    id: e.id, day: dayDiff(e.work_date, week), work_date: isoDate(e.work_date), team_id: e.team_id, dept: deptOf(e.team_id),
    ref: e.ref || '', start: toHHMM(e.start_time),
    budget: e.budget_hours === null ? null : r2(e.budget_hours),
    est: e.est_hours === null ? null : r2(e.est_hours),
    actual: e.actual_hours === null ? null : r2(e.actual_hours),
    rework: e.rework_hours === null ? null : r2(e.rework_hours),
    kg: e.reo_kg === null ? null : r2(e.reo_kg),
    source: e.source, created_by: e.created_by || ''
  };
}

async function getPlannerWeek(week) {
  const pool = await getPool();
  const r = await pool.request()
    .input('w', sql.Date, new Date(week))
    .query('SELECT id, work_date, team_id, ref, start_time, budget_hours, est_hours, actual_hours, rework_hours, reo_kg,' +
      ' source, created_by FROM reo_plan_entries WHERE week_monday = @w ORDER BY work_date, team_id, start_time, id');
  return r.recordset.map(function (e) { return entryOut(e, week); });
}

function checkKeyFor(e) {
  return e.dept + '|' + (e.ref === '' ? 'NOREF#' + e.id : refKey(e.ref));
}

// Budget check for a week: each Ref (per FIX / C&B) planned total vs the Production Board.
async function checkWeek(week, entries) {
  if (!entries) entries = await getPlannerWeek(week);
  const board = await getBoard();
  const groups = {};
  const order = [];
  entries.forEach(function (e) {
    const gk = checkKeyFor(e);
    if (!groups[gk]) { groups[gk] = { key: gk, dept: e.dept, ref: e.ref, planned: 0, where: [] }; order.push(gk); }
    groups[gk].planned += Number(e.budget) || 0;
    groups[gk].where.push({ id: e.id, day: e.day, team_id: e.team_id, budget: e.budget });
  });
  const checks = {};
  const counts = { match: 0, over: 0, under: 0, notfound: 0, noref: 0 };
  order.forEach(function (gk) {
    const g = groups[gk];
    g.planned = r2(g.planned);
    if (g.ref === '') {
      g.status = 'noref'; g.label = 'No Ref yet'; g.board = null; g.diff = null;
    } else {
      const b = boardBudget(board, refKey(g.ref), g.dept, week);
      if (!b) {
        g.status = 'notfound'; g.label = 'Not on the Production Board'; g.board = null; g.diff = null;
      } else {
        g.board = b.hrs; g.job = b.job; g.cast = b.cast; g.outside = b.outside;
        g.diff = r2(g.planned - b.hrs);
        if (Math.abs(g.diff) <= RULES.matchTolerance) { g.status = 'match'; g.label = 'Matches budget'; }
        else if (g.diff > 0) { g.status = 'over'; g.label = 'Over by ' + g.diff + ' hrs'; }
        else { g.status = 'under'; g.label = 'Under by ' + r2(-g.diff) + ' hrs'; }
      }
    }
    counts[g.status]++;
    checks[gk] = g;
  });
  return { checks: checks, counts: counts };
}

async function getPlan(week) {
  const weeks = await getPlannerWeeks();
  if (!isMonday(week)) week = weeks.length > 1 ? weeks[weeks.length - 2] : (weeks[0] || '');
  if (weeks.indexOf(week) < 0) { weeks.push(week); weeks.sort(); }
  const teams = await getTeams();
  const entries = week ? await getPlannerWeek(week) : [];
  const check = week ? await checkWeek(week, entries) : { checks: {}, counts: {} };
  entries.forEach(function (e) { e.check = checkKeyFor(e); });
  return { week: week, weeks: weeks, teams: teams, entries: entries, checks: check.checks, counts: check.counts, rules: RULES };
}

// Production Board panels Emerson can pick for a week and team.
async function searchBoard(week, teamId, q) {
  if (!isMonday(week)) throw new Error('Pick a week first.');
  const dept = deptOf(teamId);
  const board = await getBoard();
  const entries = await getPlannerWeek(week);
  const plannedByKey = {};
  entries.forEach(function (e) {
    if (e.dept !== dept || e.ref === '') return;
    const k = refKey(e.ref);
    plannedByKey[k] = r2((plannedByKey[k] || 0) + (Number(e.budget) || 0));
  });
  const query = refKey(q);
  const nearStart = addDays(week, -7 * RULES.nearWeeks);
  const nearEnd = addDays(week, 6 + 7 * RULES.nearWeeks);
  function matches(it) {
    return hrsFor(it, dept) > 0 && (query === '' || it.key.indexOf(query) >= 0 || refKey(it.job).indexOf(query) >= 0);
  }
  // Panels cast this week first, then the week either side
  let list = board.items.filter(function (it) { return it.cast >= nearStart && it.cast <= nearEnd && matches(it); });
  list.sort(function (a, b) { return Math.abs(dayDiff(a.cast, addDays(week, 3))) - Math.abs(dayDiff(b.cast, addDays(week, 3))); });
  let outside = false;
  if (list.length === 0 && query !== '') {
    list = board.items.filter(matches);
    outside = true;
  }
  // One row per Ref (a Ref cast over several beds or days shows once, with its combined budget)
  const seen = {};
  const out = [];
  list.forEach(function (it) {
    if (seen[it.key] || out.length >= 40) return;
    seen[it.key] = true;
    const b = boardBudget(board, it.key, dept, week);
    if (!b) return;
    const planned = plannedByKey[it.key] || 0;
    out.push({ ref: it.ref, job: b.job, cast: b.cast, kg: b.kg, hrs: b.hrs, planned: planned, left: r2(Math.max(0, b.hrs - planned)), outside: b.outside });
  });
  return { dept: dept, outside: outside, results: out };
}

async function writeAudit(tx, who, recordId, before, after) {
  await new sql.Request(tx)
    .input('who', sql.NVarChar(200), who)
    .input('id', sql.NVarChar(100), String(recordId))
    .input('before', sql.NVarChar(sql.MAX), before ? JSON.stringify(before) : null)
    .input('after', sql.NVarChar(sql.MAX), after ? JSON.stringify(after) : null)
    .query("INSERT INTO audit_log (who, table_name, record_id, before_json, after_json) VALUES (@who, 'reo_plan_entries', @id, @before, @after)");
}

function cleanNumbers(d) {
  const out = {};
  const fields = [['budget', 'Budget'], ['est', 'Est'], ['actual', 'Actual'], ['rework', 'Rework'], ['kg', 'KG']];
  fields.forEach(function (f) {
    const v = d[f[0]];
    if (v === undefined || v === null || String(v).trim() === '') { out[f[0]] = null; return; }
    const n = Number(v);
    if (isNaN(n) || n < 0) throw new Error(f[1] + ' must be a number, 0 or more.');
    out[f[0]] = r2(n);
  });
  if (d.start !== undefined && d.start !== null && String(d.start).trim() !== '' && !timeValue(d.start)) throw new Error('Start time must look like 07:00.');
  out.start = String(d.start || '').trim();
  return out;
}

async function getEntry(pool, id) {
  const r = await pool.request().input('id', sql.Int, id).query(
    'SELECT id, week_monday, work_date, team_id, ref, start_time, budget_hours, est_hours, actual_hours, rework_hours, reo_kg,' +
    ' source, created_by FROM reo_plan_entries WHERE id = @id');
  if (r.recordset.length === 0) return null;
  const e = r.recordset[0];
  return entryOut(e, isoDate(e.week_monday));
}

async function addEntry(d, who) {
  const week = String(d.week || '');
  const day = Number(d.day);
  const teamId = Number(d.team_id);
  if (!isMonday(week)) throw new Error('Pick a week.');
  if (!(day >= 0 && day <= 6)) throw new Error('Pick a day.');
  if (!(teamId >= 1 && teamId <= 9)) throw new Error('Pick a team.');
  const n = cleanNumbers(d);
  if (n.budget === null) throw new Error('Budget hours are needed.');
  const ref = String(d.ref || '').trim();
  const dept = deptOf(teamId);
  let itemId = null;
  if (ref !== '') {
    const b = boardBudget(await getBoard(), refKey(ref), dept, week);
    if (!b) throw new Error(ref + ' is not on the Production Board near this week, so it can\'t be planned.');
    itemId = b.itemId;
  }
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const r = await new sql.Request(tx)
      .input('w', sql.Date, new Date(week))
      .input('d', sql.Date, new Date(addDays(week, day)))
      .input('t', sql.Int, teamId)
      .input('ref', sql.NVarChar(100), ref === '' ? null : ref)
      .input('b', sql.Decimal(8, 2), n.budget)
      .input('item', sql.Int, itemId)
      .input('who', sql.NVarChar(200), who)
      .input('start', sql.Time(0), timeValue(n.start))
      .input('est', sql.Decimal(8, 2), n.est)
      .input('act', sql.Decimal(8, 2), n.actual)
      .input('rw', sql.Decimal(8, 2), n.rework)
      .input('kg', sql.Decimal(12, 2), n.kg)
      .query("INSERT INTO reo_plan_entries (week_monday, work_date, team_id, ref, budget_hours, production_item_id, source, created_by," +
        " start_time, est_hours, actual_hours, rework_hours, reo_kg) OUTPUT INSERTED.id" +
        " VALUES (@w, @d, @t, @ref, @b, @item, 'screen', @who, @start, @est, @act, @rw, @kg)");
    const id = r.recordset[0].id;
    const after = { id: id, week: week, day: day, team_id: teamId, ref: ref, start: n.start, budget: n.budget, est: n.est, actual: n.actual, rework: n.rework, kg: n.kg };
    await writeAudit(tx, who, id, null, after);
    await tx.commit();
    return after;
  } catch (e) {
    try { await tx.rollback(); } catch (e2) { /* already rolled back */ }
    throw e;
  }
}

async function updateEntry(id, d, who) {
  const pool = await getPool();
  const before = await getEntry(pool, id);
  if (!before) throw new Error('That entry no longer exists.');
  const merged = {};
  ['start', 'budget', 'est', 'actual', 'rework', 'kg'].forEach(function (k) { merged[k] = d[k] === undefined ? before[k] : d[k]; });
  const n = cleanNumbers(merged);
  if (n.budget === null) throw new Error('Budget hours are needed.');
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx)
      .input('id', sql.Int, id)
      .input('b', sql.Decimal(8, 2), n.budget)
      .input('start', sql.Time(0), timeValue(n.start))
      .input('est', sql.Decimal(8, 2), n.est)
      .input('act', sql.Decimal(8, 2), n.actual)
      .input('rw', sql.Decimal(8, 2), n.rework)
      .input('kg', sql.Decimal(12, 2), n.kg)
      .query('UPDATE reo_plan_entries SET budget_hours = @b, start_time = @start, est_hours = @est, actual_hours = @act,' +
        ' rework_hours = @rw, reo_kg = @kg WHERE id = @id');
    const after = Object.assign({}, before, n);
    await writeAudit(tx, who, id, before, after);
    await tx.commit();
    return after;
  } catch (e) {
    try { await tx.rollback(); } catch (e2) { /* already rolled back */ }
    throw e;
  }
}

async function deleteEntry(id, who) {
  const pool = await getPool();
  const before = await getEntry(pool, id);
  if (!before) throw new Error('That entry no longer exists.');
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    await new sql.Request(tx).input('id', sql.Int, id).query('DELETE FROM reo_plan_entries WHERE id = @id');
    await writeAudit(tx, who, id, before, null);
    await tx.commit();
    return { removed: id };
  } catch (e) {
    try { await tx.rollback(); } catch (e2) { /* already rolled back */ }
    throw e;
  }
}

async function loadHistory(files, who) {
  const items = parseCsv(files.production_items || '');
  const entries = parseCsv(files.reo_plan_entries || '');
  const issues = parseCsv(files.sync_issues || '');
  if (items.length === 0 || entries.length === 0) {
    throw new Error('Both production_items.csv and reo_plan_entries.csv are needed.');
  }

  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    // Start clean: this is a one-off history load for the demo.
    await new sql.Request(tx).query(
      'DELETE FROM reo_plan_entries; DELETE FROM production_items; DELETE FROM jobs;' +
      ' DELETE FROM sync_issues; DELETE FROM sync_runs;');

    const run = await new sql.Request(tx)
      .input('who', sql.NVarChar(200), who)
      .query("INSERT INTO sync_runs (started_at, result, note) OUTPUT INSERTED.id VALUES (SYSUTCDATETIME(), 'running', 'History load from workbook copies by ' + @who)");
    const runId = run.recordset[0].id;

    // Jobs
    const jobDates = {};
    items.forEach(function (it) {
      const j = jobDates[it.job] || { first: it.cast_date, last: it.cast_date };
      if (it.cast_date < j.first) j.first = it.cast_date;
      if (it.cast_date > j.last) j.last = it.cast_date;
      jobDates[it.job] = j;
    });
    const jobs = new sql.Table('jobs');
    jobs.columns.add('job_number', sql.NVarChar(50), { nullable: false });
    jobs.columns.add('first_seen', sql.Date, { nullable: true });
    jobs.columns.add('last_seen', sql.Date, { nullable: true });
    Object.keys(jobDates).forEach(function (j) {
      jobs.rows.add(j, new Date(jobDates[j].first), new Date(jobDates[j].last));
    });
    await new sql.Request(tx).bulk(jobs);

    // Production Board items
    const pi = new sql.Table('production_items');
    pi.columns.add('cast_date', sql.Date, { nullable: false });
    pi.columns.add('bed_row', sql.Int, { nullable: false });
    pi.columns.add('job_number', sql.NVarChar(50), { nullable: false });
    pi.columns.add('ref', sql.NVarChar(100), { nullable: false });
    ['m3', 'cb_hrs', 'fix_hrs', 'chip_hrs', 'pro_hrs', 'fin_hrs', 'yard_hrs'].forEach(function (c) {
      pi.columns.add(c, sql.Decimal(12, 4), { nullable: true });
    });
    pi.columns.add('dollars', sql.Decimal(14, 2), { nullable: true });
    pi.columns.add('reo_kg', sql.Decimal(12, 4), { nullable: true });
    pi.columns.add('lm', sql.Decimal(12, 4), { nullable: true });
    pi.columns.add('source_cell', sql.NVarChar(20), { nullable: true });
    items.forEach(function (it) {
      pi.rows.add(new Date(it.cast_date), Number(it.bed_row), it.job, it.ref,
        num(it.m3), num(it.cb), num(it.fix), num(it.chip), num(it.pro), num(it.fin), num(it.yard),
        num(it.dollars), num(it.reo_kg), num(it.lm), it.source_cell);
    });
    await new sql.Request(tx).bulk(pi);

    // Reo Planner history: Budget, Est, Actual, Rework hours and KG per entry
    const pe = new sql.Table('reo_plan_entries');
    pe.columns.add('week_monday', sql.Date, { nullable: false });
    pe.columns.add('work_date', sql.Date, { nullable: false });
    pe.columns.add('team_id', sql.Int, { nullable: false });
    pe.columns.add('ref', sql.NVarChar(100), { nullable: true });
    pe.columns.add('budget_hours', sql.Decimal(8, 2), { nullable: true });
    pe.columns.add('source', sql.NVarChar(20), { nullable: false });
    pe.columns.add('source_cell', sql.NVarChar(40), { nullable: true });
    pe.columns.add('created_by', sql.NVarChar(200), { nullable: true });
    pe.columns.add('start_time', sql.Time(0), { nullable: true });
    pe.columns.add('est_hours', sql.Decimal(8, 2), { nullable: true });
    pe.columns.add('actual_hours', sql.Decimal(8, 2), { nullable: true });
    pe.columns.add('rework_hours', sql.Decimal(8, 2), { nullable: true });
    pe.columns.add('reo_kg', sql.Decimal(12, 2), { nullable: true });
    let skipped = 0;
    entries.forEach(function (e) {
      const team = TEAM_IDS[e.team];
      if (!team) { skipped++; return; }
      pe.rows.add(new Date(e.week_monday), new Date(e.work_date), team, e.ref === '' ? null : e.ref,
        num(e.budget_hours), 'history', e.source_cell, who, timeValue(e.start_time),
        num(e.est_hours), num(e.actual_hours), num(e.rework_hours), num(e.reo_kg));
    });
    await new sql.Request(tx).bulk(pe);

    // Flagged Production Board rows
    for (let i = 0; i < issues.length; i++) {
      const s = issues[i];
      await new sql.Request(tx)
        .input('run', sql.Int, runId)
        .input('d', sql.Date, s.cast_date ? new Date(s.cast_date) : null)
        .input('cell', sql.NVarChar(20), s.cell)
        .input('reason', sql.NVarChar(200), s.reason)
        .input('contents', sql.NVarChar(400), s.contents)
        .query('INSERT INTO sync_issues (run_id, cast_date, cell, reason, contents) VALUES (@run, @d, @cell, @reason, @contents)');
    }

    await new sql.Request(tx)
      .input('id', sql.Int, runId)
      .input('read', sql.Int, items.length + entries.length)
      .input('loaded', sql.Int, items.length + entries.length - skipped)
      .input('flagged', sql.Int, issues.length)
      .query("UPDATE sync_runs SET finished_at = SYSUTCDATETIME(), result = 'ok', rows_read = @read, rows_loaded = @loaded, rows_flagged = @flagged WHERE id = @id");

    await new sql.Request(tx)
      .input('who', sql.NVarChar(200), who)
      .input('after', sql.NVarChar(sql.MAX), JSON.stringify({ items: items.length, entries: entries.length - skipped, issues: issues.length }))
      .query("INSERT INTO audit_log (who, table_name, record_id, after_json) VALUES (@who, 'history_load', 'all', @after)");

    await tx.commit();
    boardCache = null;
    return { jobs: Object.keys(jobDates).length, items: items.length, entries: entries.length - skipped, skipped: skipped, issues: issues.length };
  } catch (e) {
    try { await tx.rollback(); } catch (e2) { /* already rolled back */ }
    throw e;
  }
}

// ---------- pages ----------
const BRAND = { navy: '#253C5A', grey: '#C6C7C9', light: '#F0F1F2' };
const FONT_LINK = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
  '<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@300;400;500;600&display=swap" rel="stylesheet">';
const BASE_CSS =
  'body{margin:0;background:#F0F1F2;font-family:Poppins,"Segoe UI",Arial,sans-serif;color:#1F2328;font-weight:400}' +
  'a{color:#253C5A}' +
  'h1,h2{font-weight:500;color:#1F2328}' +
  '.top{background:#fff;padding:14px 28px;display:flex;flex-wrap:wrap;align-items:center;gap:18px;border-bottom:1px solid #E3E4E6}' +
  '.top .logo{height:34px;width:auto;display:block}' +
  '.top .app{font-size:13px;color:#253C5A;font-weight:500;padding-left:16px;border-left:1px solid #C6C7C9;line-height:1.3}' +
  '.top .app span{display:block;font-size:11px;color:#6B6E73;font-weight:300}' +
  '.top nav{display:flex;gap:22px;margin-left:auto;flex-wrap:wrap;align-items:center}' +
  '.top nav a{color:#1F2328;text-decoration:none;font-size:14px;font-weight:300;padding:4px 0;border-bottom:1px solid transparent;letter-spacing:.02em}' +
  '.top nav a:hover{border-bottom-color:#C6C7C9}' +
  '.top nav a.on{border-bottom-color:#1F2328;font-weight:400}' +
  '.top nav a.cta{background:#253C5A;color:#fff;border-radius:999px;padding:9px 20px;font-weight:500;font-size:12px;text-transform:uppercase;letter-spacing:.04em;border:none}' +
  '.top nav a.cta.on,.top nav a.cta:hover{background:#1A2C44}' +
  '.main{padding:24px 28px 40px}' +
  '.card{background:#fff;border:1px solid #E3E4E6;border-radius:16px;padding:22px}' +
  'table.kv{border-collapse:collapse}table.kv td,table.kv th{padding:6px 12px;border-bottom:1px solid #eee;text-align:left;font-weight:400}table.kv th{font-weight:500}' +
  '.ok{color:#166534}.bad{color:#B91C1C}' +
  'button,input,select{font-family:inherit}button{cursor:pointer}' +
  'button:focus-visible,input:focus,select:focus,a:focus-visible{outline:2px solid #253C5A;outline-offset:2px}';

function page(title, active, body, extraHead) {
  const links = [['/week', 'Week view'], ['/status', 'Status'], ['/load', 'Load data'], ['/', 'Plan']];
  let nav = '';
  links.forEach(function (l) {
    const cls = (l[0] === '/' ? 'cta' : '') + (l[0] === active ? ' on' : '');
    nav += '<a href="' + l[0] + '"' + (cls.trim() ? ' class="' + cls.trim() + '"' : '') + (l[0] === active ? ' aria-current="page"' : '') + '>' + l[1] + '</a>';
  });
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + esc(title) + ' · Reo Planner · Precast HQ</title>' + FONT_LINK + '<style>' + BASE_CSS + '</style>' + (extraHead || '') + '</head><body>' +
    '<header class="top"><a href="/" aria-label="Reo Planner home"><img class="logo" src="/logo.png" alt="Precast HQ"></a>' +
    '<div class="app">Reo Planner<span>Demo</span></div><nav aria-label="Pages">' + nav + '</nav></header>' +
    '<main class="main">' + body + '</main></body></html>';
}

async function statusPage() {
  try {
    const s = await getStatus();
    const fmt = function (d) { return d ? isoDate(d) : '-'; };
    return page('Status', '/status', '<div class="card" style="max-width:760px"><h1 style="margin-top:0">Status</h1>' +
      '<p class="ok">Database ' + esc(dbConfig.database) + ' connected.</p>' +
      '<table class="kv"><tr><th>Reo teams</th><td>' + s.teams + '</td></tr>' +
      '<tr><th>Jobs</th><td>' + s.jobs + '</td></tr>' +
      '<tr><th>Production Board items</th><td>' + s.items + ' (' + fmt(s.first_cast) + ' to ' + fmt(s.last_cast) + ')</td></tr>' +
      '<tr><th>Reo Planner entries</th><td>' + s.entries + ' across ' + s.weeks + ' weeks</td></tr>' +
      '<tr><th>Changes logged</th><td>' + s.changes + '</td></tr></table></div>');
  } catch (e) {
    return page('Status', '/status', '<div class="card"><h1 style="margin-top:0">Status</h1><p class="bad">Database problem: ' + esc(e.message) + '</p></div>');
  }
}

const COLS = [
  { key: 'budget', label: 'Budget' },
  { key: 'est', label: 'Est' },
  { key: 'actual', label: 'Actual' },
  { key: 'rework', label: 'Rework' },
  { key: 'kg', label: 'KG' }
];

const CHIP_CSS =
  '.chip{border-radius:999px;padding:3px 10px;font-size:12px;font-weight:500;white-space:nowrap}' +
  '.c-match{background:#DCFCE7;color:#14532D}.c-over,.c-notfound{background:#FEE2E2;color:#7F1D1D}' +
  '.c-under,.c-noref{background:#FEF3C7;color:#78350F}.c-grey{background:#E5E7EB;color:#374151}';

async function weekPage(query) {
  const plan = await getPlan((query.get('week') || '').trim());
  if (!plan.week) return page('Week view', '/week', '<div class="card">No weeks loaded yet.</div>');
  const week = plan.week;
  const weeks = plan.weeks;
  const idx = weeks.indexOf(week);
  const teams = plan.teams;

  const days = {};
  plan.entries.forEach(function (e) {
    if (!days[e.day]) days[e.day] = {};
    if (!days[e.day][e.team_id]) days[e.day][e.team_id] = [];
    days[e.day][e.team_id].push(e);
  });

  function sumOf(list, key) {
    let t = 0; let any = false;
    list.forEach(function (e) { if (e[key] !== null && e[key] !== undefined) { t += Number(e[key]); any = true; } });
    return any ? t : null;
  }

  let head1 = '<tr><th class="day" rowspan="2">Day</th>';
  let head2 = '<tr>';
  teams.forEach(function (t) {
    head1 += '<th class="team" colspan="' + (COLS.length + 1) + '">' + esc(t.name) + '</th>';
    head2 += '<th class="tb">Ref</th>';
    COLS.forEach(function (c) { head2 += '<th class="n">' + c.label + '</th>'; });
  });
  head1 += '</tr>'; head2 += '</tr>';

  let weekRow = '<tr class="wk"><td class="day">Week total</td>';
  teams.forEach(function (t) {
    const list = plan.entries.filter(function (e) { return e.team_id === t.id; });
    weekRow += '<td class="tb"></td>';
    COLS.forEach(function (c) { weekRow += '<td class="n">' + fmtNum(sumOf(list, c.key)) + '</td>'; });
  });
  weekRow += '</tr>';

  let body = '';
  for (let d = 0; d < 7; d++) {
    if (d === 6 && !days[6]) continue;
    const byTeam = days[d] || {};
    let rows = 1;
    teams.forEach(function (t) { if (byTeam[t.id] && byTeam[t.id].length > rows) rows = byTeam[t.id].length; });
    const date = new Date(addDays(week, d));
    const label = DAY_NAMES[d] + ' ' + date.getUTCDate() + '/' + (date.getUTCMonth() + 1);
    for (let r = 0; r < rows; r++) {
      body += '<tr' + (r === 0 ? ' class="first"' : '') + '>';
      if (r === 0) body += '<td class="day" rowspan="' + (rows + 1) + '">' + label + '</td>';
      teams.forEach(function (t) {
        const e = (byTeam[t.id] || [])[r];
        const link = '/?week=' + week + '&day=' + d + '&team=' + t.id;
        if (!e) {
          body += '<td class="tb">' + (r === 0 ? '<a class="add" href="' + link + '" aria-label="Plan ' + esc(t.name) + ' ' + label + '">+</a>' : '') + '</td>';
          COLS.forEach(function () { body += '<td class="n"></td>'; });
          return;
        }
        const ck = plan.checks[e.check];
        const st = ck ? ck.status : 'match';
        const time = shortTime(e.start);
        body += '<td class="tb st-' + st + '" title="' + esc(ck ? ck.label : '') + '"><a href="' + link + '&entry=' + e.id + '">' +
          (time ? '<span class="tm">' + time + '</span> ' : '') + esc(e.ref || '(no Ref)') + '</a></td>';
        COLS.forEach(function (c) { body += '<td class="n">' + fmtNum(e[c.key]) + '</td>'; });
      });
      body += '</tr>';
    }
    body += '<tr class="tot">';
    teams.forEach(function (t) {
      const list = byTeam[t.id] || [];
      body += '<td class="tb">Total</td>';
      COLS.forEach(function (c) { body += '<td class="n">' + fmtNum(sumOf(list, c.key)) + '</td>'; });
    });
    body += '</tr>';
  }

  let opts = '';
  weeks.forEach(function (w) {
    const dt = new Date(w);
    opts += '<option value="' + w + '"' + (w === week ? ' selected' : '') + '>Week of ' +
      dt.getUTCDate() + '/' + (dt.getUTCMonth() + 1) + '/' + dt.getUTCFullYear() + '</option>';
  });
  const prev = idx > 0 ? '<a href="/week?week=' + weeks[idx - 1] + '">&larr; Previous</a>' : '<span class="off">&larr; Previous</span>';
  const next = idx < weeks.length - 1 ? '<a href="/week?week=' + weeks[idx + 1] + '">Next &rarr;</a>' : '<span class="off">Next &rarr;</span>';
  const c = plan.counts;

  const css = '<style>' + CHIP_CSS +
    '.bar{display:flex;flex-wrap:wrap;gap:16px;align-items:center;margin-bottom:12px}.bar select{font-size:14px;padding:7px 14px;border-radius:999px;border:1px solid #C6C7C9;background:#fff}.off{color:#9CA3AF}' +
    '.wrap{overflow-x:auto;border:1px solid #D1D5DB;border-radius:10px;background:#fff}' +
    'table.pl{border-collapse:collapse;font-size:12px;white-space:nowrap}' +
    'table.pl th,table.pl td{border:1px solid #E5E7EB;padding:3px 6px}' +
    'table.pl th{background:#253C5A;color:#fff;font-weight:500;text-align:center}' +
    'table.pl th.team{border-left:3px solid #fff}' +
    'table.pl .tb{border-left:3px solid #253C5A;min-width:110px}' +
    'table.pl .tb a{color:#1F2328;text-decoration:none}table.pl .tb a:hover{text-decoration:underline}' +
    'table.pl .tb a.add{color:#6B7280;font-weight:700;display:inline-block;padding:0 6px}' +
    'table.pl .n{text-align:right;min-width:42px}' +
    'table.pl .day{position:sticky;left:0;background:#F0F1F2;font-weight:600;min-width:80px;z-index:1}' +
    'table.pl th.day{background:#253C5A}' +
    'table.pl tr.first td{border-top:2px solid #253C5A}' +
    'table.pl tr.tot td{background:#E9ECF0;font-weight:600}' +
    'table.pl tr.wk td{background:#DDE3EA;font-weight:600}' +
    'table.pl td.st-over,table.pl td.st-notfound{background:#FEE2E2}' +
    'table.pl td.st-under,table.pl td.st-noref{background:#FEF3C7}' +
    '.tm{color:#6B7280}' +
    '</style>';

  return page('Week view', '/week',
    '<div class="bar"><h1 style="margin:0;font-size:24px">Week view</h1>' + prev +
    '<select aria-label="Week" onchange="location.href=\'/week?week=\'+this.value">' + opts + '</select>' + next +
    '<span>' + plan.entries.length + ' entries</span>' +
    '<span style="margin-left:auto;display:flex;gap:6px;flex-wrap:wrap">' +
    '<span class="chip c-match">' + (c.match || 0) + ' match</span>' +
    '<span class="chip c-over">' + (c.over || 0) + ' over</span>' +
    '<span class="chip c-under">' + (c.under || 0) + ' under</span>' +
    '<span class="chip c-notfound">' + (c.notfound || 0) + ' not on board</span>' +
    '<span class="chip c-noref">' + (c.noref || 0) + ' no Ref</span></span></div>' +
    '<p style="margin:0 0 10px;color:#4B5563;font-size:13px">Each Ref\'s budget for the week is checked against the Production Board. Red: over budget or not on the board. Amber: under budget or no Ref. Click a Ref to open it, or + to plan that team and day.</p>' +
    '<div class="wrap"><table class="pl"><thead>' + head1 + head2 + '</thead><tbody>' + weekRow + body + '</tbody></table></div>', css);
}

function planPage() {
  const css = '<style>' + CHIP_CSS +
    '.cols{display:flex;flex-wrap:wrap;gap:20px;align-items:flex-start}' +
    '.left{flex:999 1 560px;min-width:0;display:flex;flex-direction:column;gap:18px}' +
    '.right{flex:1 1 380px;min-width:0;display:flex;flex-direction:column;gap:16px}' +
    '.lbl{font-size:12px;font-weight:500;color:#6B6E73;text-transform:uppercase;letter-spacing:.06em;margin-bottom:6px;display:block}' +
    '.pills{display:flex;flex-wrap:wrap;gap:6px}' +
    '.pill{border:1px solid #C6C7C9;background:#fff;color:#1F2328;border-radius:12px;padding:8px 14px;font-size:14px;font-weight:500;min-height:44px;text-align:left}' +
    '.pill.on{background:#253C5A;border-color:#253C5A;color:#fff}' +
    '.pill small{display:block;font-size:11px;font-weight:400;opacity:.85}' +
    '.weekbar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}' +
    '.weekbar select{font-size:14px;padding:8px 14px;border-radius:999px;border:1px solid #C6C7C9;min-height:40px;background:#fff;color:#1F2328}' +
    'input.txt{width:100%;box-sizing:border-box;padding:11px 12px;border:1px solid #D1D5DB;border-radius:10px;font-size:14px;font-family:inherit}' +
    '.results{margin-top:8px;border:1px solid #E5E7EB;border-radius:10px;overflow:auto;max-height:340px}' +
    '.opt{display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;width:100%;text-align:left;border:none;border-bottom:1px solid #F0F1F3;padding:10px 14px;font-size:14px;min-height:44px;background:#fff;color:#1F2328}' +
    '.opt:hover{background:#F9FAFB}.opt.on{background:#E8EFF7;box-shadow:inset 3px 0 0 #253C5A}' +
    '.opt .r{font-weight:600;min-width:120px}.opt .g{color:#4B5563;min-width:80px}.opt .h{margin-left:auto;font-weight:600}' +
    '.empty{padding:14px;color:#4B5563;font-size:14px}' +
    '.sel{background:#F9FAFB;border:1px solid #E5E7EB;border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:12px}' +
    '.fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:10px}' +
    '.fields label{font-size:12px;color:#4B5563;font-weight:600;display:flex;flex-direction:column;gap:4px}' +
    '.fields input{padding:9px 10px;border:1px solid #D1D5DB;border-radius:8px;font-size:15px;font-family:inherit;width:100%;box-sizing:border-box;background:#fff}' +
    '.btn{background:#253C5A;color:#fff;border:none;border-radius:999px;padding:12px 24px;font-size:14px;font-weight:500;min-height:44px;letter-spacing:.02em}.btn:hover{background:#1A2C44}' +
    '.btn:disabled{opacity:.5;cursor:not-allowed}' +
    '.btn2{background:#fff;color:#253C5A;border:1px solid #C6C7C9;border-radius:999px;padding:8px 16px;font-size:14px;font-weight:500;min-height:40px}.btn2:hover{border-color:#253C5A}' +
    '.btn3{background:#fff;color:#B91C1C;border:1px solid #FCA5A5;border-radius:999px;padding:8px 16px;font-size:14px;font-weight:500;min-height:40px}' +
    '.note{border-radius:8px;padding:10px 12px;font-size:13px}' +
    '.n-red{background:#FEE2E2;color:#7F1D1D}.n-amber{background:#FEF3C7;color:#78350F}.n-green{background:#DCFCE7;color:#14532D}.n-grey{background:#F3F4F6;color:#374151}' +
    '.entry{border:1px solid #E5E7EB;border-radius:10px;padding:10px 12px;font-size:14px;display:flex;flex-direction:column;gap:8px;background:#fff}' +
    '.entry.open{border-color:#253C5A;box-shadow:0 0 0 1px #253C5A}' +
    '.entry .row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}' +
    '.entry .nums{font-size:12px;color:#4B5563}' +
    '.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#14532D;color:#fff;padding:12px 18px;border-radius:10px;font-size:14px;box-shadow:0 4px 16px rgba(0,0,0,.2);display:none;z-index:9;max-width:90vw}' +
    '.toast.err{background:#B91C1C}' +
    '.flag{display:flex;gap:8px;align-items:center;padding:8px 6px;border:none;border-bottom:1px solid #F0F1F3;font-size:13px;width:100%;background:none;text-align:left;color:#1F2328}' +
    '.flag:hover{background:#F9FAFB}' +
    '</style>';
  const body =
    '<div class="cols">' +
    '<section class="card left" aria-labelledby="planTitle">' +
    '  <div style="display:flex;flex-wrap:wrap;gap:12px;justify-content:space-between;align-items:flex-start">' +
    '    <div><h1 id="planTitle" style="margin:0;font-size:24px">Plan a panel</h1>' +
    '    <p style="margin:4px 0 0;color:#4B5563;font-size:14px">Pick the day, the team and the panel. Budget hours come from the Production Board.</p></div>' +
    '    <div class="weekbar"><button class="btn2" id="prevWeek" aria-label="Previous week">&larr;</button><select id="week" aria-label="Week"></select><button class="btn2" id="nextWeek" aria-label="Next week">&rarr;</button></div>' +
    '  </div>' +
    '  <div><div class="lbl">1 · Day</div><div class="pills" id="days" role="group" aria-label="Day"></div></div>' +
    '  <div><div class="lbl">2 · Team</div><div class="pills" id="teams" role="group" aria-label="Team"></div></div>' +
    '  <div><label for="search" class="lbl" id="searchLbl">3 · Panel</label>' +
    '    <input id="search" class="txt" placeholder="Type a Ref or job, e.g. PA7 or 1147" autocomplete="off">' +
    '    <div class="results" id="results"></div>' +
    '    <p style="margin:8px 0 0;font-size:13px;color:#4B5563"><button class="btn2" id="noRef" style="min-height:34px;padding:6px 12px">Add with no Ref yet</button> It stays flagged until it has a Ref.</p>' +
    '  </div>' +
    '  <div id="selBox"></div>' +
    '</section>' +
    '<aside class="right">' +
    '  <div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px"><h2 style="margin:0;font-size:17px" id="dtLabel"></h2><span style="font-size:13px;color:#4B5563" id="dtTotal"></span></div>' +
    '    <div id="entries" style="margin-top:12px;display:flex;flex-direction:column;gap:8px"></div></div>' +
    '  <div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px"><h2 style="margin:0;font-size:15px">This week vs the Production Board</h2><a href="/week" id="weekLink" style="font-size:13px;white-space:nowrap">Week view</a></div>' +
    '    <div id="counts" style="display:flex;flex-wrap:wrap;gap:6px;margin:10px 0"></div><div id="flags"></div></div>' +
    '</aside></div><div class="toast" id="toast" role="status" aria-live="polite"></div>' +
    '<script src="/plan.js"></script>';
  return page('Plan', '/', body, css);
}

function loadPage() {
  return page('Load data', '/load', '<div class="card" style="max-width:760px"><h1 style="margin-top:0">Load history</h1>' +
    '<p>Choose the three files: <b>production_items.csv</b>, <b>reo_plan_entries.csv</b> and <b>sync_issues.csv</b>. ' +
    'This replaces all history <b>and every entry made on the Plan screen</b>.</p>' +
    '<p><input type="file" id="files" multiple accept=".csv"></p>' +
    '<p><button id="go" style="background:#253C5A;color:#fff;border:none;border-radius:999px;padding:10px 22px;font-size:14px">Load</button></p><p id="msg"></p></div>' +
    '<script>' +
    'document.getElementById("go").onclick=async function(){' +
    ' var m=document.getElementById("msg");var f=document.getElementById("files").files;var body={};' +
    ' for(var i=0;i<f.length;i++){var n=f[i].name.toLowerCase();var t=await f[i].text();' +
    '  if(n.indexOf("production_items")>=0)body.production_items=t;' +
    '  else if(n.indexOf("reo_plan_entries")>=0)body.reo_plan_entries=t;' +
    '  else if(n.indexOf("sync_issues")>=0)body.sync_issues=t;}' +
    ' m.textContent="Loading...";' +
    ' var r=await fetch("/load",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});' +
    ' var j=await r.json();' +
    ' m.innerHTML=j.ok?"<span class=ok>Loaded: "+j.result.jobs+" jobs, "+j.result.items+" Production Board items, "+j.result.entries+" Reo Planner entries, "+j.result.issues+" flagged rows.</span> <a href=/status>See status</a>":"<span class=bad>"+j.error+"</span>";' +
    '};</script>');
}

// ---------- server ----------
function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

http.createServer(async function (req, res) {
  const url = req.url.split('?')[0];
  const query = new URLSearchParams(req.url.split('?')[1] || '');
  const who = req.headers['x-ms-client-principal-name'] || 'Glenn (demo)';
  try {
    // API
    if (url === '/api/plan' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, result: await getPlan((query.get('week') || '').trim()) });
      return;
    }
    if (url === '/api/search' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, result: await searchBoard((query.get('week') || '').trim(), Number(query.get('team')), query.get('q') || '') });
      return;
    }
    if (url === '/api/entries' && req.method === 'POST') {
      const d = JSON.parse(await readBody(req, 100000));
      sendJson(res, 200, { ok: true, result: await addEntry(d, who) });
      return;
    }
    const m = url.match(/^\/api\/entries\/(\d+)$/);
    if (m && req.method === 'PUT') {
      const d = JSON.parse(await readBody(req, 100000));
      sendJson(res, 200, { ok: true, result: await updateEntry(Number(m[1]), d, who) });
      return;
    }
    if (m && req.method === 'DELETE') {
      sendJson(res, 200, { ok: true, result: await deleteEntry(Number(m[1]), who) });
      return;
    }
    if (req.method === 'POST' && url === '/load') {
      const body = JSON.parse(await readBody(req, 10 * 1024 * 1024));
      sendJson(res, 200, { ok: true, result: await loadHistory(body, who) });
      return;
    }
    if (url === '/logo.png') {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'max-age=86400' });
      res.end(fs.readFileSync(path.join(__dirname, 'logo.png')));
      return;
    }
    if (url === '/plan.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(fs.readFileSync(path.join(__dirname, 'plan.js')));
      return;
    }
    // Pages
    let html;
    if (url === '/') html = planPage();
    else if (url === '/week' || url === '/planner') html = await weekPage(query);
    else if (url === '/status') html = await statusPage();
    else if (url === '/load') html = loadPage();
    else { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  } catch (e) {
    sendJson(res, 400, { ok: false, error: e.message });
  }
}).listen(process.env.PORT || 8080);

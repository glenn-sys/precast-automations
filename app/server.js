// Reo Planner app (Precast HQ). First live piece of the connected system.
// Pages:
//   /          goes to the Board
//   /plan      Plan form: the older way to add and edit entries (the Board links here to edit, as /?week=&day=&team=&entry=)
//   /board     Board: one day on a 15-minute timeline (teams across, Budget/Est/Actual/Rework lanes, flags)
//   /trends    Trends (Paul): budget vs actual by week, kg per hour, how each job ran, Actuals filled in, rework
//   /rework    Rework (Paul): every rework entry, with totals by reason, by job and by staff member
//   /week      Week view: whole week, all teams side by side, flags shown
//   /budget    Budget view (Paul): every panel in a week, planned vs Production Board budget, by job, Export to Excel
//   /status    Database and Production Board status
//   /load      Refresh the Production Board from a file or SharePoint; import history and staff from the Reo workbook
//   /approve   Approvals (switched off 16 Dec, see APPROVALS_ON): over-budget requests. View only, until Paul enters his 4-digit PIN (APPROVER_PIN setting) on that device
// API (the screens use these; the AI agent can use the same named functions later):
//   GET    /api/plan?week=YYYY-MM-DD           week entries + budget checks + staff
//   GET    /api/trends?weeks=N                 trends (0 = all weeks)
//   GET    /api/rework?weeks=N                 rework entries and totals (0 = all)
//   GET    /api/search?week=&team=&q=          Production Board panels to pick from
//   GET    /api/budget?week=&day=&dept=&show=  budget view (same data as /budget; /budget/export gives the Excel file)
//   POST   /api/entries                        add an entry. With a Ref, the budget is set from the Production Board; hours = a lower share
//   POST   /api/rework                         add rework to a panel: entry_id (or ref), work_date, team_id, start, hours, issue, who[]. Never uses the budget
//   PUT    /api/entries/:id                    change or move an entry (work_date, team_id, start). hours = a panel's share: down, or up to what's left
//   DELETE /api/entries/:id                    remove an entry
//   PUT    /api/crew                           set the staff (and their labour hours) for one team on one day
//   POST   /api/board/upload                   refresh the Production Board from an uploaded .xlsx (body = the file)
//   POST   /api/board/refresh                  refresh the Production Board from SharePoint now
//   POST   /api/reo/import                     make the app's copy match the Reo workbook (body = the file)
//   POST   /api/reo/sharepoint                 the same, read straight from SharePoint (REO_SHAREPOINT_URL). ?preview=1 lists the changes without making them
//   GET    /api/requests                       over-budget requests waiting for Paul, plus recent decisions
//   POST   /api/requests/:id/decide            Paul approves or declines ({ decision, note, pin }); needs Paul's PIN or his signed-in device
// Over budget (15 Dec): entries still save, but stay UNAPPROVED (red) until Paul approves on /approve with his PIN (APPROVER_PIN setting).
// Every add, change and remove is written to audit_log. Nothing ever writes to a workbook.
// The app reaches the database with its own Azure identity (no password).
const http = require('http');
const fs = require('fs');
const path = require('path');
const sql = require('mssql');
const reader = require('./board-reader');
const boardView = require('./board-view');
const trendsView = require('./trends-view');
const reworkIssues = require('./rework-issues');
const reworkView = require('./rework-view');
const { ensureSchema } = require('./schema');
const sharepoint = require('./sharepoint');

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

// Over-budget approvals are switched off (Glenn, 16 Dec): the budget is locked to the Production Board now, so they were just
// noise on the screens. Past requests stay in the database. To bring them back, set APPROVALS=on in Azure.
const APPROVALS_ON = process.env.APPROVALS === 'on';
RULES.approvals = APPROVALS_ON;

let poolPromise = null;
function getPool() {
  if (!poolPromise) {
    poolPromise = sql.connect(dbConfig)
      .then(function (pool) { return ensureSchema(pool).then(function () { return pool; }); })
      .catch(function (e) { poolPromise = null; throw e; });
  }
  return poolPromise;
}

const IS_TEST_DB = /-test$/.test(dbConfig.database);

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

function isBlank(v) {
  return v === undefined || v === null || String(v).trim() === '';
}

function deptOf(teamId) {
  return Number(teamId) === RULES.cbTeamId ? 'C&B' : 'FIX';
}

function refKey(ref) {
  return String(ref || '').trim().toUpperCase();
}

const TEAM_IDS = { 'Team 1': 1, 'Team 2': 2, 'Team 3': 3, 'Team 4': 4, 'Team 5': 5, 'Team 6': 6, 'Team 7': 7, 'Team 8': 8, 'C&B': 9 };
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function readBuffer(req, limit) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    const chunks = [];
    req.on('data', function (c) {
      size += c.length;
      if (size > limit) { reject(new Error('Upload too big')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', function () { resolve(Buffer.concat(chunks)); });
    req.on('error', reject);
  });
}

async function readBody(req, limit) {
  return (await readBuffer(req, limit)).toString('utf8');
}

// ---------- Production Board (read only; cached until the next refresh) ----------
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
    ' (SELECT COUNT(*) FROM production_items WHERE removed = 0) AS items,' +
    ' (SELECT COUNT(*) FROM reo_plan_entries) AS entries,' +
    ' (SELECT COUNT(DISTINCT week_monday) FROM reo_plan_entries) AS weeks,' +
    ' (SELECT COUNT(DISTINCT CONCAT(work_date, team_id)) FROM reo_crew_members) AS crew_days,' +
    ' (SELECT MIN(cast_date) FROM production_items WHERE removed = 0) AS first_cast,' +
    ' (SELECT MAX(cast_date) FROM production_items WHERE removed = 0) AS last_cast,' +
    " (SELECT COUNT(*) FROM audit_log WHERE table_name IN ('reo_plan_entries', 'reo_crew_members')) AS changes");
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
    rework_issue: e.rework_issue || '', rework_who: e.rework_who || '',
    source: e.source, created_by: e.created_by || ''
  };
}

// A rework bar: rework hours with no budget of their own. Like the workbook, it sits on its own day, team and time, and
// never counts as planned or uses up the panel's budget.
function isRework(e) {
  return e.budget === null && Number(e.rework) > 0;
}

async function getPlannerWeek(week) {
  const pool = await getPool();
  const r = await pool.request()
    .input('w', sql.Date, new Date(week))
    .query('SELECT id, work_date, team_id, ref, start_time, budget_hours, est_hours, actual_hours, rework_hours, reo_kg,' +
      ' rework_issue, rework_who, source, created_by FROM reo_plan_entries WHERE week_monday = @w ORDER BY work_date, team_id, start_time, id');
  return r.recordset.map(function (e) { return entryOut(e, week); });
}

function checkKeyFor(e) {
  return e.dept + '|' + (e.ref === '' ? 'NOREF#' + e.id : refKey(e.ref));
}

// Budget check for a week: each Ref (per FIX / C&B) planned total vs the Production Board.
// Over budget on a Ref planned on the Plan screen needs Paul's approval (15 Dec): it stays UNAPPROVED (status 'over',
// needsApproval) until Paul approves, then shows as 'approved'. Weeks loaded from the workbook (history) aren't asked about.
async function checkWeek(week, entries) {
  if (!entries) entries = await getPlannerWeek(week);
  const board = await getBoard();
  const requests = APPROVALS_ON ? await getLatestRequests(week) : {};
  const groups = {};
  const order = [];
  entries.forEach(function (e) {
    if (isRework(e)) return; // nothing to check against the budget
    const gk = checkKeyFor(e);
    if (!groups[gk]) { groups[gk] = { key: gk, dept: e.dept, ref: e.ref, planned: 0, where: [], screen: false }; order.push(gk); }
    groups[gk].planned += Number(e.budget) || 0;
    groups[gk].where.push({ id: e.id, day: e.day, team_id: e.team_id, budget: e.budget });
    if (e.source === 'screen') groups[gk].screen = true;
  });
  const checks = {};
  const counts = { match: 0, over: 0, under: 0, notfound: 0, noref: 0, approved: 0, unapproved: 0 };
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
        if (APPROVALS_ON && g.status === 'over' && (g.screen || week >= APPROVALS_FROM)) applyApproval(g, requests[g.dept + '|' + refKey(g.ref)]);
      }
    }
    counts[g.status]++;
    if (g.needsApproval) counts.unapproved++;
    checks[gk] = g;
  });
  return { checks: checks, counts: counts };
}

// Sets an over-budget Ref's approval state from its latest request.
function applyApproval(g, req) {
  g.request = req ? { id: req.id, status: req.status, planned: req.planned, reason: req.reason, note: req.note, decided_by: req.decided_by } : null;
  if (req && req.status === 'approved' && g.planned <= req.planned + RULES.matchTolerance) {
    g.status = 'approved';
    g.label = 'Approved over budget (+' + g.diff + ' hrs, ' + (req.decided_by || 'Paul') + ')';
    return;
  }
  g.needsApproval = true;
  if (req && req.status === 'declined') {
    g.approval = 'declined';
    g.label = 'DECLINED by ' + (req.decided_by || 'Paul') + ': over by ' + g.diff + ' hrs';
  } else if (req && req.status === 'approved') {
    g.approval = 'pending';
    g.label = 'UNAPPROVED: over by ' + g.diff + ' hrs (approved up to ' + req.planned + ')';
  } else {
    g.approval = 'pending';
    g.label = 'UNAPPROVED: over by ' + g.diff + ' hrs';
  }
}

// ---------- over-budget approvals (Paul) ----------
const APPROVER_NAME = process.env.APPROVER_NAME || 'Paul';
// From this week on, every overspend goes to Paul, whether planned in the app or in the Reo workbook (Glenn, 15 Dec).
// Earlier weeks are history: shown red, never asked about.
const APPROVALS_FROM = process.env.APPROVALS_FROM || '2026-12-14';

// Named function: make sure every overspend from APPROVALS_FROM on has a request, and withdraw ones back within budget.
// Runs after a workbook import, after each Production Board refresh, and when the app starts.
async function syncAllRequests(who) {
  const weeks = (await getPlannerWeeks()).filter(function (w) { return w >= APPROVALS_FROM; });
  let checked = 0;
  for (let i = 0; i < weeks.length; i++) {
    const seen = {};
    const entries = await getPlannerWeek(weeks[i]);
    for (let j = 0; j < entries.length; j++) {
      const e = entries[j];
      const k = e.dept + '|' + refKey(e.ref);
      if (!e.ref || seen[k]) continue;
      seen[k] = true;
      await syncBudgetRequest(weeks[i], e.dept, e.ref, who, null, false);
      checked++;
    }
  }
  return { weeks: weeks.length, refsChecked: checked };
}

async function syncAllQuietly(who) {
  if (!APPROVALS_ON) return null;
  try { return await syncAllRequests(who); } catch (e) { console.error('Approval requests not updated:', e.message); return null; }
}

function reqOut(x) {
  return {
    id: x.id, week: isoDate(x.week_monday), dept: x.dept, ref: x.ref, key: x.ref_key, board: r2(x.board_hours), planned: r2(x.planned_hours),
    extra: r2(x.planned_hours - x.board_hours), reason: x.reason || '', status: x.status, requested_by: x.requested_by || '',
    requested_at: x.requested_at, updated_at: x.updated_at, decided_by: x.decided_by || '', decided_at: x.decided_at, note: x.decision_note || ''
  };
}

// Latest request for each Ref (dept|REF) in a week.
async function getLatestRequests(week) {
  const pool = await getPool();
  const r = await pool.request().input('w', sql.Date, new Date(week)).query('SELECT * FROM budget_requests WHERE week_monday = @w ORDER BY id');
  const out = {};
  r.recordset.forEach(function (x) { out[x.dept + '|' + x.ref_key] = reqOut(x); });
  return out;
}

async function writeReqAudit(who, id, before, after) {
  const pool = await getPool();
  await new sql.Request(pool)
    .input('who', sql.NVarChar(200), who)
    .input('id', sql.NVarChar(100), String(id))
    .input('before', sql.NVarChar(sql.MAX), before ? JSON.stringify(before) : null)
    .input('after', sql.NVarChar(sql.MAX), after ? JSON.stringify(after) : null)
    .query("INSERT INTO audit_log (who, table_name, record_id, before_json, after_json) VALUES (@who, 'budget_requests', @id, @before, @after)");
}

// Named function: after an entry is added, changed or removed, keep Paul's request for that Ref up to date.
// Over budget and nothing pending: a new request. Pending: its hours (and reason, if given) are updated.
// Back within budget: a pending request is withdrawn. A decline stands until the hours or the reason change.
async function syncBudgetRequest(week, dept, ref, who, reason, budgetChanged) {
  if (!ref) return null;
  const key = refKey(ref);
  const b = boardBudget(await getBoard(), key, dept, week);
  if (!b) return null;
  let planned = 0;
  (await getPlannerWeek(week)).forEach(function (e) { if (e.dept === dept && refKey(e.ref) === key) planned += Number(e.budget) || 0; });
  planned = r2(planned);
  const over = planned - b.hrs > RULES.matchTolerance;
  const latest = (await getLatestRequests(week))[dept + '|' + key];
  const pool = await getPool();
  const why = String(reason || '').trim().slice(0, 400);
  if (!over) {
    if (latest && latest.status === 'pending') {
      await pool.request().input('id', sql.Int, latest.id)
        .query("UPDATE budget_requests SET status = 'withdrawn', decided_by = 'Reo Planner', decided_at = SYSUTCDATETIME()," +
          " decision_note = 'Back within budget', updated_at = SYSUTCDATETIME() WHERE id = @id");
      await writeReqAudit(who, latest.id, latest, Object.assign({}, latest, { status: 'withdrawn' }));
    }
    return null;
  }
  if (latest && latest.status === 'pending') {
    if (!why && latest.planned === planned && latest.board === b.hrs) return { id: latest.id, status: 'pending', extra: r2(planned - b.hrs) };
    await pool.request().input('id', sql.Int, latest.id).input('p', sql.Decimal(8, 2), planned).input('b', sql.Decimal(8, 2), b.hrs)
      .input('why', sql.NVarChar(400), why || null).input('who', sql.NVarChar(200), who)
      .query('UPDATE budget_requests SET planned_hours = @p, board_hours = @b, reason = COALESCE(@why, reason), requested_by = @who,' +
        ' updated_at = SYSUTCDATETIME() WHERE id = @id');
    const after = Object.assign({}, latest, { planned: planned, board: b.hrs, reason: why || latest.reason });
    await writeReqAudit(who, latest.id, latest, after);
    return { id: latest.id, status: 'pending', extra: r2(planned - b.hrs) };
  }
  if (latest && latest.status === 'approved' && planned <= latest.planned + RULES.matchTolerance) return { id: latest.id, status: 'approved' };
  if (latest && latest.status === 'declined' && !budgetChanged && !why) return { id: latest.id, status: 'declined' };
  const r = await pool.request()
    .input('w', sql.Date, new Date(week)).input('dept', sql.NVarChar(5), dept).input('ref', sql.NVarChar(100), ref)
    .input('key', sql.NVarChar(100), key).input('b', sql.Decimal(8, 2), b.hrs).input('p', sql.Decimal(8, 2), planned)
    .input('why', sql.NVarChar(400), why || null).input('who', sql.NVarChar(200), who)
    .query("INSERT INTO budget_requests (week_monday, dept, ref, ref_key, board_hours, planned_hours, reason, status, requested_by)" +
      " OUTPUT INSERTED.id VALUES (@w, @dept, @ref, @key, @b, @p, @why, 'pending', @who)");
  const id = r.recordset[0].id;
  await writeReqAudit(who, id, null, { id: id, week: week, dept: dept, ref: ref, board: b.hrs, planned: planned, reason: why, status: 'pending' });
  return { id: id, status: 'pending', extra: r2(planned - b.hrs) };
}

// Runs the sync without ever failing the save it follows (the entry is already saved and logged).
async function syncAfterSave(week, dept, ref, who, reason, budgetChanged) {
  if (!APPROVALS_ON) return null;
  try {
    return await syncBudgetRequest(week, dept, ref, who, reason, budgetChanged);
  } catch (e) {
    console.error('Approval request not updated:', e.message);
    return { status: 'error', error: e.message };
  }
}

// Paul approves with a 4-digit PIN (Glenn, 15 Dec). The PIN lives only in the app setting APPROVER_PIN (set in Azure,
// never in this repo). Entering it on /approve keeps that device signed in (a cookie holding a hash, not the PIN).
// After 5 wrong PINs, PIN entry is locked for 15 minutes.
const crypto = require('crypto');
const PIN_LOCK = { wrong: 0, until: 0 };

function approverPin() { return String(process.env.APPROVER_PIN || ''); }
function approverToken() { return crypto.createHash('sha256').update('reo-approver|' + approverPin()).digest('hex'); }
function same(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

// Checks a PIN typed in; counts wrong tries.
function checkPin(pin) {
  if (!approverPin()) throw new Error('Approvals are not switched on yet: the APPROVER_PIN setting hasn\'t been added in Azure.');
  if (Date.now() < PIN_LOCK.until) throw new Error('Too many wrong PINs. Try again in 15 minutes.');
  if (same(String(pin || '').trim(), approverPin())) { PIN_LOCK.wrong = 0; return true; }
  PIN_LOCK.wrong++;
  if (PIN_LOCK.wrong >= 5) { PIN_LOCK.wrong = 0; PIN_LOCK.until = Date.now() + 15 * 60000; throw new Error('Too many wrong PINs. Try again in 15 minutes.'); }
  throw new Error('Wrong PIN.');
}

// The signed-in cookie (or a PIN, for the API).
function isApprover(cred) {
  if (!approverPin() || !cred) return false;
  if (cred.token) return same(cred.token, approverToken());
  if (cred.pin) return checkPin(cred.pin);
  return false;
}

function cookieToken(req) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)reo_apv=([a-f0-9]{64})/);
  return m ? m[1] : '';
}

// Named function: requests waiting for Paul, plus the latest decisions.
async function getRequests() {
  const pool = await getPool();
  const p = await pool.request().query("SELECT * FROM budget_requests WHERE status = 'pending' ORDER BY week_monday, requested_at");
  const d = await pool.request().query("SELECT TOP 30 * FROM budget_requests WHERE status <> 'pending' ORDER BY COALESCE(decided_at, updated_at) DESC");
  const pending = p.recordset.map(reqOut);
  // Where each pending Ref is planned (days and teams), so Paul can see it on the Board
  const weeks = {};
  for (let i = 0; i < pending.length; i++) {
    const q = pending[i];
    if (!weeks[q.week]) weeks[q.week] = await getPlannerWeek(q.week);
    q.where = weeks[q.week].filter(function (e) { return e.dept === q.dept && refKey(e.ref) === q.key; })
      .map(function (e) { return { day: e.day, team_id: e.team_id, budget: e.budget, id: e.id }; });
  }
  return { pending: pending, decided: d.recordset.map(reqOut) };
}

// Named function: Paul approves or declines a pending request. Only his key can do this.
async function decideRequest(id, decision, note, cred) {
  if (!APPROVALS_ON) throw new Error('Approvals are switched off.');
  if (!isApprover(cred)) throw new Error('Only ' + APPROVER_NAME + ' can approve or decline: enter the PIN first.');
  if (decision !== 'approve' && decision !== 'decline') throw new Error('Choose approve or decline.');
  const pool = await getPool();
  const r = await pool.request().input('id', sql.Int, id).query('SELECT * FROM budget_requests WHERE id = @id');
  if (!r.recordset.length) throw new Error('That request no longer exists.');
  const before = reqOut(r.recordset[0]);
  if (before.status !== 'pending') throw new Error('That request has already been ' + before.status + '.');
  const status = decision === 'approve' ? 'approved' : 'declined';
  const why = String(note || '').trim().slice(0, 400);
  await pool.request().input('id', sql.Int, id).input('s', sql.NVarChar(20), status).input('who', sql.NVarChar(200), APPROVER_NAME)
    .input('note', sql.NVarChar(400), why || null)
    .query('UPDATE budget_requests SET status = @s, decided_by = @who, decided_at = SYSUTCDATETIME(), decision_note = @note,' +
      " updated_at = SYSUTCDATETIME() WHERE id = @id AND status = 'pending'");
  const after = Object.assign({}, before, { status: status, decided_by: APPROVER_NAME, note: why });
  await writeReqAudit(APPROVER_NAME, id, before, after);
  return after;
}

async function getPlan(week) {
  const weeks = await getPlannerWeeks();
  if (!isMonday(week)) week = weeks.length > 1 ? weeks[weeks.length - 2] : (weeks[0] || '');
  if (weeks.indexOf(week) < 0) { weeks.push(week); weeks.sort(); }
  const teams = await getTeams();
  const entries = week ? await getPlannerWeek(week) : [];
  const check = week ? await checkWeek(week, entries) : { checks: {}, counts: {} };
  entries.forEach(function (e) { e.check = isRework(e) ? 'REWORK' : checkKeyFor(e); });
  const crew = week ? await getCrewWeek(week) : [];
  return { week: week, weeks: weeks, teams: teams, entries: entries, crew: crew, checks: check.checks, counts: check.counts, rules: RULES };
}

// One panel, one budget (Paul, 15 Dec): where a panel's budget has already been placed, counted across weeks so the
// same panel can't be planned this week and again the next. Looks from 4 weeks before the cast date to 2 weeks after.
const PLACED_BEFORE = 28;
const PLACED_AFTER = 14;

async function getPlacedRange(from, to) {
  const pool = await getPool();
  const r = await pool.request().input('f', sql.Date, new Date(from)).input('t', sql.Date, new Date(to))
    .query('SELECT id, work_date, team_id, ref, budget_hours, reo_kg FROM reo_plan_entries WHERE ref IS NOT NULL AND work_date >= @f AND work_date <= @t' +
      ' AND (budget_hours IS NOT NULL OR ISNULL(rework_hours, 0) = 0) ORDER BY work_date, id');
  const by = {};
  r.recordset.forEach(function (x) {
    const k = deptOf(x.team_id) + '|' + refKey(x.ref);
    if (!by[k]) by[k] = [];
    by[k].push({ id: x.id, date: isoDate(x.work_date), team_id: x.team_id, hrs: Number(x.budget_hours) || 0, kg: Number(x.reo_kg) || 0 });
  });
  return by;
}

// Jobs do reuse panel numbers (e.g. two jobs a few weeks apart), and an entry only carries the Ref. So an entry is taken to be
// for the next one cast on or after its day, and isn't counted when that is another job's panel.
// b is the panel's board budget (from boardBudget). exceptId leaves one entry out (the one being changed).
function placedFor(by, dept, key, b, board, exceptId) {
  const from = addDays(b.cast, -PLACED_BEFORE);
  const to = addDays(b.cast, PLACED_AFTER);
  const casts = board.byRef[key] || []; // in cast date order
  const list = (by[dept + '|' + key] || []).filter(function (x) {
    if (x.date < from || x.date > to || x.id === exceptId) return false;
    const next = casts.filter(function (c) { return c.cast >= x.date; });
    if (!next.length) return casts[casts.length - 1].job === b.job;
    return next.some(function (c) { return c.cast === next[0].cast && c.job === b.job; });
  });
  let hrs = 0;
  let kg = 0;
  list.forEach(function (x) { hrs += x.hrs; kg += x.kg; });
  return { list: list, hrs: r2(hrs), kg: r2(kg) };
}

function placedText(list, teamNames) {
  const withHrs = list.filter(function (x) { return x.hrs > 0; }); // leaves out Est-only lines from the workbook
  return (withHrs.length ? withHrs : list).map(function (x) {
    return castLabel(x.date) + ' ' + (teamNames[x.team_id] || '') + ' (' + r2(x.hrs) + ' hrs)';
  }).join(', ');
}

// The first place a panel is planned, so the Board can jump to it.
function placedAt(list) {
  const x = list.filter(function (p) { return p.hrs > 0; })[0] || list[0];
  if (!x) return null;
  const day = (new Date(x.date).getUTCDay() + 6) % 7;
  return { id: x.id, week: addDays(x.date, -day), day: day };
}

async function getTeamNames() {
  const names = {};
  (await getTeams()).forEach(function (t) { names[t.id] = t.name; });
  return names;
}

// Nothing left to plan? A panel with no hours on the Production Board can still go in once, with a budget of 0.
function allPlaced(boardHrs, pl) {
  return boardHrs > 0 ? r2(boardHrs - pl.hrs) <= RULES.matchTolerance : pl.list.length > 0;
}

// One cage, one budget: the hours asked for can be lower than what's left (to share it), never higher.
function panelHours(asked, left, ref) {
  const n = Number(asked);
  if (isNaN(n) || r2(n) <= 0) throw new Error('Hours must be a number above 0. To take ' + ref + ' off, remove it.');
  if (r2(n) > left) throw new Error(ref + ' only has ' + Math.max(0, left) + ' hrs left on its Production Board budget, so it can\'t have ' + r2(n) + '.');
  return r2(n);
}

// Outside these dates a panel wouldn't be counted as placed, so it could be planned twice.
function checkWindow(ref, b, date) {
  const from = addDays(b.cast, -PLACED_BEFORE);
  if (date < from) throw new Error(ref + ' is scheduled to cast ' + castLabel(b.cast) + '. It can be planned from ' + castLabel(from) + '.');
  if (date > addDays(b.cast, PLACED_AFTER)) throw new Error(ref + ' was scheduled to cast ' + castLabel(b.cast) + ', more than 2 weeks before this day. Check it\'s the right panel.');
}

// KG is shared the same way as the hours, so a shared cage isn't counted twice. The last share takes what's left.
function panelKg(b, pl, hrs) {
  if (!b.kg) return null;
  if (!(b.hrs > 0) || r2(b.hrs - pl.hrs - hrs) <= RULES.matchTolerance) return r2(Math.max(0, b.kg - pl.kg));
  return r2(b.kg * hrs / b.hrs);
}

// Planning changes run one after another, so two clicks at once can't both take the same hours.
let planQueue = Promise.resolve();
function oneAtATime(fn) {
  const run = planQueue.then(fn);
  planQueue = run.catch(function () { /* the caller gets the error; the next change still runs */ });
  return run;
}

// Production Board panels Emerson can pick for a week and team.
async function searchBoard(week, teamId, q) {
  if (!isMonday(week)) throw new Error('Pick a week first.');
  const dept = deptOf(teamId);
  const board = await getBoard();
  const placed = await getPlacedRange(addDays(week, -7 * RULES.lookBackWeeks - PLACED_BEFORE), addDays(week, 6 + 7 * RULES.lookAheadWeeks + PLACED_AFTER));
  const teamNames = await getTeamNames();
  const query = refKey(q);
  const nearStart = addDays(week, -7 * RULES.nearWeeks);
  const nearEnd = addDays(week, 6 + 7 * RULES.nearWeeks);
  function matches(it) {
    // Panels with no hours on the board only show when they're searched for
    return query === '' ? hrsFor(it, dept) > 0 : (it.key.indexOf(query) >= 0 || refKey(it.job).indexOf(query) >= 0);
  }
  // Panels scheduled to cast from this week on, soonest first, then last week's
  let list = board.items.filter(function (it) { return it.cast >= nearStart && it.cast <= nearEnd && matches(it); });
  list.sort(function (a, b) {
    const pa = a.cast < week ? 1 : 0; const pb = b.cast < week ? 1 : 0;
    return pa - pb || (a.cast < b.cast ? -1 : a.cast > b.cast ? 1 : 0);
  });
  let outside = false;
  if (list.length === 0 && query !== '') {
    list = board.items.filter(matches);
    outside = true;
  }
  // One row per Ref (a Ref cast over several beds or days shows once, with its combined budget)
  const seen = {};
  const out = [];
  list.forEach(function (it) {
    if (seen[it.key] || out.length >= 60) return;
    seen[it.key] = true;
    const b = boardBudget(board, it.key, dept, week);
    if (!b) return;
    const pl = placedFor(placed, dept, it.key, b, board);
    out.push({ ref: it.ref, job: b.job, cast: b.cast, kg: b.kg, hrs: b.hrs, planned: pl.hrs, left: r2(Math.max(0, b.hrs - pl.hrs)),
      full: allPlaced(b.hrs, pl), where: placedText(pl.list, teamNames), at: placedAt(pl.list), outside: b.outside });
  });
  // Still to plan first, then ones with no hours on the board; already planned ones sink to the bottom
  const rank = function (o) { return o.full ? 2 : (o.hrs > 0 ? 0 : 1); };
  out.sort(function (a, b) { return rank(a) - rank(b); });
  return { dept: dept, outside: outside, results: out };
}

// ---------- Paul's budget view ----------
const STATUS_ORDER = { notfound: 0, noref: 1, over: 2, approved: 3, under: 4, match: 5 };
const PROBLEMS = ['over', 'notfound', 'noref'];
const SHOW_OPTIONS = [
  ['all', 'All panels'], ['problems', 'Problems only (over, not on board, no Ref)'], ['over', APPROVALS_ON ? 'Over budget (not approved yet)' : 'Over budget'],
  ['approved', 'Approved over budget'],
  ['under', 'Under budget'], ['notfound', 'Not on the Production Board'], ['noref', 'No Ref yet'], ['match', 'Matches budget']
].filter(function (o) { return APPROVALS_ON || o[0] !== 'approved'; });

function cleanBudgetFilters(f) {
  f = f || {};
  const day = f.day === undefined || f.day === null || String(f.day) === '' || String(f.day) === 'all' ? null : Number(f.day);
  const dept = f.dept === 'FIX' || f.dept === 'C&B' ? f.dept : 'all';
  const show = SHOW_OPTIONS.some(function (o) { return o[0] === f.show; }) ? f.show : 'all';
  return { day: day >= 0 && day <= 6 ? day : null, dept: dept, show: show };
}

// Every panel planned in a week: planned hours vs the Production Board budget, plus totals by job.
async function getBudgetView(week, filters) {
  const f = cleanBudgetFilters(filters);
  const plan = await getPlan(week);
  week = plan.week;
  const teamName = {};
  plan.teams.forEach(function (t) { teamName[t.id] = t.name; });
  const rows = [];
  Object.keys(plan.checks).forEach(function (k) {
    const g = plan.checks[k];
    if (f.dept !== 'all' && g.dept !== f.dept) return;
    if (f.show === 'problems' && PROBLEMS.indexOf(g.status) < 0) return;
    if (f.show !== 'all' && f.show !== 'problems' && g.status !== f.show) return;
    const where = g.where.slice().sort(function (a, b) { return a.day - b.day || a.team_id - b.team_id; });
    if (f.day !== null && !where.some(function (w) { return w.day === f.day; })) return;
    const days = [];
    const teams = [];
    let dayHrs = 0;
    where.forEach(function (w) {
      if (days.indexOf(DAY_NAMES[w.day]) < 0) days.push(DAY_NAMES[w.day]);
      if (teams.indexOf(teamName[w.team_id]) < 0) teams.push(teamName[w.team_id]);
      if (w.day === f.day) dayHrs += Number(w.budget) || 0;
    });
    rows.push({
      ref: g.ref, job: g.job || '', cast: g.cast || '', outside: !!g.outside, dept: g.dept,
      days: days, teams: teams, planned: g.planned, dayHrs: f.day === null ? null : r2(dayHrs),
      board: g.board, diff: g.diff, status: g.status, label: g.label,
      first: { id: where[0].id, day: where[0].day, team_id: where[0].team_id }
    });
  });
  rows.sort(function (a, b) {
    return STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      Math.abs(b.diff || 0) - Math.abs(a.diff || 0) || refKey(a.ref).localeCompare(refKey(b.ref));
  });

  const totals = { panels: rows.length, planned: 0, board: 0, diff: 0, counts: { match: 0, over: 0, under: 0, notfound: 0, noref: 0, approved: 0 } };
  const jobs = {};
  rows.forEach(function (r) {
    totals.planned += r.planned;
    totals.counts[r.status]++;
    if (r.board !== null) { totals.board += r.board; totals.diff += r.diff; }
    const jk = r.job || '';
    if (!jobs[jk]) jobs[jk] = { job: jk, panels: 0, planned: 0, board: 0, diff: 0, problems: 0, unchecked: 0 };
    const j = jobs[jk];
    j.panels++;
    j.planned += r.planned;
    if (r.board !== null) { j.board += r.board; j.diff += r.diff; } else { j.unchecked += r.planned; }
    if (PROBLEMS.indexOf(r.status) >= 0) j.problems++;
  });
  totals.planned = r2(totals.planned); totals.board = r2(totals.board); totals.diff = r2(totals.diff);
  const byJob = Object.keys(jobs).map(function (k) {
    const j = jobs[k];
    j.planned = r2(j.planned); j.board = r2(j.board); j.diff = r2(j.diff); j.unchecked = r2(j.unchecked);
    return j;
  });
  byJob.sort(function (a, b) {
    if (a.job === '' || b.job === '') return a.job === '' ? 1 : -1;
    return a.job.localeCompare(b.job, undefined, { numeric: true });
  });
  return { week: week, weeks: plan.weeks, filters: f, rows: rows, totals: totals, byJob: byJob, weekCounts: plan.counts, rules: RULES };
}

function weekLabel(w) {
  const dt = new Date(w);
  return dt.getUTCDate() + '/' + (dt.getUTCMonth() + 1) + '/' + dt.getUTCFullYear();
}

function castLabel(iso) {
  if (!iso) return '';
  const dt = new Date(iso);
  return DAY_NAMES[(dt.getUTCDay() + 6) % 7] + ' ' + dt.getUTCDate() + '/' + (dt.getUTCMonth() + 1);
}

function signed(n) {
  if (n === null || n === undefined) return '';
  return (n > 0 ? '+' : '') + r2(n);
}

// Excel file of the budget view: one sheet of panels, one by job.
async function budgetWorkbook(view) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Reo Planner demo';
  const f = view.filters;
  const filterNote = 'Week of ' + weekLabel(view.week) +
    ' · Day: ' + (f.day === null ? 'all' : DAY_NAMES[f.day] + ' ' + castLabel(addDays(view.week, f.day)).split(' ')[1]) +
    ' · Dept: ' + (f.dept === 'all' ? 'Fix and C&B' : f.dept) +
    ' · Showing: ' + SHOW_OPTIONS.filter(function (o) { return o[0] === f.show; })[0][1];
  const fills = { over: 'FFFEE2E2', notfound: 'FFFEE2E2', under: 'FFFEF3C7', noref: 'FFFEF3C7', match: 'FFDCFCE7', approved: 'FFDBEAFE' };

  function sheet(name, title, headers, widths) {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 3 }] });
    ws.getCell('A1').value = title;
    ws.getCell('A1').font = { bold: true, size: 14, color: { argb: 'FF253C5A' } };
    ws.getCell('A2').value = filterNote;
    ws.getCell('A2').font = { italic: true, color: { argb: 'FF4B5563' } };
    const h = ws.getRow(3);
    headers.forEach(function (t, i) {
      const c = h.getCell(i + 1);
      c.value = t;
      c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF253C5A' } };
      ws.getColumn(i + 1).width = widths[i];
    });
    return ws;
  }

  const p = sheet('Panels', 'Reo budget view: panels', ['Ref', 'Job', 'Cast date', 'Dept', 'Days planned', 'Teams', 'Planned hrs',
    'Production Board hrs', 'Difference', 'Status'].concat(f.day === null ? [] : ['Hrs that day']),
  [16, 10, 12, 7, 18, 22, 12, 20, 12, 28, 12]);
  view.rows.forEach(function (r) {
    const row = p.addRow([r.ref || '(no Ref)', r.job, r.cast ? new Date(r.cast) : '', r.dept, r.days.join(', '), r.teams.join(', '),
      r.planned, r.board, r.diff, r.label + (r.outside ? ' (cast date outside ±1 week)' : '')].concat(f.day === null ? [] : [r.dayHrs]));
    row.getCell(3).numFmt = 'd/m/yyyy';
    row.getCell(10).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fills[r.status] } };
  });
  const pt = p.addRow(['Total', '', '', '', '', '', view.totals.planned, view.totals.board, view.totals.diff, view.totals.panels + ' panels']);
  pt.font = { bold: true };

  const j = sheet('By job', 'Reo budget view: by job', ['Job', 'Panels', 'Planned hrs', 'Production Board hrs', 'Difference',
    'Problems', 'Planned hrs not checked'], [26, 9, 12, 20, 12, 10, 22]);
  view.byJob.forEach(function (x) {
    const row = j.addRow([x.job || 'Not on board / no Ref', x.panels, x.planned, x.job ? x.board : null, x.job ? x.diff : null, x.problems, x.unchecked]);
    if (x.problems > 0) row.getCell(6).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
  });
  const jt = j.addRow(['Total', view.totals.panels, view.totals.planned, view.totals.board, view.totals.diff,
    view.totals.counts.over + view.totals.counts.notfound + view.totals.counts.noref, '']);
  jt.font = { bold: true };
  return wb.xlsx.writeBuffer();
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
    ' rework_issue, rework_who, source, created_by FROM reo_plan_entries WHERE id = @id');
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
  const ref = String(d.ref || '').trim();
  const dept = deptOf(teamId);
  let itemId = null;
  if (ref !== '') {
    // The budget is never typed: it is what the Production Board has for this panel, less what's already placed.
    // d.hours can be lower, to share the cage with another team or day. Any budget sent is ignored.
    const key = refKey(ref);
    const board = await getBoard();
    const b = boardBudget(board, key, dept, week);
    if (!b) throw new Error(ref + ' is not on the Production Board near this week, so it can\'t be planned.');
    itemId = b.itemId;
    const date = addDays(week, day);
    const from = addDays(b.cast, -PLACED_BEFORE);
    const to = addDays(b.cast, PLACED_AFTER);
    checkWindow(ref, b, date);
    const pl = placedFor(await getPlacedRange(from, to), dept, key, b, board);
    const left = r2(b.hrs - pl.hrs);
    if (allPlaced(b.hrs, pl)) {
      throw new Error(ref + ' is already planned: ' + placedText(pl.list, await getTeamNames()) + '. Its budget is ' + b.hrs + ' hrs' +
        (b.hrs > 0 ? ' and it is all used' : '') + '. Remove it there first to move it.');
    }
    n.budget = isBlank(d.hours) ? Math.max(0, left) : panelHours(d.hours, left, ref);
    if (n.kg === null) n.kg = panelKg(b, pl, n.budget);
  }
  if (n.budget === null) throw new Error('Budget hours are needed.');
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
    after.request = await syncAfterSave(week, dept, ref, who, d.reason, true);
    return after;
  } catch (e) {
    try { await tx.rollback(); } catch (e2) { /* already rolled back */ }
    throw e;
  }
}

function cleanReason(v, was) {
  const s = String(v || '').trim();
  if (!s) throw new Error('Pick the reason for the rework.');
  if (s !== was && !reworkIssues.isReason(s)) throw new Error('Pick the reason from the list.');
  return s;
}

function cleanWho(v) {
  const list = Array.isArray(v) ? v : String(v || '').split(',');
  const out = [];
  list.forEach(function (n) {
    const s = String(n || '').replace(/,/g, ' ').trim().slice(0, 40);
    if (s && out.indexOf(s) < 0) out.push(s);
  });
  return out.slice(0, 8).join(', ');
}

function reworkHours(v) {
  const n = Number(v);
  if (isBlank(v) || isNaN(n) || r2(n) <= 0) throw new Error('Rework hours must be a number above 0.');
  if (n > 200) throw new Error('That\'s a lot of rework hours. Check the number.');
  return r2(n);
}

// Where rework goes: any day but Sunday, any team. No cast-date limits, because it doesn't touch the budget.
// near: the panel's day (or cast day), so a mistyped year can't put it years away.
function reworkPlace(date, teamId, near) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(date).getTime())) throw new Error('Pick a day.');
  const day = (new Date(date).getUTCDay() + 6) % 7;
  if (day === 6) throw new Error('Sunday isn\'t on the Board. Pick Monday to Saturday.');
  if (Math.abs(dayDiff(date, near)) > 180) throw new Error('That day is a long way from the panel\'s. Check the date.');
  if (!(teamId >= 1 && teamId <= 9)) throw new Error('Pick a team.');
  return { date: date, teamId: teamId, week: addDays(date, -day), day: day };
}

// Named function: add rework to a panel. It's its own red bar (own day, team and start time), with a reason and who.
async function addRework(d, who) {
  const pool = await getPool();
  let ref = String(d.ref || '').trim();
  let near = '';
  if (!isBlank(d.entry_id)) {
    const from = await getEntry(pool, Number(d.entry_id));
    if (!from) throw new Error('That panel is no longer on the Board.');
    ref = from.ref;
    near = from.work_date;
  } else if (ref) {
    const casts = (await getBoard()).byRef[refKey(ref)];
    if (!casts) throw new Error(ref + ' is not on the Production Board.');
    near = casts[casts.length - 1].cast;
  }
  if (!ref) throw new Error('Rework needs a panel number.');
  const at = reworkPlace(String(d.work_date || '').trim(), Number(d.team_id), near);
  const n = cleanNumbers({ start: d.start });
  const hours = reworkHours(d.hours);
  const issue = cleanReason(d.issue);
  const names = cleanWho(d.who);
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const r = await new sql.Request(tx)
      .input('w', sql.Date, new Date(at.week))
      .input('d', sql.Date, new Date(at.date))
      .input('t', sql.Int, at.teamId)
      .input('ref', sql.NVarChar(100), ref)
      .input('start', sql.Time(0), timeValue(n.start))
      .input('rw', sql.Decimal(8, 2), hours)
      .input('issue', sql.NVarChar(120), issue)
      .input('names', sql.NVarChar(400), names || null)
      .input('who', sql.NVarChar(200), who)
      .query('INSERT INTO reo_plan_entries (week_monday, work_date, team_id, ref, start_time, rework_hours, rework_issue, rework_who, source, created_by)' +
        " OUTPUT INSERTED.id VALUES (@w, @d, @t, @ref, @start, @rw, @issue, @names, 'screen', @who)");
    const after = { id: r.recordset[0].id, week: at.week, day: at.day, work_date: at.date, team_id: at.teamId, ref: ref, start: n.start,
      budget: null, rework: hours, rework_issue: issue, rework_who: names };
    await writeAudit(tx, who, after.id, null, after);
    await tx.commit();
    return after;
  } catch (e) {
    try { await tx.rollback(); } catch (e2) { /* already rolled back */ }
    throw e;
  }
}

// Sharing a cage: a panel's hours can go down, or up only as far as what's left on its budget.
async function shareHours(before, d, n) {
  const week = addDays(before.work_date, -before.day);
  const key = refKey(before.ref);
  const board = await getBoard();
  const b = boardBudget(board, key, before.dept, week);
  const was = before.budget || 0;
  let pl = null;
  let left = 0;
  if (b) {
    pl = placedFor(await getPlacedRange(addDays(b.cast, -PLACED_BEFORE), addDays(b.cast, PLACED_AFTER)), before.dept, key, b, board, before.id);
    left = r2(b.hrs - pl.hrs);
  }
  // Going down is always allowed, even if it's still over (a line from the workbook, or the board's hours were cut)
  n.budget = panelHours(d.hours, Math.max(left, was), before.ref);
  // Move the KG with the hours, unless someone typed their own
  if (!b || n.budget === before.budget || before.kg === null || n.kg !== before.kg) return;
  const auto = panelKg(b, pl, was);
  if (auto !== null && Math.abs(auto - before.kg) <= 0.05) n.kg = panelKg(b, pl, n.budget);
}

// Moving an entry: the same hours on another day or team. Returns where it's going (the same place if it isn't moving).
async function moveTo(before, d) {
  const date = isBlank(d.work_date) ? before.work_date : String(d.work_date).trim();
  const teamId = isBlank(d.team_id) ? before.team_id : Number(d.team_id);
  const week0 = addDays(before.work_date, -before.day);
  if (date === before.work_date && teamId === before.team_id) return { date: date, teamId: teamId, week: week0 };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(date).getTime())) throw new Error('Pick a day.');
  const day = (new Date(date).getUTCDay() + 6) % 7;
  if (day === 6) throw new Error('Sunday isn\'t on the Board. Pick Monday to Saturday.');
  if (!(teamId >= 1 && teamId <= 9)) throw new Error('Pick a team.');
  const week = addDays(date, -day);
  if (isRework(before)) return reworkPlace(date, teamId, before.work_date);
  if (before.ref) {
    if (deptOf(teamId) !== before.dept) throw new Error('Fixing and Cut & Bend have separate budgets. Remove ' + before.ref + ' here and add it there instead.');
    if (date !== before.work_date) {
      const board = await getBoard();
      const key = refKey(before.ref);
      const was = boardBudget(board, key, before.dept, week0);
      const b = boardBudget(board, key, before.dept, week);
      if (b) checkWindow(before.ref, b, date);
      if (was && (!b || b.job !== was.job)) throw new Error(before.ref + ' isn\'t on the Production Board for that job near that day, so it can\'t go there.');
    }
  }
  return { date: date, teamId: teamId, week: week };
}

async function updateEntry(id, d, who) {
  const pool = await getPool();
  const before = await getEntry(pool, id);
  if (!before) throw new Error('That entry no longer exists.');
  const merged = {};
  ['start', 'budget', 'est', 'actual', 'rework', 'kg'].forEach(function (k) { merged[k] = d[k] === undefined ? before[k] : d[k]; });
  const rework = isRework(before);
  if (before.ref || rework) merged.budget = before.budget; // a panel's budget comes from the Production Board and can't be typed
  const n = cleanNumbers(merged);
  n.rework_issue = before.rework_issue;
  n.rework_who = before.rework_who;
  if (rework) {
    n.rework = reworkHours(merged.rework);
    if (d.issue !== undefined) n.rework_issue = cleanReason(d.issue, before.rework_issue);
    if (d.who !== undefined) n.rework_who = cleanWho(d.who);
  } else if (before.ref && !isBlank(d.hours)) await shareHours(before, d, n);
  if (!before.ref && !rework && n.budget === null) throw new Error('Budget hours are needed.');
  const to = await moveTo(before, d);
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
      .input('w', sql.Date, new Date(to.week))
      .input('d', sql.Date, new Date(to.date))
      .input('t', sql.Int, to.teamId)
      .input('issue', sql.NVarChar(120), n.rework_issue || null)
      .input('names', sql.NVarChar(400), n.rework_who || null)
      .query('UPDATE reo_plan_entries SET budget_hours = @b, start_time = @start, est_hours = @est, actual_hours = @act,' +
        ' rework_hours = @rw, reo_kg = @kg, week_monday = @w, work_date = @d, team_id = @t,' +
        ' rework_issue = @issue, rework_who = @names WHERE id = @id');
    const after = Object.assign({}, before, n, { work_date: to.date, day: dayDiff(to.date, to.week), team_id: to.teamId, dept: deptOf(to.teamId), week: to.week });
    await writeAudit(tx, who, id, before, after);
    await tx.commit();
    const week = isoDate(addDays(before.work_date, -before.day));
    after.request = await syncAfterSave(week, before.dept, before.ref, who, d.reason, n.budget !== before.budget);
    if (to.week !== week) after.request = await syncAfterSave(to.week, after.dept, before.ref, who, d.reason, true);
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
    await syncAfterSave(isoDate(addDays(before.work_date, -before.day)), before.dept, before.ref, who, null, true);
    return { removed: id };
  } catch (e) {
    try { await tx.rollback(); } catch (e2) { /* already rolled back */ }
    throw e;
  }
}

// ---------- Production Board refresh (read only: copies the board into the database, never writes back) ----------
// Panels are matched on cast date + bed row. New ones are added, changed ones updated, and ones no longer on the board
// are marked removed (kept for the record). Reo Planner entries are never touched.
const PB_JSON_COLS =
  "cast_date DATE '$.cast_date', bed_row INT '$.bed_row', job_number NVARCHAR(50) '$.job', ref NVARCHAR(100) '$.ref'," +
  " m3 DECIMAL(12,4) '$.m3', cb_hrs DECIMAL(12,4) '$.cb', fix_hrs DECIMAL(12,4) '$.fix', chip_hrs DECIMAL(12,4) '$.chip'," +
  " pro_hrs DECIMAL(12,4) '$.pro', fin_hrs DECIMAL(12,4) '$.fin', yard_hrs DECIMAL(12,4) '$.yard', dollars DECIMAL(14,2) '$.dollars'," +
  " reo_kg DECIMAL(12,4) '$.reo_kg', lm DECIMAL(12,4) '$.lm', source_cell NVARCHAR(20) '$.source_cell'";
const PB_FIELDS = ['job_number', 'ref', 'm3', 'cb_hrs', 'fix_hrs', 'chip_hrs', 'pro_hrs', 'fin_hrs', 'yard_hrs', 'dollars', 'reo_kg', 'lm', 'source_cell'];

let syncing = false;

async function syncBoard(buffer, meta, who) {
  if (syncing) throw new Error('A Production Board refresh is already running. Try again in a minute.');
  syncing = true;
  try {
    const out = await syncBoardRun(buffer, meta, who);
    if (!out.unchanged) await syncAllQuietly('Production Board refresh');
    return out;
  } finally {
    syncing = false;
  }
}

async function syncBoardRun(buffer, meta, who) {
  const pool = await getPool();
  const run = await pool.request()
    .input('note', sql.NVarChar(400), (meta.source === 'sharepoint' ? 'SharePoint' : 'Uploaded file') + (meta.name ? ': ' + meta.name : '') + ' (by ' + who + ')')
    .input('mod', sql.DateTime2, meta.modified ? new Date(meta.modified) : null)
    .query("INSERT INTO sync_runs (started_at, result, workbook_modified, note) OUTPUT INSERTED.id VALUES (SYSUTCDATETIME(), 'running', @mod, @note)");
  const runId = run.recordset[0].id;
  try {
    const out = await reader.readProductionBoard(buffer);
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      const json = JSON.stringify(out.items);
      const r = await new sql.Request(tx)
        .input('j', sql.NVarChar(sql.MAX), json)
        .query(
          'DECLARE @acts TABLE (act NVARCHAR(10));' +
          ' MERGE production_items AS t USING (SELECT * FROM OPENJSON(@j) WITH (' + PB_JSON_COLS + ')) AS s' +
          ' ON t.cast_date = s.cast_date AND t.bed_row = s.bed_row' +
          ' WHEN MATCHED AND (t.removed = 1 OR EXISTS (SELECT ' + PB_FIELDS.map(function (f) { return 's.' + f; }).join(', ') +
          ' EXCEPT SELECT ' + PB_FIELDS.map(function (f) { return 't.' + f; }).join(', ') + '))' +
          ' THEN UPDATE SET ' + PB_FIELDS.map(function (f) { return f + ' = s.' + f; }).join(', ') + ', removed = 0, updated_at = SYSUTCDATETIME()' +
          ' WHEN NOT MATCHED BY TARGET THEN INSERT (cast_date, bed_row, ' + PB_FIELDS.join(', ') + ')' +
          ' VALUES (s.cast_date, s.bed_row, ' + PB_FIELDS.map(function (f) { return 's.' + f; }).join(', ') + ')' +
          ' WHEN NOT MATCHED BY SOURCE AND t.removed = 0 THEN UPDATE SET removed = 1, updated_at = SYSUTCDATETIME()' +
          ' OUTPUT $action INTO @acts;' +
          ' MERGE jobs AS t USING (SELECT job_number, MIN(cast_date) AS f, MAX(cast_date) AS l FROM OPENJSON(@j) WITH (' + PB_JSON_COLS + ') GROUP BY job_number) AS s' +
          ' ON t.job_number = s.job_number' +
          ' WHEN MATCHED THEN UPDATE SET first_seen = s.f, last_seen = s.l' +
          ' WHEN NOT MATCHED THEN INSERT (job_number, first_seen, last_seen) VALUES (s.job_number, s.f, s.l);' +
          " SELECT SUM(CASE WHEN act = 'INSERT' THEN 1 ELSE 0 END) AS added, SUM(CASE WHEN act = 'UPDATE' THEN 1 ELSE 0 END) AS changed FROM @acts;");
      const counts = { added: r.recordsets[0][0].added || 0, changed: r.recordsets[0][0].changed || 0 };
      for (let i = 0; i < out.issues.length; i++) {
        const s = out.issues[i];
        await new sql.Request(tx)
          .input('run', sql.Int, runId)
          .input('d', sql.Date, s.cast_date ? new Date(s.cast_date) : null)
          .input('cell', sql.NVarChar(20), s.cell)
          .input('reason', sql.NVarChar(200), s.reason)
          .input('contents', sql.NVarChar(400), String(s.contents).slice(0, 400))
          .query('INSERT INTO sync_issues (run_id, cast_date, cell, reason, contents) VALUES (@run, @d, @cell, @reason, @contents)');
      }
      await new sql.Request(tx)
        .input('id', sql.Int, runId)
        .input('read', sql.Int, out.items.length + out.issues.length)
        .input('loaded', sql.Int, out.items.length)
        .input('flagged', sql.Int, out.issues.length)
        .input('note', sql.NVarChar(400), 'added ' + counts.added + ', changed or removed ' + counts.changed)
        .query("UPDATE sync_runs SET finished_at = SYSUTCDATETIME(), result = 'ok', rows_read = @read, rows_loaded = @loaded, rows_flagged = @flagged," +
          " note = LEFT(note + ' · ' + @note, 400) WHERE id = @id");
      await tx.commit();
      boardCache = null;
      return { panels: out.items.length, flagged: out.issues.length, added: counts.added, changed: counts.changed };
    } catch (e) {
      try { await tx.rollback(); } catch (e2) { /* already rolled back */ }
      throw e;
    }
  } catch (e) {
    await pool.request().input('id', sql.Int, runId).input('err', sql.NVarChar(400), String(e.message).slice(0, 380))
      .query("UPDATE sync_runs SET finished_at = SYSUTCDATETIME(), result = 'failed', note = LEFT(note + ' · ' + @err, 400) WHERE id = @id");
    throw e;
  }
}

function boardSource() {
  return process.env.BOARD_SOURCE === 'sharepoint' && process.env.BOARD_SHAREPOINT_URL ? 'sharepoint' : 'file';
}

// Reads the live Production Board from SharePoint, if it changed since the last good refresh.
async function refreshFromSharePoint(who) {
  if (!process.env.BOARD_SHAREPOINT_URL) throw new Error('No SharePoint address set yet.');
  const pool = await getPool();
  const last = await pool.request().query(
    "SELECT TOP 1 workbook_modified FROM sync_runs WHERE result = 'ok' AND note LIKE 'SharePoint%' ORDER BY id DESC");
  const lastMod = last.recordset.length ? last.recordset[0].workbook_modified : null;
  const f = await sharepoint.fetchBoardFile(lastMod);
  if (f.unchanged) return { unchanged: true, modified: f.modified };
  return syncBoard(f.buffer, { source: 'sharepoint', modified: f.modified, name: f.name }, who);
}

let lastAutoError = null;
function startBoardTimer() {
  if (boardSource() !== 'sharepoint') return;
  const mins = Math.max(2, Number(process.env.BOARD_REFRESH_MINUTES) || 10);
  function tick() {
    refreshFromSharePoint('Automatic refresh')
      .then(function () { lastAutoError = null; })
      .catch(function (e) { lastAutoError = { at: new Date().toISOString(), message: e.message }; console.error('Board refresh failed:', e.message); });
  }
  setTimeout(tick, 15000);
  setInterval(tick, mins * 60000);
  if (reoAuto()) {
    setInterval(function () {
      importReoFromSharePoint('Automatic refresh', { auto: true })
        .catch(function (e) { lastReoError = e.message; console.error('Reo workbook refresh failed:', e.message); });
    }, mins * 60000);
  }
}

async function getBoardStatus() {
  const pool = await getPool();
  const r = await pool.request().query(
    'SELECT TOP 8 id, started_at, finished_at, result, rows_loaded, rows_flagged, workbook_modified, note FROM sync_runs ORDER BY id DESC');
  const lastOk = r.recordset.filter(function (x) { return x.result === 'ok'; })[0] || null;
  let issues = [];
  if (lastOk) {
    const i = await pool.request().input('run', sql.Int, lastOk.id)
      .query('SELECT cast_date, cell, reason, contents FROM sync_issues WHERE run_id = @run ORDER BY cast_date, cell');
    issues = i.recordset;
  }
  return {
    source: boardSource(), sharepointSet: !!process.env.BOARD_SHAREPOINT_URL,
    everyMinutes: Math.max(2, Number(process.env.BOARD_REFRESH_MINUTES) || 10),
    runs: r.recordset, lastOk: lastOk, issues: issues, lastAutoError: lastAutoError
  };
}

// ---------- staff on each team each day ----------
function crewOut(rows, week) {
  const by = {};
  rows.forEach(function (m) {
    const d = isoDate(m.work_date);
    const k = d + '|' + m.team_id;
    if (!by[k]) by[k] = { work_date: d, day: week ? dayDiff(d, week) : null, team_id: m.team_id, members: [] };
    by[k].members.push({ name: m.name, labour: m.labour_hours === null ? null : r2(m.labour_hours) });
  });
  return Object.keys(by).map(function (k) { return by[k]; });
}

async function getCrewWeek(week) {
  const pool = await getPool();
  const r = await pool.request()
    .input('a', sql.Date, new Date(week))
    .input('b', sql.Date, new Date(addDays(week, 6)))
    .query('SELECT work_date, team_id, position, name, labour_hours FROM reo_crew_members WHERE work_date BETWEEN @a AND @b ORDER BY work_date, team_id, position');
  return crewOut(r.recordset, week);
}

// Replaces the staff list for one team on one day. members: [{ name, labour }]
async function setCrew(d, who) {
  const week = String(d.week || '');
  const day = Number(d.day);
  const teamId = Number(d.team_id);
  if (!isMonday(week)) throw new Error('Pick a week.');
  if (!(day >= 0 && day <= 6)) throw new Error('Pick a day.');
  if (!(teamId >= 1 && teamId <= 9)) throw new Error('Pick a team.');
  const members = [];
  (Array.isArray(d.members) ? d.members : []).forEach(function (m) {
    const name = String(m && m.name || '').trim();
    if (!name) return;
    if (name.length > 100) throw new Error('Names must be 100 characters or less.');
    let labour = null;
    if (m.labour !== undefined && m.labour !== null && String(m.labour).trim() !== '') {
      labour = Number(m.labour);
      if (isNaN(labour) || labour < 0 || labour > 24) throw new Error('Labour hours for ' + name + ' must be between 0 and 24.');
      labour = r2(labour);
    }
    members.push({ name: name, labour: labour });
  });
  const date = addDays(week, day);
  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    const old = await new sql.Request(tx).input('d', sql.Date, new Date(date)).input('t', sql.Int, teamId)
      .query('SELECT name, labour_hours FROM reo_crew_members WHERE work_date = @d AND team_id = @t ORDER BY position');
    const before = old.recordset.map(function (m) { return { name: m.name, labour: m.labour_hours === null ? null : r2(m.labour_hours) }; });
    await new sql.Request(tx).input('d', sql.Date, new Date(date)).input('t', sql.Int, teamId)
      .query('DELETE FROM reo_crew_members WHERE work_date = @d AND team_id = @t');
    for (let i = 0; i < members.length; i++) {
      await new sql.Request(tx)
        .input('d', sql.Date, new Date(date)).input('t', sql.Int, teamId).input('p', sql.Int, i + 1)
        .input('n', sql.NVarChar(100), members[i].name).input('l', sql.Decimal(6, 2), members[i].labour).input('who', sql.NVarChar(200), who)
        .query("INSERT INTO reo_crew_members (work_date, team_id, position, name, labour_hours, source, created_by) VALUES (@d, @t, @p, @n, @l, 'screen', @who)");
    }
    await new sql.Request(tx)
      .input('who', sql.NVarChar(200), who)
      .input('id', sql.NVarChar(100), date + ' team ' + teamId)
      .input('before', sql.NVarChar(sql.MAX), JSON.stringify(before))
      .input('after', sql.NVarChar(sql.MAX), JSON.stringify(members))
      .query("INSERT INTO audit_log (who, table_name, record_id, before_json, after_json) VALUES (@who, 'reo_crew_members', @id, @before, @after)");
    await tx.commit();
    return { work_date: date, day: day, team_id: teamId, members: members };
  } catch (e) {
    try { await tx.rollback(); } catch (e2) { /* already rolled back */ }
    throw e;
  }
}

// ---------- following the Reo Digital Planning Board ----------
// Keeps the app's copy of the workbook the same as the workbook (read only: it never writes to the workbook).
//   - Lines that came from the workbook are added, changed or removed to match it, by their cell ('14.12.26'!C69).
//   - Anything planned in the app, or changed in the app since it came in, is never touched. It's reported instead.
//   - A week that isn't in the workbook, or is blank there, is left alone. So is a week that suddenly looks half empty.
// Runs on its own while Emerson still plans in the workbook. Once he plans only in the app: app setting REO_REFRESH=off.
let lastReo = null;        // { at, modified, result } of the last good read
let lastReoError = null;

async function importReoFromSharePoint(who, opts) {
  const url = process.env.REO_SHAREPOINT_URL;
  if (!url) throw new Error('No SharePoint address for the Reo workbook yet (REO_SHAREPOINT_URL).');
  const auto = opts && opts.auto;
  const f = await sharepoint.fetchFileByUrl(url, auto && lastReo ? lastReo.modified : null);
  if (f.unchanged) return { unchanged: true };
  const out = await importReoBoard(f.buffer, who, opts);
  out.file = f.name;
  out.modified = f.modified;
  if (!out.preview) { lastReo = { at: new Date(), modified: f.modified }; lastReoError = null; }
  return out;
}

function reoAuto() {
  return !!process.env.REO_SHAREPOINT_URL && process.env.REO_REFRESH !== 'off';
}

const same2 = function (a, b) { return (isBlank(a) ? null : r2(a)) === (isBlank(b) ? null : r2(b)); };
const REO_FIELDS = ['budget_hours', 'est_hours', 'actual_hours', 'rework_hours', 'reo_kg'];

// What has to change for the app's copy to match the workbook. have: entries in the app for these weeks. touched: ids changed in the app.
function compareReo(weeks, have, touched) {
  const out = { add: [], change: [], gone: [], kept: [], skipped: [] };
  weeks.forEach(function (w) {
    const mine = have.filter(function (e) { return e.source === 'history' && isoDate(e.week_monday) === w.week; });
    if (mine.length >= 20 && w.entries.length < mine.length / 2) {
      out.skipped.push(w.week + ': the workbook now has ' + w.entries.length + ' lines against ' + mine.length + ' in the app, so nothing was changed');
      return;
    }
    const byCell = {};
    mine.forEach(function (e) { if (e.source_cell && !byCell[e.source_cell]) byCell[e.source_cell] = e; });
    const used = {};
    w.entries.forEach(function (x) {
      const e = byCell[x.source_cell];
      if (!e) { out.add.push(x); return; }
      used[e.id] = true;
      const same = refKey(e.ref) === refKey(x.ref) && toHHMM(e.start_time) === x.start_time && isoDate(e.work_date) === x.work_date && e.team_id === x.team_id &&
        REO_FIELDS.every(function (k) { return same2(e[k], x[k]); });
      if (same) return;
      (touched[e.id] ? out.kept : out.change).push({ id: e.id, was: e, now: x });
    });
    mine.forEach(function (e) { if (!used[e.id]) (touched[e.id] ? out.kept : out.gone).push({ id: e.id, was: e, now: null }); });
  });
  return out;
}

function reoLine(x) {
  if (!x) return 'nothing';
  const day = castLabel(isoDate(x.work_date));
  const hrs = [['Budget', 'budget_hours'], ['Est', 'est_hours'], ['Actual', 'actual_hours'], ['Rework', 'rework_hours'], ['KG', 'reo_kg']]
    .filter(function (k) { return !isBlank(x[k[1]]); }).map(function (k) { return k[0] + ' ' + r2(x[k[1]]); });
  return (x.ref || 'no panel') + ', ' + day + ' ' + (x.team_id === RULES.cbTeamId ? 'C&B' : 'Team ' + x.team_id) + ', ' + hrs.join(', ');
}

// opts.preview: work out what would change, and change nothing.
async function importReoBoard(buffer, who, opts) {
  const book = (await reader.readReoBoard(buffer)).filter(function (w) { return w.week; });
  const log = await reader.readReworkLog(buffer);
  return oneAtATime(function () { return followReo(book, log, who, !!(opts && opts.preview)); });
}

async function followReo(book, log, who, preview) {
  const pool = await getPool();
  const weeks = book.filter(function (w) { return !w.blank; }); // blank template weeks: no entries, and their staff names are only placeholders
  const all = (await pool.request().query('SELECT id, week_monday, work_date, team_id, ref, start_time, budget_hours, est_hours, actual_hours, rework_hours, reo_kg,' +
    ' rework_issue, rework_who, source, source_cell FROM reo_plan_entries ORDER BY id')).recordset;
  const touched = {};
  (await pool.request().query("SELECT DISTINCT record_id FROM audit_log WHERE table_name = 'reo_plan_entries' AND before_json IS NOT NULL")).recordset
    .forEach(function (x) { touched[x.record_id] = true; });
  const d = compareReo(weeks, all, touched);
  const skip = {};
  d.skipped.forEach(function (t) { skip[t.slice(0, 10)] = true; });
  const follow = weeks.filter(function (w) { return !skip[w.week]; });
  const result = { preview: preview, weeks: follow.length, added: d.add.length, changed: d.change.length, removed: d.gone.length, crewDays: 0, reworkLog: 0,
    skipped: d.skipped, details: [], kept: [], twice: [] };
  d.add.forEach(function (x) { result.details.push('New: ' + reoLine(x)); });
  d.change.forEach(function (c) { result.details.push('Changed: ' + reoLine(c.was) + ' -> ' + reoLine(c.now)); });
  d.gone.forEach(function (c) { result.details.push('Gone: ' + reoLine(c.was)); });
  d.kept.forEach(function (c) { result.kept.push('In the app: ' + reoLine(c.was) + '. In the workbook: ' + reoLine(c.now)); });

  // Panels planned in the app and also in the workbook that week: they'd show twice, so say so. A person decides which one stays.
  const inBook = {};
  follow.forEach(function (w) { w.entries.forEach(function (x) { if (x.ref && x.budget_hours) inBook[w.week + '|' + deptOf(x.team_id) + '|' + refKey(x.ref)] = x; }); });
  all.forEach(function (e) {
    const x = e.source === 'screen' && e.ref && Number(e.budget_hours) > 0 ? inBook[isoDate(e.week_monday) + '|' + deptOf(e.team_id) + '|' + refKey(e.ref)] : null;
    if (x) result.twice.push('In the app: ' + reoLine(e) + '. In the workbook: ' + reoLine(x));
  });

  // Staff: the same idea, one team on one day at a time. A team set in the app stays as it is.
  const nameKey = function (list) { return list.map(function (m) { return m.name + '/' + (isBlank(m.labour) ? '' : r2(m.labour)); }).join(','); };
  const crewHave = {};
  if (follow.length) {
    const days = follow.map(function (w) { return w.week; }).sort();
    (await pool.request().input('a', sql.Date, new Date(days[0])).input('b', sql.Date, new Date(addDays(days[days.length - 1], 6)))
      .query('SELECT work_date, team_id, position, name, labour_hours, source FROM reo_crew_members WHERE work_date BETWEEN @a AND @b ORDER BY work_date, team_id, position')).recordset
      .forEach(function (c) {
        const k = isoDate(c.work_date) + '|' + c.team_id;
        if (!crewHave[k]) crewHave[k] = { members: [], screen: false };
        crewHave[k].members.push({ name: c.name, labour: c.labour_hours });
        if (c.source !== 'history') crewHave[k].screen = true;
      });
  }
  const crewRows = [];
  const crewClear = [];
  const crewSeen = {};
  follow.forEach(function (w) {
    w.crew.forEach(function (c) {
      const k = c.work_date + '|' + c.team_id;
      crewSeen[k] = true;
      const old = crewHave[k];
      if (old && (old.screen || nameKey(old.members) === nameKey(c.members))) return;
      if (old) crewClear.push(k);
      result.crewDays++;
      c.members.forEach(function (m, i) { crewRows.push({ work_date: c.work_date, team_id: c.team_id, position: i + 1, name: m.name, labour: m.labour }); });
    });
    Object.keys(crewHave).forEach(function (k) {
      const day = k.split('|')[0];
      if (day >= w.week && day <= addDays(w.week, 6) && !crewSeen[k] && !crewHave[k].screen) { crewClear.push(k); result.crewDays++; }
    });
  });
  if (preview) { result.reworkLog = log ? log.length : 0; return result; }

  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    for (let i = 0; i < d.gone.length; i++) {
      await new sql.Request(tx).input('id', sql.Int, d.gone[i].id).query("DELETE FROM reo_plan_entries WHERE id = @id AND source = 'history'");
    }
    for (let i = 0; i < d.change.length; i++) {
      const x = d.change[i].now;
      const samePanel = refKey(d.change[i].was.ref) === refKey(x.ref) && same2(d.change[i].was.rework_hours, x.rework_hours);
      await new sql.Request(tx)
        .input('id', sql.Int, d.change[i].id).input('d', sql.Date, new Date(x.work_date)).input('t', sql.Int, x.team_id)
        .input('ref', sql.NVarChar(100), x.ref || null).input('start', sql.Time(0), timeValue(x.start_time))
        .input('b', sql.Decimal(8, 2), x.budget_hours).input('est', sql.Decimal(8, 2), x.est_hours).input('act', sql.Decimal(8, 2), x.actual_hours)
        .input('rw', sql.Decimal(8, 2), x.rework_hours).input('kg', sql.Decimal(12, 2), x.reo_kg)
        .input('issue', sql.NVarChar(120), samePanel ? d.change[i].was.rework_issue : null).input('names', sql.NVarChar(400), samePanel ? d.change[i].was.rework_who : null)
        .query('UPDATE reo_plan_entries SET work_date = @d, team_id = @t, ref = @ref, start_time = @start, budget_hours = @b, est_hours = @est, actual_hours = @act,' +
          " rework_hours = @rw, reo_kg = @kg, rework_issue = @issue, rework_who = @names WHERE id = @id AND source = 'history'");
    }
    if (d.add.length) {
      await new sql.Request(tx)
        .input('j', sql.NVarChar(sql.MAX), JSON.stringify(d.add))
        .input('who', sql.NVarChar(200), who)
        .query("INSERT INTO reo_plan_entries (week_monday, work_date, team_id, ref, budget_hours, source, source_cell, created_by, start_time, est_hours, actual_hours, rework_hours, reo_kg)" +
          " SELECT week_monday, work_date, team_id, NULLIF(ref, ''), budget_hours, 'history', source_cell, @who, start_time, est_hours, actual_hours, rework_hours, reo_kg" +
          " FROM OPENJSON(@j) WITH (week_monday DATE '$.week_monday', work_date DATE '$.work_date', team_id INT '$.team_id', ref NVARCHAR(100) '$.ref'," +
          " budget_hours DECIMAL(8,2) '$.budget_hours', source_cell NVARCHAR(40) '$.source_cell', start_time TIME(0) '$.start_time'," +
          " est_hours DECIMAL(8,2) '$.est_hours', actual_hours DECIMAL(8,2) '$.actual_hours', rework_hours DECIMAL(8,2) '$.rework_hours', reo_kg DECIMAL(12,2) '$.reo_kg');" +
          ' SELECT @@ROWCOUNT AS n');
    }
    if (log && log.length) {
      await new sql.Request(tx).query('DELETE FROM rework_log');
      for (let i = 0; i < log.length; i++) {
        const x = log[i];
        await new sql.Request(tx)
          .input('d', sql.Date, new Date(x.work_date)).input('p', sql.NVarChar(200), x.project.slice(0, 200) || null).input('ref', sql.NVarChar(100), x.ref.slice(0, 100) || null)
          .input('issue', sql.NVarChar(200), x.issue.slice(0, 200) || null).input('names', sql.NVarChar(400), x.who.slice(0, 400) || null).input('h', sql.Decimal(8, 2), x.hours)
          .query('INSERT INTO rework_log (work_date, project, ref, issue, who, hours) VALUES (@d, @p, @ref, @issue, @names, @h)');
        // Give the matching red bar on the Board its reason too, unless it already has one
        if (x.ref && x.issue) {
          await new sql.Request(tx)
            .input('d', sql.Date, new Date(x.work_date)).input('ref', sql.NVarChar(100), x.ref.slice(0, 100))
            .input('issue', sql.NVarChar(120), x.issue.slice(0, 120)).input('names', sql.NVarChar(400), x.who.slice(0, 400) || null)
            .query("UPDATE reo_plan_entries SET rework_issue = @issue, rework_who = @names WHERE source = 'history' AND rework_hours > 0" +
              ' AND budget_hours IS NULL AND rework_issue IS NULL AND work_date = @d AND ref = @ref');
        }
      }
      result.reworkLog = log.length;
    }
    for (let i = 0; i < crewClear.length; i++) {
      const k = crewClear[i].split('|');
      await new sql.Request(tx).input('d', sql.Date, new Date(k[0])).input('t', sql.Int, Number(k[1]))
        .query("DELETE FROM reo_crew_members WHERE source = 'history' AND work_date = @d AND team_id = @t");
    }
    if (crewRows.length) {
      await new sql.Request(tx)
        .input('j', sql.NVarChar(sql.MAX), JSON.stringify(crewRows))
        .input('who', sql.NVarChar(200), who)
        .query("INSERT INTO reo_crew_members (work_date, team_id, position, name, labour_hours, source, created_by)" +
          " SELECT s.work_date, s.team_id, s.position, s.name, s.labour, 'history', @who" +
          " FROM OPENJSON(@j) WITH (work_date DATE '$.work_date', team_id INT '$.team_id', position INT '$.position', name NVARCHAR(100) '$.name', labour DECIMAL(6,2) '$.labour') AS s" +
          ' WHERE NOT EXISTS (SELECT 1 FROM reo_crew_members c WHERE c.work_date = s.work_date AND c.team_id = s.team_id);' +
          ' SELECT @@ROWCOUNT AS n');
    }
    // Logged with the full old lines, so a change can be traced or put back
    if (d.add.length || d.change.length || d.gone.length || result.crewDays) await new sql.Request(tx)
      .input('who', sql.NVarChar(200), who)
      .input('after', sql.NVarChar(sql.MAX), JSON.stringify(Object.assign({ before: d.change.concat(d.gone).map(function (c) { return c.was; }) }, result)))
      .query("INSERT INTO audit_log (who, table_name, record_id, after_json) VALUES (@who, 'reo_import', 'reo workbook', @after)");
    await tx.commit();
    if (APPROVALS_ON) setImmediate(function () { syncAllQuietly('Reo workbook'); });
    return result;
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
  '.more{position:relative}.more summary{list-style:none;cursor:pointer;font-size:14px;font-weight:300;padding:4px 0;border-bottom:1px solid transparent}.more summary::-webkit-details-marker{display:none}.more summary::after{content:" ▾";font-size:11px}.more summary.on{border-bottom-color:#1F2328;font-weight:400}' +
  '.more div{position:absolute;right:0;top:34px;z-index:30;background:#fff;border:1px solid #E3E4E6;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.12);padding:6px;display:flex;flex-direction:column;min-width:150px}.more div a{padding:8px 10px!important;border:none!important;border-radius:6px}.more div a:hover{background:#F0F1F2}' +
  '.top nav a.cta{background:#253C5A;color:#fff;border-radius:999px;padding:9px 20px;font-weight:500;font-size:12px;text-transform:uppercase;letter-spacing:.04em;border:none}' +
  '.top nav a.cta.on,.top nav a.cta:hover{background:#1A2C44}' +
  '.main{padding:24px 28px 40px}' +
  '.card{background:#fff;border:1px solid #E3E4E6;border-radius:16px;padding:22px}' +
  'table.kv{border-collapse:collapse}table.kv td,table.kv th{padding:6px 12px;border-bottom:1px solid #eee;text-align:left;font-weight:400}table.kv th{font-weight:500}' +
  '.ok{color:#166534}.bad{color:#B91C1C}.muted{color:#6B7280}' +
  'button,input,select{font-family:inherit}button{cursor:pointer}' +
  'button:focus-visible,input:focus,select:focus,a:focus-visible{outline:2px solid #253C5A;outline-offset:2px}' +
  '.top .whobox{font-size:12px;color:#6B6E73;display:flex;align-items:center;gap:6px}' +
  '.top .whobox input{font-size:13px;padding:6px 10px;border:1px solid #C6C7C9;border-radius:999px;width:130px}';

// The name box in the header: there's no sign-in yet, so people say who they are and every change is logged under that name.
const WHO_SCRIPT =
  '<script>(function(){var k="reoPlannerName",i=document.getElementById("whoName"),v="";' +
  'try{v=localStorage.getItem(k)||"";}catch(e){}i.value=v;' +
  'i.addEventListener("change",function(){v=i.value.trim();try{localStorage.setItem(k,v);}catch(e){}});' +
  'var f=window.fetch;window.fetch=function(u,o){o=o||{};o.headers=o.headers||{};if(v)o.headers["X-User-Name"]=encodeURIComponent(v);return f(u,o);};' +
  '})();</script>';

function page(title, active, body, extraHead) {
  // The Board is the main page; everything else sits under More
  const links = [['/week', 'Week view'], ['/budget', 'Budget view'], ['/rework', 'Rework'], ['/trends', 'Trends'], ['/approve', 'Approvals'], ['/status', 'Status'], ['/load', 'Load data']]
    .filter(function (l) { return APPROVALS_ON || l[0] !== '/approve'; });
  const item = function (l) { return '<a href="' + l[0] + '"' + (l[0] === active ? ' class="on" aria-current="page"' : '') + '>' + l[1] + '</a>'; };
  const here = links.filter(function (l) { return l[0] === active; })[0];
  const nav = item(['/board', 'Board']) + '<details class="more"><summary' + (here ? ' class="on"' : '') + '>' + (here ? here[1] : 'More') + '</summary><div>' + links.map(item).join('') + '</div></details>';
  return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + esc(title) + ' · Reo Planner · Precast HQ</title>' + FONT_LINK + '<style>' + BASE_CSS + '</style>' + (extraHead || '') + '</head><body>' +
    '<header class="top"><a href="/board" aria-label="Reo Planner home"><img class="logo" src="/logo.png" alt="Precast HQ"></a>' +
    '<div class="app">Reo Planner<span>' + (IS_TEST_DB ? 'Test database' : 'Precast HQ') + '</span></div>' +
    '<label class="whobox">Your name <input id="whoName" autocomplete="name" placeholder="e.g. Emerson" maxlength="60"></label>' +
    '<nav aria-label="Pages">' + nav + '</nav></header>' + WHO_SCRIPT +
    '<main class="main">' + body + '</main></body></html>';
}

function nzTime(d) {
  if (!d) return '–';
  return new Date(d).toLocaleString('en-NZ', { timeZone: 'Pacific/Auckland', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

async function statusPage() {
  try {
    const s = await getStatus();
    const b = await getBoardStatus();
    const fmt = function (d) { return d ? isoDate(d) : '-'; };
    let runs = '';
    b.runs.forEach(function (r) {
      runs += '<tr><td>' + esc(nzTime(r.started_at)) + '</td><td class="' + (r.result === 'ok' ? 'ok' : (r.result === 'failed' ? 'bad' : '')) + '">' + esc(r.result || '') + '</td>' +
        '<td>' + (r.rows_loaded === null ? '' : r.rows_loaded) + '</td><td>' + (r.rows_flagged === null ? '' : r.rows_flagged) + '</td><td>' + esc(r.note || '') + '</td></tr>';
    });
    let issues = '';
    b.issues.forEach(function (i) {
      issues += '<tr><td>' + esc(fmt(i.cast_date)) + '</td><td>' + esc(i.cell) + '</td><td>' + esc(i.reason) + '</td><td>' + esc(i.contents) + '</td></tr>';
    });
    return page('Status', '/status', '<div class="card" style="max-width:980px"><h1 style="margin-top:0">Status</h1>' +
      '<p class="ok">Database ' + esc(dbConfig.database) + ' connected.' + (IS_TEST_DB ? ' This is the <b>test</b> database.' : '') + '</p>' +
      '<table class="kv"><tr><th>Reo teams</th><td>' + s.teams + '</td></tr>' +
      '<tr><th>Jobs</th><td>' + s.jobs + '</td></tr>' +
      '<tr><th>Production Board panels</th><td>' + s.items + ' (' + fmt(s.first_cast) + ' to ' + fmt(s.last_cast) + ')</td></tr>' +
      '<tr><th>Reo Planner entries</th><td>' + s.entries + ' across ' + s.weeks + ' weeks</td></tr>' +
      '<tr><th>Team-days with staff</th><td>' + s.crew_days + '</td></tr>' +
      '<tr><th>Changes logged</th><td>' + s.changes + '</td></tr></table>' +
      '<h2 style="font-size:18px;margin:26px 0 6px">Production Board</h2>' +
      '<p style="margin:0 0 8px">' + (b.source === 'sharepoint'
        ? 'Read from SharePoint every ' + b.everyMinutes + ' minutes (only when the file has changed). Read only.'
        : 'Not linked to SharePoint yet. Refreshed from an uploaded copy on <a href="/load">Load data</a>.') + '</p>' +
      (b.lastAutoError ? '<p class="bad">Last automatic refresh failed (' + esc(nzTime(b.lastAutoError.at)) + '): ' + esc(b.lastAutoError.message) + '</p>' : '') +
      '<p style="margin:0 0 8px">Last good refresh: <b>' + esc(b.lastOk ? nzTime(b.lastOk.finished_at) : 'never') + '</b>' +
      (b.lastOk && b.lastOk.workbook_modified ? ' · workbook last saved ' + esc(nzTime(b.lastOk.workbook_modified)) : '') + '</p>' +
      '<div style="overflow-x:auto"><table class="kv" style="font-size:13px"><tr><th>Started</th><th>Result</th><th>Panels</th><th>Flagged</th><th>Note</th></tr>' + (runs || '<tr><td colspan="5">No refreshes yet.</td></tr>') + '</table></div>' +
      '<h2 style="font-size:16px;margin:22px 0 6px">Rows on the board that couldn\'t be read</h2>' +
      '<div style="overflow-x:auto"><table class="kv" style="font-size:13px"><tr><th>Cast date</th><th>Cell</th><th>Problem</th><th>What\'s in it</th></tr>' + (issues || '<tr><td colspan="4">None.</td></tr>') + '</table></div>' +
      '</div>');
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
  '.c-under,.c-noref{background:#FEF3C7;color:#78350F}.c-grey{background:#E5E7EB;color:#374151}.c-approved{background:#DBEAFE;color:#1E3A8A}';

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
    'table.pl td.st-under,table.pl td.st-noref{background:#FEF3C7}table.pl td.st-approved{background:#DBEAFE}' +
    '.tm{color:#6B7280}' +
    '</style>';

  return page('Week view', '/week',
    '<div class="bar"><h1 style="margin:0;font-size:24px">Week view</h1>' + prev +
    '<select aria-label="Week" onchange="location.href=\'/week?week=\'+this.value">' + opts + '</select>' + next +
    '<span>' + plan.entries.length + ' entries</span>' +
    '<span style="margin-left:auto;display:flex;gap:6px;flex-wrap:wrap">' +
    '<span class="chip c-match">' + (c.match || 0) + ' match</span>' +
    '<span class="chip c-over">' + (c.over || 0) + ' over' + (c.unapproved ? ' (' + c.unapproved + ' unapproved)' : '') + '</span>' +
    (APPROVALS_ON ? '<span class="chip c-approved">' + (c.approved || 0) + ' approved over</span>' : '') +
    '<span class="chip c-under">' + (c.under || 0) + ' under</span>' +
    '<span class="chip c-notfound">' + (c.notfound || 0) + ' not on board</span>' +
    '<span class="chip c-noref">' + (c.noref || 0) + ' no Ref</span></span></div>' +
    '<p style="margin:0 0 10px;color:#4B5563;font-size:13px">Each Ref\'s budget for the week is checked against the Production Board. ' + (APPROVALS_ON ? 'Red: over budget (unapproved) or not on the board. Blue: over budget, approved by Paul.' : 'Red: over budget or not on the board.') + ' Amber: under budget or no Ref. Click a Ref to open it, or + to plan that team and day.</p>' +
    '<div class="wrap"><table class="pl"><thead>' + head1 + head2 + '</thead><tbody>' + weekRow + body + '</tbody></table></div>', css);
}

async function budgetPage(query) {
  const view = await getBudgetView((query.get('week') || '').trim(),
    { day: query.get('day'), dept: query.get('dept'), show: query.get('show') });
  if (!view.week) return page('Budget view', '/budget', '<div class="card">No weeks loaded yet.</div>');
  const week = view.week;
  const f = view.filters;
  const t = view.totals;

  function link(over) {
    const p = { week: week, day: f.day === null ? '' : f.day, dept: f.dept === 'all' ? '' : f.dept, show: f.show === 'all' ? '' : f.show };
    Object.keys(over).forEach(function (k) { p[k] = over[k]; });
    const qs = Object.keys(p).filter(function (k) { return p[k] !== '' && p[k] !== null; })
      .map(function (k) { return k + '=' + encodeURIComponent(p[k]); }).join('&');
    return '/budget' + (qs ? '?' + qs : '');
  }
  function pill(href, label, on) {
    return '<a class="pill' + (on ? ' on' : '') + '" href="' + esc(href) + '"' + (on ? ' aria-current="true"' : '') + '>' + label + '</a>';
  }
  function diffCell(d) {
    if (d === null || d === undefined) return '<td class="n">–</td>';
    const cls = d > RULES.matchTolerance ? ' bad' : (d < -RULES.matchTolerance ? ' warn' : ' ok');
    return '<td class="n' + cls + '">' + esc(signed(d)) + '</td>';
  }

  const idx = view.weeks.indexOf(week);
  let opts = '';
  view.weeks.forEach(function (w) {
    opts += '<option value="' + w + '"' + (w === week ? ' selected' : '') + '>Week of ' + weekLabel(w) + '</option>';
  });
  const prev = idx > 0 ? '<a class="btn2" href="' + esc(link({ week: view.weeks[idx - 1] })) + '" aria-label="Previous week">&larr;</a>' : '';
  const next = idx < view.weeks.length - 1 ? '<a class="btn2" href="' + esc(link({ week: view.weeks[idx + 1] })) + '" aria-label="Next week">&rarr;</a>' : '';

  let dayPills = pill(link({ day: '' }), 'All days', f.day === null);
  for (let d = 0; d < 6; d++) dayPills += pill(link({ day: d }), castLabel(addDays(week, d)), f.day === d);
  const deptPills = pill(link({ dept: '' }), 'Fix and C&B', f.dept === 'all') +
    pill(link({ dept: 'FIX' }), 'Fix (Teams 1-8)', f.dept === 'FIX') + pill(link({ dept: 'C&B' }), 'C&B', f.dept === 'C&B');
  let showOpts = '';
  SHOW_OPTIONS.forEach(function (o) { showOpts += '<option value="' + o[0] + '"' + (o[0] === f.show ? ' selected' : '') + '>' + o[1] + '</option>'; });

  const c = t.counts;
  const problems = c.over + c.notfound + c.noref;
  const tiles =
    '<div class="tiles">' +
    '<div class="tile"><span>Panels</span><b>' + t.panels + '</b><small>' + problems + ' with a problem</small></div>' +
    '<div class="tile"><span>Planned hours</span><b>' + r2(t.planned) + '</b><small>Reo Planner budget</small></div>' +
    '<div class="tile"><span>Production Board hours</span><b>' + r2(t.board) + '</b><small>for the panels found on the board</small></div>' +
    '<div class="tile"><span>Difference</span><b class="' + (t.diff > RULES.matchTolerance ? 'bad' : (t.diff < -RULES.matchTolerance ? 'warn' : 'ok')) + '">' +
    esc(signed(t.diff) || '0') + '</b><small>planned minus board</small></div>' +
    '</div>' +
    '<div class="chips"><span class="chip c-over">' + c.over + ' over</span><span class="chip c-notfound">' + c.notfound + ' not on board</span>' +
    (APPROVALS_ON ? '<span class="chip c-approved">' + c.approved + ' approved over</span>' : '') +
    '<span class="chip c-noref">' + c.noref + ' no Ref</span><span class="chip c-under">' + c.under + ' under</span>' +
    '<span class="chip c-match">' + c.match + ' match</span></div>';

  let rowsHtml = '';
  view.rows.forEach(function (r) {
    const open = '/?week=' + week + '&day=' + r.first.day + '&team=' + r.first.team_id + '&entry=' + r.first.id;
    rowsHtml += '<tr>' +
      '<td><a href="' + esc(open) + '"><b>' + esc(r.ref || '(no Ref)') + '</b></a></td>' +
      '<td>' + esc(r.job || '–') + '</td>' +
      '<td>' + esc(castLabel(r.cast) || '–') + (r.outside ? ' <span class="muted" title="Cast date is outside the plan week ±1 week">*</span>' : '') + '</td>' +
      '<td>' + esc(r.dept) + '</td>' +
      '<td>' + esc(r.days.join(', ')) + '</td>' +
      '<td>' + esc(r.teams.join(', ')) + '</td>' +
      (f.day === null ? '' : '<td class="n">' + esc(fmtNum(r.dayHrs)) + '</td>') +
      '<td class="n">' + esc(fmtNum(r.planned)) + '</td>' +
      '<td class="n">' + (r.board === null ? '–' : esc(fmtNum(r.board))) + '</td>' +
      diffCell(r.diff) +
      '<td><span class="chip c-' + r.status + '">' + esc(r.label) + '</span></td></tr>';
  });
  if (!rowsHtml) rowsHtml = '<tr><td colspan="11" class="empty">Nothing matches these filters.</td></tr>';

  let jobHtml = '';
  view.byJob.forEach(function (j) {
    jobHtml += '<tr><td><b>' + esc(j.job || 'Not on board / no Ref') + '</b></td><td class="n">' + j.panels + '</td>' +
      '<td class="n">' + esc(fmtNum(j.planned)) + '</td><td class="n">' + (j.job ? esc(fmtNum(j.board)) : '–') + '</td>' +
      (j.job ? diffCell(j.diff) : '<td class="n">–</td>') +
      '<td class="n">' + (j.problems ? '<span class="chip c-over">' + j.problems + '</span>' : '<span class="muted">0</span>') + '</td></tr>';
  });
  if (!jobHtml) jobHtml = '<tr><td colspan="6" class="empty">No jobs.</td></tr>';

  const css = '<style>' + CHIP_CSS +
    '.bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:14px}' +
    '.bar select,.filters select{font-size:14px;padding:8px 14px;border-radius:999px;border:1px solid #C6C7C9;background:#fff;min-height:40px;color:#1F2328}' +
    '.btn2{display:inline-flex;align-items:center;background:#fff;color:#253C5A;border:1px solid #C6C7C9;border-radius:999px;padding:8px 16px;font-size:14px;font-weight:500;min-height:40px;box-sizing:border-box;text-decoration:none}.btn2:hover{border-color:#253C5A}' +
    '.btn{display:inline-flex;align-items:center;background:#253C5A;color:#fff;border-radius:999px;padding:10px 22px;font-size:14px;font-weight:500;min-height:44px;box-sizing:border-box;text-decoration:none}.btn:hover{background:#1A2C44}' +
    '.filters{display:flex;flex-direction:column;gap:10px;margin-bottom:16px}' +
    '.frow{display:flex;flex-wrap:wrap;gap:6px;align-items:center}' +
    '.lbl{font-size:12px;font-weight:500;color:#6B6E73;text-transform:uppercase;letter-spacing:.06em;min-width:64px}' +
    '.pill{border:1px solid #C6C7C9;background:#fff;color:#1F2328;border-radius:999px;padding:7px 14px;font-size:13px;font-weight:500;text-decoration:none;min-height:36px;box-sizing:border-box;display:inline-flex;align-items:center}' +
    '.pill:hover{border-color:#253C5A}.pill.on{background:#253C5A;border-color:#253C5A;color:#fff}' +
    '.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px}' +
    '.tile{background:#fff;border:1px solid #E3E4E6;border-radius:16px;padding:14px 18px;display:flex;flex-direction:column;gap:2px}' +
    '.tile span{font-size:12px;color:#4B5563;text-transform:uppercase;letter-spacing:.05em}.tile b{font-size:28px;font-weight:600}.tile small{font-size:12px;color:#4B5563}' +
    '.chips{display:flex;flex-wrap:wrap;gap:6px;margin:12px 0 18px}' +
    '.cols{display:flex;flex-wrap:wrap;gap:18px;align-items:flex-start}' +
    '.cols .card{padding:18px}' +
    '.wide{flex:999 1 640px;min-width:0}.narrow{flex:1 1 460px;min-width:0}' +
    '.tw{overflow-x:auto}' +
    'table.bv{border-collapse:collapse;width:100%;font-size:13px}' +
    'table.bv th{text-align:left;font-weight:500;color:#4B5563;font-size:12px;text-transform:uppercase;letter-spacing:.04em;border-bottom:2px solid #253C5A;padding:8px;white-space:nowrap}' +
    'table.bv td{border-bottom:1px solid #EEF0F2;padding:8px;vertical-align:middle}' +
    'table.bv tr:hover td{background:#F9FAFB}' +
    'table.bv .n{text-align:right;white-space:nowrap}table.bv th.n{text-align:right}' +
    'table.bv a{color:#253C5A;text-decoration:none}table.bv a:hover{text-decoration:underline}' +
    'table.bv tfoot td{font-weight:600;border-top:2px solid #253C5A;border-bottom:none}' +
    '.warn{color:#92400E}.muted{color:#6B7280}.empty{color:#4B5563;padding:16px 8px}' +
    'h2{font-size:17px;margin:0 0 4px}' +
    '</style>';

  const exportHref = link({}).replace('/budget', '/budget/export');
  const body =
    '<div class="bar"><h1 style="margin:0 12px 0 0;font-size:24px">Budget view</h1>' + prev +
    '<form method="get" action="/budget" style="margin:0">' +
    (f.day === null ? '' : '<input type="hidden" name="day" value="' + f.day + '">') +
    (f.dept === 'all' ? '' : '<input type="hidden" name="dept" value="' + esc(f.dept) + '">') +
    (f.show === 'all' ? '' : '<input type="hidden" name="show" value="' + esc(f.show) + '">') +
    '<select aria-label="Week" name="week" onchange="this.form.submit()">' + opts + '</select></form>' + next +
    '<a class="btn" style="margin-left:auto" href="' + esc(exportHref) + '">Export to Excel</a></div>' +
    '<div class="filters">' +
    '<div class="frow" role="group" aria-label="Day"><span class="lbl">Day</span>' + dayPills + '</div>' +
    '<div class="frow" role="group" aria-label="Department"><span class="lbl">Dept</span>' + deptPills + '</div>' +
    '<form class="frow" method="get" action="/budget"><label class="lbl" for="show">Show</label>' +
    '<input type="hidden" name="week" value="' + week + '">' +
    (f.day === null ? '' : '<input type="hidden" name="day" value="' + f.day + '">') +
    (f.dept === 'all' ? '' : '<input type="hidden" name="dept" value="' + esc(f.dept) + '">') +
    '<select id="show" name="show" onchange="this.form.submit()">' + showOpts + '</select>' +
    '<noscript><button class="btn2" type="submit">Apply</button></noscript></form>' +
    '</div>' + tiles +
    '<div class="cols">' +
    '<section class="card wide"><h2>Panels</h2><p class="muted" style="margin:0 0 10px;font-size:13px">Each panel\'s planned hours for the whole week against its Production Board budget. Biggest problems first. Click a Ref to open it on the Plan screen.' +
    (f.day === null ? '' : ' Showing panels planned on ' + castLabel(addDays(week, f.day)) + '; hours are still the week\'s total.') + '</p>' +
    '<div class="tw"><table class="bv"><thead><tr><th>Ref</th><th>Job</th><th>Cast</th><th>Dept</th><th>Days</th><th>Teams</th>' +
    (f.day === null ? '' : '<th class="n">That day</th>') +
    '<th class="n">Planned</th><th class="n">Board</th><th class="n">Diff</th><th>Status</th></tr></thead><tbody>' + rowsHtml + '</tbody>' +
    '<tfoot><tr><td colspan="' + (f.day === null ? 6 : 7) + '">Total</td><td class="n">' + esc(fmtNum(t.planned)) + '</td><td class="n">' + esc(fmtNum(t.board)) + '</td>' +
    diffCell(t.diff) + '<td></td></tr></tfoot></table></div>' +
    '<p class="muted" style="font-size:12px;margin:10px 0 0">Within ' + RULES.matchTolerance + ' hrs counts as a match. * Cast date is outside the plan week ±1 week, so the nearest cast date was used.</p></section>' +
    '<section class="card narrow"><h2>By job</h2><p class="muted" style="margin:0 0 10px;font-size:13px">Totals for the panels shown.</p>' +
    '<div class="tw"><table class="bv"><thead><tr><th>Job</th><th class="n">Panels</th><th class="n">Planned</th><th class="n">Board</th><th class="n">Diff</th><th class="n">Problems</th></tr></thead>' +
    '<tbody>' + jobHtml + '</tbody></table></div></section>' +
    '</div>';
  return page('Budget view', '/budget', body, css);
}

// ---------- Rework (Paul's view) ----------
// Two sources, never counted twice:
//   - rework added or given a reason on the Board
//   - the workbook's Rework Log (a copy, from the last import)
// In the workbook the red bars and the log are typed separately and don't agree. The log is Paul's record, so bars from the
// workbook only count when they aren't in it but have a reason; the rest are reported as "not counted". Once a panel's rework
// for a day has been added in the app, the app's entry is used instead of the log's.
async function getRework(weeksBack) {
  const pool = await getPool();
  const bars = (await pool.request().query(
    'SELECT id, work_date, team_id, ref, rework_hours, rework_issue, rework_who, source FROM reo_plan_entries WHERE rework_hours > 0 ORDER BY work_date, id')).recordset;
  const log = (await pool.request().query('SELECT work_date, project, ref, issue, who, hours, imported_at FROM rework_log ORDER BY work_date, id')).recordset;
  const board = await getBoard();
  const keyOf = function (x) { return isoDate(x.work_date) + '|' + refKey(x.ref); };
  const inLog = {};
  const inApp = {};
  log.forEach(function (x) { if (x.ref) inLog[keyOf(x)] = true; });
  bars.forEach(function (x) { if (x.source === 'screen' && x.ref) inApp[keyOf(x)] = true; });
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });
  const from = weeksBack > 0 ? addDays(today, -7 * weeksBack) : '';

  // Jobs: the workbook says "1171 - Patiki Rd", the Production Board "1171-B". Both start with the same 4 digits.
  const jobNames = {};
  log.forEach(function (x) { const m = /^(\d{4})/.exec(x.project || ''); if (m) jobNames[m[1]] = x.project; });
  function jobOf(x) {
    if (x.project) return x.project;
    const casts = board.byRef[refKey(x.ref)] || [];
    if (!casts.length) return 'Job not known';
    const d = isoDate(x.work_date);
    let best = casts[0];
    casts.forEach(function (c) { if (Math.abs(dayDiff(c.cast, d)) < Math.abs(dayDiff(best.cast, d))) best = c; });
    if (Math.abs(dayDiff(best.cast, d)) > 60) return 'Job not known'; // probably another job's panel with the same number
    const m = /^(\d{4})/.exec(best.job);
    return m ? jobNames[m[1]] || m[1] : best.job;
  }
  const rows = [];
  const unlogged = { hours: 0, count: 0 };
  function add(x, issue, names, hours, source, id) {
    const date = isoDate(x.work_date);
    if (date < from) return;
    const day = (new Date(date).getUTCDay() + 6) % 7;
    const heading = reworkIssues.headingOf(issue);
    rows.push({ date: date, week: addDays(date, -day), day: day, ref: String(x.ref || '').trim(), job: jobOf(x), who: names || '', hours: r2(hours), source: source, entry_id: id || null,
      heading: heading, reason: !issue ? 'No reason given' : (reworkIssues.isHeading(issue) ? issue + ' (no exact reason)' : issue) });
  }
  bars.forEach(function (x) {
    if (x.source !== 'screen' && x.ref && inLog[keyOf(x)]) return;
    if (x.source !== 'screen' && !x.rework_issue) {
      if (isoDate(x.work_date) >= from) { unlogged.hours += Number(x.rework_hours); unlogged.count++; }
      return;
    }
    add(x, x.rework_issue, x.rework_who, Number(x.rework_hours), 'board', x.id);
  });
  log.forEach(function (x) { if (!(x.ref && inApp[keyOf(x)])) add(x, x.issue, x.who, Number(x.hours), 'workbook'); });
  rows.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : b.hours - a.hours; });

  function totalBy(field) {
    const t = {};
    rows.forEach(function (x) {
      const k = x[field];
      if (!t[k]) t[k] = { name: k, heading: field === 'reason' ? x.heading : '', hours: 0, count: 0 };
      t[k].hours = r2(t[k].hours + x.hours); t[k].count++;
    });
    return Object.keys(t).map(function (k) { return t[k]; }).sort(function (a, b) { return b.hours - a.hours || b.count - a.count || (a.name < b.name ? -1 : 1); });
  }
  // By staff member: the full hours count for each person named, the same as the workbook's Rework Log.
  // sheet = the part where the reason was a wrong detail sheet, which isn't the steel fixer's doing.
  const people = {};
  rows.forEach(function (x) {
    (x.who ? x.who.split(', ') : ['No name given']).forEach(function (n) {
      const k = n.toLowerCase();
      if (!people[k]) people[k] = { name: n, hours: 0, sheet: 0, count: 0 };
      people[k].hours = r2(people[k].hours + x.hours); people[k].count++;
      if (x.reason === 'Detail sheet wrong') people[k].sheet = r2(people[k].sheet + x.hours);
    });
  });
  const byStaff = Object.keys(people).map(function (k) { return people[k]; })
    .sort(function (a, b) { return b.hours - a.hours || b.count - a.count || (a.name < b.name ? -1 : 1); });
  let total = 0;
  rows.forEach(function (x) { total += x.hours; });
  unlogged.hours = r2(unlogged.hours);
  return { weeks: weeksBack, total: r2(total), rows: rows, byReason: totalBy('reason'), byJob: totalBy('job'), byStaff: byStaff, unlogged: unlogged,
    logRead: log.length ? nzTime(log[0].imported_at) : '' };
}

async function reworkPage(query) {
  const raw = query.get('weeks');
  const weeks = raw === null ? 26 : Math.max(0, Math.round(Number(raw)) || 0);
  const out = reworkView.renderRework(await getRework(weeks));
  return page('Rework', '/rework', out.body, out.css);
}

// ---------- Trends (Paul's view) ----------
// Steel fixing teams only. Entries are grouped into panels (one per Ref per team per day), because the workbook
// often splits one panel over several rows (e.g. Budget on one row, Est on another).
// Budget vs Actual uses only panels that have both. weeksBack: 0 = all weeks.
async function getTrends(weeksBack) {
  const pool = await getPool();
  const r = await pool.request().query(
    'SELECT week_monday, work_date, team_id, ref, budget_hours, est_hours, actual_hours, rework_hours, reo_kg' +
    ' FROM reo_plan_entries WHERE team_id BETWEEN 1 AND 8 ORDER BY week_monday, work_date');
  const teams = await getTeams();
  const board = await getBoard();
  const panels = {};
  r.recordset.forEach(function (e) {
    const wk = isoDate(e.week_monday);
    const d = isoDate(e.work_date);
    const ref = String(e.ref || '').trim();
    const k = wk + '|' + d + '|' + e.team_id + '|' + (ref ? refKey(ref) : 'NOREF');
    if (!panels[k]) panels[k] = { week: wk, date: d, team: e.team_id, ref: ref, b: 0, e: 0, a: 0, r: 0, kg: 0 };
    const p = panels[k];
    p.b += Number(e.budget_hours) || 0; p.e += Number(e.est_hours) || 0; p.a += Number(e.actual_hours) || 0;
    p.r += Number(e.rework_hours) || 0; p.kg += Number(e.reo_kg) || 0;
  });
  let list = Object.keys(panels).map(function (k) { return panels[k]; });
  const allWeeks = [];
  list.forEach(function (p) { if (allWeeks.indexOf(p.week) < 0) allWeeks.push(p.week); });
  allWeeks.sort();
  // Leave out weeks that have no Actuals yet at all (the current week, before anything is entered)
  const useWeeks = allWeeks.filter(function (w) { return list.some(function (p) { return p.week === w && p.a > 0; }); });
  const n = Number(weeksBack) > 0 ? Number(weeksBack) : 0;
  const weeksIn = n ? useWeeks.slice(-n) : useWeeks;
  list = list.filter(function (p) { return weeksIn.indexOf(p.week) >= 0; });

  function blank() { return { panels: 0, withActual: 0, budget: 0, actual: 0, est: 0, actualE: 0, kg: 0, kgHrs: 0, rework: 0 }; }
  function add(t, p) {
    if (p.r > 0 && !p.b && !p.e && !p.a && !p.kg) return; // rework on its own isn't another panel waiting for an Actual
    t.panels++;
    if (p.a > 0) t.withActual++;
    if (p.a > 0 && p.b > 0) { t.budget += p.b; t.actual += p.a; }
    if (p.a > 0 && p.e > 0) { t.est += p.e; t.actualE += p.a; }
    if (p.a > 0 && p.kg > 0) { t.kg += p.kg; t.kgHrs += p.a; }
  }
  const totals = blank();
  const byWeek = {};
  const byTeam = {};
  const byJob = {};
  list.forEach(function (p) {
    add(totals, p);
    if (!byWeek[p.week]) { byWeek[p.week] = blank(); byWeek[p.week].week = p.week; }
    add(byWeek[p.week], p);
    if (!byTeam[p.team]) byTeam[p.team] = blank();
    add(byTeam[p.team], p);
    if (p.ref && p.a > 0 && p.b > 0) {
      const hits = board.byRef[refKey(p.ref)];
      if (hits && hits.length) {
        let best = hits[0];
        hits.forEach(function (h) { if (Math.abs(dayDiff(h.cast, p.date)) < Math.abs(dayDiff(best.cast, p.date))) best = h; });
        if (!byJob[best.job]) { byJob[best.job] = blank(); byJob[best.job].job = best.job; }
        add(byJob[best.job], p);
      }
    }
  });
  // Rework comes from the same list as the Rework page, so the two always agree
  (await getRework(0)).rows.forEach(function (x) { if (byWeek[x.week]) { byWeek[x.week].rework += x.hours; totals.rework += x.hours; } });
  let minPanels = 10;
  let jobs = Object.keys(byJob).map(function (k) { return byJob[k]; });
  jobs.forEach(function (j) { j.n = j.panels; });
  if (!jobs.some(function (j) { return j.n >= minPanels; })) minPanels = 3;
  jobs = jobs.filter(function (j) { return j.n >= minPanels; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 14);
  return {
    range: n, lastWeek: allWeeks[allWeeks.length - 1] || '',
    weeks: weeksIn.map(function (w) { return byWeek[w]; }),
    totals: totals,
    teams: teams.filter(function (t) { return t.id <= 8; }).map(function (t) { return Object.assign({ name: t.name }, byTeam[t.id] || blank()); }),
    jobs: jobs, jobRule: 'Jobs with ' + minPanels + ' or more panels that have a budget and an Actual.'
  };
}

async function trendsPage(query) {
  const raw = query.get('weeks');
  const weeks = raw === null ? 0 : Number(raw);
  const t = await getTrends(weeks);
  const out = trendsView.renderTrends(t);
  return page('Trends', '/trends', out.body, out.css);
}

async function boardPage(query) {
  const plan = await getPlan((query.get('week') || '').trim());
  if (!plan.week) return page('Board', '/board', '<div class="card">No weeks loaded yet.</div>');
  let day = query.has('day') ? Number(query.get('day')) : -1;
  if (!(day >= 0 && day <= 5)) {
    // Default: today if it's in this week, otherwise the first day with something planned
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });
    const d = dayDiff(today, plan.week);
    day = d >= 0 && d <= 5 ? d : 0;
    if (!query.has('week') && !(d >= 0 && d <= 5)) {
      const first = plan.entries.map(function (e) { return e.day; }).sort()[0];
      if (first !== undefined && first <= 5) day = first;
    }
  }
  // The week before too: a long cage can run on from Saturday into Monday
  const prevWeek = addDays(plan.week, -7);
  const prev = { entries: await getPlannerWeek(prevWeek), crew: await getCrewWeek(prevWeek) };
  const out = boardView.renderBoard(plan, day, prev);
  return page('Board', '/board', out.body, out.css);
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
    '.n-red{background:#FEE2E2;color:#7F1D1D}.n-amber{background:#FEF3C7;color:#78350F}.n-green{background:#DCFCE7;color:#14532D}.n-grey{background:#F3F4F6;color:#374151}.n-blue{background:#DBEAFE;color:#1E3A8A}' +
    '.entry{border:1px solid #E5E7EB;border-radius:10px;padding:10px 12px;font-size:14px;display:flex;flex-direction:column;gap:8px;background:#fff}' +
    '.entry.open{border-color:#253C5A;box-shadow:0 0 0 1px #253C5A}' +
    '.entry.unappr{border-color:#DC2626;background:#FEF2F2;box-shadow:inset 4px 0 0 #DC2626}' +
    '.reason label{font-size:12px;color:#7F1D1D;font-weight:600;display:flex;flex-direction:column;gap:4px}' +
    '.reason input{padding:9px 10px;border:1px solid #FCA5A5;border-radius:8px;font-size:14px;font-family:inherit;width:100%;box-sizing:border-box;background:#fff}' +
    '.entry .row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}' +
    '.entry .nums{font-size:12px;color:#4B5563}' +
    '.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:#14532D;color:#fff;padding:12px 18px;border-radius:10px;font-size:14px;box-shadow:0 4px 16px rgba(0,0,0,.2);display:none;z-index:9;max-width:90vw}' +
    '.toast.err{background:#B91C1C}' +
    '.flag{display:flex;gap:8px;align-items:center;padding:8px 6px;border:none;border-bottom:1px solid #F0F1F3;font-size:13px;width:100%;background:none;text-align:left;color:#1F2328}' +
    '.flag:hover{background:#F9FAFB}' +
    '.crow{display:flex;gap:6px;align-items:center;margin-bottom:6px}.crow input{padding:8px 10px;border:1px solid #D1D5DB;border-radius:8px;font-size:14px;font-family:inherit;box-sizing:border-box}' +
    '.crow .cn{flex:1;min-width:0}.crow .cl{width:84px}.crow button{min-height:36px;padding:4px 10px}' +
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
    '  <div class="card" id="crew"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px"><h2 style="margin:0;font-size:15px" id="crewLabel">Staff</h2><a href="/board" id="boardLink" style="font-size:13px;white-space:nowrap">Board view</a></div>' +
    '    <p style="margin:6px 0 10px;font-size:12px;color:#4B5563">Who is on this team this day. The Board view splits budget hours between them. Labour hours come from BioTime.</p>' +
    '    <div id="crewBox"></div></div>' +
    '  <div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px"><h2 style="margin:0;font-size:17px" id="dtLabel"></h2><span style="font-size:13px;color:#4B5563" id="dtTotal"></span></div>' +
    '    <div id="entries" style="margin-top:12px;display:flex;flex-direction:column;gap:8px"></div></div>' +
    '  <div class="card"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:10px"><h2 style="margin:0;font-size:15px">This week vs the Production Board</h2><a href="/week" id="weekLink" style="font-size:13px;white-space:nowrap">Week view</a></div>' +
    '    <div id="counts" style="display:flex;flex-wrap:wrap;gap:6px;margin:10px 0"></div><div id="flags"></div></div>' +
    '</aside></div><div class="toast" id="toast" role="status" aria-live="polite"></div>' +
    '<script src="/plan.js"></script>';
  return page('Plan', '/plan', body, css);
}

// Approvals: everyone can see what's waiting; Approve and Decline show only once Paul has entered his PIN on this device.
async function approvePage(paul, flash) {
  const setUp = !!approverPin();
  const teams = {};
  (await getTeams()).forEach(function (t) { teams[t.id] = t.name; });
  const r = await getRequests();
  const self = '/approve';

  let pend = '';
  r.pending.forEach(function (q) {
    const days = q.where.map(function (w) { return castLabel(addDays(q.week, w.day)) + ' ' + (teams[w.team_id] || '') + ' (' + w.budget + ')'; }).join(', ');
    const first = q.where[0];
    const boardHref = '/board?week=' + q.week + (first ? '&day=' + first.day : '');
    pend += '<div class="rq">' +
      '<div class="rh"><b>' + esc(q.ref) + '</b><span class="muted">' + esc(q.dept) + ' · week of ' + esc(weekLabel(q.week)) + '</span>' +
      '<span class="chip c-over">+' + esc(fmtNum(q.extra)) + ' hrs over</span></div>' +
      '<div class="nums">Planned <b>' + esc(fmtNum(q.planned)) + '</b> hrs · Production Board <b>' + esc(fmtNum(q.board)) + '</b> hrs' +
      (days ? ' · ' + esc(days) : '') + ' · <a href="' + esc(boardHref) + '">See on the Board</a></div>' +
      '<div class="why">' + (q.reason ? 'Reason: “' + esc(q.reason) + '”' : '<span class="muted">No reason given</span>') +
      ' <span class="muted">· ' + esc(q.requested_by || 'Not named') + ', ' + esc(nzTime(q.updated_at)) + '</span></div>' +
      (paul
        ? '<form method="post" action="' + esc(self) + '" class="act"><input type="hidden" name="id" value="' + q.id + '">' +
          '<input name="note" maxlength="400" placeholder="Note for Emerson (optional)" aria-label="Note for ' + esc(q.ref) + '">' +
          '<button class="ok" name="decision" value="approve">Approve</button><button class="no" name="decision" value="decline">Decline</button></form>'
        : '') +
      '</div>';
  });
  if (!pend) pend = '<p class="muted">Nothing waiting. Every over-budget panel has been approved or brought back within budget.</p>';

  let done = '';
  r.decided.forEach(function (q) {
    const cls = q.status === 'approved' ? 'c-approved' : (q.status === 'declined' ? 'c-over' : 'c-grey');
    done += '<tr><td><b>' + esc(q.ref) + '</b> <span class="muted">' + esc(q.dept) + '</span></td><td>' + esc(weekLabel(q.week)) + '</td>' +
      '<td class="n">' + esc(fmtNum(q.planned)) + ' / ' + esc(fmtNum(q.board)) + '</td>' +
      '<td><span class="chip ' + cls + '">' + esc(q.status) + '</span></td><td>' + esc(q.decided_by) + ', ' + esc(nzTime(q.decided_at)) + '</td>' +
      '<td>' + esc(q.note) + '</td><td class="muted">' + esc(q.reason) + '</td></tr>';
  });
  if (!done) done = '<tr><td colspan="7" class="muted">No decisions yet.</td></tr>';

  const css = '<style>' + CHIP_CSS +
    '.wrapA{max-width:980px;display:flex;flex-direction:column;gap:18px}' +
    '.rq{border:1px solid #FCA5A5;background:#FEF2F2;border-radius:12px;padding:14px 16px;display:flex;flex-direction:column;gap:8px;margin-bottom:10px}' +
    '.rh{display:flex;flex-wrap:wrap;gap:10px;align-items:center}.rh b{font-size:17px}.rh .chip{margin-left:auto}' +
    '.nums,.why{font-size:13px;color:#374151}' +
    '.act{display:flex;flex-wrap:wrap;gap:8px;align-items:center}' +
    '.act input{flex:1 1 220px;padding:9px 12px;border:1px solid #D1D5DB;border-radius:999px;font-size:14px}' +
    '.act button{border:none;border-radius:999px;padding:10px 22px;font-size:14px;font-weight:500;min-height:44px;color:#fff}' +
    '.act .ok{background:#166534}.act .no{background:#B91C1C}' +
    '.who{border-radius:10px;padding:10px 14px;font-size:14px}.who.p{background:#DCFCE7;color:#14532D}.who.v{background:#F3F4F6;color:#374151}' +
    '.flash{border-radius:10px;padding:10px 14px;font-size:14px;background:#DBEAFE;color:#1E3A8A}.flash.bad{background:#FEE2E2;color:#7F1D1D}' +
    '.pin{display:flex;flex-wrap:wrap;gap:10px;align-items:center;background:#F3F4F6;border-radius:10px;padding:12px 14px}.pin label{font-size:14px;font-weight:500}' +
    '.pin input{width:110px;font-size:22px;letter-spacing:.4em;text-align:center;padding:8px;border:1px solid #9CA3AF;border-radius:10px}' +
    '.pin button{background:#253C5A;color:#fff;border:none;border-radius:999px;padding:10px 22px;font-size:14px;min-height:44px}' +
    '.linkbtn{background:none;border:none;color:#14532D;text-decoration:underline;font-size:14px;padding:0}' +
    'table.dz{border-collapse:collapse;width:100%;font-size:13px}table.dz th{text-align:left;font-weight:500;color:#4B5563;border-bottom:2px solid #253C5A;padding:6px 8px}' +
    'table.dz td{border-bottom:1px solid #EEF0F2;padding:6px 8px;vertical-align:top}table.dz .n{text-align:right;white-space:nowrap}' +
    '</style>';
  const banner = paul
    ? '<div class="who p">Signed in as ' + esc(APPROVER_NAME) + ' on this device. <form method="post" action="/approve" style="display:inline">' +
      '<button name="signout" value="1" class="linkbtn">Sign out</button></form></div>'
    : (setUp
      ? '<form method="post" action="/approve" class="pin"><label for="pin">' + esc(APPROVER_NAME) + ': enter your PIN to approve or decline</label>' +
        '<input id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" required>' +
        '<button>Enter</button></form><p class="muted" style="margin:6px 0 0;font-size:13px">Everyone else: view only.</p>'
      : '<div class="who v">Approvals are not switched on yet: the APPROVER_PIN setting hasn\'t been added in Azure.</div>');
  const body = '<div class="wrapA">' +
    '<div class="card"><h1 style="margin:0 0 6px;font-size:24px">Approvals</h1>' +
    '<p style="margin:0 0 12px;color:#4B5563;font-size:14px">When planned hours for a panel go over its Production Board budget, the entries still save but stay red as UNAPPROVED until ' + esc(APPROVER_NAME) + ' approves them here. Declined ones stay red until the hours are brought back within budget.</p>' +
    banner + (flash ? '<div class="flash' + (flash.bad ? ' bad' : '') + '" role="status" style="margin-top:10px">' + esc(flash.msg) + '</div>' : '') + '</div>' +
    '<section class="card"><h2 style="margin:0 0 12px;font-size:18px">Waiting for approval (' + r.pending.length + ')</h2>' + pend + '</section>' +
    '<section class="card"><h2 style="margin:0 0 12px;font-size:18px">Recent decisions</h2><div style="overflow-x:auto"><table class="dz">' +
    '<tr><th>Panel</th><th>Week</th><th class="n">Planned / Board</th><th>Result</th><th>By</th><th>Note</th><th>Reason given</th></tr>' + done + '</table></div></section>' +
    '</div>';
  return page('Approvals', '/approve', body, css);
}

function loadPage() {
  const sp = boardSource() === 'sharepoint';
  const card = 'background:#fff;border:1px solid #E3E4E6;border-radius:16px;padding:22px;max-width:760px;margin-bottom:18px';
  const btn = 'background:#253C5A;color:#fff;border:none;border-radius:999px;padding:10px 22px;font-size:14px;min-height:44px';
  return page('Load data', '/load',
    '<h1 style="margin:0 0 16px;font-size:24px">Load data</h1>' +
    '<section style="' + card + '"><h2 style="margin-top:0;font-size:18px">Production Board</h2>' +
    '<p>Budgets come from the Production Board. The app only reads it; it never changes the workbook. Refreshing keeps every Reo Planner entry.</p>' +
    (sp ? '<p>Linked to SharePoint: it refreshes on its own every few minutes. To refresh now:</p><p><button id="spGo" style="' + btn + '">Refresh from SharePoint now</button></p>'
      : '<p class="muted">Not linked to SharePoint yet (waiting for the admin approval). Until then, upload a copy.</p>' +
        (process.env.BOARD_SHAREPOINT_URL ? '<p><button id="spGo" style="' + btn + ';background:#fff;color:#253C5A;border:1px solid #C6C7C9">Try SharePoint now (test)</button></p>' : '')) +
    '<p><label for="pbFile"><b>Upload a copy</b> (Production Board_2023.xlsx)</label><br><input type="file" id="pbFile" accept=".xlsx"></p>' +
    '<p><button id="pbGo" style="' + btn + '">Refresh from this file</button></p><p id="pbMsg" role="status"></p></section>' +
    '<section style="' + card + '"><h2 style="margin-top:0;font-size:18px">Reo Digital Planning Board</h2>' +
    '<p>Keeps the Board the same as the workbook: new, changed and removed lines, and the staff on each team. It only reads the workbook. ' +
    '<b>Anything planned or changed in the app is left alone.</b></p>' +
    (reoAuto() ? '<p>It checks on its own every few minutes' + (lastReo ? ', last read ' + esc(nzTime(lastReo.at)) : '') + '.' + (lastReoError ? ' <span class="bad">The last check failed: ' + esc(lastReoError) + '</span>' : '') + '</p>' : '') +
    (process.env.REO_SHAREPOINT_URL ? '<p>Linked to SharePoint (read only):</p><p><button id="reoSp" style="' + btn + '">Update from SharePoint now</button></p><p class="muted">Or upload a copy instead:</p>' : '') +
    '<p><label for="reoFile"><b>Choose the workbook</b> (Reo_Digital_Planning_Board_2026.xlsx)</label><br><input type="file" id="reoFile" accept=".xlsx"></p>' +
    '<p><button id="reoGo" style="' + btn + (process.env.REO_SHAREPOINT_URL ? ';background:#fff;color:#253C5A;border:1px solid #C6C7C9' : '') + '">Import this file</button></p><p id="reoMsg" role="status"></p></section>' +
    '<script>' +
    'function show(id,ok,html){document.getElementById(id).innerHTML="<span class="+(ok?"ok":"bad")+">"+html+"</span>";}' +
    'function boardMsg(r){return r.unchanged?"No change since the last refresh.":"Done: "+r.panels+" panels on the board ("+r.added+" new, "+r.changed+" changed or removed), "+r.flagged+" rows couldn\'t be read. <a href=/status>See status</a>";}' +
    'async function send(url,body){var r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:body});return r.json();}' +
    'document.getElementById("pbGo").onclick=async function(){var f=document.getElementById("pbFile").files[0];if(!f){show("pbMsg",false,"Choose the file first.");return;}' +
    ' document.getElementById("pbMsg").textContent="Reading the Production Board…";' +
    ' try{var j=await send("/api/board/upload?name="+encodeURIComponent(f.name),f);if(j.ok)show("pbMsg",true,boardMsg(j.result));else show("pbMsg",false,j.error);}catch(e){show("pbMsg",false,e.message);}};' +
    'var sp=document.getElementById("spGo");if(sp)sp.onclick=async function(){document.getElementById("pbMsg").textContent="Reading from SharePoint…";' +
    ' try{var j=await send("/api/board/refresh","");if(j.ok)show("pbMsg",true,boardMsg(j.result));else show("pbMsg",false,j.error);}catch(e){show("pbMsg",false,e.message);}};' +
    'function eh(t){return String(t).replace(/&/g,"&amp;").replace(/</g,"&lt;");}function li(h,a){return a.length?"<br><b>"+h+"</b><br>"+a.map(eh).join("<br>"):"";}' +
    'function reoMsg(r){return "Up to date with the workbook: "+r.added+" new, "+r.changed+" changed, "+r.removed+" removed, staff updated on "+r.crewDays+" team days, "+r.reworkLog+" Rework Log lines. <a href=/board>Open the Board</a>"+li("On the Board twice (planned in the app and in the workbook). Remove one:",r.twice)+li("Changed in the app, so left alone:",r.kept)+li("Weeks not updated:",r.skipped);}' +
    'var rs=document.getElementById("reoSp");if(rs)rs.onclick=async function(){document.getElementById("reoMsg").textContent="Reading the Reo workbook from SharePoint…";' +
    ' try{var j=await send("/api/reo/sharepoint","");if(j.ok)show("reoMsg",true,reoMsg(j.result));else show("reoMsg",false,j.error);}catch(e){show("reoMsg",false,e.message);}};' +
    'document.getElementById("reoGo").onclick=async function(){var f=document.getElementById("reoFile").files[0];if(!f){show("reoMsg",false,"Choose the file first.");return;}' +
    ' document.getElementById("reoMsg").textContent="Reading the workbook…";' +
    ' try{var j=await send("/api/reo/import",f);if(!j.ok){show("reoMsg",false,j.error);return;}var r=j.result;' +
    '  show("reoMsg",true,reoMsg(r));' +
    ' }catch(e){show("reoMsg",false,e.message);}};' +
    '</script>');
}

// ---------- server ----------
function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async function (req, res) {
  const url = req.url.split('?')[0];
  const query = new URLSearchParams(req.url.split('?')[1] || '');
  let who = req.headers['x-ms-client-principal-name'] || '';
  if (!who && req.headers['x-user-name']) {
    try { who = decodeURIComponent(String(req.headers['x-user-name'])).trim().slice(0, 60); } catch (e) { who = ''; }
  }
  if (!who) who = 'Not named';
  try {
    // API
    if (url === '/api/plan' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, result: await getPlan((query.get('week') || '').trim()) });
      return;
    }
    if (url === '/api/budget' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, result: await getBudgetView((query.get('week') || '').trim(),
        { day: query.get('day'), dept: query.get('dept'), show: query.get('show') }) });
      return;
    }
    if (url === '/budget/export' && req.method === 'GET') {
      const view = await getBudgetView((query.get('week') || '').trim(),
        { day: query.get('day'), dept: query.get('dept'), show: query.get('show') });
      const buf = await budgetWorkbook(view);
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': 'attachment; filename="Reo budget view ' + view.week + '.xlsx"'
      });
      res.end(Buffer.from(buf));
      return;
    }
    if (url === '/api/search' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, result: await searchBoard((query.get('week') || '').trim(), Number(query.get('team')), query.get('q') || '') });
      return;
    }
    if (url === '/api/entries' && req.method === 'POST') {
      const d = JSON.parse(await readBody(req, 100000));
      sendJson(res, 200, { ok: true, result: await oneAtATime(function () { return addEntry(d, who); }) });
      return;
    }
    if (url === '/api/rework' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, result: await getRework(Number(query.get('weeks')) || 0) });
      return;
    }
    if (url === '/api/rework' && req.method === 'POST') {
      const d = JSON.parse(await readBody(req, 100000));
      sendJson(res, 200, { ok: true, result: await oneAtATime(function () { return addRework(d, who); }) });
      return;
    }
    const m = url.match(/^\/api\/entries\/(\d+)$/);
    if (m && req.method === 'PUT') {
      const d = JSON.parse(await readBody(req, 100000));
      sendJson(res, 200, { ok: true, result: await oneAtATime(function () { return updateEntry(Number(m[1]), d, who); }) });
      return;
    }
    if (m && req.method === 'DELETE') {
      sendJson(res, 200, { ok: true, result: await oneAtATime(function () { return deleteEntry(Number(m[1]), who); }) });
      return;
    }
    if (url === '/api/trends' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, result: await getTrends(Number(query.get('weeks')) || 0) });
      return;
    }
    if (url === '/api/crew' && req.method === 'PUT') {
      const d = JSON.parse(await readBody(req, 100000));
      sendJson(res, 200, { ok: true, result: await setCrew(d, who) });
      return;
    }
    if (url === '/api/board/upload' && req.method === 'POST') {
      const buf = await readBuffer(req, 60 * 1024 * 1024);
      sendJson(res, 200, { ok: true, result: await syncBoard(buf, { source: 'file', name: query.get('name') || '' }, who) });
      return;
    }
    if (url === '/api/board/refresh' && req.method === 'POST') {
      sendJson(res, 200, { ok: true, result: await refreshFromSharePoint(who) });
      return;
    }
    if (url === '/api/board/status' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, result: await getBoardStatus() });
      return;
    }
    if (url === '/api/reo/sharepoint' && req.method === 'POST') {
      sendJson(res, 200, { ok: true, result: await importReoFromSharePoint(who, { preview: query.get('preview') === '1' }) });
      return;
    }
    if (url === '/api/reo/import' && req.method === 'POST') {
      const buf = await readBuffer(req, 60 * 1024 * 1024);
      sendJson(res, 200, { ok: true, result: await importReoBoard(buf, who, { preview: query.get('preview') === '1' }) });
      return;
    }
    if (url === '/api/requests' && req.method === 'GET') {
      sendJson(res, 200, { ok: true, result: await getRequests() });
      return;
    }
    const rq = url.match(/^\/api\/requests\/(\d+)\/decide$/);
    if (rq && req.method === 'POST') {
      const d = JSON.parse(await readBody(req, 20000));
      const cred = cookieToken(req) ? { token: cookieToken(req) } : { pin: d.pin };
      sendJson(res, 200, { ok: true, result: await decideRequest(Number(rq[1]), d.decision, d.note, cred) });
      return;
    }
    if (url === '/approve' && !APPROVALS_ON) { res.writeHead(302, { Location: '/board' }); res.end(); return; } // old links land on the Board
    if (url === '/approve' && req.method === 'POST') {
      const f = new URLSearchParams(await readBody(req, 20000));
      const headers = { 'Content-Type': 'text/html; charset=utf-8' };
      const cookie = 'reo_apv=%s; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=%m';
      let paul = isApprover({ token: cookieToken(req) });
      let flash;
      try {
        if (f.get('signout')) {
          headers['Set-Cookie'] = cookie.replace('%s', '').replace('%m', '0');
          paul = false;
          flash = { msg: 'Signed out on this device.' };
        } else if (f.has('pin')) {
          checkPin(f.get('pin'));
          headers['Set-Cookie'] = cookie.replace('%s', approverToken()).replace('%m', String(60 * 60 * 24 * 90));
          paul = true;
          flash = { msg: 'PIN accepted. This device stays signed in for 90 days.' };
        } else {
          const out = await decideRequest(Number(f.get('id')), f.get('decision'), f.get('note'), { token: cookieToken(req) });
          flash = { msg: out.ref + ' (' + out.dept + ', week of ' + weekLabel(out.week) + '): ' + out.status + '.' };
        }
      } catch (e) {
        flash = { msg: e.message, bad: true };
      }
      res.writeHead(200, headers);
      res.end(await approvePage(paul, flash));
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
    if (url === '/' && !req.url.split('?')[1]) { res.writeHead(302, { Location: '/board' }); res.end(); return; } // the Board is the front page
    if (url === '/' || url === '/plan') html = planPage();
    else if (url === '/week' || url === '/planner') html = await weekPage(query);
    else if (url === '/budget') html = await budgetPage(query);
    else if (url === '/board') html = await boardPage(query);
    else if (url === '/rework') html = await reworkPage(query);
    else if (url === '/trends') html = await trendsPage(query);
    else if (url === '/status') html = await statusPage();
    else if (url === '/load') html = loadPage();
    else if (url === '/approve') html = await approvePage(isApprover({ token: cookieToken(req) }));
    else { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  } catch (e) {
    sendJson(res, 400, { ok: false, error: e.message });
  }
});

if (require.main === module) {
  server.listen(process.env.PORT || 8080);
  startBoardTimer();
  setTimeout(function () { syncAllQuietly('Reo Planner start-up'); }, 20000);
}

module.exports = { server: server, renderPlanPage: planPage, statusPage: statusPage, loadPage: loadPage, syncAllRequests: syncAllRequests };

// Stand-in database for testing: fakes the `mssql` module in memory, so the app runs without touching Azure.
// Nothing here is deployed (only app/ is). All panels and names are made up.
// It understands the queries the planning screens use. An unknown query throws, so a gap in the stand-in can't hide.
const Module = require('module');

const TEAMS = [1, 2, 3, 4, 5, 6, 7, 8].map(function (n) { return { id: n, name: 'Team ' + n, dept: 'FIX' }; }).concat([{ id: 9, name: 'C&B', dept: 'C&B' }]);
const db = { items: [], entries: [], audit: [], crew: [], log: [], nextEntry: 1 };

function reset(items) {
  db.items = items.map(function (x, i) {
    return { id: i + 1, cast_date: new Date(x.cast), bed_row: i + 1, job_number: x.job || 'J1', ref: x.ref, fix_hrs: x.fix || 0, cb_hrs: x.cb || 0,
      reo_kg: x.kg === undefined ? null : x.kg, removed: 0 };
  });
  db.entries = []; db.audit = []; db.crew = []; db.log = []; db.nextEntry = 1;
}
// Puts an entry straight in, the way a workbook import does.
function seedEntry(e) {
  const row = Object.assign({ id: db.nextEntry++, ref: null, start_time: null, budget_hours: null, est_hours: null, actual_hours: null, rework_hours: null,
    reo_kg: null, rework_issue: null, rework_who: null, extra_hours: null, extra_reason: null, extra_status: null, extra_by: null, extra_at: null,
    extra_decided_by: null, extra_decided_at: null, extra_note: null, source: 'history', created_by: 'import' }, e, { week_monday: new Date(e.week_monday), work_date: new Date(e.work_date) });
  db.entries.push(row);
  return row.id;
}

const t = function (d) { return new Date(d).getTime(); };
// The extra-hours fields of a save
const extra = function (p) {
  return { extra_hours: p.x, extra_reason: p.xr, extra_status: p.xs, extra_by: p.xby, extra_at: p.xat, extra_decided_by: p.xdb, extra_decided_at: p.xda, extra_note: p.xn };
};
const out = function (rows) { const c = rows.map(function (r) { return Object.assign({}, r); }); return { recordset: c, recordsets: [c], rowsAffected: [c.length] }; };

function run(q, p) {
  const has = function (s) { return q.indexOf(s) >= 0; };
  if (has('OBJECT_ID(') && has('sys.columns')) return out([{ is_nullable: true }]);
  if (has('OBJECT_ID(') || has('COL_LENGTH(')) return out([{ id: 1, len: 1 }]);
  if (has('FROM production_items WHERE removed = 0 ORDER BY')) return out(db.items.filter(function (x) { return !x.removed; }).sort(function (a, b) { return t(a.cast_date) - t(b.cast_date) || a.bed_row - b.bed_row; }));
  if (has('FROM reo_teams ORDER BY id')) return out(TEAMS);
  if (has('SELECT DISTINCT week_monday')) {
    const w = {}; db.entries.forEach(function (e) { w[t(e.week_monday)] = 1; });
    return out(Object.keys(w).map(Number).sort().map(function (x) { return { week_monday: new Date(x) }; }));
  }
  if (has('INSERT INTO reo_plan_entries (week_monday, work_date, team_id, ref, budget_hours, production_item_id')) {
    const row = { id: db.nextEntry++, week_monday: p.w, work_date: p.d, team_id: p.t, ref: p.ref, budget_hours: p.b, production_item_id: p.item, source: 'screen',
      created_by: p.who, start_time: p.start, est_hours: p.est, actual_hours: p.act, rework_hours: p.rw, reo_kg: p.kg };
    Object.assign(row, extra(p));
    db.entries.push(row);
    return out([{ id: row.id }]);
  }
  if (has('INSERT INTO reo_plan_entries (week_monday, work_date, team_id, ref, start_time, rework_hours')) {
    return out([{ id: seedEntry({ week_monday: p.w, work_date: p.d, team_id: p.t, ref: p.ref, start_time: p.start, rework_hours: p.rw, rework_issue: p.issue, rework_who: p.names, source: 'screen', created_by: p.who }) }]);
  }
  if (has('FROM reo_plan_entries ORDER BY id')) return out(db.entries.slice().sort(function (a, b) { return a.id - b.id; }));
  if (has('SELECT DISTINCT record_id FROM audit_log')) return out(db.audit.filter(function (a) { return /reo_plan_entries/.test(a.q) && a.before; }).map(function (a) { return { record_id: a.id }; }));
  if (has("DELETE FROM reo_plan_entries WHERE id = @id AND source = 'history'")) { db.entries = db.entries.filter(function (e) { return !(e.id === p.id && e.source === 'history'); }); return out([]); }
  if (has('UPDATE reo_plan_entries SET work_date = @d')) {
    db.entries.filter(function (e) { return e.id === p.id && e.source === 'history'; }).forEach(function (e) {
      Object.assign(e, { work_date: p.d, team_id: p.t, ref: p.ref, start_time: p.start, budget_hours: p.b, est_hours: p.est, actual_hours: p.act, rework_hours: p.rw, reo_kg: p.kg, rework_issue: p.issue, rework_who: p.names });
    });
    return out([]);
  }
  if (has('DELETE FROM reo_crew_members')) { db.crew = db.crew.filter(function (c) { return !(t(c.work_date) === t(p.d) && c.team_id === p.t && (c.source || 'history') === 'history'); }); return out([]); }
  if (has('UPDATE reo_plan_entries SET rework_issue = @issue')) {
    db.entries.filter(function (e) { return e.source === 'history' && e.rework_hours > 0 && e.budget_hours === null && !e.rework_issue && t(e.work_date) === t(p.d) && String(e.ref).toUpperCase() === p.ref.toUpperCase(); })
      .forEach(function (e) { e.rework_issue = p.issue; e.rework_who = p.names; });
    return out([]);
  }
  if (has('DELETE FROM rework_log')) { db.log = []; return out([]); }
  if (has('INSERT INTO rework_log')) { db.log.push({ work_date: p.d, project: p.p, ref: p.ref, issue: p.issue, who: p.names, hours: p.h, imported_at: new Date() }); return out([]); }
  if (has('FROM rework_log ORDER BY')) return out(db.log);
  if (has('FROM reo_plan_entries WHERE rework_hours > 0')) return out(db.entries.filter(function (e) { return Number(e.rework_hours) > 0; }));
  if (has("'history', source_cell")) { // new weeks from the workbook
    const list = JSON.parse(p.j);
    list.forEach(function (e) { seedEntry(Object.assign({}, e, { ref: e.ref || null, start_time: e.start_time ? new Date('1970-01-01T' + e.start_time + ':00Z') : null })); });
    return out([{ n: list.length }]);
  }
  if (has('INSERT INTO reo_crew_members') && p.j) {
    const list = JSON.parse(p.j).filter(function (c) { return !db.crew.some(function (o) { return t(o.work_date) === t(c.work_date) && o.team_id === c.team_id; }); });
    list.forEach(function (c) { db.crew.push({ work_date: new Date(c.work_date), team_id: c.team_id, position: c.position, name: c.name, labour_hours: c.labour, source: 'history' }); });
    return out([{ n: list.length }]);
  }
  if (has("COUNT(*) AS n FROM reo_plan_entries WHERE extra_hours > 0")) return out([{ n: db.entries.filter(function (e) { return e.extra_hours > 0 && e.extra_status === 'pending'; }).length }]);
  if (has('FROM reo_plan_entries WHERE extra_hours > 0 ORDER BY')) {
    return out(db.entries.filter(function (e) { return e.extra_hours > 0; }).sort(function (a, b) { return t(a.work_date) - t(b.work_date) || a.id - b.id; }));
  }
  if (has('UPDATE reo_plan_entries SET extra_hours') || has('UPDATE reo_plan_entries SET budget_hours = @b, reo_kg = @kg, extra_hours')) {
    db.entries.filter(function (e) { return e.id === p.id; }).forEach(function (e) { Object.assign(e, extra(p), 'b' in p ? { budget_hours: p.b, reo_kg: p.kg } : {}); });
    return out([]);
  }
  if (has('UPDATE reo_plan_entries SET')) {
    db.entries.filter(function (e) { return e.id === p.id; }).forEach(function (e) {
      Object.assign(e, { budget_hours: p.b, start_time: p.start, est_hours: p.est, actual_hours: p.act, rework_hours: p.rw, reo_kg: p.kg, week_monday: p.w, work_date: p.d, team_id: p.t, rework_issue: p.issue, rework_who: p.names }, extra(p));
    });
    return out([]);
  }
  if (has('DELETE FROM reo_plan_entries')) { db.entries = db.entries.filter(function (e) { return e.id !== p.id; }); return out([]); }
  if (has('FROM reo_plan_entries WHERE ref IS NOT NULL')) {
    return out(db.entries.filter(function (e) { return e.ref !== null && t(e.work_date) >= t(p.f) && t(e.work_date) <= t(p.t) && (e.budget_hours !== null || !(Number(e.rework_hours) > 0)); })
      .sort(function (a, b) { return t(a.work_date) - t(b.work_date) || a.id - b.id; }));
  }
  if (has('FROM reo_plan_entries WHERE team_id BETWEEN 1 AND 8')) return out(db.entries.filter(function (e) { return e.team_id <= 8; }));
  if (has('FROM reo_plan_entries WHERE week_monday = @w')) {
    return out(db.entries.filter(function (e) { return t(e.week_monday) === t(p.w); })
      .sort(function (a, b) { return t(a.work_date) - t(b.work_date) || a.team_id - b.team_id || (a.start_time || 0) - (b.start_time || 0) || a.id - b.id; }));
  }
  if (has('FROM reo_plan_entries WHERE id = @id')) return out(db.entries.filter(function (e) { return e.id === p.id; }));
  if (has('INSERT INTO audit_log')) { db.audit.push({ who: p.who, id: p.id, before: p.before, after: p.after, q: q }); return out([]); }
  if (has('FROM reo_crew_members')) return out(db.crew.filter(function (c) { return t(c.work_date) >= t(p.a) && t(c.work_date) <= t(p.b); }));
  throw new Error('Stand-in database does not know this query: ' + q.slice(0, 120));
}

function Request() { this.p = {}; }
Request.prototype.input = function (n, type, v) { this.p[n] = arguments.length > 2 ? v : type; return this; };
// A short wait, like a real database, so two clicks at once really do overlap.
Request.prototype.query = function (q) {
  const p = this.p;
  return new Promise(function (ok, bad) { setTimeout(function () { try { ok(run(q, p)); } catch (e) { bad(e); } }, 2); });
};
Request.prototype.batch = Request.prototype.query;
function Transaction() { }
Transaction.prototype.begin = Transaction.prototype.commit = Transaction.prototype.rollback = function () { return Promise.resolve(); };
const type = function () { return {}; };
const fake = {
  connect: function () { return Promise.resolve({ request: function () { return new Request(); } }); },
  Request: Request, Transaction: Transaction, MAX: 'max',
  Date: type, Int: type, NVarChar: type, Decimal: type, Time: type, DateTime2: type, Bit: type
};

const load = Module._load;
Module._load = function (name) { return name === 'mssql' ? fake : load.apply(this, arguments); };

module.exports = { db: db, reset: reset, seedEntry: seedEntry };

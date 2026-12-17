// Stand-in database for testing the clock: fakes the `mssql` module with a small in-memory SQL database, so the app's real queries run
// without touching Azure. Nothing here is deployed (only clock/ is). All panels and names are made up.
// It isn't Azure SQL itself, so the first run on the test database is still a check of its own.
const Module = require('module');
const { DatabaseSync } = require('node:sqlite');

const db = new DatabaseSync(':memory:');
db.exec('PRAGMA foreign_keys = ON');
// The tables the Reo Planner app already made (only the columns the clock reads)
db.exec('CREATE TABLE app_settings (name TEXT PRIMARY KEY, value TEXT);' +
  'CREATE TABLE audit_log (id INTEGER PRIMARY KEY, who TEXT NOT NULL, at TEXT, table_name TEXT NOT NULL, record_id TEXT NOT NULL, before_json TEXT, after_json TEXT);' +
  'CREATE TABLE production_items (id INTEGER PRIMARY KEY, cast_date TEXT, bed_row INT, job_number TEXT, ref TEXT, cb_hrs REAL, fix_hrs REAL, chip_hrs REAL, pro_hrs REAL, fin_hrs REAL, yard_hrs REAL, removed INT DEFAULT 0);' +
  'CREATE TABLE reo_crew_members (id INTEGER PRIMARY KEY, name TEXT);' +
  'CREATE TABLE reo_teams (id INTEGER PRIMARY KEY, name TEXT);' +
  'CREATE TABLE reo_plan_entries (id INTEGER PRIMARY KEY, work_date TEXT, team_id INT, ref TEXT, budget_hours REAL, extra_hours REAL, extra_status TEXT, rework_hours REAL);');

function toSqlite(q) {
  let s = q.replace(/INT IDENTITY\(1,1\) PRIMARY KEY/g, 'INTEGER PRIMARY KEY').replace(/VARBINARY\(MAX\)/g, 'BLOB').replace(/NVARCHAR\(\w+\)/g, 'TEXT');
  if (/OUTPUT INSERTED\.id/.test(s)) s = s.replace(' OUTPUT INSERTED.id', '') + ' RETURNING id';
  return s;
}
function toDates(row) {
  const o = Object.assign({}, row);
  Object.keys(o).forEach(function (k) {
    if (/(_at|^at|_date)$/.test(k) && o[k]) o[k] = new Date(o[k]);
    if (o[k] instanceof Uint8Array) o[k] = Buffer.from(o[k]);
  });
  return o;
}
function run(q, p) {
  const oid = /OBJECT_ID\('dbo\.(\w+)'/.exec(q);
  if (oid) return [{ id: db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(oid[1]) ? 1 : null }];
  const col = /COL_LENGTH\('dbo\.(\w+)', '(\w+)'\)/.exec(q);
  if (col) return [{ len: db.prepare('SELECT 1 AS x FROM pragma_table_info(?) WHERE name = ?').get(col[1], col[2]) ? 4 : null }];
  const s = db.prepare(toSqlite(q));
  const used = {};
  Object.keys(p).forEach(function (k) {
    if (new RegExp('@' + k + '\\b').test(q)) used['@' + k] = p[k] instanceof Date ? p[k].toISOString() : p[k];
    else throw new Error('Sent but not used: ' + k + ' in ' + q.slice(0, 80));
  });
  return s.all(used).map(toDates);
}

// Transactions share one connection here, so they queue up, and plain queries wait for an open one.
let chain = Promise.resolve();
function Transaction() { }
Transaction.prototype.begin = function () {
  const me = this;
  const before = chain;
  chain = new Promise(function (free) { me.free = free; });
  return before.then(function () { db.exec('BEGIN'); });
};
Transaction.prototype.commit = function () { db.exec('COMMIT'); this.free(); return Promise.resolve(); };
Transaction.prototype.rollback = function () { db.exec('ROLLBACK'); this.free(); return Promise.resolve(); };

function Request(tx) { this.p = {}; this.tx = tx; }
Request.prototype.input = function (n, type, v) { this.p[n] = v; return this; };
Request.prototype.query = async function (q) {
  if (this.tx) await new Promise(function (ok) { setTimeout(ok, 1); }); // a short wait, like a real database, so two taps really overlap
  else await chain;
  if (module.exports.failOn && q.indexOf(module.exports.failOn) >= 0) throw new Error('Made-up failure');
  return { recordset: run(q, this.p) };
};
Request.prototype.batch = Request.prototype.query;
const type = function () { return {}; };
const fake = { connect: async function () { return { request: function () { return new Request(); } }; }, Request, Transaction, MAX: 'max',
  Int: type, NVarChar: type, Decimal: type, DateTime2: type, VarBinary: type };
const load = Module._load;
Module._load = function (name) { return name === 'mssql' ? fake : load.apply(this, arguments); };

function seed(panels, plan, crew) {
  (crew || []).forEach(function (n) { db.prepare('INSERT INTO reo_crew_members (name) VALUES (?)').run(n); });
  db.exec('DELETE FROM production_items; DELETE FROM reo_plan_entries; DELETE FROM reo_teams');
  for (let i = 1; i <= 9; i++) db.prepare('INSERT INTO reo_teams VALUES (?, ?)').run(i, i === 9 ? 'C&B' : 'Team ' + i);
  panels.forEach(function (x, i) {
    db.prepare('INSERT INTO production_items (cast_date, bed_row, job_number, ref, cb_hrs, fix_hrs, chip_hrs, pro_hrs, fin_hrs, yard_hrs) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(x.cast, i + 4, x.job, x.ref, x.cb || 0, x.fix || 0, x.chip || 0, x.pro || 0, x.fin || 0, x.yard || 0);
  });
  (plan || []).forEach(function (e) { db.prepare('INSERT INTO reo_plan_entries (work_date, team_id, ref, budget_hours, extra_hours, extra_status, rework_hours) VALUES (?,?,?,?,?,?,?)').run(e.day, e.team, e.ref, e.hrs === undefined ? null : e.hrs, e.extra || null, e.status || null, e.rework || null); });
}
module.exports = { db, seed, failOn: null };

// Job budgets: what's in scope for a job, the hours allowed for each type of work, and the hours clocked against them.
// Entered by hand by a manager. Later, uploading a job scope document will fill in the same fields (Glenn, 17 Dec: no AI in the app yet).
// Until a manager sets a budget, a job shows the Production Board's hours added up.
const { query, inOneGo } = require('./db');
const clock = require('./clock');
const nz = require('./nz-time');

const r2 = function (n) { return Math.round(n * 100) / 100; };
const up = function (s) { return String(s || '').trim().toUpperCase(); };
const TYPES = clock.WORK_TYPES.filter(function (w) { return w.id !== 'OTHER'; }).map(function (w) { return w.id; });

async function getJobs() {
  const now = clock.now();
  const today = nz.day(now);
  const jobs = {};
  const job = function (number) {
    const k = up(number);
    if (!jobs[k]) jobs[k] = { job: String(number).trim(), name: '', scope: '', set_by: '', set_at: null, board: {}, set: null, used: {}, variations: {}, last_cast: '', on_board: false };
    return jobs[k];
  };
  (await clock.getBoard()).forEach(function (x) {
    const j = job(x.job);
    j.on_board = true;
    if (x.cast > j.last_cast) j.last_cast = x.cast;
    TYPES.forEach(function (t) { if (x.hours[t]) j.board[t] = (j.board[t] || 0) + x.hours[t]; });
  });
  (await query('SELECT job_number, name, scope, updated_by, updated_at FROM job_scopes')).forEach(function (s) {
    Object.assign(job(s.job_number), { name: s.name || '', scope: s.scope || '', set_by: s.updated_by, set_at: s.updated_at, set: {} });
  });
  (await query('SELECT job_number, work_type, hours FROM job_budget_hours')).forEach(function (h) { const j = job(h.job_number); if (j.set) j.set[h.work_type] = Number(h.hours); });
  (await clock.shiftsWhere('1 = 1', {})).forEach(function (s) {
    if (s.status === 'needs_finish') return; // not counted until a supervisor sets the finish
    s.tasks.forEach(function (t) {
      if (!t.job) return;
      const hours = (new Date(t.ended || now) - new Date(t.started)) / 3600000 - t.off / 60;
      const j = job(t.job);
      if (t.variation) { const k = up(t.variation); if (!j.variations[k]) j.variations[k] = { what: t.variation, hours: 0 }; j.variations[k].hours += hours; }
      else j.used[t.work_type] = (j.used[t.work_type] || 0) + hours;
    });
  });

  const out = Object.keys(jobs).map(function (k) {
    const j = jobs[k];
    const budget = j.set || j.board;
    const lines = TYPES.concat('OTHER').filter(function (t) { return budget[t] !== undefined || j.used[t]; }).map(function (t) {
      return { work_type: t, budget: budget[t] === undefined ? null : r2(budget[t]), used: r2(j.used[t] || 0) };
    });
    const sum = function (f) { return r2(lines.reduce(function (n, l) { return n + (l[f] || 0); }, 0)); };
    const vary = Object.keys(j.variations).map(function (v) { return { what: j.variations[v].what, hours: r2(j.variations[v].hours) }; });
    const board = {};
    TYPES.forEach(function (t) { if (j.board[t]) board[t] = r2(j.board[t]); });
    return { job: j.job, name: j.name, scope: j.scope, is_set: !!j.set, set_by: j.set_by, set_at: j.set_at, on_board: j.on_board, board: board, last_cast: j.last_cast, lines: lines,
      budget: sum('budget'), used: sum('used'), variations: vary, variation_hours: r2(vary.reduce(function (n, v) { return n + v.hours; }, 0)) };
  }).filter(function (j) { return j.is_set || j.used > 0 || j.variation_hours > 0 || j.last_cast >= nz.addDays(today, -14); }); // finished jobs drop off
  const busy = function (j) { return j.used + j.variation_hours > 0 ? 0 : j.is_set ? 1 : 2; };
  out.sort(function (a, b) { return busy(a) - busy(b) || (a.job < b.job ? -1 : 1); });
  return { now: clock.clockNow.now(), jobs: out };
}

// Sets a job's scope and budget. Saving a job number that isn't on the Production Board makes it a job staff can clock on to.
let queue = Promise.resolve();
function saveJob(manager, d) {
  const run = queue.then(async function () {
    const typed = String(d.job || '').trim().slice(0, 50);
    if (!typed) throw new clock.Refused('Enter the job number.');
    const known = (await clock.getJobList()).filter(function (j) { return up(j.job) === up(typed); })[0];
    if (d.is_new && known) throw new clock.Refused('Job ' + known.job + ' is already in the list. Open it there.', 409);
    const number = known ? known.job : typed;
    const hours = {};
    TYPES.forEach(function (t) {
      const v = d.hours && d.hours[t];
      if (v === undefined || v === null || String(v).trim() === '') return; // left blank: no budget for that work
      const n = Number(v);
      if (!(n >= 0 && n <= 100000)) throw new clock.Refused('Budget hours must be a number.');
      hours[t] = r2(n);
    });
    if (!Object.keys(hours).length) throw new clock.Refused('Enter budget hours for at least one type of work.');
    const name = String(d.name || '').trim().slice(0, 100) || null;
    const scope = String(d.scope || '').trim().slice(0, 8000) || null;
    const old = (await query('SELECT name, scope FROM job_scopes WHERE job_number = @j', { j: number }))[0];
    const oldHours = await query('SELECT work_type, hours FROM job_budget_hours WHERE job_number = @j', { j: number });
    await inOneGo(async function (q) {
      const p = { j: number, n: name, s: scope, by: manager.name, at: clock.now() };
      await q(old ? 'UPDATE job_scopes SET name = @n, scope = @s, updated_by = @by, updated_at = @at WHERE job_number = @j'
        : 'INSERT INTO job_scopes (job_number, name, scope, updated_by, updated_at) VALUES (@j, @n, @s, @by, @at)', p);
      await q('DELETE FROM job_budget_hours WHERE job_number = @j', { j: number });
      for (const t of Object.keys(hours)) await q('INSERT INTO job_budget_hours (job_number, work_type, hours) VALUES (@j, @t, @h)', { j: number, t: t, h: hours[t] });
      await clock.log(q, manager.name, 'job_scopes', number, old ? { name: old.name, scope: old.scope, hours: oldHours } : null, { name: name, scope: scope, hours: hours });
    });
    return getJobs();
  });
  queue = run.catch(function () { });
  return run;
}
module.exports = { getJobs, saveJob };

// Reo forecast against the clock: for each panel planned on the Reo board in a week, the hours planned and the hours clocked on it.
// Read only: nothing here writes to the Reo Planner.
//
// Compares totals with totals. The Board draws a 17 hour panel as 8.5 hours each for two people; the plan stores 17, and the clock adds up
// everyone's hours, so 17 is the number to compare with.
const { query } = require('./db');
const nz = require('./nz-time');
const clock = require('./clock');

const CB_TEAM = 9; // same as the Reo Planner: team 9 is Cut & Bend, 1 to 8 are steel fixing
const BEFORE = 28; // a panel's plan is counted from 28 days before its cast day to 14 days after, as the Reo Planner does
const AFTER = 14;
const r2 = function (n) { return Math.round(n * 100) / 100; };
const up = function (s) { return String(s || '').trim().toUpperCase(); };
const iso = function (d) { return new Date(d).toISOString().slice(0, 10); };

// Every panel number on the Production Board, in cast order. Casts of one job's panel within two weeks of each other share one plan.
function panelsByRef(items) {
  const by = {};
  items.forEach(function (x) {
    const list = by[up(x.ref)] = by[up(x.ref)] || [];
    const near = list.filter(function (p) { return up(p.job) === up(x.job) && x.cast <= nz.addDays(p.casts[p.casts.length - 1], AFTER); })[0];
    if (near) near.casts.push(x.cast); else list.push({ ref: x.ref, job: x.job, casts: [x.cast] });
  });
  return by;
}
// The plan only stores the panel number, so a line is taken to be for the next one cast on or after its day (the Reo Planner's own rule).
function plannedPanel(by, ref, day) {
  const all = by[up(ref)] || [];
  let best = null;
  all.forEach(function (p) { p.casts.forEach(function (c) { if (c >= day && c <= nz.addDays(day, BEFORE) && (!best || c < best.cast)) best = { p: p, cast: c }; }); });
  if (best) return best.p;
  return all.filter(function (p) { const last = p.casts[p.casts.length - 1]; return last < day && last >= nz.addDays(day, -AFTER); }).pop() || null;
}
// Clocked hours carry the job too. If the cast day has moved since, the hours follow the panel to its new day.
function clockedPanel(by, ref, job, cast) {
  let best = null;
  (by[up(ref)] || []).filter(function (p) { return up(p.job) === up(job); }).forEach(function (p) {
    p.casts.forEach(function (c) { const gap = Math.abs(Date.parse(c) - Date.parse(cast)); if (!best || gap < best.gap) best = { p: p, gap: gap }; });
  });
  return best && best.gap <= 42 * 86400000 ? best.p : null;
}

async function reoForecast(week) {
  const now = clock.now();
  const today = nz.day(now);
  const start = nz.monday(nz.isDay(week) ? week : today);
  const end = nz.addDays(start, 6);
  const by = panelsByRef(await clock.getBoard());
  const rows = {};
  const row = function (dept, p) {
    const k = dept + '|' + up(p.ref) + '|' + up(p.job) + '|' + p.casts[0];
    if (!rows[k]) {
      rows[k] = { work_type: dept, ref: p.ref, job: p.job, cast: p.casts.filter(function (c) { return c >= today; })[0] || p.casts[p.casts.length - 1], forecast: 0, waiting: 0, rework: 0, ms: 0, planned: [], on_now: [], last_day: '', this_week: false, ms_week: 0 };
    }
    return rows[k];
  };

  const plan = await query('SELECT e.work_date, e.team_id, t.name AS team, e.ref, e.budget_hours, e.extra_hours, e.extra_status, e.rework_hours FROM reo_plan_entries e JOIN reo_teams t ON t.id = e.team_id' +
    ' WHERE e.ref IS NOT NULL AND e.work_date >= @a AND e.work_date <= @b ORDER BY e.work_date, e.team_id', { a: nz.addDays(start, -BEFORE - AFTER), b: nz.addDays(end, BEFORE + AFTER) });
  plan.forEach(function (e) {
    const day = iso(e.work_date);
    const p = plannedPanel(by, e.ref, day) || { ref: String(e.ref).trim(), job: '', casts: [''] }; // not on the Production Board: still shown
    const r = row(e.team_id === CB_TEAM ? 'C&B' : 'FIX', p);
    if (e.budget_hours === null && Number(e.rework_hours) > 0) { r.rework += Number(e.rework_hours); return; } // a rework bar isn't planned hours
    const extra = e.extra_status === 'declined' ? 0 : Number(e.extra_hours) || 0; // hours Paul said no to aren't forecast
    r.forecast += (Number(e.budget_hours) || 0) + extra;
    if (e.extra_status === 'pending') r.waiting += extra;
    r.planned.push({ day: day, team: e.team });
    if (day >= start && day <= end) r.this_week = true;
  });

  const names = {};
  (await query('SELECT id, name FROM people')).forEach(function (p) { names[p.id] = p.name; });
  const shifts = await clock.shiftsWhere('s.started_at >= @a AND s.started_at < @b', { a: nz.at(nz.addDays(start, -BEFORE - AFTER - 28)), b: nz.at(nz.addDays(end, BEFORE + AFTER)) });
  const loose = { ms: 0, variation: 0 }; // reo hours this week that aren't on a panel, and reo hours on variations
  shifts.forEach(function (s) {
    if (s.status === 'needs_finish') return; // not counted anywhere until a supervisor sets the finish
    const inWeek = s.day >= start && s.day <= end;
    s.tasks.forEach(function (t) {
      if (t.work_type !== 'FIX' && t.work_type !== 'C&B') return;
      const ms = new Date(t.ended || now) - new Date(t.started) - t.off * 60000;
      if (t.variation) { if (inWeek) loose.variation += ms; return; } // extra to the budget, so never counted against the forecast
      if (!t.ref) { if (inWeek) loose.ms += ms; return; }
      const r = row(t.work_type, clockedPanel(by, t.ref, t.job, t.cast) || { ref: t.ref, job: t.job, casts: [t.cast] });
      r.ms += ms;
      if (inWeek) r.ms_week += ms;
      if (s.day > r.last_day) r.last_day = s.day;
      if (!t.ended && r.on_now.indexOf(names[s.person_id]) < 0) r.on_now.push(names[s.person_id]);
    });
  });

  const out = function (r) {
    const hours = r2(r.ms / 3600000);
    return { work_type: r.work_type, ref: r.ref, job: r.job, cast: r.cast, planned: r.planned, forecast: r2(r.forecast), waiting: r2(r.waiting), rework: r2(r.rework), clocked: hours,
      clocked_week: r2(r.ms_week / 3600000), left: r2(r.forecast - hours), on_now: r.on_now, last_day: r.last_day, missed: !!r.cast && r.cast < today && r.ms === 0 };
  };
  const all = Object.keys(rows).map(function (k) { return rows[k]; });
  const first = function (r) { return r.planned.filter(function (p) { return p.day >= start; })[0].day; };
  const panels = all.filter(function (r) { return r.this_week; }).sort(function (x, y) { return first(x) < first(y) ? -1 : first(x) > first(y) ? 1 : x.ref < y.ref ? -1 : 1; }).map(out);
  const sum = function (list, f) { return r2(list.reduce(function (n, x) { return n + x[f]; }, 0)); };
  return {
    now: clock.clockNow.now(), from: start, to: end, panels: panels,
    forecast: sum(panels, 'forecast'), clocked: sum(panels, 'clocked'), over: panels.filter(function (p) { return p.left < -0.1; }).length,
    unplanned: all.filter(function (r) { return !r.planned.length && r.ms_week > 0; }).map(out), // clocked this week, never planned on the Reo board
    other_hours: r2(loose.ms / 3600000), variation_hours: r2(loose.variation / 3600000)
  };
}
module.exports = { reoForecast };

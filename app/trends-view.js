// Trends (Paul's view): how the reo shop has run over the weeks, from the same numbers Emerson enters.
// Steel fixing teams only (C&B has no Actuals yet). Budget vs Actual compares only panels that have both.
const { viewSwitch, SWITCH_CSS } = require('./board-view');

function esc(s) {
  return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function r1(n) { return Math.round(n * 10) / 10; }
function num(n) { return Math.round(n).toLocaleString('en-NZ'); }
function pct(a, b) { return b ? Math.round((a / b - 1) * 100) : 0; }
function signed(p) { return (p > 0 ? '+' : '') + p + '%'; }
function overUnder(p) { return p === 0 ? 'on budget' : Math.abs(p) + '% ' + (p > 0 ? 'over' : 'under'); }
function colour(p) { return p > 2 ? '#9A3412' : (p < -2 ? '#14532D' : '#374151'); }
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function wlabel(w) { const d = new Date(w); return d.getUTCDate() + ' ' + MON[d.getUTCMonth()]; }
function longDate(w) { const d = new Date(w); return d.getUTCDate() + ' ' + ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][d.getUTCMonth()]; }

function tile(label, big, small, warn) {
  return '<div class="tile"><span class="tl">' + label + '</span><b' + (warn ? ' style="color:#B4380B"' : '') + '>' + big + '</b><span class="ts2">' + small + '</span></div>';
}

function divergeBar(p) {
  const w = Math.min(50, Math.abs(p) / 25 * 50);
  const side = p > 0 ? 'left:50%' : 'right:50%';
  return '<div class="dv"><i></i><span style="' + side + ';width:' + w.toFixed(0) + '%;background:' + (p > 0 ? '#EA580C' : '#15803D') + '"></span></div>';
}

function renderTrends(t, opts) {
  opts = opts || {};
  const weeks = t.weeks;
  let body = viewSwitch('trends', t.lastWeek);
  if (!weeks.length) {
    return { body: body + '<div class="card">No weeks with entries yet.</div>', css: '<style>' + SWITCH_CSS + '</style>' };
  }
  let range = '';
  [[4, 'Last 4 weeks'], [8, 'Last 8 weeks'], [0, 'All weeks']].forEach(function (o) {
    range += '<a class="sw' + (t.range === o[0] ? ' on' : '') + '" href="/trends?weeks=' + o[0] + '">' + o[1] + '</a>';
  });
  const T = t.totals;
  body += '<div class="tbar"><h1>Trends: weeks of ' + esc(longDate(weeks[0].week)) + ' to ' + esc(longDate(weeks[weeks.length - 1].week)) + '</h1><div class="rng">' + range + '</div></div>' +
    '<p class="sub">Steel fixing, Teams 1 to 8. Budget and Actual are compared only on panels that have both.</p>' +
    '<div class="tiles">' +
    tile('Actual vs budget', T.budget ? overUnder(pct(T.actual, T.budget)) : '–', num(T.actual) + ' actual hrs against ' + num(T.budget) + ' budget') +
    tile('Actual vs Emerson’s estimate', T.est ? overUnder(pct(T.actualE, T.est)) : '–', num(T.actualE) + ' actual hrs against ' + num(T.est) + ' estimated') +
    tile('Reo tied per hour', T.kgHrs ? Math.round(T.kg / T.kgHrs) + ' kg' : '–', 'across panels with both kg and an Actual') +
    tile('Panels with an Actual', T.panels ? Math.round(T.withActual / T.panels * 100) + '%' : '–', T.withActual + ' of ' + T.panels + ' panels', T.panels && T.withActual / T.panels < 0.85) +
    '</div>';

  // Budget vs actual by week
  let mx = 1;
  weeks.forEach(function (w) { mx = Math.max(mx, w.budget, w.actual); });
  let cols = '';
  weeks.forEach(function (w) {
    const p = pct(w.actual, w.budget);
    cols += '<a class="wk" href="/budget?week=' + w.week + '" title="Week of ' + esc(longDate(w.week)) + ': ' + r1(w.actual) + ' actual vs ' + r1(w.budget) + ' budget hrs">' +
      '<span class="pv" style="color:' + colour(p) + '">' + (w.budget ? signed(p) : '–') + '</span>' +
      '<span class="bars"><i style="height:' + (w.budget / mx * 150).toFixed(0) + 'px;background:#93C5FD"></i><i style="height:' + (w.actual / mx * 150).toFixed(0) + 'px;background:' + (p > 2 ? '#EA580C' : '#15803D') + '"></i></span>' +
      '<span class="wl">' + wlabel(w.week) + '</span></a>';
  });
  let kmx = 1;
  weeks.forEach(function (w) { if (w.kgHrs) kmx = Math.max(kmx, w.kg / w.kgHrs); });
  let kg = '';
  weeks.forEach(function (w) {
    const v = w.kgHrs ? w.kg / w.kgHrs : 0;
    kg += '<div class="wk"><span class="pv">' + (v ? Math.round(v) : '–') + '</span><span class="bars"><i style="width:30px;height:' + (v / kmx * 90).toFixed(0) + 'px;background:#253C5A"></i></span><span class="wl">' + wlabel(w.week) + '</span></div>';
  });
  let teams = '';
  let tmx = 1;
  t.teams.forEach(function (x) { if (x.kgHrs) tmx = Math.max(tmx, x.kg / x.kgHrs); });
  t.teams.forEach(function (x) {
    if (!x.kgHrs) return;
    const v = x.kg / x.kgHrs;
    teams += '<div class="tm"><span>' + esc(x.name) + '</span><div><i style="width:' + (v / tmx * 100).toFixed(0) + '%"></i></div><b>' + Math.round(v) + '</b></div>';
  });
  let filled = '';
  weeks.forEach(function (w) {
    const f = w.panels ? w.withActual / w.panels : 0;
    filled += '<div class="wk"><span class="pv" style="color:' + (f < 0.7 ? '#9A3412' : '#1F2328') + '">' + Math.round(f * 100) + '%</span><span class="bars"><i style="width:30px;height:' + (f * 60).toFixed(0) + 'px;background:' + (f < 0.7 ? '#EA580C' : '#253C5A') + '"></i></span><span class="wl">' + wlabel(w.week) + '</span></div>';
  });
  let rmx = 1;
  weeks.forEach(function (w) { rmx = Math.max(rmx, w.rework); });
  let rework = '';
  let rwWeeks = 0;
  let rwTotal = 0;
  weeks.forEach(function (w) {
    if (w.rework) { rwWeeks++; rwTotal += w.rework; }
    rework += '<div class="wk"><span class="pv">' + (w.rework ? r1(w.rework) : '–') + '</span><span class="bars"><i style="width:30px;height:' + Math.max(2, w.rework / rmx * 60).toFixed(0) + 'px;background:' + (w.rework ? '#B91C1C' : '#D1D5DB') + '"></i></span><span class="wl">' + wlabel(w.week) + '</span></div>';
  });
  let jobs = '';
  t.jobs.forEach(function (j) {
    const pb = pct(j.actual, j.budget);
    const pe = j.est ? pct(j.actualE, j.est) : null;
    jobs += '<div class="jr"><b>' + esc(j.job) + '</b><span>' + j.n + '</span>' + divergeBar(pb) + '<b style="text-align:right;color:' + colour(pb) + '">' + signed(pb) + '</b>' +
      (pe === null ? '<span></span><span></span>' : divergeBar(pe) + '<span style="text-align:right">' + signed(pe) + '</span>') + '</div>';
  });
  const nCols = 'grid-template-columns:repeat(' + weeks.length + ',minmax(0,1fr))';
  body += '<div class="twocol"><div class="col">' +
    '<section class="card2"><h2>Budget vs actual, week by week</h2><p class="sub">Light blue = budget hrs. Solid = actual: orange where the week ran over. Click a week to open its Budget view.</p><div class="wks" style="' + nCols + '">' + cols + '</div></section>' +
    '<section class="card2"><h2>Kg of reo tied per hour</h2><p class="sub">Weight is the only measure of a cage. A low week means harder cages or slower tying.</p><div class="wks" style="' + nCols + '">' + kg + '</div>' +
    (teams ? '<div class="tms"><span class="sub" style="font-weight:600">By team (kg per hour)</span>' + teams + '<span class="sub">Not a league table: teams tie different cages.</span></div>' : '') + '</section>' +
    '</div><div class="col">' +
    '<section class="card2"><h2>For the estimators: how each job ran</h2><p class="sub">Left of the line = under, right = over. ' + esc(t.jobRule) + '</p>' +
    (jobs ? '<div style="overflow-x:auto"><div style="min-width:540px"><div class="jr jh"><span>Job</span><span>Panels</span><span>Actual vs budget</span><span></span><span>Actual vs Emerson</span><span></span></div>' + jobs + '</div></div>'
      : '<p>No jobs with enough panels yet.</p>') + '</section>' +
    '<section class="card2"><h2>Is the Actual being filled in?</h2><p class="sub">Share of panels with an Actual each week.</p><div class="wks" style="' + nCols + '">' + filled + '</div></section>' +
    '<section class="card2"><h2>Rework hours</h2><p class="sub">' + (rwWeeks ? 'Logged in ' + rwWeeks + ' of the ' + weeks.length + ' weeks: ' + r1(rwTotal) + ' hrs in total. <a href="/rework">See the reasons</a>' : 'None logged in these weeks.') + '</p><div class="wks" style="' + nCols + '">' + rework + '</div></section>' +
    '</div></div>';

  const css = '<style>' + SWITCH_CSS +
    '.tbar{display:flex;flex-wrap:wrap;gap:12px;align-items:center}.tbar h1{margin:0;font-size:24px}.rng{display:flex;gap:6px;flex-wrap:wrap}' +
    '.sw{display:inline-flex;align-items:center;border:1px solid #C6C7C9;background:#fff;color:#1F2328;border-radius:999px;padding:7px 14px;font-size:12px;font-weight:500;text-decoration:none;min-height:36px;box-sizing:border-box}.sw.on{background:#253C5A;border-color:#253C5A;color:#fff}' +
    '.sub{margin:2px 0 0;font-size:12px;color:#4B5563}' +
    '.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin:14px 0 16px}' +
    '.tile{background:#fff;border:1px solid #E3E4E6;border-radius:14px;padding:14px 18px;display:flex;flex-direction:column;gap:2px}' +
    '.tile .tl{font-size:11px;color:#4B5563;text-transform:uppercase;letter-spacing:.05em}.tile b{font-size:24px;font-weight:600}.tile .ts2{font-size:12px;color:#4B5563}' +
    '.twocol{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start}.col{flex:1 1 560px;min-width:0;display:flex;flex-direction:column;gap:16px}' +
    '.card2{background:#fff;border:1px solid #E3E4E6;border-radius:16px;padding:18px 20px;display:flex;flex-direction:column;gap:10px}.card2 h2{margin:0;font-size:17px;font-weight:600}' +
    '.wks{display:grid;gap:6px;align-items:end;overflow-x:auto}' +
    '.wk{display:flex;flex-direction:column;align-items:center;gap:4px;text-decoration:none;color:#1F2328}' +
    '.wk .pv{font-size:11px;font-weight:700}.wk .bars{display:flex;gap:3px;align-items:flex-end}.wk .bars i{display:block;width:20px;border-radius:3px 3px 0 0}.wk .wl{font-size:11px;color:#4B5563;white-space:nowrap}' +
    '.tms{border-top:1px solid #EEF0F2;padding-top:10px;display:flex;flex-direction:column;gap:6px}' +
    '.tm{display:grid;grid-template-columns:70px minmax(0,1fr) 40px;gap:8px;align-items:center;font-size:12px}.tm div{height:10px;background:#EEF0F3;border-radius:5px}.tm i{display:block;height:10px;background:#253C5A;border-radius:5px}.tm b{text-align:right;font-weight:600}' +
    '.jr{display:grid;grid-template-columns:110px 50px minmax(0,1fr) 52px minmax(0,1fr) 52px;gap:10px;align-items:center;padding:6px 0;border-top:1px solid #EEF0F2;font-size:13px}.jr b{font-weight:600}' +
    '.jh{font-size:11px;font-weight:600;color:#4B5563;text-transform:uppercase;letter-spacing:.04em;border-top:none}' +
    '.dv{position:relative;height:12px;background:#F3F4F6;border-radius:3px}.dv i{position:absolute;top:0;bottom:0;left:50%;border-left:1px solid #6B7280}.dv span{position:absolute;top:2px;height:8px}' +
    '</style>';
  return { body: body, css: css };
}

module.exports = { renderTrends: renderTrends };

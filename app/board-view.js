// Board view: one day laid out like the Reo Digital Planning Board day tab.
// Time down the left in 15-minute steps; each team across the top with its staff; for each panel, bars for
// Budget (blue), Est (yellow), Actual (green) and Rework (red) running from the start time.
// Bar length = hours divided by the number of people on the team (Paul, 14 Dec): two people halve it, three take a third.
// Totals and Labour Hours (BioTime) at the bottom of each team.

const SLOT_MIN = 15;
const ROW_PX = 20;
const DAY_START = 6 * 60;      // 6:00am
const DAY_END = 18 * 60 + 45; // 6:45pm, the last row on the workbook day tab: longer bars are cut off and marked
// Breaks, as on the workbook day tab (rows greyed out). Work stops during them, so a bar carries on after the break.
const BREAKS = [
  { from: 9 * 60, to: 9 * 60 + 45, label: 'Smoko break' },
  { from: 13 * 60, to: 13 * 60 + 45, label: 'Smoko break' },
  { from: 17 * 60, to: 17 * 60 + 45, label: 'Team meeting' }
];
const NUM_COLS = [['budget', 'Budget'], ['est', 'Est'], ['actual', 'Actual'], ['rework', 'Rework']];
const BARS = [['budget', 'b'], ['est', 'e'], ['actual', 'a'], ['rework', 'r']];
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function esc(s) {
  return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function r2(n) { return Math.round(Number(n) * 100) / 100; }
function fmt(v) { return v === null || v === undefined ? '' : String(r2(v)); }
function mins(hhmm) {
  if (!hhmm) return null;
  const p = hhmm.split(':');
  return Number(p[0]) * 60 + Number(p[1]);
}
function clock(m) {
  const h = Math.floor(m / 60); const mm = m % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return h12 + ':' + (mm < 10 ? '0' : '') + mm + (h < 12 ? 'am' : 'pm');
}
function addDays(iso, n) { return new Date(new Date(iso).getTime() + n * 86400000).toISOString().slice(0, 10); }
function dayLabel(week, d) {
  const dt = new Date(addDays(week, d));
  return DAY_NAMES[d] + ' ' + dt.getUTCDate() + '/' + (dt.getUTCMonth() + 1);
}

// Work time from a start, skipping breaks. Returns the pieces of the bar ([from, to] in minutes) and where it ends.
function workPieces(start, minutes) {
  const pieces = [];
  let t = start;
  BREAKS.forEach(function (b) { if (t >= b.from && t < b.to) t = b.to; });
  let left = minutes;
  while (left > 0) {
    const next = BREAKS.filter(function (b) { return b.from >= t; })[0];
    const room = next ? next.from - t : Infinity;
    if (left <= room) { pieces.push([t, t + left]); t += left; left = 0; }
    else { if (room > 0) pieces.push([t, next.from]); left -= room; t = next.to; }
  }
  return { pieces: pieces, end: t };
}

// Lays out one team's entries: start time from the entry, or straight after the previous panel if none was set.
// In the workbook each column (Budget, Est, Actual, Rework) can start at its own time, so each entry row is its own start.
function layoutTeam(list, people) {
  const n = Math.max(1, people);
  let cursor = DAY_START;
  const sorted = list.slice().sort(function (a, b) {
    const ma = mins(a.start); const mb = mins(b.start);
    if (ma === null && mb === null) return a.id - b.id;
    if (ma === null) return 1;
    if (mb === null) return -1;
    return ma - mb || a.id - b.id;
  });
  return sorted.map(function (e) {
    const start = mins(e.start) !== null ? mins(e.start) : cursor;
    const bars = {};
    let end = start;
    BARS.forEach(function (b) {
      const hrs = Number(e[b[0]]) || 0;
      const each = hrs / n;
      const w = workPieces(start, Math.round(each * 60));
      bars[b[0]] = { hrs: hrs, each: r2(each), len: Math.round(each * 60), pieces: w.pieces };
      if (w.pieces.length && w.end > end) end = w.end;
    });
    const plan = bars.budget.len ? bars.budget : (bars.est.len ? bars.est : null);
    if (plan && plan.pieces.length) cursor = Math.max(cursor, plan.pieces[plan.pieces.length - 1][1]);
    return { e: e, start: start, guessed: mins(e.start) === null, bars: bars, end: end };
  });
}

function renderBoard(plan, day, opts) {
  opts = opts || {};
  const week = plan.week;
  const teams = plan.teams;
  const date = addDays(week, day);
  const crewBy = {};
  (plan.crew || []).forEach(function (c) { if (c.day === day) crewBy[c.team_id] = c.members; });
  const laid = {};
  const dayEnd = DAY_END;
  teams.forEach(function (t) {
    const list = plan.entries.filter(function (e) { return e.day === day && e.team_id === t.id; });
    const people = (crewBy[t.id] || []).length;
    laid[t.id] = layoutTeam(list, people);
  });
  const slots = (dayEnd - DAY_START) / SLOT_MIN;
  const height = slots * ROW_PX;
  const y = function (m) { return ((m - DAY_START) / SLOT_MIN) * ROW_PX; };

  // Time column
  let times = '';
  for (let i = 0; i < slots; i++) {
    const m = DAY_START + i * SLOT_MIN;
    const inBreak = BREAKS.some(function (b) { return m >= b.from && m < b.to; });
    times += '<div class="tslot' + (m % 60 === 0 ? ' hr' : '') + (inBreak ? ' br' : '') + '">' + clock(m) + '</div>';
  }

  let cols = '';
  teams.forEach(function (t) {
    const members = crewBy[t.id] || [];
    const people = members.length;
    const items = laid[t.id];
    const planLink = '/?week=' + week + '&day=' + day + '&team=' + t.id;
    let staff = '';
    members.forEach(function (m) { staff += '<span class="who">' + esc(m.name) + '</span>'; });
    if (!people) staff = '<a class="nostaff" href="' + planLink + '#crew">No staff set: bars not split</a>';

    let body = '';
    BREAKS.forEach(function (b) {
      if (b.from >= dayEnd) return;
      body += '<div class="brk" style="top:' + y(b.from) + 'px;height:' + ((b.to - b.from) / SLOT_MIN) * ROW_PX + 'px">' + esc(b.label) + '</div>';
    });
    items.forEach(function (x) {
      const e = x.e;
      const ck = plan.checks[e.check];
      const st = ck ? ck.status : 'match';
      const top = y(x.start);
      const link = planLink + '&entry=' + e.id;
      // numbers at the start row, like the workbook
      let nums = '';
      NUM_COLS.forEach(function (c, i) {
        nums += '<a class="num n' + i + ' st-' + (c[0] === 'budget' ? st : 'x') + '" style="top:' + top + 'px" href="' + link + '" title="' + esc(c[1] + ' ' + fmt(e[c[0]]) + ' hrs (team total)') + '">' + fmt(e[c[0]]) + '</a>';
      });
      nums += '<span class="num kg" style="top:' + top + 'px" title="KG">' + fmt(e.kg) + '</span>';
      body += nums;
      BARS.forEach(function (b, i) {
        const bar = x.bars[b[0]];
        if (!bar.len) return;
        const title = esc((e.ref || 'No Ref') + ': ' + bar.hrs + ' hrs' + (people > 1 ? ' ÷ ' + people + ' people = ' + bar.each + ' hrs each' : '') +
          (x.guessed ? ' (no start time set: placed after the previous panel)' : '') + (bar.pieces.length && bar.pieces[bar.pieces.length - 1][1] > dayEnd ? ' · runs past the end of the day' : '') + (ck && i === 0 ? ' · ' + ck.label : ''));
        const shown = bar.pieces.filter(function (p) { return p[0] < dayEnd; }).map(function (p) { return [p[0], Math.min(p[1], dayEnd)]; });
        const cut = shown.length < bar.pieces.length || (shown.length && bar.pieces[shown.length - 1][1] > dayEnd);
        shown.forEach(function (p, k) {
          const h = Math.max(ROW_PX, ((p[1] - p[0]) / SLOT_MIN) * ROW_PX);
          const first = k === 0; const last = k === shown.length - 1;
          body += '<a class="bar bar-' + b[1] + (i === 0 ? ' st-' + st : '') + (first ? '' : ' cont') + '" style="top:' + y(p[0]) + 'px;height:' + h + 'px" href="' + link + '" title="' + title + '">' +
            (first ? '<span class="ref">' + esc(e.ref || '(no Ref)') + '</span>' : '<span></span>') +
            (last && h >= ROW_PX * 2 ? '<span class="hrs">' + bar.each + ' hrs' + (cut ? ' ↓' : '') + '</span>' : '') + '</a>';
        });
      });
    });

    // Totals and Labour Hours
    const tot = { budget: 0, est: 0, actual: 0, rework: 0, kg: 0 };
    items.forEach(function (x) { Object.keys(tot).forEach(function (k) { tot[k] += Number(x.e[k]) || 0; }); });
    let labour = 0; let anyLabour = false;
    let labourCells = '';
    members.forEach(function (m) {
      if (m.labour !== null && m.labour !== undefined) { labour += Number(m.labour); anyLabour = true; }
      labourCells += '<span class="lab"><span>' + esc(m.name) + '</span><b>' + (m.labour === null || m.labour === undefined ? '–' : fmt(m.labour)) + '</b></span>';
    });
    let labourNote = '';
    if (anyLabour && tot.actual > 0) {
      const gap = r2(labour - tot.actual);
      labourNote = Math.abs(gap) <= 0.1 ? '<span class="chip c-match">Matches Actual</span>'
        : '<span class="chip c-under" title="Labour hours ' + fmt(labour) + ' vs Actual ' + fmt(tot.actual) + '">' + (gap > 0 ? '+' : '') + gap + ' vs Actual</span>';
    }

    cols += '<section class="team" aria-label="' + esc(t.name) + '">' +
      '<div class="thead"><div class="tname"><a href="' + planLink + '">' + esc(t.name) + '</a>' +
      (people ? '<span class="cnt">' + people + (people === 1 ? ' person' : ' people') + '</span>' : '') + '</div>' +
      '<div class="staff">' + staff + '</div>' +
      '<div class="sub"><span class="h-b">Budget</span><span class="h-e">Est</span><span class="h-a">Actual</span><span class="h-r">Rework</span>' +
      '<span class="lane-b"></span><span class="lane-e"></span><span class="lane-a"></span><span class="lane-r"></span><span>KG</span></div></div>' +
      '<div class="tbody" style="height:' + height + 'px">' + body + '</div>' +
      '<div class="tfoot"><div class="totrow"><span>' + fmt(tot.budget) + '</span><span>' + fmt(tot.est) + '</span><span>' + fmt(tot.actual) + '</span><span>' + fmt(tot.rework) + '</span><span class="tlabel">Totals</span><span>' + fmt(tot.kg) + '</span></div>' +
      '<div class="labrow"><div class="lt">Labour hours ' + (anyLabour ? '<b>' + fmt(labour) + '</b> ' : '') + labourNote + '</div>' + (labourCells || '<span class="muted">No staff</span>') + '</div>' +
      '<a class="edit" href="' + planLink + '#crew">Staff and labour hours</a></div>' +
      '</section>';
  });

  // Day picker
  let days = '';
  for (let d = 0; d < 6; d++) {
    const n = plan.entries.filter(function (e) { return e.day === d; }).length;
    days += '<a class="pill' + (d === day ? ' on' : '') + '" href="/board?week=' + week + '&day=' + d + '"' + (d === day ? ' aria-current="true"' : '') + '>' +
      dayLabel(week, d) + '<small>' + (n ? n + ' panels' : '–') + '</small></a>';
  }
  let weekOpts = '';
  plan.weeks.forEach(function (w) {
    const dt = new Date(w);
    weekOpts += '<option value="' + w + '"' + (w === week ? ' selected' : '') + '>Week of ' + dt.getUTCDate() + '/' + (dt.getUTCMonth() + 1) + '/' + dt.getUTCFullYear() + '</option>';
  });

  const dt = new Date(date);
  const longDate = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][day] + ' ' + dt.getUTCDate() + ' ' +
    ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][dt.getUTCMonth()] + ' ' + dt.getUTCFullYear();

  const body =
    '<div class="bbar"><h1>Board view</h1>' +
    '<form method="get" action="/board" style="margin:0"><input type="hidden" name="day" value="' + day + '">' +
    '<select aria-label="Week" name="week" onchange="this.form.submit()">' + weekOpts + '</select></form>' +
    '<div class="days" role="group" aria-label="Day">' + days + '</div>' +
    '<button class="print" onclick="window.print()">Print this day</button></div>' +
    '<p class="help">Bars run from the start time. Each bar is the hours divided by the number of people on the team. Click a panel to open it on the Plan screen.' +
    ' <span class="key"><i class="k-b"></i>Budget <i class="k-e"></i>Est <i class="k-a"></i>Actual <i class="k-r"></i>Rework</span>' +
    ' Budget number: green matches the Production Board, red is over or not on the board, amber is under or has no Ref. ↓ means the bar runs past the end of the day.</p>' +
    '<div class="dayhead">' + esc(longDate) + '</div>' +
    '<div class="boardwrap"><div class="board">' +
    '<div class="times"><div class="thead tcorner">Staff</div><div class="tbody" style="height:' + height + 'px">' + times + '</div><div class="tfoot tcorner2">Totals<br>Labour</div></div>' +
    cols + '</div></div>';

  const css = '<style>' +
    '.bbar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:8px}.bbar h1{margin:0 8px 0 0;font-size:24px}' +
    '.bbar select{font-size:14px;padding:8px 14px;border-radius:999px;border:1px solid #C6C7C9;background:#fff;min-height:40px}' +
    '.days{display:flex;flex-wrap:wrap;gap:6px}' +
    '.pill{border:1px solid #C6C7C9;background:#fff;color:#1F2328;border-radius:12px;padding:6px 12px;font-size:13px;font-weight:500;text-decoration:none;display:inline-flex;flex-direction:column;min-height:40px;box-sizing:border-box}' +
    '.pill small{font-size:11px;font-weight:400;opacity:.85}.pill.on{background:#253C5A;border-color:#253C5A;color:#fff}' +
    '.print{margin-left:auto;background:#fff;color:#253C5A;border:1px solid #C6C7C9;border-radius:999px;padding:8px 16px;font-size:14px;font-weight:500;min-height:40px}' +
    '.help{margin:4px 0 10px;color:#4B5563;font-size:13px}' +
    '.key i{display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-2px;margin:0 4px 0 8px}' +
    '.k-b,.lane-b,.bar-b{background:#8FD3F0}.k-e,.lane-e,.bar-e{background:#F9DC6B}.k-a,.lane-a,.bar-a{background:#A9D99A}.k-r,.lane-r,.bar-r{background:#E98989}' +
    '.dayhead{background:#7A3E12;color:#fff;font-weight:600;font-size:18px;text-align:right;padding:8px 16px;border-radius:10px 10px 0 0}' +
    '.boardwrap{overflow-x:auto;border:1px solid #D1D5DB;border-top:none;border-radius:0 0 10px 10px;background:#fff}' +
    '.board{display:flex;width:max-content}' +
    '.times{position:sticky;left:0;z-index:3;background:#F0F1F2;border-right:2px solid #253C5A;width:74px}' +
    '.tslot{height:' + ROW_PX + 'px;box-sizing:border-box;font-size:11px;color:#4B5563;text-align:right;padding:2px 6px 0 0;border-bottom:1px solid #E5E7EB}' +
    '.tslot.hr{color:#1F2328;font-weight:600}.tslot.br{background:#B9BCC2}' +
    '.brk{position:absolute;left:0;right:0;background:#B9BCC2;color:#374151;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;display:flex;align-items:center;justify-content:center;z-index:0}' +
    '.bar.cont{border-top:1px dashed rgba(0,0,0,.4)}' +
    '.tcorner{display:flex;align-items:flex-end;justify-content:flex-end;padding:0 6px 6px 0;font-size:12px;font-weight:600;color:#253C5A}' +
    '.tcorner2{font-size:11px;font-weight:600;color:#253C5A;text-align:right;padding:8px 6px}' +
    '.team{width:' + (9 * 40) + 'px;border-right:2px solid #253C5A;flex:none}' +
    '.thead{height:118px;box-sizing:border-box;border-bottom:2px solid #253C5A;display:flex;flex-direction:column}' +
    '.tname{background:#fff;text-align:center;font-weight:600;font-size:14px;padding:6px 4px;border-bottom:1px solid #E5E7EB}' +
    '.tname a{color:#1F2328;text-decoration:none}.tname .cnt{font-size:11px;font-weight:400;color:#6B7280;margin-left:6px}' +
    '.staff{flex:1;display:flex;flex-wrap:wrap;gap:4px;padding:6px;align-content:flex-start}' +
    '.who{background:#253C5A;color:#fff;border-radius:6px;padding:3px 8px;font-size:12px;font-weight:500}' +
    '.nostaff{font-size:12px;color:#92400E;background:#FEF3C7;border-radius:6px;padding:3px 8px;text-decoration:none}' +
    '.sub{display:grid;grid-template-columns:repeat(9,40px);font-size:9px;font-weight:600;text-transform:uppercase;text-align:center;height:22px;align-items:center}' +
    '.sub span{height:100%;display:flex;align-items:center;justify-content:center}' +
    '.h-b{background:#8FD3F0}.h-e{background:#F9DC6B}.h-a{background:#A9D99A}.h-r{background:#E98989}' +
    '.tbody{position:relative;background-image:linear-gradient(#E5E7EB 1px,transparent 1px);background-size:100% ' + ROW_PX + 'px;background-position:0 -1px}' +
    '.team .tbody::before{content:"";position:absolute;top:0;bottom:0;left:160px;width:160px;background:repeating-linear-gradient(90deg,rgba(143,211,240,.18) 0 40px,rgba(249,220,107,.18) 40px 80px,rgba(169,217,154,.18) 80px 120px,rgba(233,137,137,.14) 120px 160px)}' +
    '.num{position:absolute;width:40px;height:' + ROW_PX + 'px;box-sizing:border-box;font-size:12px;text-align:center;line-height:' + ROW_PX + 'px;color:#1F2328;text-decoration:none;background:#fff;border:1px solid #D1D5DB;z-index:1}' +
    '.n0{left:0}.n1{left:40px}.n2{left:80px}.n3{left:120px}.num.kg{left:320px;font-size:11px}' +
    '.n0.st-match{background:#22C55E;color:#fff;font-weight:600}.n0.st-over,.n0.st-notfound{background:#EF4444;color:#fff;font-weight:600}.n0.st-under,.n0.st-noref{background:#F59E0B;color:#fff;font-weight:600}' +
    '.bar{position:absolute;width:40px;box-sizing:border-box;border:1px solid rgba(0,0,0,.25);display:flex;flex-direction:column;justify-content:space-between;align-items:center;text-decoration:none;color:#1F2328;overflow:hidden;z-index:1}' +
    '.bar-b{left:160px;background:#5BB8E0}.bar-e{left:200px;background:#E9BE2C}.bar-a{left:240px;background:#6FBF5A}.bar-r{left:280px;background:#D95B5B;color:#fff}' +
    '.bar.st-over,.bar.st-notfound{outline:3px solid #B91C1C;outline-offset:-3px}.bar.st-under,.bar.st-noref{outline:3px solid #D97706;outline-offset:-3px}' +
    '.bar .ref{font-size:9px;font-weight:700;background:rgba(255,255,255,.85);color:#1F2328;width:100%;text-align:center;line-height:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.bar .hrs{font-size:10px;font-weight:700;line-height:14px;padding-bottom:2px}' +
    '.tfoot{border-top:2px solid #253C5A;font-size:12px}' +
    '.totrow{display:grid;grid-template-columns:repeat(4,40px) 160px 40px;text-align:center;font-weight:600;background:#E9ECF0}' +
    '.totrow span{padding:5px 0;border-right:1px solid #D1D5DB}.totrow .tlabel{color:#6B7280;font-weight:500}' +
    '.labrow{display:flex;flex-wrap:wrap;gap:6px;padding:6px;align-items:center;min-height:30px}' +
    '.labrow .lt{width:100%;font-size:12px;color:#4B5563;display:flex;gap:6px;align-items:center;flex-wrap:wrap}' +
    '.lab{display:inline-flex;gap:6px;border:1px solid #E5E7EB;border-radius:6px;padding:2px 8px;font-size:12px}' +
    '.edit{display:block;font-size:12px;padding:0 6px 8px}' +
    '.chip{border-radius:999px;padding:2px 8px;font-size:11px;font-weight:500;white-space:nowrap}.c-match{background:#DCFCE7;color:#14532D}.c-under{background:#FEF3C7;color:#78350F}' +
    '.muted{color:#6B7280;font-size:12px}' +
    '@media print{.top,.bbar,.help,.edit{display:none}.main{padding:0}.boardwrap{overflow:visible;border:none}body{background:#fff}' +
    '.board{zoom:.55}@page{size:A3 landscape;margin:8mm}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}' +
    '</style>';
  return { body: body, css: css };
}

module.exports = { renderBoard: renderBoard, layoutTeam: layoutTeam, workPieces: workPieces, BREAKS: BREAKS };

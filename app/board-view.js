// Board: one day on a 15-minute timeline, like the Reo Digital Planning Board day tab.
// Time runs down the left; each team is a column with its staff. Each bar starts at its entry's start time and is the
// hours divided by 2, as the workbook does. Bars pause over smoko and the team meeting.
// Click an empty time to plan a panel there; click a bar to open it, or to add rework to it. Rework is its own red bar with a reason.

const reworkIssues = require('./rework-issues');

const DAY_START = 6 * 60;       // 6:00am
const DAY_END = 18 * 60 + 45;   // 6:45pm, the last row on the workbook day tab
const BREAKS = [
  { from: 9 * 60, to: 9 * 60 + 45, label: 'Smoko' },
  { from: 13 * 60, to: 13 * 60 + 45, label: 'Smoko' },
  { from: 17 * 60, to: 17 * 60 + 45, label: 'Team meeting' }
];
const LANES = [
  { k: 'b', field: 'budget', name: 'Budget', fill: '#BFDBFE', dark: '#8FBDF7', edge: '#1D4ED8', ink: '#1E3A8A' },
  { k: 'e', field: 'est', name: 'Est', fill: '#FDE68A', dark: '#FBCB45', edge: '#B45309', ink: '#78350F' },
  { k: 'a', field: 'actual', name: 'Actual', fill: '#86EFAC', dark: '#4FD685', edge: '#15803D', ink: '#14532D' },
  { k: 'r', field: 'rework', name: 'Rework', fill: '#FCA5A5', dark: '#F98080', edge: '#B91C1C', ink: '#7F1D1D', whole: true } // not split between the team: the workbook draws rework at its full hours
];
// Extra hours, past the panel's budget (Glenn, 17 Dec): their own piece straight after the budget bar, marked until Paul approves them.
const EXTRA = {
  pending: { label: 'Not in budget', note: 'Awaiting Paul', says: 'not in budget, awaiting Paul\'s approval', style: 'background:repeating-linear-gradient(135deg,#fff 0 7px,#FEE2E2 7px 14px);border:2px dashed #B91C1C;color:#7F1D1D' },
  approved: { label: 'Extra approved', note: '', says: 'over budget, approved by Paul', style: 'background:repeating-linear-gradient(135deg,#fff 0 7px,#DBEAFE 7px 14px);border-color:#1D4ED8;color:#1E3A8A' },
  declined: { label: 'Declined', note: 'Not in budget', says: 'not in budget, declined by Paul', style: 'background:#B91C1C;border-color:#7F1D1D;color:#fff' }
};
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LONG_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function esc(s) {
  return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function r2(n) { return Math.round(Number(n) * 100) / 100; }
function fmt(v) { return v === null || v === undefined ? '' : String(r2(v)); }
function fmtKg(v) { return Math.round(Number(v)).toLocaleString('en-NZ'); }
function mins(hhmm) {
  if (!hhmm) return null;
  const p = String(hhmm).split(':');
  return Number(p[0]) * 60 + Number(p[1]);
}
function clock(m) {
  m = Math.round(m);
  const h = Math.floor(m / 60); const mm = m % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return h12 + ':' + (mm < 10 ? '0' : '') + mm + (h < 12 ? 'am' : 'pm');
}
function addDays(iso, n) { return new Date(new Date(iso).getTime() + n * 86400000).toISOString().slice(0, 10); }

// Work time from a start, skipping breaks. Returns the pieces ([from, to] in minutes) and where it ends.
function workPieces(start, minutes) {
  const pieces = [];
  let t = start;
  BREAKS.forEach(function (b) { if (t >= b.from && t < b.to) t = b.to; });
  let left = minutes;
  while (left > 0.01) {
    const next = BREAKS.filter(function (b) { return b.from >= t; })[0];
    const room = next ? next.from - t : Infinity;
    if (left <= room) { pieces.push([t, t + left]); t += left; left = 0; }
    else { if (room > 0) pieces.push([t, next.from]); left -= room; t = next.to; }
  }
  return { pieces: pieces, end: t };
}

// One lane of one team: bars from each entry's own start time (no start: straight after the previous bar).
// Bars that overlap by more than 30 minutes go side by side; a small overlap just trims the earlier bar.
function layLane(list, lane, people, carried) {
  const n = lane.whole ? 1 : Math.max(1, people);
  const bars = [];
  let cursor = DAY_START;
  // What's left of a long cage from the day before goes first, from the start of the day
  (carried || []).forEach(function (c) {
    const same = bars[bars.length - 1];
    const from = c.x && same && same.e.id === c.e.id ? same.end : DAY_START; // extra hours follow the rest of their own panel
    const w = workPieces(from, c.hrs / n * 60);
    cursor = Math.max(cursor, w.end);
    bars.push({ e: c.e, x: c.x, hrs: c.hrs, each: r2(c.hrs / n), start: from, end: w.end, pieces: w.pieces, guessed: false, col: 0, carried: true });
  });
  list.slice().sort(function (a, b) {
    const ma = mins(a.start); const mb = mins(b.start);
    if (ma === null && mb === null) return a.id - b.id;
    if (ma === null) return 1;
    if (mb === null) return -1;
    return ma - mb || a.id - b.id;
  }).forEach(function (e) {
    let start = mins(e.start) !== null ? mins(e.start) : cursor;
    [[Number(e[lane.field]) || 0, false], [lane.k === 'b' ? Number(e.extra) || 0 : 0, true]].forEach(function (part) {
      const hrs = part[0];
      if (hrs <= 0) return;
      const w = workPieces(start, hrs / n * 60);
      cursor = Math.max(cursor, w.end);
      bars.push({ e: e, x: part[1], hrs: hrs, each: r2(hrs / n), start: start, end: w.end, pieces: w.pieces, guessed: mins(e.start) === null, col: 0 });
      start = w.end;
    });
  });
  const colEnds = [];
  const colLast = [];
  bars.forEach(function (b) {
    let c = -1;
    for (let i = 0; i < colEnds.length; i++) { if (colEnds[i] <= b.start + 30) { c = i; break; } }
    if (c < 0) { c = colEnds.length; colEnds.push(0); colLast.push(null); }
    const prev = colLast[c];
    if (prev && prev.end > b.start) {
      prev.pieces = prev.pieces.filter(function (p) { return p[0] < b.start; }).map(function (p) { return [p[0], Math.min(p[1], b.start)]; });
      prev.trimmed = true;
    }
    b.col = c;
    colEnds[c] = b.end;
    colLast[c] = b;
  });
  return { bars: bars, cols: Math.max(1, colEnds.length) };
}

// Hours are always divided by 2, whoever is on the team, the same as the workbook (Glenn, 16 Dec).
const SPLIT = 2;
const RUNS_ON = 3; // minutes past the end of the day before a bar counts as running on

// Long cages run into the next day (Paul, 15 Dec): whatever doesn't fit by 6:45pm carries on from 6:00am on that team's next day.
// Saturday goes to Monday. It's one entry with one budget; only the drawing is split. Returns what carries INTO the given day, by lane.
function carriedInto(teamId, day, plan, prev) {
  const steps = [];
  [prev || { entries: [], crew: [] }, plan].forEach(function (p, i) {
    for (let d = 0; d < (i === 0 ? 6 : day); d++) steps.push({ p: p, d: d });
  });
  let carry = {};
  steps.forEach(function (st) {
    const list = st.p.entries.filter(function (e) { return e.day === st.d && e.team_id === teamId; });
    const people = SPLIT;
    const next = {};
    LANES.forEach(function (l) {
      next[l.k] = layLane(list, l, people, carry[l.k]).bars.filter(function (b) { return b.end > DAY_END + RUNS_ON; })
        .map(function (b) { return { e: b.e, x: b.x, hrs: (b.end - Math.max(DAY_END, b.start)) / 60 * (l.whole ? 1 : people) }; });
    });
    carry = next;
  });
  return carry;
}

// The switch between Paul's two views, shown at the top of both.
const SWITCH_CSS =
  '.vsw{display:inline-flex;background:#fff;border:1px solid #C6C7C9;border-radius:999px;padding:3px;margin-bottom:14px}' +
  '.vsw a{padding:7px 16px;border-radius:999px;font-size:13px;font-weight:500;color:#1F2328;text-decoration:none}' +
  '.vsw a.on{background:#253C5A;color:#fff}';
function viewSwitch(active, week) {
  return '<nav class="vsw" aria-label="View">' +
    '<a href="/board' + (week ? '?week=' + week : '') + '"' + (active === 'board' ? ' class="on" aria-current="page"' : '') + '>15-minute board</a>' +
    '<a href="/trends"' + (active === 'trends' ? ' class="on" aria-current="page"' : '') + '>Trends</a></nav>';
}

// The Board does one job (Glenn, 16 Dec): which team ties which panel, and when. Checks, totals by type and switches live
// on the other pages. Budget and Rework always show for every team, like the workbook (Glenn, 16 Dec); Est and Actual only
// for a team that has some that day. Clicking a time in the Rework column adds rework there.
function renderBoard(plan, day, prev) {
  const week = plan.week;
  const date = addDays(week, day);
  const slot = 15;
  const rowPx = 18;
  const pxPerMin = rowPx / slot;
  const height = Math.round((DAY_END - DAY_START) * pxPerMin);
  const y = function (m) { return Math.round((m - DAY_START) * pxPerMin); };

  const crewBy = {};
  (plan.crew || []).forEach(function (c) { if (c.day === day) crewBy[c.team_id] = c.members; });
  const dayEntries = plan.entries.filter(function (e) { return e.day === day; });
  const lanesBy = {};
  const carryBy = {};
  const shownEntries = {}; // every entry on screen, for the edit box
  plan.teams.forEach(function (t) {
    carryBy[t.id] = carriedInto(t.id, day, plan, prev);
    lanesBy[t.id] = LANES.filter(function (l) {
      return l.k === 'b' || l.k === 'r' || (carryBy[t.id][l.k] || []).length || dayEntries.some(function (e) { return e.team_id === t.id && Number(e[l.field]) > 0; });
    });
  });

  let breaks = '';
  BREAKS.forEach(function (b) {
    breaks += '<div class="brk" title="' + b.label + '" style="top:' + y(b.from) + 'px;height:' + (y(b.to) - y(b.from)) + 'px"></div>';
  });
  let times = '';
  for (let m = DAY_START; m < DAY_END; m += slot) {
    const inBreak = BREAKS.some(function (b) { return m >= b.from && m < b.to; });
    times += '<div class="ts' + (m % 60 === 0 ? ' hr' : '') + (inBreak ? ' br' : '') + '" style="height:' + rowPx + 'px;line-height:' + rowPx + 'px">' + clock(m) + '</div>';
  }

  let cols = '';
  plan.teams.forEach(function (t) {
    const lanes = lanesBy[t.id];
    const members = crewBy[t.id] || [];
    const people = SPLIT;
    const carry = carryBy[t.id];
    let any = false;
    const list = dayEntries.filter(function (e) { return e.team_id === t.id; });
    const planLink = '/?week=' + week + '&day=' + day + '&team=' + t.id;
    let body = breaks;
    let planned = 0;
    let kg = 0;
    let rework = 0;
    let out = 0; // planned hours Paul hasn't approved
    list.forEach(function (e) { planned += (Number(e.budget) || 0) + (Number(e.extra) || 0); if (e.extra && e.extra_status !== 'approved') out += e.extra; kg += Number(e.kg) || 0; rework += Number(e.rework) || 0; });
    // Back-to-back panels alternate light and dark, like the workbook. A panel keeps its shade across Budget, Est, Actual and Rework.
    const shade = {};
    const keyOf = function (e) { return e.ref ? e.ref.toUpperCase() : '#' + e.id; };
    LANES.forEach(function (l) {
      layLane(list, l, people, carry[l.k]).bars.forEach(function (b) { if (!(keyOf(b.e) in shade)) shade[keyOf(b.e)] = Object.keys(shade).length % 2; });
    });

    // An empty Rework column is kept narrow, so the planned bars keep their room
    const weight = lanes.map(function (l) { return l.k === 'r' && !list.some(function (e) { return Number(e.rework) > 0; }) && !(carry.r || []).length ? 0.6 : 1; });
    const wide = weight.reduce(function (a, b) { return a + b; }, 0);
    const reworkAt = (wide - weight[weight.length - 1]) / wide * 100; // Rework is always the last column
    body += '<div class="rwcol" style="left:' + reworkAt.toFixed(2) + '%"></div>';

    lanes.forEach(function (lane, li) {
      const laneLeft = weight.slice(0, li).reduce(function (a, b) { return a + b; }, 0) / wide * 100;
      const laid = layLane(list, lane, people, carry[lane.k]);
      const split = lane.whole ? 1 : people;
      const laneW = weight[li] / wide * 100;
      laid.bars.forEach(function (b) {
        const e = b.e;
        const w = laneW / laid.cols;
        const left = laneLeft + b.col * w;
        const over = b.end > DAY_END + RUNS_ON;
        any = true;
        const isRw = e.budget === null && Number(e.rework) > 0;
        const was = shownEntries[e.id];
        shownEntries[e.id] = { ref: e.ref, date: e.work_date, team: e.team_id, start: e.start, budget: e.budget, est: e.est, actual: e.actual, rework: e.rework, kg: e.kg,
          rw: isRw, issue: e.rework_issue || '', who: e.rework_who || '', x: e.extra, xs: e.extra_status, xr: e.extra_reason, xn: e.extra_note, room: e.room,
          end: was && !b.x ? was.end : Math.min(Math.ceil(b.end / slot) * slot, DAY_END - slot) };
        const vis = b.pieces.filter(function (p) { return p[0] < DAY_END; }).map(function (p) { return [p[0], Math.min(p[1], DAY_END)]; });
        const name = e.ref || (isRw ? 'Rework' : 'Other work'); // hours with no panel number
        const ex = b.x ? EXTRA[e.extra_status] || EXTRA.pending : null;
        const title = name + (ex ? ' · ' + ex.says + (e.extra_reason ? ' · Why: ' + e.extra_reason : '') + (e.extra_note ? ' · Paul: ' + e.extra_note : '') : '') + (b.carried ? ' (continued from the day before)' : '') + (lane.k === 'b' && e.kg && !ex ? ' · ' + fmtKg(e.kg) + ' kg' : '') + ' · ' + (ex ? 'Extra' : lane.name) + ' ' + fmt(b.hrs) + ' hrs' + (split > 1 ? ' ÷ ' + split + ' = ' + b.each + ' hrs each' : '') +
          ' · ' + clock(b.start) + ' to ' + clock(b.end) + (b.guessed ? ' (no start time: placed after the previous one)' : '') +
          (lane.k === 'r' && e.rework_issue ? ' · ' + e.rework_issue : '') + (lane.k === 'r' && e.rework_who ? ' · ' + e.rework_who : '');
        const ends = over ? 'continues ' + DAY_NAMES[day === 5 ? 0 : day + 1] : clock(b.end);
        // The name goes on the first piece. Extra hours put it on the longest one, so "Not in budget" always has room.
        let label = 0;
        if (ex) vis.forEach(function (p, k) { if (p[1] - p[0] > vis[label][1] - vis[label][0]) label = k; });
        vis.forEach(function (p, k) {
          const top = k === 0; const first = k === label; const last = k === vis.length - 1;
          const h = Math.max(15, y(p[1]) - y(p[0]));
          let inner = '';
          if (first) inner += '<b>' + esc(ex ? ex.label : name) + '</b>';
          // Like the workbook, the bar shows each person's hours (17 hrs for a team of 2 reads 8.5 hrs). The panel's total sits under it.
          const lines = !first ? [] : ex ? [ex.note, name, '+' + fmt(b.each) + ' hrs', fmt(b.hrs) + ' total'].filter(Boolean) : b.carried ? ['continued'] : [fmt(b.each) + ' hrs']
            .concat(split > 1 ? [fmt(b.hrs) + ' total'] : [], lane.k === 'b' && e.kg ? [fmtKg(e.kg) + ' kg'] : []);
          let shown = first ? (ex ? 2 : 1) : 0;
          lines.forEach(function (t) {
            const rows = ex && t === ex.note ? 2 : 1; // the extra-hours labels wrap in a narrow column
            if (h >= 6 + 14 * (shown + rows)) { inner += '<span>' + t + '</span>'; shown += rows; }
          });
          const more = !b.x && e.extra > 0 && lane.k === 'b'; // the extra piece below shows the finish
          if (last && !b.trimmed && !(more && !over) && h >= (first ? 10 + 14 * (shown + 1) : 17)) inner += '<span class="end">' + ends + '</span>';
          body += '<div class="bar' + (top && !b.carried ? '' : ' cont') + (ex ? ' xh' : '') + '" role="button" tabindex="0" data-id="' + e.id + '" title="' + esc(title) + '"' +
            ' style="left:calc(' + left.toFixed(2) + '% + 3px);width:calc(' + w.toFixed(2) + '% - 6px);top:' + (y(p[0]) + 1) + 'px;height:' + (h - 1) + 'px;' +
            (ex ? ex.style : 'background:' + (shade[keyOf(e)] ? lane.dark : lane.fill) + ';border-color:' + lane.edge + ';color:' + lane.ink) + '">' + inner + '</div>';
        });
      });
    });

    let labour = 0;
    members.forEach(function (m) { labour += Number(m.labour) || 0; });
    const names = members.map(function (m) { return m.name; }).join(', ');
    let laneHead = '';
    lanes.forEach(function (l, i) { laneHead += '<span style="flex:' + weight[i] + ' 1 0;color:' + l.ink + '">' + l.name + '</span>'; });

    const load = [planned ? fmt(planned) + ' hrs' : '', out ? fmt(out) + ' not in budget' : '', rework ? fmt(rework) + ' rework' : ''].filter(Boolean).join(', ') || (any ? 'in use' : ''); // in use: only work carried over from the day before
    cols += '<section class="team' + (any ? '' : ' idle') + '" data-t="' + t.id + '" aria-label="' + esc(t.name) + '" style="flex-grow:' + wide.toFixed(1) + ';min-width:' + Math.max(118, Math.round(wide * 58)) + 'px">' +
      // Folds the team down to a thin strip, or opens it again (Paul, 16 Dec). A folded team with work on still shows its hours.
      '<button type="button" class="tg" aria-expanded="true" aria-label="Fold ' + esc(t.name) + '" title="Fold ' + esc(t.name) + '"><i>‹</i><span><b>' + esc(t.name) + '</b>' + (load ? ' · ' + load : '') + '</span></button>' +
      '<a class="thead" href="' + planLink + '#crew" title="' + esc(names ? names + ' (click to change)' : 'Set who is on ' + t.name) + '"><b>' + esc(t.name) + '</b>' +
      '<span' + (names ? '' : ' class="add"') + '>' + esc(names || '+ staff') + '</span></a>' +
      '<div class="lanes">' + laneHead + '</div>' +
      '<div class="tbody" data-team="' + t.id + '" data-name="' + esc(t.name) + '" data-rw="' + reworkAt.toFixed(2) + '" style="height:' + height + 'px;background-size:100% ' + (rowPx * 4) + 'px">' + body + '</div>' +
      '<div class="tot">' + (planned ? fmt(planned) : '') + (out ? ' <small title="' + fmt(out) + ' of these hours are not in budget">(' + fmt(out) + ' over)</small>' : '') + '</div>' + '<div class="tot rw">' + (rework ? fmt(rework) : '') + '</div>' + '<div class="tot lab">' + (labour ? fmt(labour) : '') + '</div>' +
      '<div class="tot lab">' + (kg ? fmtKg(kg) : '') + '</div></section>';
  });

  let dayOpts = '';
  [0, 7].forEach(function (wk) {
    for (let d = 0; d < 6; d++) {
      const iso = addDays(week, wk + d);
      const ddt = new Date(iso);
      dayOpts += '<option value="' + iso + '">' + DAY_NAMES[d] + ' ' + ddt.getUTCDate() + '/' + (ddt.getUTCMonth() + 1) + '</option>';
    }
  });
  let teamOpts = '';
  plan.teams.forEach(function (t) { teamOpts += '<option value="' + t.id + '">' + esc(t.name) + '</option>'; });

  let reasonOpts = '';
  reworkIssues.GROUPS.forEach(function (g) {
    reasonOpts += '<optgroup label="' + esc(g.name) + '">' + g.items.map(function (i) { return '<option>' + esc(i) + '</option>'; }).join('') + '</optgroup>';
  });
  // Names to tick: everyone on a team this week, people on this day first
  const staff = [];
  (plan.crew || []).slice().sort(function (a, b) { return (a.day === day ? 0 : 1) - (b.day === day ? 0 : 1) || a.team_id - b.team_id; }).forEach(function (c) {
    c.members.forEach(function (m) { if (!staff.some(function (s) { return s.n === m.name; })) staff.push({ n: m.name, t: c.day === day ? c.team_id : 0 }); });
  });

  let days = '';
  for (let d = 0; d < 6; d++) {
    days += '<a href="/board?week=' + week + '&day=' + d + '"' + (d === day ? ' class="on" aria-current="true"' : '') + '>' +
      DAY_NAMES[d] + ' ' + new Date(addDays(week, d)).getUTCDate() + '</a>';
  }
  let weekOpts = '';
  plan.weeks.forEach(function (w) {
    const wdt = new Date(w);
    weekOpts += '<option value="' + w + '"' + (w === week ? ' selected' : '') + '>Week of ' + wdt.getUTCDate() + '/' + (wdt.getUTCMonth() + 1) + '/' + wdt.getUTCFullYear() + '</option>';
  });
  const dt = new Date(date);
  const longDate = LONG_DAYS[day] + ' ' + dt.getUTCDate() + ' ' + MONTHS[dt.getUTCMonth()];

  const body =
    '<div class="bbar"><h1>' + esc(longDate) + '</h1>' +
    '<div class="days" role="group" aria-label="Day">' + days + '</div>' +
    '<form method="get" action="/board"><input type="hidden" name="day" value="' + day + '">' +
    '<select aria-label="Week" name="week" onchange="this.form.submit()">' + weekOpts + '</select></form>' +
    '<button type="button" class="print" id="fold" aria-pressed="false">Hide empty teams</button>' +
    '<button class="print" onclick="window.print()">Print</button></div>' +
    '<div class="boardwrap"><div class="board">' +
    '<div class="times"><div class="thead"></div>' + '<div class="lanes"><span>&nbsp;</span></div>' +
    '<div style="height:' + height + 'px">' + times + '</div><div class="tot">Planned</div>' + '<div class="tot rw" title="Not part of Planned: rework never uses the budget. The time is already inside Labour.">Rework</div>' + '<div class="tot lab">Labour</div><div class="tot lab">KG</div></div>' +
    cols + '</div></div>' +
    // Quick plan: click a slot, type a job number or panel, pick it. The server sets the budget; it can't be typed.
    '<div id="qp" class="qp" hidden role="dialog" aria-label="Plan a panel">' +
    '<div class="qph"><b id="qpT"></b><button id="qpX" aria-label="Close">×</button></div>' +
    '<input id="qpQ" autocomplete="off" placeholder="Job number or panel" aria-label="Job number or panel">' +
    '<div class="qpr" id="qpR"><label class="qpe">Hours <input id="qpH" class="grey" type="number" step="0.01" min="0" inputmode="decimal" aria-describedby="qpHn"></label>' +
    '<label class="qpe">Est <input id="qpE" type="number" step="0.01" min="0" inputmode="decimal"></label></div>' +
    '<div id="qpHn" class="qphn"></div>' +
    '<div id="qpO" class="over" hidden><label>Why are the extra hours needed?<input id="qpY" maxlength="400"></label><button type="button" id="qpGo"></button></div>' +
    '<div id="qpM" class="qpm" role="status"></div><div id="qpL" class="qpl"></div></div>' +
    // Click a bar: move it, change it or remove it.
    '<form id="ep" class="qp" hidden role="dialog" aria-label="Change a panel" autocomplete="off">' +
    '<div class="qph"><b id="epT"></b><button type="button" id="epX" aria-label="Close">×</button></div><div id="epS" class="qphn"></div>' +
    '<div class="epg"><label>Day<select id="epD">' + dayOpts + '</select></label><label>Team<select id="epG">' + teamOpts + '</select></label><label>Start<input id="epB" type="time" step="900"></label></div>' +
    '<div class="epg four"><label>Hours<input id="epH" type="number" step="0.01" min="0" inputmode="decimal"></label><label>Est<input id="epE" type="number" step="0.01" min="0" inputmode="decimal"></label>' +
    '<label>Actual<input id="epA" type="number" step="0.01" min="0" inputmode="decimal"></label><label id="epRL">Rework<input id="epR" type="number" step="0.01" min="0" inputmode="decimal"></label></div>' +
    '<div id="epO" class="over" hidden><div id="epOt"></div><label id="epYL">Why are the extra hours needed?<input id="epY" maxlength="400"></label></div>' +
    '<div id="epM" class="qpm" role="status"></div>' +
    '<div class="epb"><button type="submit" class="go">Save</button><button type="button" id="epW">Add rework</button><button type="button" id="epK" class="rm">Remove</button></div></form>' +
    // Rework: its own bar, with a reason and who. Opens from "Add rework" on a panel, or by clicking a red bar.
    '<form id="rw" class="qp" hidden role="dialog" aria-label="Rework" autocomplete="off">' +
    '<div class="qph"><b id="rwT"></b><button type="button" id="rwX" aria-label="Close">×</button></div>' +
    '<div class="epg"><label>Rework hours<input id="rwH" type="number" step="0.01" min="0" inputmode="decimal"></label><label>Start<input id="rwB" type="time" step="900"></label><label>Team<select id="rwG">' + teamOpts + '</select></label></div>' +
    '<div class="epg one"><label>Day<input id="rwD" type="date"></label><label>Reason<select id="rwI"><option value="">Pick a reason</option>' + reasonOpts + '</select></label></div>' +
    '<fieldset id="rwN"><legend>Who</legend><div id="rwP"></div></fieldset>' +
    '<div class="qphn">Doesn\'t use any of the panel\'s budget.</div><div id="rwM" class="qpm" role="status"></div>' +
    '<div class="epb"><button type="submit" class="go">Save</button><button type="button" id="rwK" class="rm">Remove</button></div></form>' +
    '<script>(function(){var W=' + JSON.stringify(week) + ',D=' + day + ',SLOT=' + slot + ',ROW=' + rowPx + ',START=' + DAY_START + ',DATE=' + JSON.stringify(date) + ';' +
    'var pop=document.getElementById("qp"),Q=document.getElementById("qpQ"),E=document.getElementById("qpE"),H=document.getElementById("qpH"),HN=document.getElementById("qpHn"),L=document.getElementById("qpL"),M=document.getElementById("qpM"),O=document.getElementById("qpO"),Y=document.getElementById("qpY"),GO=document.getElementById("qpGo"),pk=null,cur=null,mark=null,tm=null,res=[],ready=false,want=false,busy=false,own=false;' +
    'var DN=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];' +
    'function dl(iso){var d=new Date(iso);return DN[d.getUTCDay()]+" "+d.getUTCDate()+"/"+(d.getUTCMonth()+1);}' +
    'function hm(m){var h=Math.floor(m/60),x=m%60;return (h<10?"0":"")+h+":"+(x<10?"0":"")+x;}' +
    'function ck(m){var h=Math.floor(m/60),x=m%60,a=h%12===0?12:h%12;return a+":"+(x<10?"0":"")+x+(h<12?"am":"pm");}' +
    'function es(t){return String(t==null?"":t).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/"/g,"&quot;");}' +
    'function close(){pop.hidden=true;if(mark){mark.remove();mark=null;}cur=null;}' +
    'function inRw(tb,ev){var r=tb.getBoundingClientRect();return (ev.clientX-r.left)/r.width*100>=Number(tb.dataset.rw);}' +
    'function side(el,tb,rw){el.style.left=rw?"calc("+tb.dataset.rw+"% + 3px)":"3px";el.style.right=rw?"3px":"calc("+(100-tb.dataset.rw)+"% + 3px)";}' +
    'function open(tb,m,ev){close();cur={team:Number(tb.dataset.team),m:m,rw:inRw(tb,ev),x:ev.clientX,y:ev.clientY};document.getElementById("qpR").hidden=cur.rw;' +
    ' mark=document.createElement("div");mark.className="slotmark";mark.style.top=((m-START)/SLOT*ROW)+"px";mark.style.height=ROW+"px";side(mark,tb,cur.rw);tb.appendChild(mark);' +
    ' document.getElementById("qpT").textContent=(cur.rw?"Rework: ":"")+tb.dataset.name+" · "+ck(m);Q.value="";E.value="";H.value="";Y.value="";own=false;pk=null;M.textContent="";M.className="qpm";' +
    ' pop.hidden=false;pop.style.left=Math.max(8,Math.min(ev.clientX+12,window.innerWidth-356))+"px";pop.style.top=Math.max(8,Math.min(ev.clientY-20,window.innerHeight-430))+"px";Q.focus();find();}' +
    'function go(a){location.href="/board?week="+a.week+"&day="+a.day+"&hl="+a.id;}' +
    'function rank(o){if(cur&&cur.rw)return o.planned>0||o.full?0:1;return o.full?3:o.cast<=DATE?2:o.hrs?0:1;}' +
    'function draw(){var h="";res.forEach(function(o,i){var done=o.full&&!cur.rw,late=o.cast<=DATE&&!cur.rw;' +
    ' h+="<button data-i=\\""+i+"\\""+(done?" class=done":"")+"><span class=r>"+es(o.ref)+"</span><span class=j>"+es(o.job)+"</span>"+' +
    ' "<span class=h>"+(cur.rw?"":done?"planned":!o.hrs?"no budget":(o.planned>0?o.left+" of "+o.hrs+" hrs left":o.hrs+" hrs"))+"</span>"+' +
    ' "<span class=\\"c"+(late&&!done?" late":"")+"\\">casts "+dl(o.cast)+(late&&!done?" (not before this day)":"")+"</span>"+' +
    ' (o.where?"<span class=w>Planned: "+es(o.where)+(done?" <u>Show me</u>":"")+"</span>":"")+"</button>"+(done?"<button class=xtra data-x=\\""+i+"\\">+ Add more hours</button>":"");});' +
    ' L.innerHTML=h||"<div class=none2>No panel on the Production Board matches.</div>";}' +
    // Hours: shows what's left on the panel Enter would add, greyed. Only touched to share a cage: own = someone typed their own.
    'function first(){return cur&&cur.rw?res[0]:pk||res.filter(function(x){return !x.full;})[0];}' +
    // ov: how many of the typed hours are past the budget. Those need a reason, and Paul's OK.
    'function r2(n){return Math.round(n*100)/100;}function ov(o){return o&&own&&!cur.rw?Math.max(0,r2(Number(H.value)-(o.full?0:o.left))):0;}' +
    'function hrs(){if(!cur)return;var o=ready?first():null,x=ov(o),f=pk&&pk.full;if(!own)H.value=o&&o.hrs?o.left:"";H.classList.toggle("grey",!own&&document.activeElement!==H);' +
    ' HN.className="qphn"+(x?" hi":"");O.hidden=!x;if(x)GO.textContent="Add "+o.ref+" with "+x+" extra hrs";' +
    ' HN.textContent=!o||cur.rw?"":x?o.ref+": "+x+" hrs not in budget. Paul has to approve them.":f?o.ref+" is already planned. How many more hours?":!o.hrs?"":own?o.ref+": "+H.value+" of "+o.left+" hrs, the rest stays to plan":document.activeElement===H?"Lower it to share the cage, or raise it for extra hours":"";' +
    ' pop.style.top=Math.max(8,Math.min(parseFloat(pop.style.top)||8,window.innerHeight-pop.offsetHeight-8))+"px";}' +
    'function hrs2(){var v=H.value;hrs();if(!own)H.value=v;}' +
    'function pick(){var o=first();if(o)add(o);}' +
    // Enter before the list has caught up waits for it, so it never adds a panel from the old list
    'function find(){clearTimeout(tm);if(pk&&pk.full){own=false;H.value="";}pk=null;ready=false;want=false;tm=setTimeout(function(){if(!cur)return;var q=Q.value;fetch("/api/search?week="+W+"&team="+cur.team+"&q="+encodeURIComponent(q)).then(function(r){return r.json();}).then(function(j){' +
    ' if(!cur||q!==Q.value)return;res=j.ok?j.result.results:[];res=res.map(function(o,i){return [rank(o),i,o];}).sort(function(a,b){return a[0]-b[0]||a[1]-b[1];}).map(function(x){return x[2];});ready=true;draw();hrs();if(!j.ok){M.textContent=j.error;M.className="qpm bad";}if(want){want=false;pick();}});},150);}' +
    'function add(o){if(!cur||busy)return;if(cur.rw){ENT.pick={ref:o.ref,team:cur.team,end:cur.m};box={right:cur.x,top:cur.y-20};close();rework("pick",true);return;}' +
    ' var x=ov(o);if(o.full&&!x){H.focus();return;}if(x&&Y.value.trim().length<4){pk=o;hrs();M.textContent="Say why the extra hours are needed.";M.className="qpm bad";Y.focus();return;}busy=true;M.textContent="Adding "+o.ref+"…";M.className="qpm";' +
    ' var b={week:W,day:D,team_id:cur.team,ref:o.ref,start:hm(cur.m),est:E.value};if(own&&H.value!=="")b.hours=H.value;if(x)b.reason=Y.value;' +
    ' fetch("/api/entries",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(b)})' +
    ' .then(function(r){return r.json();}).then(function(j){if(j.ok){sessionStorage.setItem("reoScroll",String(window.scrollY));location.reload();}else{busy=false;M.textContent=j.error;M.className="qpm bad";}})' +
    ' .catch(function(e){busy=false;M.textContent=e.message;M.className="qpm bad";});}' +
    // Hovering an empty time shows what a click would plan
    'var hov=document.createElement("div");hov.className="hov";' +
    'document.querySelectorAll(".tbody[data-team]").forEach(function(tb){tb.addEventListener("mouseleave",function(){hov.remove();});' +
    ' tb.addEventListener("mousemove",function(ev){var row=Math.floor((ev.clientY-tb.getBoundingClientRect().top)/ROW);if(row<0||ev.target.closest(".bar")){hov.remove();return;}' +
    '  hov.style.top=row*ROW+"px";hov.style.height=ROW+"px";var rwk=inRw(tb,ev);side(hov,tb,rwk);hov.classList.toggle("r",rwk);hov.textContent=rwk?"+ rework":"+ "+ck(START+row*SLOT);if(hov.parentNode!==tb)tb.appendChild(hov);});' +
    'tb.addEventListener("click",function(ev){if(ev.target.closest(".bar"))return;' +
    ' shut();var r=tb.getBoundingClientRect();var row=Math.floor((ev.clientY-r.top)/ROW);if(row<0)return;open(tb,START+row*SLOT,ev);});});' +
    'Q.addEventListener("input",find);' +
    'GO.onclick=pick;[Q,E,H,Y].forEach(function(x){x.addEventListener("keydown",function(ev){if(ev.key==="Enter"){ev.preventDefault();if(ready)pick();else want=true;}});});' +
    'H.addEventListener("focus",function(){hrs();H.select();});H.addEventListener("blur",hrs);' +
    'H.addEventListener("input",function(){M.textContent="";M.className="qpm";own=H.value!==""||!!(pk&&pk.full);hrs2();});' +
    'L.addEventListener("click",function(ev){var mr=ev.target.closest("button[data-x]");if(mr){pk=res[Number(mr.dataset.x)];own=true;H.value="";M.textContent="";M.className="qpm";hrs();H.focus();return;}var b=ev.target.closest("button[data-i]");if(!b)return;var o=res[Number(b.dataset.i)];if(!o.full||cur.rw)add(o);else if(o.at)go(o.at);});' +
    'document.getElementById("qpX").onclick=close;document.addEventListener("keydown",function(ev){if(ev.key==="Escape")close();});' +
    'var sy=sessionStorage.getItem("reoScroll");if(sy){sessionStorage.removeItem("reoScroll");window.scrollTo(0,Number(sy));}' +
    // ----- change, move or remove -----
    'var ENT=' + JSON.stringify(shownEntries).replace(/</g, '\\u003c') + ';' +
    'var STAFF=' + JSON.stringify(staff).replace(/</g, '\\u003c') + ';' +
    'var ep=document.getElementById("ep"),rw=document.getElementById("rw"),rf=null,rid=null,box=null,ed=null,sure=false,saving=false;function el(i){return document.getElementById("ep"+i);}' +
    'function say(t,bad){el("M").textContent=t||"";el("M").className="qpm"+(bad?" bad":"");}' +
    'function shut(){ep.hidden=true;rw.hidden=true;ed=null;rf=null;rid=null;document.querySelectorAll(".bar.sel").forEach(function(b){b.classList.remove("sel");});}' +
    'function val(v){return v==null?"":String(v);}' +
    'function place(f,r){f.hidden=false;f.style.left=Math.max(8,Math.min(r.right+8,window.innerWidth-f.offsetWidth-8))+"px";f.style.top=Math.max(8,Math.min(r.top,window.innerHeight-f.offsetHeight-8))+"px";}' +
    'function edit(id,r){close();shut();var e=ENT[id];if(!e)return;box=r;if(e.rw){rework(id,false);return;}ed=id;el("W").hidden=!e.ref;el("RL").hidden=!e.rework;sure=false;el("K").textContent="Remove";say("");' +
    ' document.querySelectorAll(".bar[data-id=\\""+id+"\\"]").forEach(function(b){b.classList.add("sel");});' +
    ' el("T").textContent=e.ref||"Other work";el("S").textContent=e.kg?Math.round(e.kg).toLocaleString("en-NZ")+" kg":"";' +
    ' if(![].some.call(el("D").options,function(o){return o.value===e.date;})){var o=document.createElement("option");o.value=e.date;o.textContent=dl(e.date);el("D").insertBefore(o,el("D").firstChild);}' +
    ' el("D").value=e.date;el("G").value=String(e.team);el("B").value=e.start;el("H").value=all(e);el("Y").value=e.xr||"";el("E").value=val(e.est);el("A").value=val(e.actual);el("R").value=val(e.rework);' +
    ' over();place(ep,r);el("D").focus({preventScroll:true});}' +
    // Hours shows the panel's total on this team. Past its budget, a reason is needed and it goes to Paul.
    'function all(e){return e.budget==null&&!e.x?"":String(r2((e.budget||0)+(e.x||0)));}' +
    'function over(){var e=ENT[ed],h=el("H").value,raw=h===all(e)?e.x||0:e.ref&&h!==""?Math.max(0,r2(Number(h)-e.room)):0,kept=e.x&&(raw===e.x||e.xs==="approved"&&raw<=e.x)?e.xs:"";' +
    ' el("O").hidden=!raw;el("O").className="over"+(kept==="approved"?" ok":"");el("YL").hidden=kept==="approved";' +
    ' el("Ot").textContent=kept==="approved"?raw+" hrs over budget, approved by Paul."+(e.xn?" \u201c"+e.xn+"\u201d":""):kept==="declined"?"Paul declined these "+raw+" extra hrs."+(e.xn?" \u201c"+e.xn+"\u201d":"")+(e.budget?" Lower the hours to "+e.budget:" Remove them")+", or change the reason to ask again.":kept?raw+" hrs not in budget. Waiting for Paul.":raw+" hrs not in budget. Paul has to approve them.";' +
    ' if(!ep.hidden)ep.style.top=Math.max(8,Math.min(parseFloat(ep.style.top)||8,window.innerHeight-ep.offsetHeight-8))+"px";return kept==="approved"?0:raw;}' +
    'el("H").addEventListener("input",function(){say("");over();});' +
    'function call(m,b,then){if(saving)return;saving=true;say("Saving…");fetch("/api/entries/"+ed,{method:m,headers:{"Content-Type":"application/json"},body:b?JSON.stringify(b):undefined})' +
    ' .then(function(r){return r.json();}).then(function(j){if(j.ok)then(j.result);else{saving=false;if(j.over){ENT[ed].room=r2(Number(el("H").value)-j.over);over();}say(j.error,true);}}).catch(function(x){saving=false;say(x.message,true);});}' +
    'ep.addEventListener("submit",function(ev){ev.preventDefault();var e=ENT[ed];var b={work_date:el("D").value,team_id:Number(el("G").value),start:el("B").value,est:el("E").value,actual:el("A").value};if(e.rework)b.rework=el("R").value;' +
    ' if(over()&&el("Y").value.trim().length<4){say("Say why the extra hours are needed.",true);el("Y").focus();return;}if(over()&&el("Y").value.trim()!==e.xr)b.reason=el("Y").value;' +
    ' if(el("H").value!==all(e)){if(e.ref)b.hours=el("H").value===""?"0":el("H").value;else b.budget=el("H").value;}' +
    ' call("PUT",b,function(x){var d=new Date(x.work_date),n=(d.getUTCDay()+6)%7;go({week:new Date(d-n*864e5).toISOString().slice(0,10),day:n,id:x.id});});});' +
    'el("K").onclick=function(){if(!sure){sure=true;this.textContent="Yes, remove it";return;}call("DELETE",null,function(){sessionStorage.setItem("reoScroll",String(window.scrollY));location.replace("/board?week="+W+"&day="+D);});};' +
    'el("X").onclick=shut;document.addEventListener("keydown",function(ev){if(ev.key==="Escape")shut();' +
    ' var b=ev.key==="Enter"&&ev.target.closest&&ev.target.closest(".bar[data-id]");if(b)edit(b.dataset.id,b.getBoundingClientRect());});' +
    'document.querySelectorAll(".bar[data-id]").forEach(function(b){b.addEventListener("click",function(){edit(b.dataset.id,b.getBoundingClientRect());});});' +
    // ----- rework: add it to a panel, or change a red bar -----
    'function rl(i){return document.getElementById("rw"+i);}function rsay(t,bad){rl("M").textContent=t||"";rl("M").className="qpm"+(bad?" bad":"");if(!rw.hidden)rw.style.top=Math.max(8,Math.min(parseFloat(rw.style.top)||8,window.innerHeight-rw.offsetHeight-8))+"px";}' +
    'function rework(id,fresh){var e=ENT[id],keep=box;shut();box=keep;if(fresh)rf=id;else rid=id;sure=false;rsay("");' +
    ' document.querySelectorAll(".bar[data-id=\\""+id+"\\"]").forEach(function(b){b.classList.add("sel");});' +
    ' rl("T").textContent=(fresh?"Add rework: ":"Rework: ")+(e.ref||"no panel number");rl("K").textContent="Remove";rl("K").hidden=fresh;' +
    ' rl("H").value=fresh?"":val(e.rework);rl("B").value=fresh?hm(e.end):e.start;rl("G").value=String(e.team);rl("D").value=fresh?DATE:e.date;' +
    ' var sel=rl("I"),iss=fresh?"":e.issue;sel.value=iss;if(iss&&sel.value!==iss){var o=document.createElement("option");o.textContent=iss;sel.appendChild(o);sel.value=iss;}' +
    ' var on=fresh||!e.who?[]:e.who.split(", "),ns=STAFF.filter(function(s){return s.t===e.team;}).concat(STAFF.filter(function(s){return s.t!==e.team;})).map(function(s){return s.n;});' +
    ' on.forEach(function(n){if(ns.indexOf(n)<0)ns.unshift(n);});rl("N").hidden=!ns.length;' +
    ' rl("P").innerHTML=ns.map(function(n){return "<label><input type=checkbox value=\\""+es(n)+"\\""+(on.indexOf(n)>=0?" checked":"")+"><span>"+es(n)+"</span></label>";}).join("");' +
    ' place(rw,box);rl("H").focus({preventScroll:true});}' +
    'function rcall(m,u,b,then){if(saving)return;saving=true;rsay("Saving…");fetch(u,{method:m,headers:{"Content-Type":"application/json"},body:b?JSON.stringify(b):undefined})' +
    ' .then(function(r){return r.json();}).then(function(j){if(j.ok)then(j.result);else{saving=false;rsay(j.error,true);}}).catch(function(x){saving=false;rsay(x.message,true);});}' +
    'el("W").onclick=function(){rework(ed,true);};rl("X").onclick=shut;' +
    'rw.addEventListener("submit",function(ev){ev.preventDefault();var b={work_date:rl("D").value,team_id:Number(rl("G").value),start:rl("B").value,issue:rl("I").value,' +
    ' who:[].map.call(rl("P").querySelectorAll("input:checked"),function(c){return c.value;})};if(rf){b.hours=rl("H").value;if(rf==="pick")b.ref=ENT.pick.ref;else b.entry_id=Number(rf);}else b.rework=rl("H").value;' +
    ' rcall(rf?"POST":"PUT",rf?"/api/rework":"/api/entries/"+rid,b,function(x){var d=new Date(x.work_date),n=(d.getUTCDay()+6)%7;go({week:new Date(d-n*864e5).toISOString().slice(0,10),day:n,id:x.id});});});' +
    'rl("K").onclick=function(){if(!sure){sure=true;this.textContent="Yes, remove it";return;}rcall("DELETE","/api/entries/"+rid,null,function(){sessionStorage.setItem("reoScroll",String(window.scrollY));location.replace("/board?week="+W+"&day="+D);});};' +
    // ----- folding teams: remembered on this device. "Hide empty teams" folds whichever teams have nothing on that day -----
    'var FS={empty:false,shut:[]},opened={};try{var fs=JSON.parse(localStorage.getItem("reoTeams")||"null");if(fs&&fs.shut&&fs.shut.indexOf)FS=fs;}catch(e){}' +
    'function fold(){var busy=!!document.querySelector(".team[data-t]:not(.idle)");document.querySelectorAll(".team[data-t]").forEach(function(s){var t=s.dataset.t,off=!opened[t]&&(FS.shut.indexOf(t)>=0||(FS.empty&&busy&&s.classList.contains("idle"))),b=s.querySelector(".tg"),w=(off?"Open ":"Fold ")+s.getAttribute("aria-label");' +
    ' s.classList.toggle("shut",off);b.setAttribute("aria-expanded",String(!off));b.setAttribute("aria-label",w);b.title=w;});' +
    ' var f=document.getElementById("fold"),any=document.querySelector(".team.shut");f.textContent=any||FS.empty?"Show all teams":"Hide empty teams";f.setAttribute("aria-pressed",String(!!any||FS.empty));}' +
    'function keep(){try{localStorage.setItem("reoTeams",JSON.stringify(FS));}catch(e){}}' +
    'document.querySelectorAll(".tg").forEach(function(b){b.addEventListener("click",function(){var s=b.closest(".team"),t=s.dataset.t;close();shut();' +
    ' if(s.classList.contains("shut")){FS.shut=FS.shut.filter(function(x){return x!==t;});opened[t]=true;}else{delete opened[t];FS.shut=FS.shut.filter(function(x){return x!==t;}).concat(t);}keep();fold();});});' +
    'document.getElementById("fold").onclick=function(){close();shut();opened={};FS=document.querySelector(".team.shut")||FS.empty?{empty:false,shut:[]}:{empty:true,shut:[]};keep();fold();};' +
    'fold();' +
    // Arriving from "Show me" or a move: point the panel out, opening its team if it's folded
    'var hl=new URLSearchParams(location.search).get("hl");if(hl){var hb=document.querySelectorAll(".bar[data-id=\\""+Number(hl)+"\\"]");hb.forEach(function(b){b.classList.add("hl");opened[b.closest(".team").dataset.t]=true;});fold();if(hb[0])hb[0].scrollIntoView({block:"center"});history.replaceState(null,"","/board?week="+W+"&day="+D);}' +
    '})();</script>';

  const css = '<style>' +
    '.main{padding-top:18px}.bbar{display:flex;flex-wrap:wrap;gap:16px;align-items:center;margin-bottom:14px}.bbar h1{margin:0;font-size:24px;min-width:265px}.bbar form{margin:0 0 0 auto}' +
    '.bbar select,.print{font-size:13px;padding:7px 12px;border-radius:8px;border:1px solid #D1D5DB;background:#fff;color:#1F2328;min-height:36px;font-family:inherit;cursor:pointer}' +
    '.days{display:flex;gap:2px}.days a{padding:8px 13px;border-radius:8px;font-size:14px;color:#374151;text-decoration:none}.days a:hover{background:#E5E7EB}.days a.on{background:#253C5A;color:#fff;font-weight:500}' +
    '.boardwrap{background:#fff;border:1px solid #E3E4E6;border-radius:12px;overflow-x:auto}.board{display:flex;min-width:100%;width:max-content}' +
    '.times{flex:none;width:66px;background:#fff;position:sticky;left:0;z-index:3}' +
    '.thead{height:58px;box-sizing:border-box;padding:9px 10px 0;display:block;color:#1F2328;text-decoration:none;border-bottom:1px solid #D1D5DB;overflow:hidden}' +
    '.thead b{display:block;font-size:14px;font-weight:600;line-height:18px}.thead span{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:11px;line-height:13px;color:#4B5563}.thead span.add{color:#6B7280}a.thead:hover{background:#F6F7F8}' +
    '.lanes{display:flex;border-bottom:1px solid #D1D5DB}.lanes span{flex:1;font-size:10px;font-weight:600;text-align:center;line-height:18px}' +
    '.ts{box-sizing:border-box;text-align:right;padding-right:8px;font-size:10px;color:#6B7280}.ts.hr{font-size:11px;font-weight:600;color:#1F2328}' +
    '.team{flex:1 1 0;position:relative;border-left:1px solid #D1D5DB;display:flex;flex-direction:column}.team .thead{padding-right:34px}' +
    '.tg{position:absolute;top:6px;right:5px;z-index:2;width:26px;height:26px;padding:0;border:1px solid #9CA3AF;border-radius:6px;background:#fff;color:#253C5A;cursor:pointer;font-family:inherit}.tg i{display:block;font-style:normal;font-size:22px;font-weight:600;line-height:20px}.tg span{display:none}.tg:hover{background:#E5E7EB}' +
    '@media screen{.team.shut{flex:0 0 34px!important;min-width:34px!important;background:#F6F7F8}.team.shut>*:not(.tg){visibility:hidden}.team.shut .lanes,.team.shut .thead,.team.shut .tbody,.team.shut .tot{overflow:hidden}' +
    '.team.shut .tg{top:0;left:0;right:0;bottom:0;width:100%;height:100%;border:none;border-radius:0;background:none;display:flex;flex-direction:column;align-items:center;gap:8px;padding-top:8px}.team.shut .tg i{transform:rotate(180deg);line-height:20px}' +
    '.team.shut .tg span{display:block;writing-mode:vertical-rl;font-size:13px;color:#1F2328;white-space:nowrap}.team.shut .tg b{font-weight:600}}' +
    '.tbody{position:relative;cursor:pointer;background-image:linear-gradient(#ECEEF0 1px,transparent 1px)}' +
    '.brk,.ts.br{background:#F1F2F4}.brk{position:absolute;left:0;right:0}' +
    '.bar{position:absolute;box-sizing:border-box;border:1px solid;border-radius:4px;overflow:hidden;text-decoration:none;text-align:center;font-size:11px;line-height:13px;z-index:1}' +
    '.bar{cursor:pointer}.bar.sel,.bar.hl{outline:3px solid #253C5A;z-index:2}.bar:hover{filter:brightness(.95)}.bar b{display:block;font-size:12px;font-weight:700;line-height:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bar span{display:block;white-space:nowrap;overflow:hidden}' +
    '.bar.cont{border-top-style:dashed}.bar span.end{white-space:normal;position:absolute;left:0;right:0;bottom:1px}' +
    '.tot{box-sizing:border-box;height:26px;line-height:25px;border-top:1px solid #D1D5DB;text-align:center;font-size:13px;font-weight:600}.tot.lab{font-weight:400;color:#4B5563}.times .tot{font-size:11px;font-weight:600;text-align:right;padding-right:8px}.times .tot.lab{font-weight:400}' +
    '.bar.xh{text-shadow:0 0 2px rgba(255,255,255,.9)}.bar.xh[style*="#B91C1C;border-color"]{text-shadow:none}.bar.xh b{font-size:11px}.bar.xh b,.bar.xh span{white-space:normal}.tot small{font-size:11px;color:#B91C1C}' +
    '.over{background:#FEF2F2;border:1px solid #FCA5A5;border-radius:8px;padding:9px;font-size:12px;color:#7F1D1D;display:flex;flex-direction:column;gap:8px}.over.ok{background:#EFF6FF;border-color:#BFDBFE;color:#1E3A8A}.over[hidden],.over [hidden]{display:none}.over label{display:flex;flex-direction:column;gap:4px;font-weight:600}.qp .over input{font-size:14px;padding:8px;background:#fff}' +
    '.over button{font-family:inherit;font-size:14px;font-weight:500;border-radius:8px;padding:8px 12px;cursor:pointer;background:#253C5A;border:1px solid #253C5A;color:#fff}' +
    '.hov,.slotmark{position:absolute;left:3px;right:3px;box-sizing:border-box;border-radius:4px;pointer-events:none}.hov{font-size:11px;line-height:18px;text-align:center;background:#E8EDF3;color:#253C5A}.hov.r{background:#FEE2E2;color:#7F1D1D;font-size:10px;white-space:nowrap}.rwcol{position:absolute;top:0;bottom:0;right:0;background:rgba(252,165,165,.09);border-left:1px solid #F3D6D6;box-sizing:border-box;pointer-events:none}.qpr[hidden]{display:none}.slotmark{background:rgba(37,60,90,.15);border:1.5px solid #253C5A;z-index:2}' +
    '.qp{position:fixed;z-index:20;width:320px;max-width:calc(100vw - 16px);box-sizing:border-box;background:#fff;border:1px solid #D1D5DB;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.2);padding:12px;display:flex;flex-direction:column;gap:8px}' +
    '.qp[hidden]{display:none}.qph{display:flex;justify-content:space-between;align-items:center;font-size:15px}' +
    '.qph button{border:none;background:none;font-size:22px;line-height:1;cursor:pointer;color:#374151;min-width:32px;min-height:32px}' +
    '.qp input{font-family:inherit;font-size:15px;padding:9px 10px;border:1px solid #9CA3AF;border-radius:8px;box-sizing:border-box;width:100%}' +
    '.qpr{display:flex;justify-content:space-between;gap:12px}.qpe{font-size:12px;color:#374151;display:flex;align-items:center;gap:8px}.qpr .qpe input{width:84px;padding:6px 8px;font-size:14px}.qpe input.grey{background:#F3F4F6;color:#6B7280}' +
    '.qphn{font-size:11px;color:#4B5563}.qphn:empty,.qpm:empty{display:none}.qphn.hi{color:#B91C1C;font-weight:600}' +
    '.qpm{font-size:12px;color:#374151}.qpm.bad{background:#FEE2E2;color:#7F1D1D;border-radius:8px;padding:8px}' +
    '.qpl{max-height:270px;overflow-y:auto;display:flex;flex-direction:column}' +
    '.qpl button{display:grid;grid-template-columns:auto 1fr auto;gap:0 8px;align-items:baseline;text-align:left;font-family:inherit;border:none;border-top:1px solid #E5E7EB;background:#fff;padding:7px 6px;cursor:pointer;color:#1F2328}' +
    '.qpl button:hover:not(:disabled),.qpl button:focus-visible{background:#EFF4FA}.qpl button.done{color:#6B7280}' +
    '.qpl .xtra{display:block;border-top:none;padding:0 6px 9px;font-size:12px;font-weight:500;color:#253C5A;text-decoration:underline}.qpl .r{font-weight:600;font-size:14px}.qpl .j{font-size:12px;color:#4B5563}.qpl .h{font-weight:600;font-size:13px}' +
    '.qpl .c,.qpl .w{grid-column:1 / -1;font-size:11px;color:#4B5563}.qpl .c.late{color:#B91C1C}'+
    '.tot.rw{font-weight:600;color:#B91C1C}#ep,#rw{width:372px}#rwN{border:none;margin:0;padding:0}#rwN legend{font-size:12px;color:#374151;padding:0 0 4px}#rwP{display:flex;flex-wrap:wrap;gap:6px;max-height:104px;overflow-y:auto}' +
    '#rwP label{cursor:pointer}#rwP input{position:absolute;opacity:0;width:1px;height:1px;padding:0}#rwP span{display:block;font-size:13px;padding:5px 10px;border:1px solid #9CA3AF;border-radius:999px}#rwP input:checked+span{background:#253C5A;border-color:#253C5A;color:#fff}#rwP input:focus-visible+span{outline:2px solid #253C5A;outline-offset:2px}' +
    '.epg{display:grid;grid-template-columns:1.15fr 1fr 1.25fr;gap:8px}.epg.four{grid-template-columns:none;grid-auto-flow:column;grid-auto-columns:1fr}.epg.one{grid-template-columns:1fr 1.6fr}.epg [hidden],.epb [hidden],#rw [hidden]{display:none!important}.epg label{font-size:12px;color:#374151;display:flex;flex-direction:column;gap:3px;min-width:0}.epg input,.epg select{font-family:inherit;font-size:13px!important;padding:7px 6px!important;border:1px solid #9CA3AF;border-radius:8px;background:#fff;width:100%;box-sizing:border-box;height:36px}' +
    '.epb{display:flex;justify-content:space-between;gap:8px}.epb button{font-family:inherit;font-size:14px;font-weight:500;border-radius:8px;padding:8px 16px;cursor:pointer;border:1px solid #D1D5DB;background:#fff}.epb .go{background:#253C5A;border-color:#253C5A;color:#fff}.epb .rm{color:#B91C1C}' +
    '.none2{font-size:13px;color:#4B5563;padding:6px}' +
    '@media print{.top,.print,.tg,.bbar form,.days,.qp,.slotmark,.hov,.team.idle,.add{display:none!important}.main{padding:0}body{background:#fff}' +
    '.boardwrap{overflow:visible;border:none}.board{zoom:.9;width:100%;min-width:0}.team{min-width:0!important}@page{size:A3 landscape;margin:8mm}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}' +
    '</style>';
  return { body: body, css: css };
}

module.exports = { renderBoard: renderBoard, layLane: layLane, workPieces: workPieces, BREAKS: BREAKS, viewSwitch: viewSwitch, SWITCH_CSS: SWITCH_CSS };

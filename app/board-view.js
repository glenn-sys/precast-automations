// Board: one day on a 15-minute timeline, like the Reo Digital Planning Board day tab, made easier to read.
// Time runs down the left; each team is a column with its staff; inside it, a lane each for Budget, Est, Actual
// (and Rework if switched on). Each bar starts at its entry's start time and is the hours divided by the people on
// the team (Paul, 14 Dec). Bars pause over smoko and the team meeting. Each bar ends with hours per person and its
// finish time; a bar that runs past the end of the day gets an orange foot. Flags under each team.
// Switches (in the address): show=b,e,a,r  rows=15|30|60

const DAY_START = 6 * 60;       // 6:00am
const DAY_END = 18 * 60 + 45;   // 6:45pm, the last row on the workbook day tab
const BREAKS = [
  { from: 9 * 60, to: 9 * 60 + 45, label: 'Smoko' },
  { from: 13 * 60, to: 13 * 60 + 45, label: 'Smoko' },
  { from: 17 * 60, to: 17 * 60 + 45, label: 'Team meeting' }
];
const LANES = [
  { k: 'b', field: 'budget', name: 'Budget', fill: '#BFDBFE', edge: '#1D4ED8', ink: '#1E3A8A' },
  { k: 'e', field: 'est', name: 'Est', fill: '#FDE68A', edge: '#B45309', ink: '#78350F' },
  { k: 'a', field: 'actual', name: 'Actual', fill: '#86EFAC', edge: '#15803D', ink: '#14532D' },
  { k: 'r', field: 'rework', name: 'Rework', fill: '#FCA5A5', edge: '#B91C1C', ink: '#7F1D1D' }
];
const ROW_OPTIONS = { 15: 18, 30: 20, 60: 28 }; // minutes per row -> pixels per row
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LONG_DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function esc(s) {
  return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function r2(n) { return Math.round(Number(n) * 100) / 100; }
function fmt(v) { return v === null || v === undefined ? '' : String(r2(v)); }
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
function layLane(list, lane, people) {
  const n = Math.max(1, people);
  const bars = [];
  let cursor = DAY_START;
  list.slice().sort(function (a, b) {
    const ma = mins(a.start); const mb = mins(b.start);
    if (ma === null && mb === null) return a.id - b.id;
    if (ma === null) return 1;
    if (mb === null) return -1;
    return ma - mb || a.id - b.id;
  }).forEach(function (e) {
    const hrs = Number(e[lane.field]) || 0;
    if (hrs <= 0) return;
    const start = mins(e.start) !== null ? mins(e.start) : cursor;
    const w = workPieces(start, hrs / n * 60);
    cursor = Math.max(cursor, w.end);
    bars.push({ e: e, hrs: hrs, each: r2(hrs / n), start: start, end: w.end, pieces: w.pieces, guessed: mins(e.start) === null, col: 0 });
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

function renderBoard(plan, day, opts) {
  opts = opts || {};
  const week = plan.week;
  const date = addDays(week, day);
  const showStr = /^[bear](,[bear])*$/.test(opts.show || '') ? opts.show : 'b,e,a';
  const show = {};
  showStr.split(',').forEach(function (k) { show[k] = true; });
  const lanes = LANES.filter(function (l) { return show[l.k]; });
  const slot = ROW_OPTIONS[opts.rows] ? Number(opts.rows) : 15;
  const rowPx = ROW_OPTIONS[slot];
  const pxPerMin = rowPx / slot;
  const height = Math.round((DAY_END - DAY_START) * pxPerMin);
  const y = function (m) { return Math.round((m - DAY_START) * pxPerMin); };

  const crewBy = {};
  (plan.crew || []).forEach(function (c) { if (c.day === day) crewBy[c.team_id] = c.members; });
  const dayEntries = plan.entries.filter(function (e) { return e.day === day; });
  // Every team shows, so any of them can be planned by clicking a time slot (empty ones are left off the printout)
  const shown = plan.teams;

  const link = function (over) {
    return '/board?week=' + week + '&day=' + (over.day !== undefined ? over.day : day) +
      '&show=' + (over.show !== undefined ? over.show : showStr) + '&rows=' + (over.rows !== undefined ? over.rows : slot);
  };

  // Breaks and time column
  let breaks = '';
  BREAKS.forEach(function (b) {
    breaks += '<div class="brk" style="top:' + y(b.from) + 'px;height:' + (y(b.to) - y(b.from)) + 'px"></div>';
  });
  let times = '';
  for (let m = DAY_START; m < DAY_END; m += slot) {
    const hr = m % 60 === 0;
    const inBreak = BREAKS.some(function (b) { return m >= b.from && m < b.to; });
    times += '<div class="ts' + (hr ? ' hr' : '') + (inBreak ? ' br' : '') + '" style="height:' + rowPx + 'px;line-height:' + rowPx + 'px">' + clock(m) + '</div>';
  }

  let cols = '';
  shown.forEach(function (t) {
    const members = crewBy[t.id] || [];
    const people = members.length;
    const list = dayEntries.filter(function (e) { return e.team_id === t.id; });
    const planLink = '/?week=' + week + '&day=' + day + '&team=' + t.id;
    const flags = [];
    let body = breaks;
    const tot = { budget: 0, est: 0, actual: 0, rework: 0 };
    list.forEach(function (e) { Object.keys(tot).forEach(function (k) { tot[k] += Number(e[k]) || 0; }); });

    lanes.forEach(function (lane, li) {
      const laid = layLane(list, lane, people);
      const laneW = 100 / lanes.length;
      laid.bars.forEach(function (b, bi) {
        const e = b.e;
        const ck = plan.checks[e.check];
        const st = ck ? ck.status : 'match';
        const w = laneW / laid.cols;
        const left = li * laneW + b.col * w;
        const over = b.end > DAY_END;
        const vis = b.pieces.filter(function (p) { return p[0] < DAY_END; }).map(function (p) { return [p[0], Math.min(p[1], DAY_END)]; });
        const href = planLink + '&entry=' + e.id;
        const title = (e.ref || 'No Ref') + ' · ' + lane.name + ' ' + fmt(b.hrs) + ' hrs' + (people > 1 ? ' ÷ ' + people + ' = ' + b.each + ' hrs each' : '') +
          ' · ' + clock(b.start) + ' to ' + clock(b.end) + (b.guessed ? ' (no start time: placed after the previous one)' : '') +
          (lane.k === 'b' && ck && st !== 'match' ? ' · ' + ck.label : '');
        const unappr = lane.k === 'b' && ck && ck.needsApproval;
        const flagCls = (lane.k === 'b' && st !== 'match' ? ' st-' + st : '') + (unappr ? ' unappr' : '');
        vis.forEach(function (p, j) {
          const first = j === 0; const last = j === vis.length - 1;
          const h = Math.max(14, y(p[1]) - y(p[0]));
          let inner = '';
          if (first) inner += '<span class="ref">' + (unappr ? '⚠ ' : '') + esc(e.ref || '(no Ref)') + '</span>';
          if (first && unappr && h >= 30) inner += '<span class="ua">' + (ck.approval === 'declined' ? 'DECLINED' : 'UNAPPROVED') + '</span>';
          if (last && laid.cols === 1 && h >= 30 && !b.trimmed) {
            inner += '<span class="end" style="color:' + (over ? '#7C2D12' : lane.ink) + '">' + b.each + ' h<br>' +
              (over ? '+' + r2((b.end - DAY_END) / 60) + ' h past' : clock(b.end)) + '</span>';
          }
          body += '<a class="bar' + flagCls + (first ? '' : ' cont') + (last && over ? ' over' : '') + '" href="' + href + '" title="' + esc(title) + '"' +
            ' style="left:calc(' + left.toFixed(2) + '% + 2px);width:calc(' + w.toFixed(2) + '% - 4px);top:' + y(p[0]) + 'px;height:' + h + 'px;' +
            'background:' + lane.fill + ';border-color:' + lane.edge + '">' + inner + '</a>';
        });
        if (over && (lane.k === 'b' || lane.k === 'e')) flags.push((e.ref || 'No Ref') + ' ' + lane.name.toLowerCase() + ' runs ' + r2((b.end - DAY_END) / 60) + ' h past 6:45pm');
        if (lane.k === 'b' && bi > 0) {
          const prev = laid.bars[bi - 1];
          if (b.col !== prev.col && prev.end - b.start > 30) flags.push((e.ref || 'No Ref') + ' starts ' + clock(b.start) + ', before ' + (prev.e.ref || 'No Ref') + '’s budget time ends (' + clock(prev.end) + ')');
        }
      });
    });

    // Flags from the week's budget check and labour hours
    const seen = {};
    list.forEach(function (e) {
      const ck = plan.checks[e.check];
      if (!ck || ck.status === 'match' || seen[e.check]) return;
      seen[e.check] = true;
      flags.push((e.ref || 'Panel with no Ref') + ': ' + ck.label + ' (week total)');
    });
    let labour = 0; let anyLabour = false;
    members.forEach(function (m) { if (m.labour !== null && m.labour !== undefined) { labour += Number(m.labour); anyLabour = true; } });
    if (list.length && !people) flags.push('No staff set: hours not split');
    if (anyLabour && tot.actual > 0 && Math.abs(labour - tot.actual) > 0.1) flags.push('Labour ' + fmt(labour) + ' h vs Actual ' + fmt(tot.actual) + ' h');
    if (list.some(function (e) { return e.budget > 0; }) && tot.actual === 0) flags.push('No Actuals entered');

    let chips = '';
    members.forEach(function (m) { chips += '<span class="who">' + esc(m.name) + '</span>'; });
    if (!people) chips = '<a class="nostaff" href="' + planLink + '#crew">Add staff</a>';
    let laneHead = '';
    lanes.forEach(function (l) { laneHead += '<span style="background:' + l.fill + ';color:' + l.ink + '">' + l.name + '</span>'; });
    let totRow = '';
    lanes.forEach(function (l) { totRow += '<span>' + (tot[l.field] ? fmt(tot[l.field]) : '–') + '</span>'; });
    let fl = '';
    flags.forEach(function (f) { fl += '<span class="flag">' + esc(f) + '</span>'; });
    if (!fl && list.length) fl = '<span class="flag okf">Nothing to flag</span>';
    const grid = 'grid-template-columns:repeat(' + lanes.length + ',minmax(0,1fr))';

    cols += '<section class="team' + (list.length ? '' : ' idle') + '" aria-label="' + esc(t.name) + '" style="min-width:' + (list.length ? lanes.length * 52 : 120) + 'px">' +
      '<div class="thead"><div class="tn"><a href="' + planLink + '">' + esc(t.name) + '</a><span>' + (people ? 'hours ÷ ' + people : '') + '</span></div>' +
      '<div class="staff">' + chips + '</div></div>' +
      '<div class="lanes" style="' + grid + '">' + laneHead + '</div>' +
      '<div class="tbody" data-team="' + t.id + '" data-name="' + esc(t.name) + '" style="height:' + height + 'px;background-size:100% ' + rowPx + 'px">' + body +
      (list.length ? '' : '<span class="empty">Click a time to plan</span>') + '</div>' +
      '<div class="tot" style="' + grid + '">' + totRow + '</div>' +
      '<div class="tfoot"><span class="lab">Labour hours <b>' + (anyLabour ? fmt(labour) : '–') + '</b></span>' + fl +
      '<a class="edit" href="' + planLink + '#crew">Staff and labour hours</a></div></section>';
  });
  if (!shown.length) cols = '<div class="none">Nothing planned and no staff set for this day.</div>';

  // Controls
  let days = '';
  for (let d = 0; d < 6; d++) {
    const n = plan.entries.filter(function (e) { return e.day === d; }).length;
    const ddt = new Date(addDays(week, d));
    days += '<a class="pill' + (d === day ? ' on' : '') + '" href="' + link({ day: d }) + '"' + (d === day ? ' aria-current="true"' : '') + '>' +
      DAY_NAMES[d] + ' ' + ddt.getUTCDate() + '<small>' + (n ? n + ' entries' : '–') + '</small></a>';
  }
  let weekOpts = '';
  plan.weeks.forEach(function (w) {
    const wdt = new Date(w);
    weekOpts += '<option value="' + w + '"' + (w === week ? ' selected' : '') + '>Week of ' + wdt.getUTCDate() + '/' + (wdt.getUTCMonth() + 1) + '/' + wdt.getUTCFullYear() + '</option>';
  });
  let showCtl = '';
  LANES.forEach(function (l) {
    const on = !!show[l.k];
    const next = LANES.filter(function (x) { return x.k === l.k ? !on : !!show[x.k]; }).map(function (x) { return x.k; }).join(',');
    showCtl += next ? '<a class="sw' + (on ? ' on' : '') + '" href="' + link({ show: next }) + '" aria-pressed="' + on + '"><i style="background:' + l.fill + ';border-color:' + l.edge + '"></i>' + l.name + '</a>'
      : '<span class="sw on"><i style="background:' + l.fill + ';border-color:' + l.edge + '"></i>' + l.name + '</span>';
  });
  let rowCtl = '';
  [[15, '15 min'], [30, '30 min'], [60, '1 hour']].forEach(function (o) {
    rowCtl += '<a class="sw' + (slot === o[0] ? ' on' : '') + '" href="' + link({ rows: o[0] }) + '" aria-pressed="' + (slot === o[0]) + '">' + o[1] + '</a>';
  });

  const dt = new Date(date);
  const longDate = LONG_DAYS[day] + ' ' + dt.getUTCDate() + ' ' + MONTHS[dt.getUTCMonth()] + ' ' + dt.getUTCFullYear();
  // Over-budget panels this week still waiting for Paul (or declined)
  const waiting = Object.keys(plan.checks || {}).map(function (k) { return plan.checks[k]; }).filter(function (g) { return g.needsApproval; });
  const unbar = waiting.length
    ? '<div class="unbar"><b>' + waiting.length + ' panel' + (waiting.length === 1 ? '' : 's') + ' this week over budget and not approved:</b> ' +
      esc(waiting.map(function (g) { return g.ref + ' (+' + g.diff + ' hrs' + (g.approval === 'declined' ? ', declined' : '') + ')'; }).join(', ')) +
      ' <a href="/approve">Approvals</a></div>'
    : '';
  const body =
    viewSwitch('board', week) + unbar +
    '<div class="bbar"><h1>' + esc(longDate) + '</h1>' +
    '<form method="get" action="/board" style="margin:0"><input type="hidden" name="day" value="' + day + '"><input type="hidden" name="show" value="' + showStr + '"><input type="hidden" name="rows" value="' + slot + '">' +
    '<select aria-label="Week" name="week" onchange="this.form.submit()">' + weekOpts + '</select></form>' +
    '<div class="days" role="group" aria-label="Day">' + days + '</div>' +
    '<button class="print" onclick="window.print()">Print for the whiteboard</button></div>' +
    '<div class="ctl"><span class="lbl">Show</span>' + showCtl + '<span class="lbl" style="margin-left:12px">Rows</span>' + rowCtl +
    '<span class="hint"><b>To plan: click a start time under a team, then pick the panel. The budget fills in from the Production Board.</b> Each bar ends with hours per person and its finish time. An orange foot means it doesn’t fit in the day. A red or amber Budget label means the week total is over or under the Production Board. A red Budget bar marked UNAPPROVED is over budget and waiting for Paul; blue means Paul approved it.</span></div>' +
    '<div class="boardwrap"><div class="board">' +
    '<div class="times"><div class="thead"></div><div class="lanes"><span style="text-align:right;padding-right:8px">Time</span></div>' +
    '<div class="tcol" style="height:' + height + 'px">' + times + '</div><div class="tot"><span style="text-align:right;padding-right:8px">Totals</span></div></div>' +
    cols + '</div></div>' +
    '<p class="note">Grey bands are smoko and the team meeting; bars pause across them.</p>' +
    // Quick plan: click a slot, type a job number or panel, pick it. The server sets the budget; it can't be typed.
    '<div id="qp" class="qp" hidden role="dialog" aria-label="Plan a panel">' +
    '<div class="qph"><b id="qpT"></b><button id="qpX" aria-label="Close">×</button></div>' +
    '<input id="qpQ" autocomplete="off" placeholder="Job number or panel, e.g. 1171 or PA37" aria-label="Job number or panel">' +
    '<div class="qpr"><label class="qpe">Est hrs (optional) <input id="qpE" type="number" step="0.01" min="0" inputmode="decimal"></label>' +
    '<label class="qpe">Hours <input id="qpH" class="grey" type="number" step="0.01" min="0" inputmode="decimal" aria-describedby="qpHn"></label></div>' +
    '<div id="qpHn" class="qphn"></div>' +
    '<div id="qpM" class="qpm" role="status"></div><div id="qpL" class="qpl"></div></div>' +
    '<script>(function(){var W=' + JSON.stringify(week) + ',D=' + day + ',SLOT=' + slot + ',ROW=' + rowPx + ',START=' + DAY_START + ',DATE=' + JSON.stringify(date) + ';' +
    'var pop=document.getElementById("qp"),Q=document.getElementById("qpQ"),E=document.getElementById("qpE"),H=document.getElementById("qpH"),HN=document.getElementById("qpHn"),L=document.getElementById("qpL"),M=document.getElementById("qpM"),cur=null,mark=null,tm=null,res=[],ready=false,want=false,busy=false,own=false;' +
    'var DN=["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];' +
    'function dl(iso){var d=new Date(iso);return DN[d.getUTCDay()]+" "+d.getUTCDate()+"/"+(d.getUTCMonth()+1);}' +
    'function hm(m){var h=Math.floor(m/60),x=m%60;return (h<10?"0":"")+h+":"+(x<10?"0":"")+x;}' +
    'function ck(m){var h=Math.floor(m/60),x=m%60,a=h%12===0?12:h%12;return a+":"+(x<10?"0":"")+x+(h<12?"am":"pm");}' +
    'function es(t){return String(t==null?"":t).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/"/g,"&quot;");}' +
    'function close(){pop.hidden=true;if(mark){mark.remove();mark=null;}cur=null;}' +
    'function open(tb,m,ev){close();cur={team:Number(tb.dataset.team),m:m};' +
    ' mark=document.createElement("div");mark.className="slotmark";mark.style.top=((m-START)/SLOT*ROW)+"px";mark.style.height=ROW+"px";tb.appendChild(mark);' +
    ' document.getElementById("qpT").textContent=tb.dataset.name+" · "+ck(m);Q.value="";E.value="";H.value="";own=false;M.textContent="";M.className="qpm";' +
    ' pop.hidden=false;pop.style.left=Math.max(8,Math.min(ev.clientX+12,window.innerWidth-356))+"px";pop.style.top=Math.max(8,Math.min(ev.clientY-20,window.innerHeight-430))+"px";Q.focus();find();}' +
    'function draw(){var h="";res.forEach(function(o,i){var done=o.full,late=o.cast<=DATE;' +
    ' h+="<button data-i=\\""+i+"\\""+(done?" disabled":"")+"><span class=r>"+es(o.ref)+"</span><span class=j>"+es(o.job)+"</span>"+' +
    ' "<span class=\\"c"+(late&&!done?" late":"")+"\\">casts "+dl(o.cast)+(late&&!done?" (not before this day)":"")+"</span>"+' +
    ' "<span class=h>"+(done?"planned":!o.hrs?"no budget on the board":(o.planned>0?o.left+" of "+o.hrs+" hrs left":o.hrs+" hrs"))+"</span>"+' +
    ' (o.where?"<span class=w>Planned: "+es(o.where)+"</span>":"")+"</button>";});' +
    ' L.innerHTML=h||"<div class=none2>No panel on the Production Board matches.</div>";}' +
    // Hours: shows what's left on the panel Enter would add, greyed. Only touched to share a cage: own = someone typed their own.
    'function first(){return res.filter(function(x){return !x.full;})[0];}' +
    'function hrs(){var o=ready?first():null;if(!own)H.value=o&&o.hrs?o.left:"";H.classList.toggle("grey",!own&&document.activeElement!==H);' +
    ' var hi=own&&o&&o.hrs&&Number(H.value)>o.left;HN.className="qphn"+(hi?" hi":"");' +
    ' HN.textContent=!o||!o.hrs?"":hi?o.ref+" only has "+o.left+" hrs left":own?o.ref+": "+H.value+" of "+o.left+" hrs, the rest stays to plan":"What’s left on "+o.ref+". Lower it to share the cage.";}' +
    'function hrs2(){var v=H.value;hrs();if(!own)H.value=v;}' +
    'function pick(){var o=first();if(o)add(o);}' +
    // Enter before the list has caught up waits for it, so it never adds a panel from the old list
    'function find(){clearTimeout(tm);ready=false;want=false;tm=setTimeout(function(){if(!cur)return;var q=Q.value;fetch("/api/search?week="+W+"&team="+cur.team+"&q="+encodeURIComponent(q)).then(function(r){return r.json();}).then(function(j){' +
    ' if(!cur||q!==Q.value)return;res=j.ok?j.result.results:[];ready=true;draw();hrs();if(!j.ok){M.textContent=j.error;M.className="qpm bad";}if(want){want=false;pick();}});},150);}' +
    'function add(o){if(!cur||busy)return;busy=true;M.textContent="Adding "+o.ref+"…";M.className="qpm";' +
    ' var b={week:W,day:D,team_id:cur.team,ref:o.ref,start:hm(cur.m),est:E.value};if(own&&H.value!=="")b.hours=H.value;' +
    ' fetch("/api/entries",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(b)})' +
    ' .then(function(r){return r.json();}).then(function(j){if(j.ok){sessionStorage.setItem("reoScroll",String(window.scrollY));location.reload();}else{busy=false;M.textContent=j.error;M.className="qpm bad";}})' +
    ' .catch(function(e){busy=false;M.textContent=e.message;M.className="qpm bad";});}' +
    'document.querySelectorAll(".tbody[data-team]").forEach(function(tb){tb.addEventListener("click",function(ev){if(ev.target.closest(".bar"))return;' +
    ' var r=tb.getBoundingClientRect();var row=Math.floor((ev.clientY-r.top)/ROW);if(row<0)return;open(tb,START+row*SLOT,ev);});});' +
    'Q.addEventListener("input",find);' +
    '[Q,E,H].forEach(function(x){x.addEventListener("keydown",function(ev){if(ev.key==="Enter"){if(ready)pick();else want=true;}});});' +
    'H.addEventListener("focus",function(){hrs();H.select();});H.addEventListener("blur",hrs);' +
    'H.addEventListener("input",function(){M.textContent="";M.className="qpm";own=H.value!=="";hrs2();});' +
    'L.addEventListener("click",function(ev){var b=ev.target.closest("button[data-i]");if(b&&!b.disabled)add(res[Number(b.dataset.i)]);});' +
    'document.getElementById("qpX").onclick=close;document.addEventListener("keydown",function(ev){if(ev.key==="Escape")close();});' +
    'var sy=sessionStorage.getItem("reoScroll");if(sy){sessionStorage.removeItem("reoScroll");window.scrollTo(0,Number(sy));}' +
    '})();</script>';

  const css = '<style>' + SWITCH_CSS +
    '.bbar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:10px}.bbar h1{margin:0 8px 0 0;font-size:24px}' +
    '.bbar select{font-size:14px;padding:8px 14px;border-radius:999px;border:1px solid #C6C7C9;background:#fff;min-height:40px;font-family:inherit}' +
    '.days{display:flex;flex-wrap:wrap;gap:6px}' +
    '.pill{border:1px solid #C6C7C9;background:#fff;color:#1F2328;border-radius:12px;padding:6px 12px;font-size:13px;font-weight:500;text-decoration:none;display:inline-flex;flex-direction:column;min-height:40px;box-sizing:border-box}' +
    '.pill small{font-size:11px;font-weight:400}.pill.on{background:#253C5A;border-color:#253C5A;color:#fff}' +
    '.print{margin-left:auto;background:#fff;color:#253C5A;border:1px solid #C6C7C9;border-radius:999px;padding:8px 16px;font-size:14px;font-weight:500;min-height:40px;font-family:inherit;cursor:pointer}' +
    '.ctl{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}.ctl .lbl{font-size:12px;font-weight:600;color:#4B5563}' +
    '.sw{display:inline-flex;gap:6px;align-items:center;border:1px solid #C6C7C9;background:#fff;color:#1F2328;border-radius:999px;padding:7px 14px;font-size:12px;font-weight:500;text-decoration:none;min-height:36px;box-sizing:border-box}' +
    '.sw.on{background:#253C5A;border-color:#253C5A;color:#fff}.sw i{width:10px;height:10px;border-radius:3px;border:1px solid}' +
    '.hint{font-size:12px;color:#374151;flex:1 1 320px}' +
    '.boardwrap{background:#fff;border:1px solid #D1D5DB;border-radius:12px;overflow-x:auto}.board{display:flex;min-width:100%;width:max-content}' +
    '.times{flex:none;width:70px;background:#F3F4F6;position:sticky;left:0;z-index:3}' +
    '.thead{height:84px;box-sizing:border-box;padding:8px 8px 0;display:flex;flex-direction:column;gap:5px}' +
    '.tn{display:flex;justify-content:space-between;align-items:baseline;gap:6px}.tn a{font-size:14px;font-weight:600;color:#1F2328;text-decoration:none}.tn span{font-size:10px;color:#4B5563}' +
    '.staff{display:flex;flex-wrap:wrap;gap:3px}.who{background:#253C5A;color:#fff;border-radius:5px;padding:2px 7px;font-size:11px;font-weight:500}' +
    '.nostaff{font-size:11px;color:#92400E;background:#FEF3C7;border-radius:5px;padding:2px 7px;text-decoration:none}' +
    '.lanes{display:grid;border-top:1px solid #253C5A;border-bottom:2px solid #253C5A}.lanes span{font-size:10px;font-weight:700;text-align:center;padding:3px 0;text-transform:uppercase}' +
    '.tcol .ts{box-sizing:border-box;text-align:right;padding-right:8px;font-size:10px;color:#4B5563}.tcol .ts.hr{font-size:11px;font-weight:700;color:#1F2328}.tcol .ts.br{background:#D5D8DD}' +
    '.team{flex:1 1 0;border-left:2px solid #253C5A;display:flex;flex-direction:column}.team.idle{flex:0 0 120px}.team.idle .lanes span{font-size:0;padding:8px 0}' +
    '.tbody{position:relative;background-image:linear-gradient(#E5E7EB 1px,transparent 1px)}' +
    '.brk{position:absolute;left:0;right:0;background:#D5D8DD}' +
    '.bar{position:absolute;box-sizing:border-box;border:1.5px solid;border-radius:3px;overflow:hidden;text-decoration:none;color:#1F2328;z-index:1}' +
    '.bar.cont{border-top-style:dashed}.bar.over{border-bottom:4px solid #C2410C}' +
    '.bar .ref{display:block;background:rgba(255,255,255,.9);font-size:10px;font-weight:700;text-align:center;line-height:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.bar.st-over .ref,.bar.st-notfound .ref{background:#DC2626;color:#fff}.bar.st-under .ref,.bar.st-noref .ref{background:#B45309;color:#fff}' +
    '.bar.st-approved .ref{background:#1D4ED8;color:#fff}' +
    '.bar.unappr{background:#FECACA !important;border-color:#DC2626 !important;border-width:2.5px}' +
    '.bar .ua{display:block;font-size:9px;font-weight:800;color:#7F1D1D;text-align:center;letter-spacing:.04em;line-height:12px}' +
    '.unbar{background:#FEE2E2;color:#7F1D1D;border:1px solid #FCA5A5;border-radius:10px;padding:10px 14px;font-size:13px;margin:0 0 10px}.unbar a{color:#7F1D1D;font-weight:600}' +
    '.bar .end{position:absolute;left:0;right:0;bottom:2px;font-size:10px;font-weight:700;text-align:center;line-height:12px}' +
    '.empty{position:absolute;left:8px;right:8px;top:12px;font-size:12px;color:#4B5563;text-align:center}' +
    '.tot{display:grid;border-top:2px solid #253C5A;text-align:center;font-size:12px;font-weight:700;background:#E9ECF0}.tot span{padding:5px 0}' +
    '.tfoot{padding:6px;display:flex;flex-direction:column;gap:4px}.tfoot .lab{font-size:11px;color:#374151}' +
    '.flag{display:block;background:#FFEDD5;color:#7C2D12;border-radius:6px;padding:3px 6px;font-size:10px;font-weight:600;line-height:13px}.flag.okf{background:#DCFCE7;color:#14532D}' +
    '.edit{font-size:11px;margin-top:2px}.none{padding:24px;color:#4B5563}' +
    '.note{font-size:12px;color:#4B5563;margin:10px 0 0}' +
    '.tbody[data-team]{cursor:cell}.slotmark{position:absolute;left:0;right:0;background:rgba(37,60,90,.22);outline:2px solid #253C5A;z-index:2;pointer-events:none}' +
    '.qp{position:fixed;z-index:20;width:340px;max-width:calc(100vw - 16px);background:#fff;border:1px solid #253C5A;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:12px;display:flex;flex-direction:column;gap:8px}' +
    '.qp[hidden]{display:none}.qph{display:flex;justify-content:space-between;align-items:center;font-size:15px}' +
    '.qph button{border:none;background:none;font-size:22px;line-height:1;cursor:pointer;color:#374151;min-width:32px;min-height:32px}' +
    '.qp input{font-family:inherit;font-size:15px;padding:9px 10px;border:1px solid #9CA3AF;border-radius:8px;box-sizing:border-box;width:100%}' +
    '.qpe{font-size:12px;color:#374151;display:flex;align-items:center;gap:8px}.qpe input{width:90px;padding:6px 8px;font-size:14px}' +
    '.qpr{display:flex;justify-content:space-between;gap:8px}.qpr .qpe input{width:72px}.qpe input.grey{background:#F3F4F6;color:#6B7280}' +
    '.qphn{font-size:11px;color:#4B5563;min-height:15px}.qphn.hi{color:#B91C1C;font-weight:600}' +
    '.qpm{font-size:12px;color:#374151;min-height:0}.qpm.bad{background:#FEE2E2;color:#7F1D1D;border-radius:8px;padding:8px}' +
    '.qpl{max-height:250px;overflow-y:auto;display:flex;flex-direction:column;gap:4px}' +
    '.qpl button{display:grid;grid-template-columns:auto 1fr auto;gap:2px 8px;align-items:baseline;text-align:left;font-family:inherit;border:1px solid #D1D5DB;background:#fff;border-radius:8px;padding:7px 9px;cursor:pointer;color:#1F2328}' +
    '.qpl button:hover:not(:disabled),.qpl button:focus-visible{border-color:#253C5A;background:#EFF4FA}.qpl button:disabled{background:#F3F4F6;color:#6B7280;cursor:not-allowed}' +
    '.qpl .r{font-weight:700;font-size:14px}.qpl .j{font-size:12px;color:#4B5563}.qpl .h{font-weight:700;font-size:13px;color:#1E3A8A}.qpl button:disabled .h{color:#6B7280}' +
    '.qpl .c{grid-column:1 / -1;font-size:11px;color:#4B5563}.qpl .c.late{color:#B91C1C;font-weight:600}.qpl .w{grid-column:1 / -1;font-size:11px;color:#4B5563}.none2{font-size:13px;color:#4B5563;padding:6px}' +
    '@media print{.top,.vsw,.ctl,.print,.bbar form,.days,.edit,.note,.qp,.slotmark,.team.idle{display:none}.main{padding:0}body{background:#fff}' +
    '.boardwrap{overflow:visible;border:none}.board{zoom:.62}@page{size:A3 landscape;margin:8mm}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}}' +
    '</style>';
  return { body: body, css: css };
}

module.exports = { renderBoard: renderBoard, layLane: layLane, workPieces: workPieces, BREAKS: BREAKS, viewSwitch: viewSwitch, SWITCH_CSS: SWITCH_CSS };

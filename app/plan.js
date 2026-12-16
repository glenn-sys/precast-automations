// Reo Planner: Plan screen (runs in the browser).
// Talks to the app's API: /api/plan, /api/search, /api/entries, /api/crew.
(function () {
  var DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var params = new URLSearchParams(location.search);
  var S = {
    week: params.get('week') || '',
    day: params.has('day') ? Number(params.get('day')) : 0,
    team: params.has('team') ? Number(params.get('team')) : 1,
    openId: params.has('entry') ? Number(params.get('entry')) : null,
    confirmDel: null,
    plan: null,
    q: '',
    search: null,
    sel: null,
    busy: false,
    crewEdit: null
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function r2(n) { return Math.round(Number(n) * 100) / 100; }
  function show(v) { return v === null || v === undefined || v === '' ? '–' : String(v); }
  function addDays(iso, n) { return new Date(new Date(iso).getTime() + n * 86400000).toISOString().slice(0, 10); }
  function dayLabel(d) {
    var dt = new Date(addDays(S.week, d));
    return DAY_NAMES[d] + ' ' + dt.getUTCDate() + '/' + (dt.getUTCMonth() + 1);
  }
  function castLabel(iso) {
    var dt = new Date(iso);
    return DAY_NAMES[(dt.getUTCDay() + 6) % 7] + ' ' + dt.getUTCDate() + '/' + (dt.getUTCMonth() + 1);
  }
  function teamName(id) {
    var t = (S.plan.teams || []).filter(function (x) { return x.id === id; })[0];
    return t ? t.name : 'Team ' + id;
  }
  function deptOf(id) { return id === S.plan.rules.cbTeamId ? 'C&B' : 'FIX'; }
  function shortTime(s) { return s ? (s.charAt(0) === '0' ? s.slice(1) : s) : ''; }

  function toast(msg, isErr) {
    var t = $('toast');
    t.textContent = msg;
    t.className = 'toast' + (isErr ? ' err' : '');
    t.style.display = 'block';
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.style.display = 'none'; }, isErr ? 7000 : 4000);
  }

  function api(method, url, body) {
    var opt = { method: method, headers: {} };
    if (body) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    return fetch(url, opt).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) throw new Error(j.error || 'Something went wrong.');
      return j.result;
    });
  }

  function syncUrl() {
    var u = '/?week=' + S.week + '&day=' + S.day + '&team=' + S.team + (S.openId ? '&entry=' + S.openId : '');
    history.replaceState(null, '', u);
    $('weekLink').href = '/week?week=' + S.week;
    $('boardLink').href = '/board?week=' + S.week + '&day=' + S.day;
  }

  // ---------- loading ----------
  function loadPlan() {
    return api('GET', '/api/plan?week=' + encodeURIComponent(S.week)).then(function (p) {
      S.plan = p;
      S.week = p.week;
      if (S.openId) {
        var e = p.entries.filter(function (x) { return x.id === S.openId; })[0];
        if (e) { S.day = e.day; S.team = e.team_id; } else { S.openId = null; }
      }
      renderAll();
    });
  }

  var searchTimer = null;
  function runSearch() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(function () {
      var url = '/api/search?week=' + S.week + '&team=' + S.team + '&q=' + encodeURIComponent(S.q);
      var asked = url;
      api('GET', url).then(function (r) {
        if (asked !== '/api/search?week=' + S.week + '&team=' + S.team + '&q=' + encodeURIComponent(S.q)) return;
        S.search = r;
        renderResults();
      }).catch(function (e) { toast(e.message, true); });
    }, 180);
  }

  // ---------- rendering ----------
  function entriesFor(day, team) {
    return S.plan.entries.filter(function (e) { return e.day === day && e.team_id === team; });
  }
  function sumBudget(list) {
    var t = 0;
    list.forEach(function (e) { t += Number(e.budget) || 0; });
    return r2(t);
  }

  function renderAll() {
    syncUrl();
    renderWeeks();
    renderDays();
    renderTeams();
    renderEntries();
    renderFlags();
    renderCrew();
    renderSel();
    $('searchLbl').textContent = '3 · Panel (from the Production Board, ' + (deptOf(S.team) === 'C&B' ? 'Cut & Bend' : 'Steel Fixing') + ' hours)';
  }

  function renderWeeks() {
    var html = '';
    S.plan.weeks.forEach(function (w) {
      var dt = new Date(w);
      html += '<option value="' + w + '"' + (w === S.week ? ' selected' : '') + '>Week of ' + dt.getUTCDate() + '/' + (dt.getUTCMonth() + 1) + '/' + dt.getUTCFullYear() + '</option>';
    });
    $('week').innerHTML = html;
    var i = S.plan.weeks.indexOf(S.week);
    $('prevWeek').disabled = i <= 0;
    $('nextWeek').disabled = i >= S.plan.weeks.length - 1;
  }

  function renderDays() {
    var html = '';
    for (var d = 0; d < 6; d++) {
      var list = S.plan.entries.filter(function (e) { return e.day === d; });
      html += '<button class="pill' + (d === S.day ? ' on' : '') + '" data-day="' + d + '" aria-pressed="' + (d === S.day) + '">' + dayLabel(d) +
        '<small>' + (list.length ? sumBudget(list) + ' hrs' : 'nothing yet') + '</small></button>';
    }
    $('days').innerHTML = html;
  }

  function renderTeams() {
    var html = '';
    S.plan.teams.forEach(function (t) {
      var list = entriesFor(S.day, t.id);
      html += '<button class="pill' + (t.id === S.team ? ' on' : '') + '" data-team="' + t.id + '" aria-pressed="' + (t.id === S.team) + '">' + esc(t.name) +
        '<small>' + (list.length ? list.length + ' · ' + sumBudget(list) + ' hrs' : '–') + '</small></button>';
    });
    $('teams').innerHTML = html;
  }

  function renderResults() {
    var box = $('results');
    if (!S.search) { box.innerHTML = '<div class="empty">Loading panels…</div>'; return; }
    var r = S.search;
    if (r.results.length === 0) {
      box.innerHTML = '<div class="empty">' + (S.q ? 'No panel on the Production Board matches. It has to be on the board before it can be planned.' : 'No panels scheduled to cast this week or the week either side.') + '</div>';
      return;
    }
    var html = '';
    if (r.outside) html += '<div class="note n-amber" style="border-radius:0">Not scheduled near this week. Showing the nearest matches anywhere on the board.</div>';
    r.results.forEach(function (o, i) {
      var on = S.sel && S.sel.ref === o.ref;
      var chip = '';
      if (o.full && !(o.planned > 0)) chip = '<span class="chip c-grey">Planned</span>';
      else if (!o.hrs) chip = '<span class="chip c-grey">No budget on the board</span>';
      if (o.planned > 0) {
        var tol = S.plan.rules.matchTolerance;
        if (o.planned > o.hrs + tol) chip = '<span class="chip c-over">Over: ' + o.planned + ' planned</span>';
        else if (o.left <= tol) chip = '<span class="chip c-grey">Fully planned</span>';
        else chip = '<span class="chip c-grey">' + o.planned + ' planned</span>';
      }
      html += '<button class="opt' + (on ? ' on' : '') + '" data-opt="' + i + '">' +
        '<span class="r">' + esc(o.ref) + '</span><span class="g">' + esc(o.job) + '</span>' +
        '<span class="g">Scheduled ' + castLabel(o.cast) + '</span>' +
        '<span class="g">' + (o.kg ? o.kg + ' kg' : '') + '</span>' +
        '<span class="h">' + o.hrs + ' hrs</span>' + chip + '</button>';
    });
    box.innerHTML = html;
  }

  function fieldsHtml(prefix, v) {
    function f(key, label, type, val, extra) {
      return '<label>' + label + '<input id="' + prefix + key + '" type="' + type + '" value="' + esc(val === null || val === undefined ? '' : val) + '"' + (extra || '') + '></label>';
    }
    return '<div class="fields">' +
      f('start', 'Start', 'time', v.start) +
      f('budget', 'Budget hrs' + (v.locked ? ' (from the board)' : ''), 'number', v.budget, ' step="0.01" min="0" inputmode="decimal"' + (v.locked ? ' readonly style="background:#F3F4F6;color:#4B5563"' : '')) +
      f('est', 'Est hrs', 'number', v.est, ' step="0.01" min="0" inputmode="decimal"') +
      f('actual', 'Actual hrs', 'number', v.actual, ' step="0.01" min="0" inputmode="decimal"') +
      (v.rework ? f('rework', 'Rework hrs', 'number', v.rework, ' step="0.01" min="0" inputmode="decimal"') : '') + // new rework goes in on the Board, with its reason
      f('kg', 'KG', 'number', v.kg, ' step="0.01" min="0" inputmode="decimal"') +
      '</div>';
  }

  function readFields(prefix) {
    var o = {};
    ['start', 'budget', 'est', 'actual', 'rework', 'kg'].forEach(function (k) { if ($(prefix + k)) o[k] = $(prefix + k).value; });
    var why = $(prefix + 'reason');
    if (why && why.value.trim()) o.reason = why.value.trim();
    return o;
  }

  // Over budget: the entry still saves, but stays UNAPPROVED until Paul approves it. A reason helps him decide.
  function reasonHtml(prefix, show) {
    show = show && S.plan.rules.approvals;
    return '<div class="reason" id="' + prefix + 'reasonBox"' + (show ? '' : ' style="display:none"') + '><label>Why the extra hours? (goes to Paul with the request)' +
      '<input id="' + prefix + 'reason" maxlength="400" placeholder="e.g. cage redone after drawing change"></label></div>';
  }
  function isOver(planned, adding, board) {
    return r2(planned + (Number(adding) || 0)) - board > S.plan.rules.matchTolerance;
  }

  // Where else this Ref is planned this week (same dept)
  function plannedElsewhere(ref, dept, exceptId) {
    var key = String(ref).trim().toUpperCase();
    return S.plan.entries.filter(function (e) {
      return e.dept === dept && e.id !== exceptId && String(e.ref).trim().toUpperCase() === key && key !== '';
    });
  }

  function liveNote(planned, adding, board) {
    var total = r2(planned + (Number(adding) || 0));
    var diff = r2(total - board);
    var tol = S.plan.rules.matchTolerance;
    if (Math.abs(diff) <= tol) return '<div class="note n-green">Week total ' + total + ' hrs matches the Production Board budget of ' + board + ' hrs.</div>';
    if (diff > 0) return '<div class="note n-red"><b>Over budget.</b> Week total would be ' + total + ' hrs against ' + board + ' hrs on the Production Board (+' + diff + '). ' +
      (S.plan.rules.approvals ? 'It will save, but stay red as <b>UNAPPROVED</b> until Paul approves the extra hours.' : '') + '</div>';
    return '<div class="note n-amber">Week total ' + total + ' hrs of ' + board + ' hrs budget. ' + r2(-diff) + ' hrs still to plan.</div>';
  }

  function renderSel() {
    var box = $('selBox');
    var sel = S.sel;
    var target = dayLabel(S.day) + ' · ' + teamName(S.team);
    if (!sel) { box.innerHTML = ''; return; }
    var dept = deptOf(S.team);
    if (sel === 'noref') {
      box.innerHTML = '<div class="sel"><div><div style="font-size:12px;color:#4B5563">New entry</div>' +
        '<div style="font-size:18px;font-weight:600">No Ref yet</div></div>' +
        '<div class="note n-amber">This will be flagged until it has a Ref from the Production Board.</div>' +
        fieldsHtml('n_', { budget: '' }) +
        '<div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn" id="addBtn">Add to ' + esc(target) + '</button><button class="btn2" id="cancelSel">Cancel</button></div></div>';
      return;
    }
    var others = plannedElsewhere(sel.ref, dept, null);
    var planned = 0;
    others.forEach(function (e) { planned += Number(e.budget) || 0; });
    planned = r2(planned);
    var prefill = sel.left !== undefined ? sel.left : r2(Math.max(0, sel.hrs - planned));
    var where = others.map(function (e) { return dayLabel(e.day) + ' ' + teamName(e.team_id) + ' (' + e.budget + ')'; }).join(', ');
    box.innerHTML = '<div class="sel">' +
      '<div style="display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start">' +
      '  <div style="flex:1 1 220px"><div style="font-size:12px;color:#4B5563">Selected</div>' +
      '  <div style="font-size:18px;font-weight:600">' + esc(sel.ref) + ' <span style="font-weight:500;color:#4B5563">· job ' + esc(sel.job) + '</span></div>' +
      '  <div style="font-size:13px;color:#4B5563">Scheduled to cast ' + castLabel(sel.cast) + (sel.kg ? ' · ' + sel.kg + ' kg reo' : '') + '</div></div>' +
      '  <div><div style="font-size:12px;color:#4B5563">Production Board budget (' + dept + ')</div>' +
      '  <div style="font-size:22px;font-weight:700;color:#253C5A">' + sel.hrs + ' hrs</div></div>' +
      '</div>' +
      (sel.where || others.length ? '<div class="note n-grey">Already planned: ' + esc(sel.where || where) + '. Budget below is what\'s left.</div>' : '') +
      (sel.outside ? '<div class="note n-amber">Cast date is outside this week ±1. Check it\'s the right panel.</div>' : '') +
      fieldsHtml('n_', { budget: prefill, locked: true }) +
      '<div id="liveNote">' + liveNote(planned, prefill, sel.hrs) + '</div>' +
      reasonHtml('n_', isOver(planned, prefill, sel.hrs)) +
      '<div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn" id="addBtn">Add to ' + esc(target) + '</button><button class="btn2" id="cancelSel">Cancel</button></div>' +
      '</div>';
    $('n_budget').addEventListener('input', function () {
      $('liveNote').innerHTML = liveNote(planned, $('n_budget').value, sel.hrs);
      $('n_reasonBox').style.display = S.plan.rules.approvals && isOver(planned, $('n_budget').value, sel.hrs) ? '' : 'none';
    });
  }

  function savedMsg(r, what) {
    var q = r.request;
    if (q && q.status === 'pending') return (r.ref || 'Entry') + ' ' + what + ' as UNAPPROVED: ' + q.extra + ' hrs over the Production Board. Sent to Paul for approval.';
    if (q && q.status === 'declined') return (r.ref || 'Entry') + ' ' + what + '. Still over budget: Paul declined the extra hours, so it stays red.';
    return null;
  }

  function chipFor(e) {
    var ck = S.plan.checks[e.check];
    if (!ck) return '';
    return '<span class="chip c-' + ck.status + '" title="' + esc(ck.label) + '">' + esc(ck.status === 'match' ? 'Match' : ck.label) + '</span>';
  }

  function renderEntries() {
    var list = entriesFor(S.day, S.team);
    $('dtLabel').textContent = dayLabel(S.day) + ' · ' + teamName(S.team);
    $('dtTotal').textContent = sumBudget(list) + ' hrs planned';
    if (list.length === 0) {
      $('entries').innerHTML = '<div style="color:#4B5563;font-size:14px;padding:6px 0">Nothing planned yet for this team and day.</div>';
      return;
    }
    var html = '';
    list.forEach(function (e) {
      var open = e.id === S.openId;
      var ck = S.plan.checks[e.check];
      var unappr = ck && ck.needsApproval;
      html += '<div class="entry' + (open ? ' open' : '') + (unappr ? ' unappr' : '') + '">' +
        '<div class="row"><div style="flex:1;min-width:140px"><b>' + esc(e.ref || '(no Ref)') + '</b>' +
        (ck && ck.job ? ' <span style="color:#4B5563">· ' + esc(ck.job) + '</span>' : '') + '</div>' + chipFor(e) +
        (open ? '' : '<button class="btn2" data-edit="' + e.id + '" aria-label="Edit ' + esc(e.ref || 'entry') + '">Edit</button>') + '</div>';
      if (!open) {
        html += '<div class="nums">' + (e.start ? 'Start ' + shortTime(e.start) + ' · ' : '') + 'Budget ' + show(e.budget) + ' · Est ' + show(e.est) +
          ' · Actual ' + show(e.actual) + ' · Rework ' + show(e.rework) + ' · KG ' + show(e.kg) + '</div>';
      } else {
        if (ck && ck.status !== 'match' && ck.status !== 'noref' && ck.status !== 'notfound') {
          var cls = ck.status === 'over' ? 'n-red' : (ck.status === 'approved' ? 'n-blue' : 'n-amber');
          var extra = '';
          if (unappr && ck.approval === 'declined') extra = ' <b>Paul declined the extra hours' + (ck.request && ck.request.note ? ': “' + esc(ck.request.note) + '”' : '') + '.</b> Bring it back within budget, or give a new reason to ask again.';
          else if (unappr) extra = ' <b>UNAPPROVED:</b> waiting for Paul.';
          else if (ck.status === 'approved') extra = ' Paul approved up to ' + ck.request.planned + ' hrs.';
          html += '<div class="note ' + cls + '">This Ref this week: ' + ck.planned + ' hrs planned, ' + ck.board + ' hrs on the Production Board.' + extra + '</div>';
        }
        html += fieldsHtml('e_', Object.assign({}, e, { locked: !!e.ref }));
        if (unappr) html += reasonHtml('e_', true);
        if (S.confirmDel === e.id) {
          html += '<div class="note n-red" style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">Remove this entry? <button class="btn3" data-del-yes="' + e.id + '">Yes, remove</button><button class="btn2" data-del-no="1">No</button></div>';
        } else {
          html += '<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn" data-save="' + e.id + '" style="padding:8px 16px;min-height:40px">Save</button>' +
            '<button class="btn2" data-close="1">Cancel</button><button class="btn3" data-del="' + e.id + '" style="margin-left:auto">Remove</button></div>';
        }
        html += '<div style="font-size:11px;color:#6B7280">' + (e.source === 'history' ? 'Loaded from the workbook' : 'Entered on this screen by ' + esc(e.created_by)) + '</div>';
      }
      html += '</div>';
    });
    $('entries').innerHTML = html;
  }

  function renderFlags() {
    var c = S.plan.counts || {};
    $('counts').innerHTML =
      '<span class="chip c-match">' + (c.match || 0) + ' match</span>' +
      '<span class="chip c-over">' + (c.over || 0) + ' over' + (c.unapproved ? ' (' + c.unapproved + ' unapproved)' : '') + '</span>' +
      (S.plan.rules.approvals ? '<span class="chip c-approved">' + (c.approved || 0) + ' approved over</span>' : '') +
      '<span class="chip c-under">' + (c.under || 0) + ' under</span>' +
      '<span class="chip c-notfound">' + (c.notfound || 0) + ' not on board</span>' +
      '<span class="chip c-noref">' + (c.noref || 0) + ' no Ref</span>';
    var rank = { over: 0, notfound: 1, noref: 2, approved: 3, under: 4 };
    var list = Object.keys(S.plan.checks).map(function (k) { return S.plan.checks[k]; })
      .filter(function (g) { return g.status !== 'match'; })
      .sort(function (a, b) { return rank[a.status] - rank[b.status] || String(a.ref).localeCompare(String(b.ref)); });
    if (list.length === 0) {
      $('flags').innerHTML = S.plan.entries.length ? '<div class="note n-green">Everything planned this week matches the Production Board.</div>' : '';
      return;
    }
    var html = '';
    list.forEach(function (g, i) {
      var detail = g.status === 'over' || g.status === 'under' ? g.planned + ' planned · ' + g.board + ' on board' :
        g.status === 'notfound' ? g.planned + ' hrs planned' : g.planned + ' hrs, ' + dayLabel(g.where[0].day) + ' ' + teamName(g.where[0].team_id);
      html += '<button class="flag" data-flag="' + i + '"><span class="chip c-' + g.status + '">' + esc(g.status === 'notfound' ? 'Not on board' : g.label) + '</span>' +
        '<span><b>' + esc(g.ref || '(no Ref)') + '</b> <span style="color:#6B7280">' + g.dept + '</span><br><span style="color:#4B5563">' + esc(detail) + '</span></span></button>';
    });
    $('flags').innerHTML = html;
    renderFlags.list = list;
  }

  // ---------- staff on this team this day ----------
  function crewFor(day, team) {
    var c = (S.plan.crew || []).filter(function (x) { return x.day === day && x.team_id === team; })[0];
    return c ? c.members : [];
  }

  function renderCrew() {
    $('crewLabel').textContent = 'Staff · ' + dayLabel(S.day) + ' · ' + teamName(S.team);
    if (!S.crewEdit) S.crewEdit = crewFor(S.day, S.team).map(function (m) { return { name: m.name, labour: m.labour }; });
    var list = S.crewEdit;
    var html = '';
    list.forEach(function (m, i) {
      html += '<div class="crow"><input class="cn" data-crew-name="' + i + '" value="' + esc(m.name) + '" placeholder="Name" aria-label="Name ' + (i + 1) + '" maxlength="100">' +
        '<input class="cl" data-crew-labour="' + i + '" type="number" step="0.25" min="0" max="24" inputmode="decimal" value="' + esc(m.labour === null || m.labour === undefined ? '' : m.labour) + '" placeholder="Labour hrs" aria-label="Labour hours for ' + esc(m.name || 'person ' + (i + 1)) + '">' +
        '<button class="btn2" data-crew-del="' + i + '" aria-label="Remove ' + esc(m.name || 'person') + '">✕</button></div>';
    });
    if (!list.length) html += '<div style="color:#92400E;font-size:13px;margin-bottom:8px">No staff set. Budget hours won\'t be split on the Board view.</div>';
    var n = list.filter(function (m) { return String(m.name || '').trim(); }).length;
    html += '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button class="btn2" id="crewAdd">+ Add person</button>' +
      '<button class="btn" id="crewSave" style="padding:8px 18px;min-height:40px">Save staff</button>' +
      '<span style="font-size:12px;color:#4B5563">' + (n ? n + (n === 1 ? ' person: budget not split' : ' people: budget split ' + n + ' ways') : '') + '</span></div>';
    $('crewBox').innerHTML = html;
  }

  function saveCrew() {
    if (S.busy) return;
    S.busy = true;
    api('PUT', '/api/crew', { week: S.week, day: S.day, team_id: S.team, members: S.crewEdit }).then(function (r) {
      toast('Staff saved for ' + dayLabel(S.day) + ' · ' + teamName(S.team) + ' (' + r.members.length + '). Change logged.');
      S.crewEdit = null;
      return loadPlan();
    }).catch(function (e) { toast(e.message, true); }).then(function () { S.busy = false; });
  }

  // ---------- actions ----------
  function setDayTeam(day, team) {
    S.day = day; S.team = team; S.openId = null; S.confirmDel = null; S.crewEdit = null;
    var deptChanged = S.sel && S.sel !== 'noref' && S.search && S.search.dept !== deptOf(team);
    if (deptChanged) S.sel = null;
    renderAll();
    runSearch();
  }

  function changeWeek(w) {
    S.week = w; S.openId = null; S.sel = null; S.search = null; S.confirmDel = null; S.crewEdit = null;
    loadPlan().then(runSearch).catch(function (e) { toast(e.message, true); });
  }

  function addEntry() {
    if (S.busy) return;
    var d = readFields('n_');
    d.week = S.week; d.day = S.day; d.team_id = S.team;
    d.ref = S.sel === 'noref' ? '' : S.sel.ref;
    S.busy = true;
    api('POST', '/api/entries', d).then(function (r) {
      var warn = savedMsg(r, 'saved');
      toast(warn || (r.ref || 'Entry') + ' added to ' + dayLabel(S.day) + ' · ' + teamName(S.team) + ' (' + r.budget + ' hrs). Saved and logged.', !!warn);
      S.sel = null; S.q = ''; $('search').value = '';
      return loadPlan().then(runSearch);
    }).catch(function (e) { toast(e.message, true); }).then(function () { S.busy = false; });
  }

  function saveEntry(id) {
    if (S.busy) return;
    S.busy = true;
    api('PUT', '/api/entries/' + id, readFields('e_')).then(function (r) {
      var warn = savedMsg(r, 'saved');
      toast(warn || (r.ref || 'Entry') + ' saved. Change logged.', !!warn);
      S.openId = null;
      return loadPlan().then(runSearch);
    }).catch(function (e) { toast(e.message, true); }).then(function () { S.busy = false; });
  }

  function removeEntry(id) {
    if (S.busy) return;
    S.busy = true;
    api('DELETE', '/api/entries/' + id).then(function () {
      toast('Entry removed. Change logged.');
      S.openId = null; S.confirmDel = null;
      return loadPlan().then(runSearch);
    }).catch(function (e) { toast(e.message, true); }).then(function () { S.busy = false; });
  }

  // ---------- events ----------
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.day !== undefined) { setDayTeam(Number(b.dataset.day), S.team); return; }
    if (b.dataset.team !== undefined) { setDayTeam(S.day, Number(b.dataset.team)); return; }
    if (b.dataset.opt !== undefined) {
      S.sel = S.search.results[Number(b.dataset.opt)];
      renderResults(); renderSel();
      var inp = $('n_budget'); if (inp) inp.focus();
      return;
    }
    if (b.id === 'noRef') { S.sel = 'noref'; renderResults(); renderSel(); $('n_budget').focus(); return; }
    if (b.id === 'cancelSel') { S.sel = null; renderResults(); renderSel(); return; }
    if (b.id === 'addBtn') { addEntry(); return; }
    if (b.id === 'crewAdd') { S.crewEdit.push({ name: '', labour: null }); renderCrew(); var ins = document.querySelectorAll('[data-crew-name]'); if (ins.length) ins[ins.length - 1].focus(); return; }
    if (b.id === 'crewSave') { saveCrew(); return; }
    if (b.dataset.crewDel !== undefined) { S.crewEdit.splice(Number(b.dataset.crewDel), 1); renderCrew(); return; }
    if (b.id === 'prevWeek' || b.id === 'nextWeek') {
      var i = S.plan.weeks.indexOf(S.week) + (b.id === 'prevWeek' ? -1 : 1);
      if (i >= 0 && i < S.plan.weeks.length) changeWeek(S.plan.weeks[i]);
      return;
    }
    if (b.dataset.edit) { S.openId = Number(b.dataset.edit); S.confirmDel = null; syncUrl(); renderEntries(); return; }
    if (b.dataset.close) { S.openId = null; S.confirmDel = null; syncUrl(); renderEntries(); return; }
    if (b.dataset.save) { saveEntry(Number(b.dataset.save)); return; }
    if (b.dataset.del) { S.confirmDel = Number(b.dataset.del); renderEntries(); return; }
    if (b.dataset.delNo) { S.confirmDel = null; renderEntries(); return; }
    if (b.dataset.delYes) { removeEntry(Number(b.dataset.delYes)); return; }
    if (b.dataset.flag !== undefined) {
      var g = renderFlags.list[Number(b.dataset.flag)];
      var w = g.where[0];
      S.day = w.day; S.team = w.team_id; S.openId = w.id; S.confirmDel = null; S.crewEdit = null;
      renderAll(); runSearch();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  });

  $('week').addEventListener('change', function () { changeWeek(this.value); });
  $('search').addEventListener('input', function () { S.q = this.value; runSearch(); });
  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (t.dataset && t.dataset.crewName !== undefined) S.crewEdit[Number(t.dataset.crewName)].name = t.value;
    if (t.dataset && t.dataset.crewLabour !== undefined) S.crewEdit[Number(t.dataset.crewLabour)].labour = t.value;
  });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && ev.target && ev.target.id && ev.target.id.indexOf('n_') === 0) { ev.preventDefault(); addEntry(); }
    if (ev.key === 'Enter' && ev.target && ev.target.id && ev.target.id.indexOf('e_') === 0 && S.openId) { ev.preventDefault(); saveEntry(S.openId); }
    if (ev.key === 'Enter' && ev.target && ev.target.dataset && (ev.target.dataset.crewName !== undefined || ev.target.dataset.crewLabour !== undefined)) { ev.preventDefault(); saveCrew(); }
  });

  loadPlan().then(runSearch).catch(function (e) { toast(e.message, true); });
})();

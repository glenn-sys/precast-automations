// Supervisors: who's on and what they're on, and the hours against each job.
let tab = 'team';
let day = '';
let from = '';
let only = null; // which team to show: starts on the supervisor's own, '' = everyone
let timer = null;
let reoWeek = '';

// The photo and where they were, side by side. The map only loads when someone opens the person.
function place(p, t, what, photo) {
  const d = 0.0025;
  const box = p ? [p.lng - d * 1.6, p.lat - d, p.lng + d * 1.6, p.lat + d].map(function (n) { return n.toFixed(6); }).join('%2C') : '';
  return '<figure><figcaption><strong>' + what + ' at ' + clockTime(t) + '</strong></figcaption><div class="pair">' + (photo ? '<img src="/api/photo/' + photo + '" alt="Photo">' : '') +
    (p ? '<iframe title="Map of where they were" data-src="https://www.openstreetmap.org/export/embed.html?bbox=' + box + '&amp;layer=mapnik&amp;marker=' + p.lat + '%2C' + p.lng + '"></iframe>' : '<div class="nomap">No location. Their phone didn\'t share it.</div>') + '</div>' +
    (p ? '<p class="small"><a target="_blank" rel="noopener" href="https://www.google.com/maps?q=' + p.lat + ',' + p.lng + '">Open in Google Maps</a> <span class="mute">Accurate to ' + p.accuracy + ' m</span></p>' : '') + '</figure>';
}
function person(s) {
  const cur = s.tasks[s.tasks.length - 1];
  const late = s.status === 'needs_finish';
  return '<details class="person" data-id="' + s.id + '"><summary><img class="face" src="/api/photo/' + s.in_photo + '" alt=""><div><strong>' + esc(s.name) + '</strong><span>' + (only || !teamName(s.team) ? '' : esc(teamName(s.team)) + ' · ') +
    (late ? 'Clocked in ' + dayName(s.started) + ', ' + clockTime(s.started) : clockTime(s.started) + (s.ended ? ' to ' + clockTime(s.ended) : '')) + '</span>' + '<span class="see">' + (s.in_place ? 'Photo and location' : 'Photo, no location') + '</span></div>' +
    '<div class="what"><strong>' + esc(s.status === 'done' ? s.tasks.length + (s.tasks.length === 1 ? ' task' : ' tasks') : taskTitle(cur)) + '</strong><span>' + esc(s.status === 'done' ? s.tasks.map(taskTitle).join(', ') : taskSub(cur) + (late ? '' : ' · ' + hm(nowMs() - new Date(cur.started)))) + '</span></div>' +
    '<div class="hrs"><strong>' + (late ? '–' : hm(workedMs(s))) + '</strong></div></summary>' +
    '<div class="more"><div class="where">' + place(s.in_place, s.started, 'Clocked in', s.in_photo) + (s.ended && !s.fixed_by ? place(s.out_place, s.ended, 'Clocked out', s.out_photo) : '') + '</div>' + (late ? '' : dayBar(s)) + taskList(s, editButtons) +
    (s.fixed_by ? '<p class="mute">Finish time set by ' + esc(s.fixed_by) + ': ' + esc(s.fixed_reason) + '</p>' : '') + '</div></details>' +
    (late ? '<form class="fix person" data-fix="' + s.id + '"><label>Finished at<input class="field" type="time" name="time" required></label><label class="why">Why<input class="field" name="reason" maxlength="400" placeholder="e.g. Phone was flat" required></label><button class="btn">Set finish time</button><p class="note err" hidden style="width:100%"></p></form>' : '');
}
const editButtons = function (t) {
  return '<span class="acts"><button data-vary="' + t.id + '">' + (t.variation ? 'Back to normal hours' : 'Mark as variation') + '</button><button data-move="' + t.id + '" data-type="' + esc(t.work_type) + '">Wrong task?</button></span>';
};
let editing = false; // stops the page refreshing under someone's fingers
// Marking a variation and fixing a wrong task both happen right under the task.
function wireTasks() {
  const open = function (b, html) {
    document.querySelectorAll('.edit').forEach(function (x) { x.remove(); });
    editing = true;
    b.closest('li').insertAdjacentHTML('afterend', '<li class="edit"><div>' + html + '<p class="note err" hidden></p></div></li>');
    const box = document.querySelector('.edit');
    box.querySelector('.cancel').onclick = function () { editing = false; box.remove(); };
    box.save = async function (body) {
      try { await api('/api/entries/' + (b.dataset.vary || b.dataset.move), body); editing = false; draw(); }
      catch (e) { const m = box.querySelector('.note'); m.textContent = e.message; m.hidden = false; }
    };
    return box;
  };
  document.querySelectorAll('[data-vary]').forEach(function (b) {
    b.onclick = async function () {
      if (b.textContent.indexOf('Back') === 0) { try { await api('/api/entries/' + b.dataset.vary, { hours_kind: 'normal' }); } catch (e) { /* the redraw shows how it really is */ } return draw(); }
      const box = open(b, '<form class="stack"><input class="field" maxlength="200" placeholder="What\'s the variation? e.g. Extra cast-ins" aria-label="What\'s the variation" required><span class="row"><button class="btn">Save as variation</button><button type="button" class="linkish cancel">Cancel</button></span></form>');
      box.querySelector('input').focus();
      box.querySelector('form').onsubmit = function (e) { e.preventDefault(); box.save({ hours_kind: 'variation', variation_note: box.querySelector('input').value }); };
    };
  });
  document.querySelectorAll('[data-move]').forEach(function (b) {
    b.onclick = function () {
      let type = b.dataset.type; let turn = 0; let wait = null;
      const box = open(b, '<div class="stack"><div class="types">' + Object.keys(TYPE_NAMES).map(function (k) { return '<button data-t="' + esc(k) + '">' + esc(TYPE_NAMES[k]) + '</button>'; }).join('') + '</div><input class="field" placeholder="Panel or job number" aria-label="Panel or job number" autocomplete="off"><ul class="picks"></ul><button type="button" class="linkish cancel">Cancel</button></div>');
      const find = async function () {
        box.querySelectorAll('[data-t]').forEach(function (x) { x.setAttribute('aria-pressed', String(x.dataset.t === type)); });
        const mine = ++turn;
        let r;
        try { r = await api('/api/work?type=' + encodeURIComponent(type) + '&q=' + encodeURIComponent(box.querySelector('input').value.trim())); } catch (e) { return; }
        if (mine !== turn) return;
        const list = r.jobs.map(function (j) { return { kind: 'job', job: j.job }; }).concat(r.panels).slice(0, 8);
        box.querySelector('.picks').innerHTML = list.map(function (p, i) { return '<li><button data-i="' + i + '"><div><strong>' + esc(p.ref || 'Job ' + p.job) + '</strong><span>' + (p.ref ? 'Job ' + esc(p.job) + ' · Casts ' + esc(castDay(p.cast)) : 'The whole job, no one panel') + '</span></div></button></li>'; }).join('') || '<li class="mute">Nothing matches.</li>';
        box.querySelectorAll('[data-i]').forEach(function (x) { x.onclick = function () { const p = list[x.dataset.i]; box.save({ task: { kind: p.kind, ref: p.ref, job: p.job, cast: p.cast, work_type: type } }); }; });
      };
      box.querySelectorAll('[data-t]').forEach(function (x) { x.onclick = function () { type = x.dataset.t; find(); }; });
      box.querySelector('input').oninput = function () { clearTimeout(wait); wait = setTimeout(find, 200); };
      find();
    };
  });
}
async function team() {
  const r = await api('/api/crew' + (day ? '?day=' + day : ''));
  setNow(r.now); setTypes(r.work_types); TEAMS = r.teams; day = r.day; $('tabPay').hidden = r.role !== 'manager';
  if (only === null) only = r.my_team || '';
  const inTeam = function (x) { return !only || x.team === only; };
  ['on', 'unfinished', 'done', 'not_in'].forEach(function (k) { r[k] = r[k].filter(inTeam); });
  if (tab !== 'team') return;
  const open = Array.prototype.map.call(document.querySelectorAll('details[open]'), function (d) { return d.dataset.id; });
  const box = function (title, list, none) { return list.length || none ? '<section class="panel"><h2>' + title + (list.length ? ' (' + list.length + ')' : '') + '</h2>' + (list.map(person).join('') || '<p class="empty">' + none + '</p>') + '</section>' : ''; };
  $('main').innerHTML = '<div class="row"><h1>' + (r.is_today ? 'Today, ' : '') + esc(castDay(day)) + '</h1><button class="step" id="prev" aria-label="Day before">‹</button><button class="step" id="next" aria-label="Day after"' + (r.is_today ? ' disabled' : '') + '>›</button></div>' +
    '<div class="types" role="group" aria-label="Team">' + [{ id: '', name: 'Everyone' }].concat(TEAMS).map(function (t) { return '<button data-team="' + t.id + '" aria-pressed="' + (t.id === only) + '">' + esc(t.name) + '</button>'; }).join('') + '</div>' +
    box('Needs a finish time', r.unfinished) + (r.is_today ? box('On the clock', r.on, 'No one is clocked in right now.') : '') + box('Finished', r.done, r.is_today ? '' : 'No shifts that day.') +
    (r.not_in.length ? '<section class="panel"><h2>Not clocked in' + (r.is_today ? ' today' : '') + ' (' + r.not_in.length + ')</h2><p class="empty">' + r.not_in.map(function (p) { return esc(p.name); }).join(', ') + '</p></section>' : '');
  document.querySelectorAll('details.person').forEach(function (d) { d.ontoggle = function () { if (d.open) d.querySelectorAll('iframe[data-src]').forEach(function (f) { f.src = f.dataset.src; f.removeAttribute('data-src'); }); }; });
  open.forEach(function (id) { const d = document.querySelector('details[data-id="' + id + '"]'); if (d) d.open = true; });
  wireTasks();
  document.querySelectorAll('[data-team]').forEach(function (b) { b.onclick = function () { only = b.dataset.team; draw(); }; });
  $('prev').onclick = function () { day = isoPlus(day, -1); draw(); };
  $('next').onclick = function () { day = isoPlus(day, 1); draw(); };
  document.querySelectorAll('form[data-fix]').forEach(function (f) {
    f.onsubmit = async function (e) {
      e.preventDefault();
      const b = f.querySelector('button');
      b.disabled = true;
      try { await api('/api/shifts/' + f.dataset.fix + '/finish', { time: f.time.value, reason: f.reason.value }); draw(); }
      catch (x) { const m = f.querySelector('.note'); m.textContent = x.message; m.hidden = false; b.disabled = false; }
    };
  });
}
async function jobs() {
  const r = await api('/api/hours' + (from ? '?from=' + from : ''));
  if (tab !== 'jobs') return;
  from = r.from;
  const groups = {};
  r.rows.forEach(function (x) { (groups[x.job] = groups[x.job] || []).push(x); });
  const sum = function (l) { return l.reduce(function (n, x) { return n + x.ms; }, 0); };
  $('main').innerHTML = '<div class="row"><h1>' + hm(r.total_ms) + '</h1><button class="step" id="prev" aria-label="Week before">‹</button><button class="step" id="next" aria-label="Week after">›</button></div><p class="mute" style="margin-top:-20px">' + esc(castDay(r.from)) + ' to ' + esc(castDay(r.to)) + (r.variation_ms ? ' · <span class="vary">' + hm(r.variation_ms) + ' of it variations</span>' : '') + '</p>' +
    (r.waiting ? '<p class="note">' + r.waiting + (r.waiting === 1 ? ' shift needs' : ' shifts need') + ' a finish time on the Team tab. Those hours aren\'t counted here yet.</p>' : '') +
    '<section class="panel" style="overflow-x:auto">' + (r.rows.length ? '<table><thead><tr><th>Panel or task</th><th>Work</th><th class="n">People</th><th class="n">Hours</th></tr></thead><tbody>' + Object.keys(groups).sort(function (a, b) { return (a === '') - (b === '') || (a < b ? -1 : 1); }).map(function (j) {
      return '<tr class="job"><td colspan="3">' + (j ? 'Job ' + esc(j) : 'Not on a job') + '</td><td class="n">' + hm(sum(groups[j])) + '</td></tr>' + groups[j].map(function (x) {
        return '<tr><td>' + esc(x.ref || x.note || 'Whole job') + (x.variation ? '<span class="vary">Variation: ' + esc(x.variation) + '</span>' : '') + '</td><td>' + esc(TYPE_NAMES[x.work_type] || x.work_type) + '</td><td class="n">' + x.people + '</td><td class="n">' + hm(x.ms) + '</td></tr>';
      }).join('');
    }).join('') + '</tbody></table>' : '<p class="empty" style="padding-top:18px">No hours that week.</p>') + '</section>';
  $('prev').onclick = function () { from = isoPlus(from, -7); draw(); };
  $('next').onclick = function () { from = isoPlus(from, 7); draw(); };
}
const hrs = function (n) { return String(Math.round(n * 10) / 10); };
async function reo() {
  const r = await api('/api/reo-forecast' + (reoWeek ? '?week=' + reoWeek : ''));
  if (tab !== 'reo') return;
  reoWeek = r.from;
  const diff = function (p) { return p.left < -0.1 ? '<strong class="over">' + hrs(-p.left) + ' over</strong>' : p.left <= 0.1 ? '<strong>On forecast</strong>' : '<strong>' + hrs(p.left) + ' left</strong>'; };
  const meter = function (p) { return '<div class="meter' + (p.left < -0.1 ? ' is-over' : '') + '" aria-hidden="true"><i style="width:' + (p.forecast > 0 ? Math.min(100, p.clocked / p.forecast * 100) : p.clocked > 0 ? 100 : 0) + '%"></i></div>'; };
  const notes = function (p) {
    return [p.on_now.length ? '<span class="why">On it now: ' + p.on_now.map(esc).join(', ') + '</span>' : p.last_day ? '<span>Last worked ' + esc(castDay(p.last_day)) + '</span>' : '',
      p.missed ? '<span class="missing">Cast day has passed and no one clocked any hours on it</span>' : '', p.waiting ? '<span class="missing">' + hrs(p.waiting) + ' hrs waiting for Paul\'s approval</span>' : '',
      p.rework ? '<span>' + hrs(p.rework) + ' hrs of rework on the Reo board, not in the forecast</span>' : ''].join('');
  };
  const name = function (p) { return '<strong>' + esc(p.ref) + '</strong><span>' + (p.job ? 'Job ' + esc(p.job) : 'Not on the Production Board') + (p.work_type === 'C&B' ? ' · Cut & bend' : '') + (p.cast ? ' · Casts ' + esc(castDay(p.cast)) : '') + '</span>'; };
  $('main').innerHTML = '<div class="row"><h1>Week of ' + esc(castDay(r.from)) + '</h1><button class="step" id="prev" aria-label="Week before">‹</button><button class="step" id="next" aria-label="Week after">›</button></div>' +
    '<p class="sum"><strong>' + hrs(r.clocked) + '</strong> of <strong>' + hrs(r.forecast) + '</strong> forecast hours clocked' + (r.over ? ', <strong class="over">' + r.over + (r.over === 1 ? ' panel' : ' panels') + ' over</strong>' : '') + '</p>' +
    '<section class="panel"><h2>Planned on the Reo board</h2>' + (r.panels.map(function (p) {
      return '<div class="fc"><div>' + name(p) + '<span>Planned ' + p.planned.map(function (x) { return esc(castDay(x.day)) + ', ' + esc(x.team); }).filter(function (x, i, l) { return l.indexOf(x) === i; }).join(' and ') + '</span>' + notes(p) + '</div>' +
        '<div class="use"><span>' + hrs(p.clocked) + ' of ' + hrs(p.forecast) + ' hrs</span>' + meter(p) + '</div><div class="diff">' + diff(p) + '</div></div>';
    }).join('') || '<p class="empty">Nothing planned that week.</p>') + '</section>' +
    (r.unplanned.length || r.other_hours || r.variation_hours ? '<section class="panel"><h2>Reo hours with no forecast</h2>' + r.unplanned.map(function (p) {
      return '<div class="fc"><div>' + name(p) + (p.on_now.length ? '<span class="why">On it now: ' + p.on_now.map(esc).join(', ') + '</span>' : '') + '</div><div class="use"><span>Not on the Reo board</span></div><div class="diff"><strong>' + hrs(p.clocked_week) + ' hrs</strong></div></div>';
    }).join('') + (r.other_hours ? '<div class="fc"><div><strong>Not on a panel</strong><span>Whole jobs and other work</span></div><div class="use"></div><div class="diff"><strong>' + hrs(r.other_hours) + ' hrs</strong></div></div>' : '') + (r.variation_hours ? '<div class="fc"><div><strong>Variations</strong><span>Extra to the budget, so not counted against the forecast</span></div><div class="use"></div><div class="diff"><strong>' + hrs(r.variation_hours) + ' hrs</strong></div></div>' : '') + '</section>' : '') +
    '<p class="mute">Hours are everyone\'s added together. The Reo board shows the same forecast halved, for two people.</p>';
  $('prev').onclick = function () { reoWeek = isoPlus(reoWeek, -7); draw(); };
  $('next').onclick = function () { reoWeek = isoPlus(reoWeek, 7); draw(); };
}
let jobsData = null;
const jobName = function (j) { return 'Job ' + j.job + (j.name ? ', ' + j.name : ''); };
function jobForm(j) {
  const start = j ? (j.is_set ? j.lines.reduce(function (o, l) { if (l.budget !== null) o[l.work_type] = l.budget; return o; }, {}) : j.board) : {};
  return '<form class="setjob">' + (j ? '' : '<label>Job number<input class="field" name="job" maxlength="50" required></label>') +
    '<label>Job name<input class="field" name="name" maxlength="100" value="' + esc(j ? j.name : '') + '"></label>' +
    '<label>What\'s in scope<textarea class="field" name="scope" maxlength="8000">' + esc(j ? j.scope : '') + '</textarea></label>' +
    '<div><h2>Budget hours</h2>' + (j && !j.is_set && j.on_board ? '<p class="mute">Filled in from the Production Board. Change anything that\'s different.</p>' : '') + '</div><div class="hoursin">' +
    Object.keys(TYPE_NAMES).filter(function (t) { return t !== 'OTHER'; }).map(function (t) { return '<label>' + esc(TYPE_NAMES[t]) + '<input class="field" type="number" step="any" min="0" inputmode="decimal" name="h-' + esc(t) + '" value="' + (start[t] === undefined ? '' : start[t]) + '"></label>'; }).join('') +
    '</div><p class="note err" hidden></p><span class="row"><button class="btn">Save budget</button><button type="button" class="linkish cancel">Cancel</button></span></form>';
}
function wireForm(box, j, close) {
  editing = true;
  const f = box.querySelector('form');
  f.querySelector('.cancel').onclick = close;
  f.onsubmit = async function (e) {
    e.preventDefault();
    const hours = {};
    Object.keys(TYPE_NAMES).forEach(function (t) { if (f['h-' + t]) hours[t] = f['h-' + t].value; });
    const b = f.querySelector('.btn');
    b.disabled = true;
    try {
      jobsData = await api('/api/jobs', { job: j ? j.job : f.job.value, is_new: !j, name: f.name.value, scope: f.scope.value, hours: hours });
      editing = false;
      showJobs(j ? j.job : f.job.value.trim());
    } catch (x) { const m = f.querySelector('.note'); m.textContent = x.message; m.hidden = false; b.disabled = false; }
  };
}
async function budgets() { const r = await api('/api/jobs'); if (tab === 'budget') { jobsData = r; showJobs(); } }
function showJobs(openJob) {
  const left = function (l) { return l.budget === null ? '<strong>No budget</strong>' : l.budget - l.used < -0.1 ? '<strong class="over">' + hrs(l.used - l.budget) + ' over</strong>' : '<strong>' + hrs(l.budget - l.used) + ' left</strong>'; };
  const keep = Array.prototype.map.call(document.querySelectorAll('details.jb[open]'), function (d) { return d.dataset.job; }).concat(openJob ? [openJob.toUpperCase()] : []);
  $('main').innerHTML = '<div class="row"><h1>Job budgets</h1>' + (jobsData.can_edit ? '<button class="btn" id="newJob">Add a job</button>' : '') + '</div><div id="newBox"></div><section class="panel">' + (jobsData.jobs.map(function (j) {
    const over = j.used - j.budget > 0.1;
    return '<details class="jb" data-job="' + esc(j.job.toUpperCase()) + '"><summary class="fc"><div><strong>' + esc(jobName(j)) + '</strong><span>' + (j.is_set ? 'Budget set by ' + esc(j.set_by) : 'Budget from the Production Board') + '</span>' +
      (j.variation_hours ? '<span class="vary">' + hrs(j.variation_hours) + ' hrs of variations on top</span>' : '') + '</div><div class="use"><span>' + hrs(j.used) + ' of ' + hrs(j.budget) + ' hrs</span><div class="meter' + (over ? ' is-over' : '') + '" aria-hidden="true"><i style="width:' + (j.budget > 0 ? Math.min(100, j.used / j.budget * 100) : j.used > 0 ? 100 : 0) + '%"></i></div></div><div class="diff">' + left(j) + '</div></summary>' +
      '<div class="in">' + (j.scope ? '<div><h2>Scope</h2><p class="scope">' + esc(j.scope) + '</p></div>' : '') +
      '<table><thead><tr><th>Work</th><th class="n">Budget</th><th class="n">Used</th><th class="n">Left</th></tr></thead><tbody>' + j.lines.map(function (l) { return '<tr><td>' + esc(TYPE_NAMES[l.work_type]) + '</td><td class="n">' + (l.budget === null ? '–' : hrs(l.budget)) + '</td><td class="n">' + hrs(l.used) + '</td><td class="n">' + left(l) + '</td></tr>'; }).join('') + '</tbody></table>' +
      (j.variations.length ? '<table><thead><tr><th>Variations, not in the budget</th><th class="n">Hours</th></tr></thead><tbody>' + j.variations.map(function (v) { return '<tr><td>' + esc(v.what) + '</td><td class="n">' + hrs(v.hours) + '</td></tr>'; }).join('') + '</tbody></table>' : '') +
      (jobsData.can_edit ? '<button class="btn" data-set="' + esc(j.job) + '">' + (j.is_set ? 'Change scope or budget' : 'Set scope and budget') + '</button>' : '') + '</div></details>';
  }).join('') || '<p class="empty" style="padding-top:18px">No jobs yet.</p>') + '</section>';
  document.querySelectorAll('details.jb').forEach(function (d) { if (keep.indexOf(d.dataset.job) >= 0) d.open = true; });
  if (openJob) { const d = document.querySelector('details.jb[open]'); if (d) d.scrollIntoView({ block: 'nearest' }); }
  const back = function () { editing = false; showJobs(); };
  if ($('newJob')) $('newJob').onclick = function () { $('newBox').innerHTML = '<section class="panel" style="padding:18px">' + jobForm(null) + '</section>'; wireForm($('newBox'), null, back); $('newBox').querySelector('input').focus(); };
  document.querySelectorAll('[data-set]').forEach(function (b) {
    b.onclick = function () { const j = jobsData.jobs.filter(function (x) { return x.job === b.dataset.set; })[0]; const box = b.closest('.in'); box.innerHTML = jobForm(j); wireForm(box, j, back); };
  });
}
let payWeek = '';
let payByJob = true;
async function pay() {
  const r = await api('/api/payroll' + (payWeek ? '?week=' + payWeek : ''));
  if (tab !== 'pay') return;
  payWeek = r.from;
  const n = r.not_ready;
  const todo = [n.open.length ? 'Still clocked in: ' + n.open.join(', ') : '', n.unfinished.length ? 'Needs a finish time (Team tab): ' + n.unfinished.join(', ') : '', n.no_id.length ? 'No iPayroll ID: ' + n.no_id.join(', ') : ''].filter(Boolean);
  const days = [0, 1, 2, 3, 4, 5, 6].map(function (i) { return isoPlus(r.from, i); });
  const f2 = function (h) { return h.toFixed(2); };
  $('main').innerHTML = '<div class="row"><h1>Week of ' + esc(castDay(r.from)) + '</h1><button class="step" id="prev" aria-label="Week before">‹</button><button class="step" id="next" aria-label="Week after">›</button></div>' +
    (todo.length ? '<div class="note"><strong>Not ready for payroll yet</strong>' + todo.map(function (t) { return '<br>' + esc(t); }).join('') + '</div>' : '') +
    (r.people.length ? '<section class="panel" style="padding:18px"><div class="stack" style="align-items:flex-start"><label class="tick"><input type="checkbox" id="byJob"' + (payByJob ? ' checked' : '') + '><span>Split hours by job number</span></label>' +
      '<div class="row"><button class="btn" id="dlPay"' + (todo.length || !r.total ? ' disabled' : '') + '>Download for iPayroll</button><button class="btn ghost" id="dlSheet">Download itemised timesheet</button></div></div></section>' : '') +
    '<section class="panel" style="overflow-x:auto">' + (r.people.length ? '<table class="pay"><thead><tr><th>Staff</th><th>iPayroll ID</th>' + days.map(function (d) { return '<th class="n">' + esc(castDay(d).split(' ').slice(0, 2).join(' ')) + '</th>'; }).join('') + '<th class="n">Total</th></tr></thead><tbody>' +
      r.people.map(function (p, i) {
        return '<tr class="who"><td><button class="linkish" data-who="' + i + '" aria-expanded="false">' + esc(p.name) + '</button></td><td>' + (p.payroll_id ? '<button class="linkish idset" data-id="' + p.id + '" data-v="' + esc(p.payroll_id) + '">' + esc(p.payroll_id) + '</button>' : '<button class="linkish idset missing" data-id="' + p.id + '" data-v="">Add ID</button>') + '</td>' +
          days.map(function (d) { return '<td class="n">' + (p.days[d] ? f2(p.days[d]) : '<span class="mute">–</span>') + '</td>'; }).join('') + '<td class="n"><strong>' + f2(p.hours) + '</strong></td></tr>' +
          '<tr class="log" id="log' + i + '" hidden><td colspan="10"><table><thead><tr><th>Day</th><th>In</th><th>Out</th><th>Job</th><th>Panel or task</th><th class="n">Hours</th></tr></thead><tbody>' + p.lines.map(function (l) {
            return '<tr><td>' + esc(castDay(l.day)) + '</td><td>' + clockTime(l.start) + '</td><td>' + clockTime(l.finish) + '</td><td>' + esc(l.job || 'None') + '</td><td>' + esc(l.ref || l.note || 'Whole job') + '</td><td class="n">' + f2(l.hours) + '</td></tr>';
          }).join('') + '</tbody></table></td></tr>';
      }).join('') + '<tr class="job"><td colspan="9">All staff</td><td class="n">' + f2(r.total) + '</td></tr></tbody></table>' : '<p class="empty" style="padding-top:18px">No hours that week.</p>') + '</section>';
  $('prev').onclick = function () { payWeek = isoPlus(payWeek, -7); draw(); };
  $('next').onclick = function () { payWeek = isoPlus(payWeek, 7); draw(); };
  if ($('byJob')) $('byJob').onchange = function () { payByJob = this.checked; };
  const get = function (path) { location.href = path; };
  if ($('dlPay')) $('dlPay').onclick = function () { get('/api/payroll/ipayroll.csv?week=' + payWeek + (payByJob ? '&jobs=1' : '')); };
  if ($('dlSheet')) $('dlSheet').onclick = function () { get('/api/payroll/timesheet.csv?week=' + payWeek); };
  document.querySelectorAll('[data-who]').forEach(function (b) { b.onclick = function () { const l = $('log' + b.dataset.who); l.hidden = !l.hidden; b.setAttribute('aria-expanded', String(!l.hidden)); }; });
  document.querySelectorAll('.idset').forEach(function (b) {
    b.onclick = function () {
      const td = b.parentNode;
      editing = true;
      td.innerHTML = '<form class="idform"><input class="field" maxlength="50" aria-label="iPayroll Person ID" value="' + esc(b.dataset.v) + '"><button class="btn">Save</button><span class="missing small"></span></form>';
      td.querySelector('input').focus();
      td.querySelector('form').onsubmit = async function (e) {
        e.preventDefault();
        try { await api('/api/payroll/id', { person_id: Number(b.dataset.id), payroll_id: td.querySelector('input').value }); editing = false; draw(); } catch (x) { td.querySelector('.missing').textContent = x.message; }
      };
    };
  });
}
async function draw() {
  $('tabPay').setAttribute('aria-selected', String(tab === 'pay'));
  $('tabBudget').setAttribute('aria-selected', String(tab === 'budget'));
  $('tabReo').setAttribute('aria-selected', String(tab === 'reo'));
  $('tabTeam').setAttribute('aria-selected', String(tab === 'team'));
  $('tabJobs').setAttribute('aria-selected', String(tab === 'jobs'));
  try { await (tab === 'team' ? team() : tab === 'reo' ? reo() : tab === 'pay' ? pay() : tab === 'budget' ? budgets() : jobs()); } catch (e) {
    $('main').innerHTML = '<p class="note err">' + esc(e.message) + '</p>' + (e.code === 401 ? '<p><a href="/">Sign in on the clock first</a></p>' : '');
  }
}
$('tabPay').onclick = function () { editing = false; tab = 'pay'; draw(); };
$('tabReo').onclick = function () { editing = false; tab = 'reo'; draw(); };
$('tabTeam').onclick = function () { editing = false; tab = 'team'; draw(); };
const needTypes = async function () { if (!Object.keys(TYPE_NAMES).length) { try { setTypes((await api('/api/me')).work_types); } catch (e) { /* draw shows why */ } } };
$('tabJobs').onclick = async function () { await needTypes(); editing = false; tab = 'jobs'; draw(); };
$('tabBudget').onclick = async function () { await needTypes(); editing = false; tab = 'budget'; draw(); };
// Keeps itself up to date, unless someone is typing a finish time.
timer = setInterval(function () { if (!document.hidden && !editing && !document.querySelector('details.person[open]') && tab !== 'jobs' && tab !== 'pay' && !Array.prototype.some.call(document.querySelectorAll('form input'), function (i) { return i.value || i === document.activeElement; })) draw(); }, 30000);
draw();

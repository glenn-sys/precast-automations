// Supervisors: who's on and what they're on, and the hours against each job.
let tab = 'team';
let day = '';
let from = '';
let only = null; // which team to show: starts on the supervisor's own, '' = everyone
let timer = null;

function place(p, t, what, photo) {
  return '<figure>' + (photo ? '<img src="/api/photo/' + photo + '" alt="Photo at ' + what + '">' : '') + '<div>' + what + ' ' + clockTime(t) + '<br>' +
    (p ? '<a target="_blank" rel="noopener" href="https://www.google.com/maps?q=' + p.lat + ',' + p.lng + '">See on map</a> <span class="mute">within ' + p.accuracy + ' m</span>' : '<span class="missing">No location</span>') + '</div></figure>';
}
function person(s) {
  const cur = s.tasks[s.tasks.length - 1];
  const late = s.status === 'needs_finish';
  const end = s.ended ? new Date(s.ended) : nowMs();
  return '<details class="person" data-id="' + s.id + '"><summary><img class="face" src="/api/photo/' + s.in_photo + '" alt=""><div><strong>' + esc(s.name) + '</strong><span>' + (only ? '' : esc(teamName(s.team)) + ' · ') +
    (late ? 'Clocked in ' + dayName(s.started) + ', ' + clockTime(s.started) : clockTime(s.started) + (s.ended ? ' to ' + clockTime(s.ended) : '')) + '</span>' + (s.in_place ? '' : '<span class="missing">No location</span>') + '</div>' +
    '<div class="what"><strong>' + esc(s.status === 'done' ? s.tasks.length + (s.tasks.length === 1 ? ' task' : ' tasks') : taskTitle(cur)) + '</strong><span>' + esc(s.status === 'done' ? s.tasks.map(taskTitle).join(', ') : taskSub(cur) + (late ? '' : ' · ' + hm(nowMs() - new Date(cur.started)))) + '</span></div>' +
    '<div class="hrs"><strong>' + (late ? '–' : hm(end - new Date(s.started))) + '</strong></div></summary>' +
    '<div class="more">' + (late ? '' : dayBar(s)) + taskList(s) + '<div class="where">' + place(s.in_place, s.started, 'In', s.in_photo) + (s.ended && !s.fixed_by ? place(s.out_place, s.ended, 'Out', s.out_photo) : '') + '</div>' +
    (s.fixed_by ? '<p class="mute">Finish time set by ' + esc(s.fixed_by) + ': ' + esc(s.fixed_reason) + '</p>' : '') + '</div></details>' +
    (late ? '<form class="fix person" data-fix="' + s.id + '"><label>Finished at<input class="field" type="time" name="time" required></label><label class="why">Why<input class="field" name="reason" maxlength="400" placeholder="e.g. Phone was flat" required></label><button class="btn">Set finish time</button><p class="note err" hidden style="width:100%"></p></form>' : '');
}
async function team() {
  const r = await api('/api/crew' + (day ? '?day=' + day : ''));
  setNow(r.now); setTypes(r.work_types); TEAMS = r.teams; day = r.day;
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
  open.forEach(function (id) { const d = document.querySelector('details[data-id="' + id + '"]'); if (d) d.open = true; });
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
  $('main').innerHTML = '<div class="row"><h1>' + hm(r.total_ms) + '</h1><button class="step" id="prev" aria-label="Week before">‹</button><button class="step" id="next" aria-label="Week after">›</button></div><p class="mute" style="margin-top:-20px">' + esc(castDay(r.from)) + ' to ' + esc(castDay(r.to)) + '</p>' +
    (r.waiting ? '<p class="note">' + r.waiting + (r.waiting === 1 ? ' shift needs' : ' shifts need') + ' a finish time on the Team tab. Those hours aren\'t counted here yet.</p>' : '') +
    '<section class="panel" style="overflow-x:auto">' + (r.rows.length ? '<table><thead><tr><th>Panel or task</th><th>Work</th><th class="n">People</th><th class="n">Hours</th></tr></thead><tbody>' + Object.keys(groups).sort(function (a, b) { return (a === '') - (b === '') || (a < b ? -1 : 1); }).map(function (j) {
      return '<tr class="job"><td colspan="3">' + (j ? 'Job ' + esc(j) : 'Not on a job') + '</td><td class="n">' + hm(sum(groups[j])) + '</td></tr>' + groups[j].map(function (x) {
        return '<tr><td>' + esc(x.ref || x.note || 'Whole job') + '</td><td>' + esc(TYPE_NAMES[x.work_type] || x.work_type) + '</td><td class="n">' + x.people + '</td><td class="n">' + hm(x.ms) + '</td></tr>';
      }).join('');
    }).join('') + '</tbody></table>' : '<p class="empty" style="padding-top:18px">No hours that week.</p>') + '</section>';
  $('prev').onclick = function () { from = isoPlus(from, -7); draw(); };
  $('next').onclick = function () { from = isoPlus(from, 7); draw(); };
}
async function draw() {
  $('tabTeam').setAttribute('aria-selected', String(tab === 'team'));
  $('tabJobs').setAttribute('aria-selected', String(tab === 'jobs'));
  try { await (tab === 'team' ? team() : jobs()); } catch (e) {
    $('main').innerHTML = '<p class="note err">' + esc(e.message) + '</p>' + (e.code === 401 ? '<p><a href="/">Sign in on the clock first</a></p>' : '');
  }
}
$('tabTeam').onclick = function () { tab = 'team'; draw(); };
$('tabJobs').onclick = async function () { if (!Object.keys(TYPE_NAMES).length) { try { setTypes((await api('/api/me')).work_types); } catch (e) { /* draw shows why */ } } tab = 'jobs'; draw(); };
// Keeps itself up to date, unless someone is typing a finish time.
timer = setInterval(function () { if (!document.hidden && tab === 'team' && !Array.prototype.some.call(document.querySelectorAll('form input'), function (i) { return i.value || i === document.activeElement; })) draw(); }, 30000);
draw();

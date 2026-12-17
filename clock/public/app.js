// The phone clock. One screen at a time: name, PIN, home, pick a task, photo.
let me = null;      // what the server says about me right now
let isTest = false;
let ticker = null;
let stream = null;

function header(links) {
  $('top').innerHTML = '<img src="/logo.png" alt="Precast HQ">' + (isTest ? '<span class="tag">Test</span>' : '') + '<div class="links">' + (links || '') + '</div>';
}
function show(html) {
  clearInterval(ticker);
  if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
  $('main').innerHTML = html;
  window.scrollTo(0, 0);
}
function on(id, fn) { const el = $(id); if (el) el.onclick = fn; }

async function start() {
  try {
    const n = await api('/api/names');
    isTest = n.test;
    TEAMS = n.teams;
    try { home(await api('/api/me')); } catch (e) { if (e.code === 401) names(n.names); else throw e; }
  } catch (e) {
    header();
    show('<div class="screen"><h1>Can\'t connect</h1><p class="note err">' + esc(e.offline ? 'No signal. The clock needs signal to work.' : e.message) + '</p><button class="big" id="again">Try again</button></div>');
    on('again', start);
  }
}

// ---------- signing in ----------
function names(list) {
  header();
  show('<div class="screen"><h1>Who are you?</h1>' + (list.length > 10 ? '<input class="field" id="find" placeholder="Find your name" aria-label="Find your name" autocomplete="off">' : '') + '<ul class="names" id="names"></ul></div>');
  const draw = function (q) {
    const hits = list.filter(function (p) { return p.name.toLowerCase().indexOf(q) >= 0; });
    $('names').innerHTML = TEAMS.concat([{ id: null, name: 'Office' }]).map(function (t) {
      const mine = hits.filter(function (p) { return (teamName(p.team) ? p.team : null) === t.id; });
      return mine.length ? '<li><h2>' + esc(t.name) + '</h2></li>' + mine.map(function (p) { return '<li><button data-id="' + p.id + '">' + esc(p.name) + '</button></li>'; }).join('') : '';
    }).join('') || '<li class="mute">No one by that name. Ask your supervisor to add you.</li>';
    $('names').querySelectorAll('button').forEach(function (b) { b.onclick = function () { pin(list.filter(function (p) { return p.id === Number(b.dataset.id); })[0], list); }; });
  };
  draw('');
  if ($('find')) $('find').oninput = function () { draw(this.value.trim().toLowerCase()); };
}

function pin(person, list) {
  let typed = '';
  let busy = false;
  header();
  show('<div class="screen"><button class="back" id="back">‹ Not ' + esc(person.name.split(' ')[0]) + '</button><h1>Enter your PIN</h1><div class="dots" id="dots" aria-live="polite"></div><p id="msg" class="note err" hidden></p>' +
    '<div class="pad">' + [1, 2, 3, 4, 5, 6, 7, 8, 9].map(function (n) { return '<button data-n="' + n + '">' + n + '</button>'; }).join('') +
    '<span></span><button data-n="0">0</button><button class="small" data-n="x">Delete</button></div></div>');
  on('back', function () { document.onkeydown = null; names(list); });
  const dots = function () { $('dots').innerHTML = [0, 1, 2, 3].map(function (i) { return '<i class="' + (i < typed.length ? 'in' : '') + '"></i>'; }).join(''); $('dots').setAttribute('aria-label', typed.length + ' of 4 entered'); };
  const press = async function (n) {
    if (busy) return;
    if (n === 'x') typed = typed.slice(0, -1); else if (typed.length < 4) typed += n;
    $('msg').hidden = true;
    dots();
    if (typed.length < 4) return;
    busy = true;
    try { await api('/api/sign-in', { person_id: person.id, pin: typed }); document.onkeydown = null; home(await api('/api/me')); }
    catch (e) { $('msg').textContent = e.message; $('msg').hidden = false; typed = ''; dots(); busy = false; }
  };
  dots();
  document.querySelectorAll('.pad button').forEach(function (b) { b.onclick = function () { press(b.dataset.n); }; });
  document.onkeydown = function (e) { if (/^\d$/.test(e.key)) press(e.key); else if (e.key === 'Backspace') press('x'); };
}

// ---------- home ----------
function home(state, done) {
  me = state;
  setNow(me.now);
  setTypes(me.work_types || Object.keys(TYPE_NAMES).map(function (k) { return { id: k, name: TYPE_NAMES[k] }; }));
  header((me.person.role !== 'worker' ? '<a href="/crew">Team</a>' : '') + '<button id="week">My hours</button>');
  const first = me.person.name.split(' ')[0];
  const late = me.unfinished.map(function (s) {
    return '<p class="note">You didn\'t clock out on ' + esc(dayName(s.started)) + '. Tell your supervisor when you finished so those hours count.</p>';
  }).join('');
  const s = me.shift;
  if (s) {
    const cur = s.tasks[s.tasks.length - 1];
    show('<div class="screen"><section class="on"><span class="label">On the clock since ' + clockTime(s.started) + '</span><span class="time" id="time"></span><div id="bar"></div></section>' + late +
      '<section class="now"><span class="mute">Working on</span><strong>' + esc(taskTitle(cur)) + '</strong><span class="mute">' + esc(taskSub(cur)) + ' · <span id="task"></span></span>' + (cur.variation ? '<span class="vary">Variation: ' + esc(cur.variation) + '</span>' : '') + '</section>' +
      '<div class="stack"><button class="big" id="switch">Switch task</button><button class="big stop" id="stop">Clock out</button></div>' +
      (s.tasks.length > 1 ? '<section><h2>Today</h2><div id="list"></div></section>' : '') + '<button class="quiet push" id="out">Sign out</button></div>');
    const tick = function () {
      $('time').textContent = hm(nowMs() - new Date(s.started));
      $('task').textContent = hm(nowMs() - new Date(cur.started));
      $('bar').innerHTML = dayBar(s);
      if ($('list')) $('list').innerHTML = taskList(s);
    };
    tick();
    ticker = setInterval(tick, 15000);
    on('switch', function () { pick('Switch to', cur.work_type, async function (task) { home(await api('/api/switch', { task: task })); }); });
    on('stop', function () { camera('Clock out', 'stop', function (shot) { return api('/api/clock-out', shot); }); });
  } else {
    const worked = me.today.reduce(function (n, x) { return n + workedMs(x); }, 0);
    const last = me.today[me.today.length - 1];
    show('<div class="screen">' + (done && last ? '<div><p class="done-tick">Clocked out at ' + clockTime(last.ended) + '</p></div>' : '') +
      '<div><h1>Kia ora ' + esc(first) + '</h1><p class="mute">' + esc(dayName(nowMs(), true)) + '</p></div>' + late +
      (me.today.length ? '<section><h2>Today: ' + hm(worked) + '</h2>' + me.today.map(function (x) { return '<div style="margin-top:14px">' + dayBar(x) + taskList(x) + '</div>'; }).join('') + '</section>' : '<p>You\'re not clocked in.</p>') +
      '<button class="big go push" id="go">Clock in</button><button class="quiet" id="out">Sign out</button></div>');
    on('go', function () {
      pick('What are you starting on?', me.person.work_type || 'FIX', function (task) { camera('Clock in', 'go', function (shot) { return api('/api/clock-in', Object.assign({ task: task }, shot)); }, task); });
    });
  }
  on('week', function () { week(); });
  on('out', async function () { try { await api('/api/sign-out', {}); } catch (e) { /* signs out next time there's signal */ } start(); });
}
async function refresh() { try { home(await api('/api/me')); } catch (e) { if (e.code === 401) start(); } }

// ---------- picking a task ----------
function pick(title, type, then) {
  let timer = null;
  let turn = 0;
  let found = [];
  // Their own team's work first; the rest is one tap away for when they help out elsewhere.
  const team = TEAMS.filter(function (t) { return t.id === me.person.team; })[0];
  const mineFirst = team ? team.work.concat([type, 'OTHER']) : Object.keys(TYPE_NAMES);
  header();
  show('<div class="screen"><button class="back" id="back">‹ Back</button><h1>' + esc(title) + '</h1><div class="types" role="group" aria-label="Type of work">' +
    Object.keys(TYPE_NAMES).map(function (k) { return '<button data-t="' + esc(k) + '"' + (mineFirst.indexOf(k) < 0 ? ' hidden' : '') + '>' + esc(TYPE_NAMES[k]) + '</button>'; }).join('') + '</div>' +
    '<button class="linkish" id="allTypes" style="margin:-12px 0 -8px">Helping another team?</button>' +
    '<label class="tick"><input type="checkbox" id="isVary"><span>This is a variation</span></label><input class="field" id="vary" maxlength="200" placeholder="What\'s the variation? e.g. Extra cast-ins" aria-label="What\'s the variation" hidden>' +
    '<input class="field" id="q" placeholder="Panel or job number" aria-label="Panel or job number" autocomplete="off" autocapitalize="characters" enterkeyhint="search">' +
    '<p id="msg" class="note err" hidden></p><ul class="picks" id="picks"></ul><div class="stack" id="other" hidden><h2>Not on a panel or job?</h2><input class="field" id="note" maxlength="200" placeholder="e.g. Cleaning the yard" aria-label="Say what you\'re doing"><button class="big line" id="useNote">Use this</button></div></div>');
  const oops = function (e) { if (!$('msg')) return; $('msg').textContent = e.message; $('msg').hidden = false; window.scrollTo(0, 0); };
  let busy = false;
  const choose = async function (task) {
    if (busy) return;
    const vary = $('isVary').checked;
    if (vary && !$('vary').value.trim()) { $('vary').focus(); return oops(new Error('Say what the variation is, then pick the job.')); }
    busy = true;
    try { await then(Object.assign({ work_type: type }, task, vary ? { is_variation: true, variation: $('vary').value } : {})); } catch (e) { busy = false; oops(e); }
  };
  const draw = async function () {
    document.querySelectorAll('.types button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.t === type)); });
    const mine = ++turn;
    const q = $('q').value.trim();
    let r;
    try { r = await api('/api/work?type=' + encodeURIComponent(type) + '&q=' + encodeURIComponent(q)); } catch (e) { return oops(e); }
    if (mine !== turn || !$('picks')) return; // a newer search has taken over
    $('msg').hidden = true;
    found = r.jobs.map(function (j) { return { kind: 'job', job: j.job, name: j.name }; }).concat(r.panels);
    $('picks').innerHTML = found.map(function (p, i) {
      return '<li><button data-i="' + i + '">' + (p.kind === 'job' ? '<div><strong>Job ' + esc(p.job) + '</strong><span>' + (p.name ? esc(p.name) + ' · ' : '') + 'The whole job, no one panel</span></div>'
        : '<div><strong>' + esc(p.ref) + '</strong><span>Job ' + esc(p.job) + '</span>' + (p.why ? '<span class="why">' + esc(p.why) + '</span>' : '') + '</div><div class="r"><span>Cast day</span><span>' + esc(castDay(p.cast)) + '</span></div>') + '</button></li>';
    }).join('') + (r.more ? '<li class="mute" style="padding:12px 4px">' + r.more + ' more. Type a bit more to narrow it down.</li>' : '') ||
      (q ? '<li class="mute" style="padding:12px 4px">Nothing matches "' + esc(q) + '".</li>' : '');
    $('picks').querySelectorAll('button').forEach(function (b) { b.onclick = function () { const p = found[b.dataset.i]; choose({ kind: p.kind, ref: p.ref, job: p.job, cast: p.cast }); }; });
    $('other').hidden = $('isVary').checked; // a variation always belongs to a job
  };
  on('back', refresh);
  $('isVary').onchange = function () { $('vary').hidden = !this.checked; $('other').hidden = this.checked; $('msg').hidden = true; if (this.checked) $('vary').focus(); };
  $('vary').oninput = function () { $('msg').hidden = true; };
  if (!team) $('allTypes').hidden = true;
  on('allTypes', function () { document.querySelectorAll('.types button').forEach(function (b) { b.hidden = false; }); $('allTypes').hidden = true; });
  document.querySelectorAll('.types button').forEach(function (b) { b.onclick = function () { type = b.dataset.t; draw(); }; });
  $('q').oninput = function () { clearTimeout(timer); timer = setTimeout(draw, 200); };
  on('useNote', function () { choose({ kind: 'other', note: $('note').value }); });
  draw();
}

// ---------- photo and location ----------
function getPlace() {
  return new Promise(function (ok) {
    if (!navigator.geolocation) return ok(null);
    navigator.geolocation.getCurrentPosition(function (p) { ok({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }); }, function () { ok(null); },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  });
}
async function camera(title, colour, save, task) {
  header();
  show('<div class="cam"><button class="back" id="back">‹ Back</button>' + (task ? '<h2>' + esc(task.ref || (task.job ? 'Job ' + task.job : task.note)) + '</h2>' : '') +
    '<div class="frame" id="frame"><p>Starting the camera…</p></div><p class="gps" id="gps">Finding your location…</p><p id="msg" class="note err" hidden></p>' +
    '<button class="big ' + colour + '" id="snap" disabled>' + esc(title) + '</button><input type="file" id="file" accept="image/*" capture="user" hidden></div>');
  const frame = $('frame');
  const placed = getPlace().then(function (p) { if ($('gps')) $('gps').textContent = p ? 'Location found' : "No location. You can still carry on."; return p; });
  on('back', refresh);
  let photo = null;
  let video = null;
  const shrink = function (src, w, h) { // a small, clear face shot: about 30 KB
    const c = document.createElement('canvas');
    c.width = 420; c.height = 500;
    const k = Math.max(c.width / w, c.height / h);
    c.getContext('2d').drawImage(src, (c.width - w * k) / 2, (c.height - h * k) / 2, w * k, h * k);
    return c.toDataURL('image/jpeg', 0.72);
  };
  const send = async function () {
    $('snap').disabled = true;
    $('snap').textContent = 'Saving…';
    $('msg').hidden = true;
    try { home(await save({ photo: photo, gps: await placed }), true); }
    catch (e) {
      if (!$('msg')) return;
      if (e.code === 409) { // someone already clocked in or out on this name: show how it really is
        await refresh();
        const s = document.querySelector('.screen');
        if (s) s.insertAdjacentHTML('afterbegin', me.shift ? '' : '<p class="note err">' + esc(e.message) + '</p>');
        return;
      }
      $('msg').textContent = e.message; $('msg').hidden = false;
      $('snap').disabled = false; $('snap').textContent = title;
    }
  };
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 960 } }, audio: false });
    if (!document.body.contains(frame)) { s.getTracks().forEach(function (t) { t.stop(); }); return; } // they went back
    stream = s;
    video = document.createElement('video');
    video.playsInline = true; video.muted = true; video.autoplay = true; video.srcObject = s;
    video.onloadeddata = function () { if ($('snap')) $('snap').disabled = false; };
    frame.innerHTML = '';
    frame.appendChild(video);
    video.play().catch(function () { });
    $('snap').onclick = function () {
      if (!photo) { photo = shrink(video, video.videoWidth, video.videoHeight); video.pause(); }
      send();
    };
  } catch (e) { // the browser's camera is blocked: open the phone's own camera instead
    if (!$('snap')) return;
    frame.innerHTML = '<p>Tap the button to take your photo with your phone\'s camera.</p>';
    $('snap').disabled = false;
    $('snap').textContent = 'Take photo';
    $('snap').onclick = function () { if (photo) send(); else $('file').click(); };
    $('file').onchange = function () {
      const img = new Image();
      if (!this.files[0]) return;
      img.onload = function () { photo = shrink(img, img.naturalWidth, img.naturalHeight); frame.innerHTML = '<img alt="Your photo" src="' + photo + '">'; $('snap').textContent = title; };
      img.onerror = function () { $('msg').textContent = "Couldn't read that photo. Try again."; $('msg').hidden = false; };
      img.src = URL.createObjectURL(this.files[0]);
    };
  }
}

// ---------- my hours ----------
async function week(start) {
  let r;
  try { r = await api('/api/my-week' + (start ? '?week=' + start : '')); } catch (e) { if (e.code === 401) return goStart(); return alertNote(e.message); }
  setNow(r.now);
  const total = r.shifts.reduce(function (n, s) { return n + (s.status === 'needs_finish' ? 0 : workedMs(s)); }, 0);
  const thisWeek = nowMs() < Date.parse(isoPlus(r.week, 7)) - 11 * 3600000;
  header();
  show('<div class="screen"><button class="back" id="back">‹ Back</button><div class="row"><h1>' + hm(total) + '</h1><button class="step" id="prev" aria-label="Week before">‹</button><button class="step" id="next" aria-label="Week after"' + (thisWeek ? ' disabled' : '') + '>›</button></div>' +
    '<p class="mute">Week of ' + esc(castDay(r.week)) + '</p>' + (r.shifts.map(function (s) {
      return '<section><h2>' + esc(dayName(s.started)) + ' <span class="mute">' + (s.status === 'needs_finish' ? 'Needs a finish time' : hm(workedMs(s))) + '</span></h2>' +
        (s.fixed_by ? '<p class="mute">Finish time set by ' + esc(s.fixed_by) + ': ' + esc(s.fixed_reason) + '</p>' : '') + taskList(s) + '</section>';
    }).join('') || '<p>No hours this week.</p>') + '</div>');
  on('back', refresh);
  on('prev', function () { week(isoPlus(r.week, -7)); });
  on('next', function () { week(isoPlus(r.week, 7)); });
}
function alertNote(text) { const s = document.querySelector('.screen'); if (s) s.insertAdjacentHTML('afterbegin', '<p class="note err">' + esc(text) + '</p>'); }

// Coming back to the app after a while: show how things really are, unless they're halfway through something.
document.addEventListener('visibilitychange', function () { if (!document.hidden && me && ($('switch') || $('go'))) refresh(); });
const goStart = start;
start();

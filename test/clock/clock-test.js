// Checks the clock end to end through its web address, the way the phone uses it. Run from the repo folder: node test/clock/clock-test.js
const { db, seed } = require('./stand-in-sql');
const standIn = require('./stand-in-sql');
const server = require('../../clock/server');
const clock = require('../../clock/clock');
const nz = require('../../clock/nz-time');

let ok = 0; let bad = 0;
function check(name, pass, extra) { if (pass) ok++; else { bad++; console.log('FAIL  ' + name, extra === undefined ? '' : JSON.stringify(extra)); } }
let t = nz.at('2026-12-17', '06:00');
clock.clockNow.now = function () { return new Date(t); };
const set = function (day, time) { t = nz.at(day, time); };
const PHOTO = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF]), Buffer.alloc(300, 1)]).toString('base64');
const GPS = { lat: -36.7891234, lng: 174.6123456, accuracy: 12.4 };
const MIN = 60000;
// As if typed on the Reo board: Sam most days, one name twice in different capitals, one that isn't a name
const CREW = ['Yara', 'Yara', 'Yara', 'Yara', 'Sam', 'Sam', 'Sam', 'Pia', 'Pia', 'pia ', 'Olly', 'Olly', 'Chas', 'Chas', 'Fay', 'Fay', 'Finn', 'Aroha', 'Dani', 'Ben', 'Caleb', 'Eli', '2'];

(async function () {
  seed([{ cast: '2026-12-18', job: '9001', ref: 'AA1', fix: 10, chip: 4 }, { cast: '2026-12-19', job: '9001', ref: 'AA2', fix: 6 }, { cast: '2026-12-21', job: '9002', ref: 'AA1', fix: 3 },
    { cast: '2026-12-16', job: '9002', ref: 'OLD1', fin: 2 }, { cast: '2026-12-22', job: '9003', ref: 'CB7', cb: 5 }],
  [{ day: '2026-12-17', team: 2, ref: 'AA2' }, { day: '2026-12-17', team: 9, ref: 'CB7' }, { day: '2026-12-18', team: 1, ref: 'AA1' }], CREW);
  await new Promise(function (r) { server.listen(0, r); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async function (who, path, body, headers) {
    const r = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: Object.assign({ cookie: who || '' }, body === undefined ? {} : { 'Content-Type': 'application/json' }, headers), body: body === undefined ? undefined : JSON.stringify(body) });
    const type = r.headers.get('content-type');
    return { code: r.status, d: /json/.test(type) ? await r.json() : await r.arrayBuffer(), cookie: (r.headers.get('set-cookie') || '').split(';')[0], raw: r.headers.get('set-cookie') };
  };
  const names = (await call('', '/api/names')).d.names;
  const idOf = function (n) { return names.filter(function (p) { return p.name.indexOf(n) === 0; })[0].id; };
  const signIn = async function (n, pin) { return (await call('', '/api/sign-in', { person_id: idOf(n), pin: pin })).cookie; };

  // signing in
  check('names list has no PINs or roles', names.length === 25 && Object.keys(names[0]).sort().join() === 'id,name,team', names[0]);
  const staff = db.prepare('SELECT name, team, role FROM people').all();
  check('names come from the Reo Planner first, topped up with made-up ones', CREW.slice(0, 22).every(function (n) { return staff.some(function (p) { return p.name.toLowerCase() === n.trim().toLowerCase(); }); }) && staff.filter(function (p) { return p.name.toLowerCase() === 'pia'; }).length === 1 && !staff.some(function (p) { return p.name === '2'; }), staff);
  check('four people in each of the six teams, one a supervisor', staff.filter(function (p) { return p.role === 'manager'; }).length === 1 && clock.TEAMS.every(function (t) { const m = staff.filter(function (p) { return p.team === t.id; }); return m.length === 4 && m.filter(function (p) { return p.role === 'supervisor'; }).length === 1; }));
  check('PINs are not stored readable', !db.prepare('SELECT pin_hash FROM people').all().some(function (p) { return /^(1111|2222)$/.test(p.pin_hash); }));
  check('wrong PIN refused', (await call('', '/api/sign-in', { person_id: idOf('Ben'), pin: '9999' })).code === 401);
  for (let i = 0; i < 4; i++) await call('', '/api/sign-in', { person_id: idOf('Ben'), pin: '9999' });
  check('locked after 5 wrong, even with the right PIN', (await call('', '/api/sign-in', { person_id: idOf('Ben'), pin: '1111' })).code === 429);
  const aroha = await signIn('Aroha', '1111'); const caleb = await signIn('Caleb', '1111'); const sam = await signIn('Sam', '2222');
  check('not signed in is refused', (await call('', '/api/me')).code === 401);
  check('a made-up cookie is refused', (await call(aroha.replace(/=\d+\./, '=' + idOf('Sam') + '.'), '/api/me')).code === 401);
  check('me', (await call(aroha, '/api/me')).d.person.name === 'Aroha');

  // finding work
  let w = (await call(aroha, '/api/work?type=FIX&q=')).d;
  check('Reo Planner panel for today comes first', w.panels[0].ref === 'AA2' && w.panels[0].why === 'Planned today, Team 2', w.panels);
  check('cut & bend plan not shown to fixers', !w.panels.some(function (p) { return p.ref === 'CB7'; }));
  check('cut & bend sees its own plan', (await call(aroha, '/api/work?type=' + encodeURIComponent('C&B') + '&q=')).d.panels[0].why === 'Planned today, C&B');
  clock.clockNow.now = function () { return nz.at('2026-12-18', '07:00'); };
  w = (await call(aroha, '/api/work?type=POUR&q=')).d;
  check('pourers see what is cast today first', w.panels[0].ref === 'AA1' && w.panels[0].why === 'Pouring today', w.panels);
  clock.clockNow.now = function () { return new Date(t); };
  w = (await call(aroha, '/api/work?type=FIX&q=aa1')).d;
  check('same panel number on two jobs shows both, soonest first', w.panels.length === 2 && w.panels[0].job === '9001' && w.panels[1].job === '9002', w.panels);
  w = (await call(aroha, '/api/work?type=FIX&q=9001')).d;
  check('job number gives the whole job and its panels', w.jobs[0].job === '9001' && w.panels.length === 2, w);

  // clocking in
  const task = { kind: 'panel', work_type: 'FIX', ref: 'AA2', job: '9001', cast: '2026-12-19' };
  check('no photo is refused', (await call(aroha, '/api/clock-in', { task: task, gps: GPS })).code === 400);
  check('no task is refused', (await call(aroha, '/api/clock-in', { photo: PHOTO, gps: GPS })).code === 400);
  check('a panel that has moved is refused', (await call(aroha, '/api/clock-in', { task: Object.assign({}, task, { cast: '2026-12-20' }), photo: PHOTO })).code === 409);
  standIn.failOn = 'INSERT INTO time_entries';
  const err = console.error; console.error = function () { };
  check('a failure half way says nothing was saved', (await call(aroha, '/api/clock-in', { task: task, photo: PHOTO })).code === 500);
  console.error = err; standIn.failOn = null;
  check('and nothing was', db.prepare('SELECT (SELECT COUNT(*) FROM shifts) + (SELECT COUNT(*) FROM clock_photos) AS n').get().n === 0);
  const two = await Promise.all([1, 2].map(function () { return call(aroha, '/api/clock-in', { task: task, photo: PHOTO, gps: GPS }); }));
  check('a double tap clocks in once', two.map(function (r) { return r.code; }).sort().join() === '200,409' && db.prepare('SELECT COUNT(*) AS n FROM shifts').get().n === 1);
  let m = (await call(aroha, '/api/me')).d;
  check('on the clock, on the right panel', m.shift.tasks[0].ref === 'AA2' && m.shift.tasks[0].job === '9001' && m.shift.in_place.accuracy === 12, m.shift);
  let blocked = false;
  try { db.prepare("INSERT INTO shifts (person_id, status, started_at) VALUES (?, 'open', 'x')").run(idOf('Aroha')); } catch (e) { blocked = true; }
  check('the database itself refuses a second open shift', blocked);

  // switching
  set('2026-12-17', '09:17');
  check('switching to the same task is refused', (await call(aroha, '/api/switch', { task: task })).code === 409);
  await call(aroha, '/api/switch', { task: { kind: 'panel', work_type: 'FIX', ref: 'AA1', job: '9001', cast: '2026-12-18' } });
  set('2026-12-17', '11:02');
  await call(aroha, '/api/switch', { task: { kind: 'other', work_type: 'OTHER', note: 'Cleaning the yard' } });
  set('2026-12-17', '11:40');
  await call(aroha, '/api/switch', { task: { kind: 'job', work_type: 'FIX', job: '9002' } });
  check('other work needs a note', (await call(aroha, '/api/switch', { task: { kind: 'other', work_type: 'OTHER', note: ' ' } })).code === 400);
  check('switching when not on the clock is refused', (await call(caleb, '/api/switch', { task: task })).code === 409);
  await call(caleb, '/api/clock-in', { task: { kind: 'panel', work_type: 'CHIP', ref: 'AA1', job: '9001', cast: '2026-12-18' }, photo: PHOTO });

  await call(caleb, '/api/switch', { task: { kind: 'job', work_type: 'CHIP', job: '9002' } });
  t = new Date(+t + 40000); // 40 seconds later
  await call(caleb, '/api/switch', { task: { kind: 'panel', work_type: 'CHIP', ref: 'AA1', job: '9001', cast: '2026-12-18' } });
  m = (await call(caleb, '/api/me')).d;
  check('a wrong pick fixed within the minute leaves no trace in the hours', m.shift.tasks.length === 1 && m.shift.tasks[0].ref === 'AA1', m.shift.tasks);
  check('times are kept to the whole minute', new Date(m.shift.tasks[0].started) % MIN === 0);

  // the supervisor's view
  check('workers cannot see the team page', (await call(aroha, '/api/crew')).code === 403 && (await call(aroha, '/api/hours')).code === 403);
  let c = (await call(sam, '/api/crew')).d;
  check('two people on, the rest not in, each with a team', c.on.length === 2 && c.not_in.length === 23 && c.on[0].team && c.not_in[0].team, c.not_in);
  check('no location shows as none, and still clocks in', c.on[1].name === 'Caleb' && c.on[1].in_place === null);
  check('supervisor can see a photo', (await call(sam, '/api/photo/' + c.on[0].in_photo)).code === 200);
  check('a worker cannot see someone else\'s', (await call(caleb, '/api/photo/' + c.on[0].in_photo)).code === 404);
  check('a shift still going can\'t be finished for them', (await call(sam, '/api/shifts/' + c.on[0].id + '/finish', { time: '10:00', reason: 'x' })).code === 409);

  // clocking out
  set('2026-12-17', '15:30');
  const out = (await call(aroha, '/api/clock-out', { photo: PHOTO, gps: GPS })).d;
  const s = out.today[0];
  const sum = s.tasks.reduce(function (n, x) { return n + (new Date(x.ended) - new Date(x.started)); }, 0);
  check('task hours add up to the clocked hours exactly', sum === new Date(s.ended) - new Date(s.started) && sum === 570 * MIN, sum / MIN);
  check('four tasks, back to back', s.tasks.length === 4 && s.tasks.slice(1).every(function (x, i) { return x.started === s.tasks[i].ended; }));
  check('clocking out twice is refused', (await call(aroha, '/api/clock-out', { photo: PHOTO })).code === 409);
  let h = (await call(sam, '/api/hours?from=2026-12-14')).d;
  const row = function (job, ref, w) { return h.rows.filter(function (r) { return r.job === job && r.ref === ref && r.work_type === w; })[0]; };
  check('hours land on the right job and panel', row('9001', 'AA2', 'FIX').ms === 187 * MIN && row('9001', 'AA1', 'FIX').ms === 99 * MIN && row('9002', '', 'FIX').ms === 218 * MIN, h.rows);
  check('same panel, different work, kept apart', row('9001', 'AA1', 'CHIP').ms === 230 * MIN);

  check('half an hour comes off for breaks, shared over the tasks', s.break_minutes === 30 && s.tasks.map(function (x) { return x.off; }).join() === '10,6,2,12', s.tasks.map(function (x) { return x.off; }));

  // variations and wrong tasks
  const wall = s.tasks[0].id; const yard = s.tasks[2].id;
  check('a worker can\'t mark a variation', (await call(aroha, '/api/entries/' + wall, { hours_kind: 'variation', variation_note: 'x' })).code === 403);
  check('a variation must say what it is', (await call(sam, '/api/entries/' + wall, { hours_kind: 'variation', variation_note: ' ' })).code === 400);
  check('a variation must be on a job', (await call(sam, '/api/entries/' + yard, { hours_kind: 'variation', variation_note: 'x' })).code === 400);
  check('supervisor marks one', (await call(sam, '/api/entries/' + wall, { hours_kind: 'variation', variation_note: 'Extra cast-ins' })).code === 200);
  h = (await call(sam, '/api/hours?from=2026-12-14')).d;
  const vr = h.rows.filter(function (r) { return r.variation; });
  check('it\'s itemised on its own line, total unchanged', vr.length === 1 && vr[0].variation === 'Extra cast-ins' && vr[0].ms === 187 * MIN && h.variation_ms === 187 * MIN, h);
  await call(sam, '/api/entries/' + wall, { hours_kind: 'normal' });
  check('and can go back to normal', (await call(sam, '/api/hours?from=2026-12-14')).d.variation_ms === 0);
  check('a wrong task is moved to the right one', (await call(sam, '/api/entries/' + yard, { task: { kind: 'panel', work_type: 'FIX', ref: 'AA1', job: '9002', cast: '2026-12-21' } })).code === 200);
  h = (await call(sam, '/api/hours?from=2026-12-14')).d;
  check('its hours follow, its times don\'t change', h.rows.some(function (r) { return r.job === '9002' && r.ref === 'AA1' && r.ms === 36 * MIN; }) && h.total_ms === (540 + 230) * MIN, h);
  await call(sam, '/api/entries/' + yard, { task: { kind: 'other', work_type: 'OTHER', note: 'Cleaning the yard' } });

  // the board moves: hours stay with the panel they were done on
  db.exec("UPDATE production_items SET ref = 'ZZ9', job_number = '7777' WHERE ref = 'AA2'");
  clock.forgetBoard();
  h = (await call(sam, '/api/hours?from=2026-12-14')).d;
  check('a change on the Production Board doesn\'t move past hours', row('9001', 'AA2', 'FIX').ms === 187 * MIN);

  // forgetting to clock out
  set('2026-12-18', '06:30');
  m = (await call(caleb, '/api/me')).d;
  check('forgotten shift is set aside, not left running', m.shift === null && m.unfinished.length === 1);
  check('can still start the next day', (await call(caleb, '/api/clock-in', { task: { kind: 'job', work_type: 'CHIP', job: '9001' }, photo: PHOTO })).code === 200);
  h = (await call(sam, '/api/hours?from=2026-12-14')).d;
  check('its hours wait until a supervisor sets the finish', h.waiting === 1 && !row('9001', 'AA1', 'CHIP'));
  c = (await call(sam, '/api/crew')).d;
  const id = c.unfinished[0].id;
  check('a reason is needed', (await call(sam, '/api/shifts/' + id + '/finish', { time: '16:00', reason: '' })).code === 400);
  check('a finish before they started is refused', (await call(sam, '/api/shifts/' + id + '/finish', { time: '11:30', reason: 'x' })).code === 400);
  check('a worker can\'t set it', (await call(caleb, '/api/shifts/' + id + '/finish', { time: '16:00', reason: 'x' })).code === 403);
  check('supervisor sets it', (await call(sam, '/api/shifts/' + id + '/finish', { time: '16:00', reason: 'Phone flat' })).code === 200);
  h = (await call(sam, '/api/hours?from=2026-12-14')).d;
  check('now it counts', h.waiting === 0 && row('9001', 'AA1', 'CHIP').ms === 230 * MIN, h.rows);
  const wk = (await call(caleb, '/api/my-week')).d;
  check('the person sees who set it and why', wk.shifts[0].fixed_by === 'Sam' && wk.shifts[0].fixed_reason === 'Phone flat');
  check('every change is logged', db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE table_name IN ('shifts','time_entries')").get().n === 15, db.prepare('SELECT who, after_json FROM audit_log').all());

  // night shift, daylight saving
  const ben = await (async function () { db.prepare("UPDATE people SET role = 'worker' WHERE id = ?").run(idOf('Dani')); return signIn('Dani', '1111'); })();
  set('2026-12-18', '20:00'); await call(ben, '/api/clock-in', { task: { kind: 'other', work_type: 'PRO', note: 'Night pour' }, photo: PHOTO });
  set('2026-12-19', '04:00'); const n = (await call(ben, '/api/clock-out', { photo: PHOTO })).d;
  // staff clocking on to a variation
  set('2026-12-19', '06:00');
  const vt = { kind: 'job', work_type: 'CHIP', job: '9002' };
  check('a variation must say what it is', (await call(caleb, '/api/switch', { task: Object.assign({ is_variation: true, variation: ' ' }, vt) })).code === 400);
  check('and belong to a job', (await call(caleb, '/api/switch', { task: { kind: 'other', work_type: 'CHIP', note: 'x', is_variation: true, variation: 'x' } })).code === 400);
  const cv = await signIn('Eli', '1111').then(async function (c) { const r = await call(c, '/api/clock-in', { task: Object.assign({ is_variation: true, variation: 'Extra cast-ins' }, vt), photo: PHOTO, gps: GPS }); return { c: c, r: r }; });
  check('staff clock on to one themselves', cv.r.code === 200 && cv.r.d.shift.tasks[0].variation === 'Extra cast-ins', cv.r);
  set('2026-12-19', '08:00');
  check('same job, normal hours, is a real switch', (await call(cv.c, '/api/switch', { task: vt })).d.shift.tasks.length === 2);
  h = (await call(sam, '/api/hours?from=2026-12-14')).d;
  check('only the variation part is a variation', h.variation_ms === 120 * MIN, h.variation_ms);
  set('2026-12-19', '09:00'); await call(cv.c, '/api/clock-out', { photo: PHOTO });

  // breaks
  const pia = await signIn('Pia', (db.prepare("SELECT role FROM people WHERE name LIKE 'Pia'").get().role === 'supervisor') ? '2222' : '1111');
  const shift = async function (day, a, b) { set(day, a); await call(pia, '/api/clock-in', { task: { kind: 'other', work_type: 'PRO', note: 'x' }, photo: PHOTO }); set(day, b); return (await call(pia, '/api/clock-out', { photo: PHOTO })).d.today; };
  check('a short shift keeps its time', (await shift('2026-12-21', '06:00', '09:59'))[0].break_minutes === 0);
  check('4 hours or more loses half an hour', (await shift('2026-12-22', '06:00', '10:00'))[0].break_minutes === 30);
  await shift('2026-12-23', '06:00', '11:00');
  check('clocking out for lunch isn\'t charged twice', (await shift('2026-12-23', '11:30', '16:00')).every(function (x) { return x.break_minutes === 0; }));
  await shift('2026-12-24', '06:00', '11:00');
  check('only one break a day', (await shift('2026-12-24', '11:05', '16:00')).reduce(function (n, x) { return n + x.break_minutes; }, 0) === 30);
  set('2026-12-19', '04:00');
  check('a night shift past midnight is 8 hours on the day it started', (await call(sam, '/api/crew?day=2026-12-18')).d.done.some(function (x) { return new Date(x.ended) - new Date(x.started) === 480 * MIN; }), n.today);
  check('clocks going forward (27 Sep 2026): 6 hours on the wall is 5 worked', nz.at('2026-09-27', '06:00') - nz.at('2026-09-27', '00:00') === 300 * MIN);
  check('clocks going back (5 Apr 2026): 6 is 7', nz.at('2026-04-05', '06:00') - nz.at('2026-04-05', '00:00') === 420 * MIN);

  // access and tidy-up
  db.prepare('UPDATE people SET active = 0 WHERE id = ?').run(idOf('Caleb'));
  check('someone made inactive is signed out', (await call(caleb, '/api/me')).code === 401);
  check('signing out clears the cookie', /Max-Age=0/.test((await call(sam, '/api/sign-out', {})).raw));
  check('a form from another site is refused', (await call(aroha, '/api/clock-out', {}, { 'Content-Type': 'text/plain' })).code === 400);
  check('the code can\'t be read through the web address', (await call('', '/server.js')).code === 404 && (await call('', '/../db.js')).code === 404);
  for (const f of ['/', '/crew', '/app.js', '/crew.js', '/shared.js', '/styles.css', '/logo.png']) check('serves ' + f, (await call('', f)).code === 200);
  console.log(ok + ' passed, ' + bad + ' failed');
  server.close(); process.exit(bad ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });

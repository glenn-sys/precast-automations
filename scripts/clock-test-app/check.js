// A full run through the test app, as the made-up "Aroha Demo". Run in Cloud Shell after a deploy: node check.js
// Then: node database.js tidy   removes the shifts it made.
const BASE = 'https://precast-clock-test.azurewebsites.net';
const PHOTO = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF]), Buffer.alloc(300, 1)]).toString('base64');
let bad = 0;
const say = function (name, pass, extra) { if (!pass) bad++; console.log((pass ? 'ok    ' : 'FAIL  ') + name + (pass ? '' : ' ' + JSON.stringify(extra).slice(0, 300))); };
const call = async function (cookie, path, body) {
  const r = await fetch(BASE + path, body === undefined ? { headers: { cookie: cookie || '' } } : { method: 'POST', headers: { cookie: cookie || '', 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = /json/.test(r.headers.get('content-type'));
  return { code: r.status, d: json ? await r.json() : null, set: r.headers.get('set-cookie') || '' };
};
(async function () {
  const names = (await call('', '/api/names')).d;
  say('25 staff, test database', names.names.length === 25 && names.test === true, names.names.length);
  const id = names.names.filter(function (p) { return p.name === 'Aroha Demo'; })[0].id;
  const inn = await call('', '/api/sign-in', { person_id: id, pin: '1111' });
  say('sign in, secure cookie', inn.code === 200 && /Secure/.test(inn.set) && /HttpOnly/.test(inn.set), inn);
  const me = inn.set.split(';')[0];
  const work = (await call(me, '/api/work?type=FIX&q=')).d;
  say('panels planned today come first', /^Planned today/.test(work.panels[0].why), work);
  const p = work.panels[0]; const p2 = work.panels[1];
  const task = function (x) { return { kind: 'panel', work_type: 'FIX', ref: x.ref, job: x.job, cast: x.cast }; };
  let r = await call(me, '/api/clock-in', { task: task(p), photo: PHOTO, gps: { lat: -36.8, lng: 174.6, accuracy: 10 } });
  say('clock in', r.code === 200 && r.d.shift.tasks[0].ref === p.ref && r.d.shift.in_place.lat === -36.8, r);
  r = await call(me, '/api/clock-in', { task: task(p), photo: PHOTO });
  say('second clock in refused', r.code === 409, r);
  console.log('      waiting a minute...');
  await new Promise(function (ok) { setTimeout(ok, 61000); });
  r = await call(me, '/api/switch', { task: Object.assign({ is_variation: true, variation: 'Test variation' }, task(p2)) });
  say('switch to a variation', r.code === 200 && r.d.shift.tasks.length === 2 && r.d.shift.tasks[1].variation === 'Test variation', r);
  const boss = (await call('', '/api/sign-in', { person_id: 1, pin: '2222' })).set.split(';')[0];
  const crew = await call(boss, '/api/crew');
  const a = crew.code === 200 && crew.d.on.filter(function (s) { return s.name === 'Aroha Demo'; })[0];
  say('supervisor sees them on', !!a, crew);
  say('photo loads', a && (await call(boss, '/api/photo/' + a.in_photo)).code === 200);
  const fc = await call(boss, '/api/reo-forecast');
  const line = fc.code === 200 && fc.d.panels.filter(function (x) { return x.ref === p.ref && x.work_type === 'FIX'; })[0];
  say('Reo forecast has the panel and its hours', line && line.forecast > 0 && line.clocked > 0, fc);
  say('worker refused the supervisor page', (await call(me, '/api/crew')).code === 403);
  r = await call(me, '/api/clock-out', { photo: PHOTO });
  say('clock out', r.code === 200 && r.d.shift === null && r.d.today.length >= 1, r);
  const h = await call(boss, '/api/hours');
  say('hours by job', h.code === 200 && h.d.rows.length > 0, h);
  const mine = r.d.today[r.d.today.length - 1].tasks[0].id;
  say('worker can\'t mark a variation', (await call(me, '/api/entries/' + mine, { hours_kind: 'variation', variation_note: 'x' })).code === 403);
  say('supervisor marks a variation', (await call(boss, '/api/entries/' + mine, { hours_kind: 'variation', variation_note: 'Test' })).code === 200);
  const h2 = await call(boss, '/api/hours');
  say('it is itemised', h2.d.variation_ms > 0 && h2.d.rows.some(function (x) { return x.variation === 'Test'; }), h2);
  const jb = await call(boss, '/api/jobs');
  say('job budgets, from the Production Board', jb.code === 200 && jb.d.jobs.length > 0 && jb.d.jobs.some(function (j) { return j.budget > 0; }) && jb.d.can_edit === false, jb);
  say('supervisor can\'t set a budget', (await call(boss, '/api/jobs', { job: 'X', hours: { FIX: 1 } })).code === 403);
  say('payroll is managers only', (await call(boss, '/api/payroll')).code === 403 && (await call(me, '/api/payroll/timesheet.csv')).code === 403);
  const live = await fetch('https://precast-reo-demo-gsa9ewerhsb5caen.newzealandnorth-01.azurewebsites.net/board');
  say('live Reo Planner still up', live.status === 200, live.status);
  console.log(bad ? bad + ' FAILED' : 'ALL GOOD');
  process.exit(bad ? 1 : 0); // don't wait on open connections
})().catch(function (e) { console.log('FAILED', e.message); });

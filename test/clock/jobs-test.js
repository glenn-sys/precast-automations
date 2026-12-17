// Checks job scopes and budgets. Run from the repo folder: node test/clock/jobs-test.js
const { db, seed } = require('./stand-in-sql');
const clock = require('../../clock/clock');
const nz = require('../../clock/nz-time');
const jobs = require('../../clock/jobs');
const { addDemoStaff } = require('../../clock/demo-staff');
const server = require('../../clock/server');

let ok = 0; let bad = 0;
function check(name, pass, extra) { if (pass) ok++; else { bad++; console.log('FAIL  ' + name, extra === undefined ? '' : JSON.stringify(extra)); } }
let t;
const set = function (day, time) { t = nz.at(day, time); };
clock.clockNow.now = function () { return new Date(t); };
const PHOTO = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF]), Buffer.alloc(300, 1)]).toString('base64');
const refused = async function (p) { try { await p; return null; } catch (e) { return e.code; } };

(async function () {
  set('2026-12-14', '06:00');
  seed([{ cast: '2026-12-17', job: '9001', ref: 'A1', fix: 17, cb: 2, chip: 6 }, { cast: '2026-12-18', job: '9001', ref: 'A2', fix: 8 }, { cast: '2026-12-18', job: '9002', ref: 'B1', fix: 5 }, { cast: '2026-09-01', job: '8000', ref: 'OLD', fix: 5 }]);
  await clock.getNames().catch(function () { }); await addDemoStaff();
  const people = db.prepare('SELECT id, name, role, team FROM people').all();
  const boss = people.filter(function (p) { return p.role === 'manager'; })[0];
  const find = async function (n) { return (await jobs.getJobs()).jobs.filter(function (j) { return j.job === n; })[0]; };
  const line = function (j, w) { return j.lines.filter(function (l) { return l.work_type === w; })[0]; };
  const work = async function (i, a, b, task) { set('2026-12-15', a); await clock.clockIn(people[i], { photo: PHOTO, task: task }); set('2026-12-15', b); await clock.clockOut(people[i], { photo: PHOTO }); };

  let j = await find('9001');
  check('starts with the Production Board\'s hours added up', !j.is_set && j.budget === 33 && line(j, 'FIX').budget === 25 && line(j, 'CHIP').budget === 6, j);
  check('jobs long finished aren\'t listed', !(await find('8000')));

  await work(0, '06:00', '14:30', { kind: 'panel', work_type: 'FIX', ref: 'A1', job: '9001', cast: '2026-12-17' });
  await work(1, '06:00', '09:00', { kind: 'job', work_type: 'CHIP', job: '9001' });
  await work(2, '06:00', '08:00', { kind: 'panel', work_type: 'FIX', ref: 'A2', job: '9001', cast: '2026-12-18' });
  await work(3, '06:00', '08:00', { kind: 'panel', work_type: 'YARD', ref: 'A2', job: '9001', cast: '2026-12-18' });
  const entry = function (ref, w) { return db.prepare('SELECT id FROM time_entries WHERE ref = ? AND work_type = ?').get(ref, w).id; };
  await clock.changeEntry(people[0], entry('A2', 'FIX'), { hours_kind: 'variation', variation_note: 'Extra lifters' });
  j = await find('9001');
  check('panel hours and whole-job hours both come off the job, less the break', line(j, 'FIX').used === 8 && line(j, 'CHIP').used === 3, j.lines);
  check('variations are itemised and stay out of the budget', j.variations.length === 1 && j.variations[0].what === 'Extra lifters' && j.variation_hours === 2 && j.used === 13, j);
  check('work with no budget still shows', line(j, 'YARD').budget === null && line(j, 'YARD').used === 2);

  await jobs.saveJob(boss, { job: '9001', name: 'Sample Street', scope: 'Walls A1 to A20\nNo install', hours: { FIX: '30', CHIP: 10.5, YARD: '', PRO: 0 } });
  j = await find('9001');
  check('a set budget takes over from the Production Board\'s', j.is_set && j.budget === 40.5 && line(j, 'FIX').budget === 30 && !line(j, 'C&B') && line(j, 'PRO').budget === 0 && j.set_by === 'Manager Demo', j);
  check('scope and name kept', j.name === 'Sample Street' && j.scope.indexOf('No install') > 0);
  check('hours already clocked carry over', j.used === 13);
  await jobs.saveJob(boss, { job: ' 9001', name: 'Sample Street', scope: '', hours: { FIX: 20 } });
  j = await find('9001');
  check('changing it replaces the old hours', j.budget === 20 && db.prepare('SELECT COUNT(*) AS n FROM job_budget_hours').get().n === 1);
  check('both saves are logged, with what was there before', db.prepare("SELECT before_json FROM audit_log WHERE table_name = 'job_scopes'").all().filter(function (a) { return /10\.5/.test(a.before_json || ''); }).length === 1);

  check('can\'t clock on to a job that isn\'t set up', await refused(clock.clockIn(people[4], { photo: PHOTO, task: { kind: 'job', work_type: 'YARD', job: 'INST-7' } })) === 400);
  await jobs.saveJob(boss, { job: 'INST-7', name: 'Albany install', is_new: true, hours: { YARD: 40 } });
  const found = (await clock.findWork(people[4].id, 'YARD', 'alb')).jobs;
  check('a new job can be found by name or number', found.length === 1 && found[0].job === 'INST-7' && (await clock.findWork(people[4].id, 'YARD', 'inst')).jobs.length === 1, found);
  await work(4, '06:00', '09:00', { kind: 'job', work_type: 'YARD', job: 'inst-7' });
  check('and clocked against its budget', (await find('INST-7')).used === 3 && (await find('INST-7')).budget === 40);
  check('adding a job twice is refused', await refused(jobs.saveJob(boss, { job: 'inst-7', is_new: true, hours: { FIX: 1 } })) === 409);
  check('no hours, silly hours and no number are refused', await refused(jobs.saveJob(boss, { job: '9', hours: {} })) === 400 && await refused(jobs.saveJob(boss, { job: '9', hours: { FIX: -1 } })) === 400 && await refused(jobs.saveJob(boss, { job: '9', hours: { FIX: 'ten' } })) === 400 && await refused(jobs.saveJob(boss, { job: ' ', hours: { FIX: 1 } })) === 400);

  await new Promise(function (r) { server.listen(0, r); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const as = async function (id, pin) { return (await fetch(base + '/api/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ person_id: id, pin: pin }) })).headers.get('set-cookie').split(';')[0]; };
  const save = async function (c) { return (await fetch(base + '/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: c }, body: JSON.stringify({ job: '9002', hours: { FIX: 9 } }) })).status; };
  const sup = await as(people[0].id, '2222');
  check('supervisors can look but not set', (await fetch(base + '/api/jobs', { headers: { cookie: sup } })).status === 200 && await save(sup) === 403);
  const worker = await as(people[10].id, '1111');
  check('workers can do neither', (await fetch(base + '/api/jobs', { headers: { cookie: worker } })).status === 403 && await save(worker) === 403);
  check('the manager can', await save(await as(boss.id, '3333')) === 200 && (await find('9002')).budget === 9);
  console.log(ok + ' passed, ' + bad + ' failed');
  process.exit(bad ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });

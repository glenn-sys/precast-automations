// Checks the whole line: clock in, job, clock out, week, payroll files. Run from the repo folder: node test/clock/payroll-test.js
const { db, seed } = require('./stand-in-sql');
const clock = require('../../clock/clock');
const nz = require('../../clock/nz-time');
const payroll = require('../../clock/payroll');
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
  set('2026-12-14', '05:00');
  seed([{ cast: '2026-12-17', job: '9001', ref: 'A1', fix: 17 }, { cast: '2026-12-18', job: '9002(125)', ref: 'B1', fix: 5 }]);
  await clock.getNames().catch(function () { }); await addDemoStaff();
  const people = db.prepare('SELECT id, name, role, payroll_id FROM people').all();
  const boss = people.filter(function (p) { return p.role === 'manager'; })[0];
  check('test staff have made-up iPayroll IDs', people.every(function (p) { return /^TEST\d\d$/.test(p.payroll_id); }));
  db.prepare("UPDATE people SET name = 'Māia O''Neil, Jr' WHERE id = ?").run(people[0].id);
  const a1 = { kind: 'panel', work_type: 'FIX', ref: 'A1', job: '9001', cast: '2026-12-17' };
  const b1 = { kind: 'panel', work_type: 'FIX', ref: 'B1', job: '9002(125)', cast: '2026-12-18' };
  const work = async function (i, day, steps, out) {
    for (let k = 0; k < steps.length; k++) { set(day, steps[k][0]); if (k === 0) await clock.clockIn(people[i], { photo: PHOTO, task: steps[k][1] }); else await clock.switchTask(people[i], { task: steps[k][1] }); }
    if (out) { set(day, out); await clock.clockOut(people[i], { photo: PHOTO }); }
  };
  await work(0, '2026-12-13', [['06:00', a1]], '14:30'); // Sunday before: not this week
  await work(0, '2026-12-14', [['06:00', a1], ['09:20', b1], ['11:07', { kind: 'other', work_type: 'YARD', note: '=Cleaning, yard' }]], '14:30');
  await work(0, '2026-12-15', [['06:00', a1]], '14:30');
  await work(0, '2026-12-20', [['06:00', b1]], '09:20'); // Sunday: this week
  await work(1, '2026-12-16', [['06:00', b1]], '16:10');
  await work(2, '2026-12-17', [['06:00', a1]], null); // forgot
  set('2026-12-21', '08:00');

  let w = await payroll.getWeek('2026-12-17');
  const me = w.people.filter(function (p) { return p.id === people[0].id; })[0];
  check('Monday to Sunday, NZ days', w.from === '2026-12-14' && w.to === '2026-12-20' && !me.days['2026-12-13'] && me.days['2026-12-20'] > 0, me.days);
  check('hours for the week are right', me.hours === 19.33 && me.days['2026-12-15'] === 8, me); // 8 + 8 + 3h20
  const cents = function (l) { return l.reduce(function (n, x) { return n + Math.round(x.hours * 100); }, 0); };
  check('every line adds up to the week exactly', w.people.every(function (p) { return cents(p.lines) === Math.round(p.hours * 100) && Math.round(Object.keys(p.days).reduce(function (n, d) { return n + p.days[d]; }, 0) * 100) === Math.round(p.hours * 100); }));
  check('a forgotten clock-out holds the file back, by name', w.not_ready.unfinished.length === 1 && await refused(payroll.ipayrollFile(boss, '2026-12-14', true)) === 409);
  const sh = db.prepare("SELECT id FROM shifts WHERE person_id = ?").get(people[2].id).id;
  await clock.setFinish({ name: 'Boss' }, sh, { time: '14:00', reason: 'Phone flat' });
  db.prepare('UPDATE people SET payroll_id = NULL WHERE id = ?').run(people[1].id);
  check('so does a missing iPayroll ID', (await payroll.getWeek('2026-12-14')).not_ready.no_id.length === 1 && await refused(payroll.ipayrollFile(boss, '2026-12-14', true)) === 409);
  check('an ID someone else has is refused', await refused(payroll.setPayrollId(boss, people[1].id, people[2].payroll_id)) === 409 && await refused(payroll.setPayrollId(boss, people[1].id, 'a,b')) === 400);
  await payroll.setPayrollId(boss, people[1].id, 'ben.s');

  const f = await payroll.ipayrollFile(boss, '2026-12-14', true);
  const rows = f.body.trim().split('\r\n').map(function (l) { return l.split(','); });
  check('header iPayroll expects', rows[0].join() === 'id,name,T1,costCentre', rows[0]);
  check('plain text, four columns on every line', /^[\x20-\x7e\r\n]*$/.test(f.body) && rows.every(function (r) { return r.length === 4; }), rows);
  const mine = rows.filter(function (r) { return r[0] === people[0].payroll_id; });
  check('one line per job, and one for no job', mine.length === 3 && mine.map(function (r) { return r[3]; }).sort().join('|') === '|9001|9002(125)', mine);
  check('hours to two decimals, adding up to the week', rows.slice(1).every(function (r) { return /^\d+\.\d\d$/.test(r[2]); }) && Math.round(mine.reduce(function (n, r) { return n + Number(r[2]); }, 0) * 100) === 1933, mine);
  const flat = (await payroll.ipayrollFile(boss, '2026-12-14', false)).body.trim().split('\r\n');
  check('without jobs: one line each', flat.length === 4 && /,19\.33,$/.test(flat.filter(function (l) { return l.indexOf(people[0].payroll_id) === 0; })[0]), flat);
  const sheet = (await payroll.timesheetFile('2026-12-14')).body;
  check('timesheet lists every login with its job', sheet.split('\r\n').length === 1 + 5 + 1 + 1 + 3 + 1 + 1 && /Mon,14\/12\/2026,6:00am,2:30pm,9001,A1,Steel fixing,6:00am,9:20am,/.test(sheet), sheet);
  check('names and notes can\'t break it or run as a formula', /"Māia O'Neil, Jr"/.test(sheet) && /"'=Cleaning, yard"/.test(sheet));
  check('says when a finish time was set by someone else', /Finish time set by Boss/.test(sheet));
  check('each iPayroll download is logged', db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE table_name = 'payroll_export'").get().n === 2);
  check('an empty week gives no file', await refused(payroll.ipayrollFile(boss, '2026-11-02', true)) === 404);

  await new Promise(function (r) { server.listen(0, r); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const as = async function (id, pin) { return (await fetch(base + '/api/sign-in', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ person_id: id, pin: pin }) })).headers.get('set-cookie').split(';')[0]; };
  const sup = await as(people[1].id, '2222'); const man = await as(boss.id, '3333');
  const paths = ['/api/payroll', '/api/payroll/ipayroll.csv?week=2026-12-14', '/api/payroll/timesheet.csv?week=2026-12-14'];
  for (const p of paths) check('managers only: ' + p, (await fetch(base + p, { headers: { cookie: sup } })).status === 403 && (await fetch(base + p, { headers: { cookie: man } })).status === 200);
  const dl = await fetch(base + paths[1], { headers: { cookie: man } });
  check('comes down as a file', /attachment; filename="iPayroll week 2026-12-14.csv"/.test(dl.headers.get('content-disposition')));
  console.log(ok + ' passed, ' + bad + ' failed');
  process.exit(bad ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });

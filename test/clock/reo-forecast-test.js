// Checks the Reo forecast against clocked hours. Run from the repo folder: node test/clock/reo-forecast-test.js
const { db, seed } = require('./stand-in-sql');
const clock = require('../../clock/clock');
const nz = require('../../clock/nz-time');
const { reoForecast } = require('../../clock/reo-forecast');
const { addDemoStaff } = require('../../clock/demo-staff');

let ok = 0; let bad = 0;
function check(name, pass, extra) { if (pass) ok++; else { bad++; console.log('FAIL  ' + name, extra === undefined ? '' : JSON.stringify(extra)); } }
let t;
const set = function (day, time) { t = nz.at(day, time); };
clock.clockNow.now = function () { return new Date(t); };
const PHOTO = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF]), Buffer.alloc(300, 1)]).toString('base64');

(async function () {
  set('2026-12-14', '06:00');
  seed([
    { cast: '2026-12-17', job: '9001', ref: 'PA1', fix: 17 }, { cast: '2026-12-18', job: '9001', ref: 'PA2', fix: 8, cb: 2 }, { cast: '2026-12-15', job: '9001', ref: 'PA3', fix: 5 },
    { cast: '2026-12-19', job: '9002', ref: 'PA4', fix: 4 }, { cast: '2026-12-22', job: '9002', ref: 'BIG', fix: 30 }, { cast: '2026-12-18', job: '9002', ref: 'NOPLAN', fix: 3 },
    { cast: '2026-12-16', job: '9001', ref: 'P1', fix: 6 }, { cast: '2027-01-13', job: '9003', ref: 'P1', fix: 9 }, // two jobs reuse one panel number
    { cast: '2026-12-17', job: '9004', ref: 'VP1', fix: 1.42 }, { cast: '2026-12-23', job: '9004', ref: 'VP1', fix: 1.42 } // one job casts it twice
  ], [
    { day: '2026-12-14', team: 1, ref: 'PA1', hrs: 10 }, { day: '2026-12-15', team: 2, ref: 'pa1 ', hrs: 7 }, // shared between teams
    { day: '2026-12-15', team: 1, ref: 'PA2', hrs: 8, extra: 2, status: 'pending' }, { day: '2026-12-15', team: 9, ref: 'PA2', hrs: 2 }, { day: '2026-12-16', team: 1, ref: 'PA2', rework: 3 },
    { day: '2026-12-14', team: 3, ref: 'PA3', hrs: 5 }, { day: '2026-12-16', team: 3, ref: 'PA4', hrs: 4, extra: 6, status: 'declined' },
    { day: '2026-12-12', team: 4, ref: 'BIG', hrs: 18 }, { day: '2026-12-16', team: 4, ref: 'BIG', hrs: 12 }, // split over two weeks
    { day: '2026-12-15', team: 5, ref: 'P1', hrs: 6 }, { day: '2027-01-11', team: 5, ref: 'P1', hrs: 9 },
    { day: '2026-12-15', team: 6, ref: 'VP1', hrs: 1.42 }, { day: '2026-12-16', team: 6, ref: 'VP1', hrs: 1.42 }, { day: '2026-12-17', team: 7, ref: 'GHOST', hrs: 2 }
  ]);
  await clock.getNames().catch(function () { }); await addDemoStaff();
  const people = db.prepare('SELECT id, name, role, team FROM people').all();
  const who = function (i) { return people[i]; };
  const work = async function (i, day, a, b, ref, job, cast, type) {
    set(day, a); await clock.clockIn(who(i), { photo: PHOTO, task: ref ? { kind: 'panel', work_type: type || 'FIX', ref: ref, job: job, cast: cast } : { kind: 'job', work_type: 'FIX', job: job } });
    if (b) { set(day, b); await clock.clockOut(who(i), { photo: PHOTO }); }
  };
  await work(0, '2026-12-14', '06:00', '11:00', 'PA1', '9001', '2026-12-17');
  await work(1, '2026-12-14', '06:00', '11:00', 'PA1', '9001', '2026-12-17');
  await work(0, '2026-12-15', '06:00', '15:00', 'PA2', '9001', '2026-12-18');
  await work(2, '2026-12-15', '06:00', '08:00', 'PA2', '9001', '2026-12-18', 'C&B');
  await work(1, '2026-12-15', '06:00', '13:00', 'P1', '9001', '2026-12-16');
  await work(3, '2026-12-12', '06:00', '12:00', 'BIG', '9002', '2026-12-22');
  await work(3, '2026-12-15', '06:00', '08:30', 'NOPLAN', '9002', '2026-12-18');
  await work(4, '2026-12-15', '06:00', '07:30', null, '9002');
  await work(5, '2026-12-15', '06:00', '09:00', 'PA2', '9001', '2026-12-18', 'CHIP');
  await work(6, '2026-12-15', '06:00', null, 'PA4', '9002', '2026-12-19'); // forgets to clock out
  await work(2, '2026-12-16', '09:00', null, 'PA1', '9001', '2026-12-17'); // still on it
  set('2026-12-16', '11:00');
  let r = await reoForecast();
  const get = function (ref, w) { return r.panels.filter(function (p) { return p.ref === ref && p.work_type === (w || 'FIX'); })[0]; };

  check('defaults to this week', r.from === '2026-12-14' && r.to === '2026-12-20', r.from);
  check('a panel shared by two teams is one line, with one total', r.panels.filter(function (p) { return p.ref === 'PA1'; }).length === 1 && get('PA1').forecast === 17 && get('PA1').planned.length === 2, get('PA1'));
  check('two people for 5 hours each, less half an hour each, plus 2 so far today', get('PA1').clocked === 11 && get('PA1').left === 6, get('PA1'));
  check('shows who is on it now', get('PA1').on_now.length === 1 && get('PA1').on_now[0] === who(2).name);
  check('extra hours count, and show as waiting for Paul', get('PA2').forecast === 10 && get('PA2').waiting === 2);
  check('rework isn\'t forecast', get('PA2').rework === 3);
  check('steel fixing and cut & bend are kept apart, and chippy hours stay out', get('PA2').clocked === 8.5 && get('PA2', 'C&B').clocked === 2 && get('PA2', 'C&B').forecast === 2);
  check('declined hours aren\'t forecast', get('PA4').forecast === 4);
  check('a forgotten clock-out isn\'t counted', get('PA4').clocked === 0 && !get('PA4').on_now.length, get('PA4'));
  check('cast with nothing clocked is flagged', get('PA3').missed === true && get('PA1').missed === false);
  check('a cage split over two weeks shows its whole forecast and all its hours', get('BIG').forecast === 30 && get('BIG').clocked === 5.5, get('BIG'));
  check('the same number on another job isn\'t mixed in', get('P1').job === '9001' && get('P1').forecast === 6 && get('P1').left === -0.5, get('P1'));
  check('one job casting it twice close together is one plan, like the Reo Planner', get('VP1').forecast === 2.84, get('VP1'));
  check('a panel not on the Production Board still shows', get('GHOST').job === '' && get('GHOST').forecast === 2);
  check('counts the panels over', r.over === 1, r.panels.filter(function (p) { return p.left < -0.1; }));
  check('reo hours on a panel nobody planned', r.unplanned.length === 1 && r.unplanned[0].ref === 'NOPLAN' && r.unplanned[0].clocked_week === 2.5, r.unplanned);
  check('reo hours not on a panel', r.other_hours === 1.5, r.other_hours);
  const reoClocked = db.prepare("SELECT SUM((julianday(COALESCE(e.ended_at, '2026-12-15T22:00:00.000Z')) - julianday(e.started_at)) * 24) AS h FROM time_entries e JOIN shifts s ON s.id = e.shift_id WHERE e.work_type IN ('FIX','C&B') AND NOT (s.status = 'open' AND s.person_id = ?)").get(who(6).id).h - db.prepare('SELECT SUM(s.break_minutes) / 60.0 AS h FROM shifts s WHERE s.person_id <> ?').get(who(5).id).h;
  check('no clocked reo hour goes missing: planned + unplanned + other = everything clocked', Math.abs(r.clocked + 2.5 + 1.5 - reoClocked) < 0.02, [r.clocked, reoClocked]);

  const pa2 = db.prepare("SELECT id FROM time_entries WHERE ref = 'PA2' AND work_type = 'FIX'").get().id;
  await clock.changeEntry(who(0), pa2, { hours_kind: 'variation', variation_note: 'Design change' });
  r = await reoForecast();
  check('a variation doesn\'t use up the forecast, and still shows', get('PA2').clocked === 0 && r.variation_hours === 8.5, get('PA2'));
  await clock.changeEntry(who(0), pa2, { hours_kind: 'normal' });

  db.exec("UPDATE production_items SET cast_date = '2026-12-21' WHERE ref = 'PA1'");
  clock.forgetBoard();
  r = await reoForecast();
  check('when the cast day moves, forecast and hours stay together', r.panels.filter(function (p) { return p.ref === 'PA1'; }).length === 1 && get('PA1').clocked === 11 && get('PA1').forecast === 17 && get('PA1').cast === '2026-12-21', get('PA1'));
  const before = JSON.stringify(db.prepare('SELECT * FROM reo_plan_entries').all());
  await reoForecast('2026-12-07');
  check('the Reo board is never changed', JSON.stringify(db.prepare('SELECT * FROM reo_plan_entries').all()) === before);
  console.log(ok + ' passed, ' + bad + ' failed');
  process.exit(bad ? 1 : 0);
})().catch(function (e) { console.error(e); process.exit(1); });

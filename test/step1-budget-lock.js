// Step 1 checks: the budget is locked to the Production Board, and a cage can be shared between teams.
// Run from the repo folder:  node test/step1-budget-lock.js   (needs the app's packages: npm install in app/)
// Uses the stand-in database only. Made-up panels.
const standIn = require('./stand-in-db');
const app = require('../app/server.js');

const W = '2026-12-14';      // Mon
const NEXT = '2026-12-21';   // the Monday after
const PANELS = [
  { ref: 'T37', cast: '2026-12-18', fix: 3.07, cb: 1.5, kg: 120, job: '9001' },
  { ref: 'T26', cast: '2026-12-19', fix: 16.42, cb: 4, kg: 800, job: '9001' },
  { ref: 'TZERO', cast: '2026-12-18', fix: 0, cb: 0, kg: 10, job: '9002' },
  { ref: 'TFAR', cast: '2027-02-05', fix: 6, kg: 50, job: '9003' },
  { ref: 'TSOON', cast: '2026-12-16', fix: 5, kg: 90, job: '9004' },
  { ref: 'TB1', cast: '2026-11-20', fix: 1, kg: 10, job: '9005' },
  { ref: 'TB1', cast: '2026-12-18', fix: 0.82, kg: 8, job: '9006' },
  { ref: 'TV15', cast: '2026-12-17', fix: 1.42, job: '9007' },
  { ref: 'TV15', cast: '2026-12-24', fix: 1.42, job: '9007' },
  { ref: 'THIST', cast: '2026-12-17', fix: 10, kg: 200, job: '9004' }
];
let base; let pass = 0; const fails = [];

async function call(method, url, body) {
  const r = await fetch(base + url, { method: method, headers: { 'Content-Type': 'application/json', 'X-User-Name': 'Glenn test' }, body: body ? JSON.stringify(body) : undefined });
  return r.json();
}
const add = function (ref, day, team, more) { return call('POST', '/api/entries', Object.assign({ week: W, day: day, team_id: team, ref: ref, start: '07:00' }, more)); };
const put = function (id, body) { return call('PUT', '/api/entries/' + id, body); };
const find = async function (ref, team, week) { return (await call('GET', '/api/search?week=' + (week || W) + '&team=' + (team || 2) + '&q=' + ref)).result.results.filter(function (x) { return x.ref === ref; })[0]; };
function ok(name, cond, got) {
  if (cond) { pass++; console.log('  ok    ' + name); } else { fails.push(name); console.log('  FAIL  ' + name + '\n          got: ' + JSON.stringify(got)); }
}
const near = function (a, b) { return Math.abs(a - b) < 0.005; };
async function group(title, fn) { console.log(title); standIn.reset(PANELS); try { await fn(); } catch (e) { fails.push(title); console.log('  FAIL  stopped: ' + e.message); } }

async function main() {
  await new Promise(function (r) { app.server.listen(0, r); });
  base = 'http://127.0.0.1:' + app.server.address().port;

  await group('A panel only goes in once', async function () {
    const a = await add('T37', 0, 1);
    ok('budget and KG fill from the Production Board', a.ok && a.result.budget === 3.07 && a.result.kg === 120, a);
    const b = await add('T37', 2, 3);
    ok('second try refused, says where and how to move it', !b.ok && /Mon 14\/12 Team 1/.test(b.error) && /Remove it there first to move it/.test(b.error), b);
    const c = await add('T37', 0, 1, { week: NEXT });
    ok('refused the week after too', !c.ok && /already planned/.test(c.error), c);
    const d = await add('T37', 0, 9);
    ok('Cut & Bend has its own budget', d.ok && d.result.budget === 1.5, d);
    await call('DELETE', '/api/entries/' + a.result.id);
    const e = await add('T37', 2, 3);
    ok('removing it frees it to go somewhere else', e.ok && e.result.budget === 3.07, e);
  });

  await group('Hours can\'t be pushed up', async function () {
    const x = await add('T37', 0, 1, { hours: 99 });
    ok('99 hours refused', !x.ok && /3\.07/.test(x.error), x);
    const y = await add('T37', 0, 1, { budget: 99 });
    ok('a typed budget is ignored', y.ok && y.result.budget === 3.07, y);
    const z = await put(y.result.id, { budget: 99, est: 4 });
    ok('budget can\'t be changed on a saved entry; Est can', z.ok && z.result.budget === 3.07 && z.result.est === 4, z);
    const u = await put(y.result.id, { hours: 5 });
    ok('hours can\'t go above what\'s left', !u.ok, u);
    for (const bad of [0, -2, 'abc']) { const q = await add('T26', 0, 1, { hours: bad }); ok('hours of ' + bad + ' refused', !q.ok, q); }
  });

  await group('Sharing a cage', async function () {
    const a = await add('T26', 0, 2, { hours: 8 });
    ok('8 of 16.42 on Team 2', a.ok && a.result.budget === 8, a);
    const s = await find('T26');
    ok('search offers 8.42 left and says where the 8 is', s && s.left === 8.42 && /Team 2/.test(s.where), s);
    const over = await add('T26', 0, 4, { hours: 8.43 });
    ok('Team 4 can\'t take 8.43', !over.ok, over);
    const b = await add('T26', 0, 4);
    ok('Team 4 gets 8.42', b.ok && b.result.budget === 8.42, b);
    ok('the two add up to 16.42 exactly', near(a.result.budget + (b.result || {}).budget, 16.42), [a.result, b.result]);
    ok('KG is shared too, not counted twice (800 in total)', near(a.result.kg + (b.result || {}).kg, 800), [a.result.kg, (b.result || {}).kg]);
    const up = await put(a.result.id, { hours: 9 });
    ok('can\'t go up when nothing is left', !up.ok, up);
    const dn = await put(b.result.id, { hours: 6 });
    ok('Team 4 lowered to 6', dn.ok && dn.result.budget === 6, dn);
    const up2 = await put(a.result.id, { hours: 10.42 });
    ok('Team 2 can then take the freed hours', up2.ok && up2.result.budget === 10.42, up2);
    ok('KG still adds up to 800', near(dn.result.kg + up2.result.kg, 800), [dn.result.kg, up2.result.kg]);
  });

  await group('Lowering hours on a cage already in', async function () {
    const a = await add('T26', 0, 2);
    const l = await put(a.result.id, { hours: 8 });
    ok('16.42 lowered to 8', l.ok && l.result.budget === 8, l);
    const b = await add('T26', 1, 4);
    ok('the next day is offered the other 8.42', b.ok && b.result.budget === 8.42, b);
    const k = await put(b.result.id, { hours: 4, kg: 77 });
    ok('a KG typed by hand is kept', k.ok && k.result.kg === 77, k);
    ok('every change is logged', standIn.db.audit.filter(function (x) { return /reo_plan_entries/.test(x.q); }).length === 4, standIn.db.audit.length);
  });

  await group('Two clicks at once', async function () {
    const r = await Promise.all([add('T37', 0, 1), add('T37', 0, 1), add('T37', 0, 3)]);
    ok('only one gets in', r.filter(function (x) { return x.ok; }).length === 1, r.map(function (x) { return x.ok; }));
  });

  await group('Planned a long way ahead', async function () {
    const a = await add('TFAR', 0, 1);
    const b = await add('TFAR', 1, 1);
    ok('can\'t be planned twice more than 4 weeks before the cast day', !(a.ok && b.ok), [a, b]);
  });

  await group('Workbook history', async function () {
    const id = standIn.seedEntry({ week_monday: W, work_date: '2026-12-14', team_id: 1, ref: 'THIST', est_hours: 3 });
    const a = await put(id, { start: '08:00', budget: '', est: 4, actual: '', rework: '', kg: '' });
    ok('an Est-only line from the workbook can still be edited', a.ok && a.result.est === 4 && a.result.budget === null, a);
    const over = standIn.seedEntry({ week_monday: W, work_date: '2026-12-15', team_id: 1, ref: 'THIST', budget_hours: 14 });
    const b = await put(over, { hours: 12 });
    ok('an over-budget line can be brought down', b.ok && b.result.budget === 12, b);
    const c = await put(over, { hours: 13 });
    ok('but not back up', !c.ok, c);
    const d = await add('THIST', 2, 1);
    ok('a panel used up in the workbook can\'t be planned again', !d.ok && /Tue 15\/12 Team 1/.test(d.error), d);
  });

  await group('Panel with no hours on the Production Board', async function () {
    const a = await add('TZERO', 0, 1);
    ok('can be planned, with a budget of 0', a.ok && a.result.budget === 0, a);
    const b = await add('TZERO', 1, 1);
    ok('but only once', !b.ok && /Mon 14\/12 Team 1/.test(b.error), b);
  });

  await group('Same panel number used again', async function () {
    standIn.seedEntry({ week_monday: '2026-11-16', work_date: '2026-11-20', team_id: 4, ref: 'TB1', budget_hours: 1 });
    const a = await add('TB1', 0, 1);
    ok('another job\'s panel 4 weeks earlier doesn\'t use up this one', a.ok && a.result.budget === 0.82, a);
    const b = await add('TB1', 1, 2);
    ok('and this one still only goes in once', !b.ok && /Mon 14\/12 Team 1/.test(b.error) && !/Team 4/.test(b.error), b);
    const c = await add('TV15', 0, 1, { hours: 1.42 });
    const d = await add('TV15', 0, 1, { week: NEXT });
    ok('cast twice on one job, a week apart: 1.42 each', c.ok && d.ok && d.result.budget === 1.42, [c, d]);
    const e = await add('TV15', 1, 1, { week: NEXT });
    ok('a third is refused', !e.ok, e);
  });

  await group('Search and other entries', async function () {
    const list = (await call('GET', '/api/search?week=' + W + '&team=1&q=')).result.results.map(function (x) { return x.ref; });
    ok('soonest cast date first', list[0] === 'TSOON', list);
    await add('TSOON', 0, 1);
    const after = (await call('GET', '/api/search?week=' + W + '&team=1&q=')).result.results.map(function (x) { return x.ref; });
    ok('planned panels drop to the bottom', after[after.length - 1] === 'TSOON', after);
    const n = await add('', 0, 1, { budget: 2 });
    ok('an entry with no Ref still saves its hours', n.ok && n.result.budget === 2, n);
    const m = await add('NOPE', 0, 1);
    ok('a Ref not on the Production Board is refused', !m.ok, m);
  });

  console.log('\n' + pass + ' passed, ' + fails.length + ' failed');
  process.exit(fails.length ? 1 : 0);
}
main().catch(function (e) { console.error(e); process.exit(1); });

// Moving and removing a panel from the Board, and long cages running into the next day. Made-up panels.
// Run from the repo folder:  node test/move-and-carry.js
const standIn = require('./stand-in-db');
const app = require('../app/server.js');
const W = '2026-12-14'; const NEXT = '2026-12-21';
let base; let bad = 0; let pass = 0;
const ok = function (n, c, got) { if (c) { pass++; console.log('  ok    ' + n); } else { bad++; console.log('  FAIL  ' + n + '\n          got: ' + JSON.stringify(got)); } };
async function call(m, u, b) { return (await fetch(base + u, { method: m, headers: { 'X-User-Name': 'Glenn test' }, body: b ? JSON.stringify(b) : undefined })).json(); }
const add = function (ref, day, team, more) { return call('POST', '/api/entries', Object.assign({ week: W, day: day, team_id: team, ref: ref, start: '07:00' }, more)); };
const put = function (id, b) { return call('PUT', '/api/entries/' + id, b); };
// The bars on a day: [team, lane text, label lines]
async function bars(day, week) {
  const h = await (await fetch(base + '/board?week=' + (week || W) + '&day=' + day)).text();
  const out = [];
  h.split('<section class="team').slice(1).forEach(function (sec) {
    const team = sec.match(/aria-label="([^"]+)"/)[1];
    (sec.match(/<div class="bar[\s\S]*?<\/div>/g) || []).forEach(function (b) { out.push({ team: team, id: Number(b.match(/data-id="(\d+)"/)[1]), title: b.match(/title="([^"]*)"/)[1], text: b.replace(/<[^>]+>/g, ' ').trim() }); });
  });
  return out;
}
const crew = function (date, team, n) { for (let i = 0; i < n; i++) standIn.db.crew.push({ work_date: new Date(date), team_id: team, position: i, name: 'Person ' + i, labour_hours: null }); };
const PANELS = [
  { ref: 'M1', cast: '2026-12-19', fix: 6, cb: 2, kg: 300, job: '9001' }, { ref: 'BIG', cast: '2026-12-23', fix: 30, kg: 2000, job: '9001' },
  { ref: 'HUGE', cast: '2026-12-23', fix: 50, kg: 3000, job: '9001' }, { ref: 'SMALL', cast: '2026-12-23', fix: 4, kg: 100, job: '9001' },
  { ref: 'DUP', cast: '2026-12-18', fix: 5, job: '9001' }, { ref: 'DUP', cast: '2027-01-22', fix: 7, job: '9005' }
];

async function main() {
  await new Promise(function (r) { app.server.listen(0, r); });
  base = 'http://127.0.0.1:' + app.server.address().port;

  console.log('Moving');
  standIn.reset(PANELS);
  let a = (await add('M1', 1, 4)).result;
  let m = await put(a.id, { work_date: '2026-12-16', team_id: 2, start: '08:15' });
  ok('to another day, team and time, keeping its hours and KG', m.ok && m.result.day === 2 && m.result.team_id === 2 && m.result.start === '08:15' && m.result.budget === 6 && m.result.kg === 300, m);
  ok('gone from Tuesday, there on Wednesday', (await bars(1)).length === 0 && (await bars(2))[0].team === 'Team 2', [await bars(1), await bars(2)]);
  let d = await add('M1', 3, 1);
  ok('still can\'t be added twice; says the new place', !d.ok && /Wed 16\/12 Team 2/.test(d.error), d);
  m = await put(a.id, { work_date: '2026-12-21' });
  ok('into next week', m.ok && m.result.week === NEXT && (await call('GET', '/api/plan?week=' + NEXT)).result.entries.length === 1, m);
  d = await put(a.id, { team_id: 9 });
  ok('not from fixing to Cut & Bend (separate budgets)', !d.ok && /separate budgets/.test(d.error), d);
  d = await put(a.id, { work_date: '2026-12-20' }); ok('not onto a Sunday', !d.ok && /Sunday/.test(d.error), d);
  d = await put(a.id, { work_date: '2027-01-25' }); ok('not to weeks after it casts', !d.ok, d);
  d = await put(a.id, { hours: 9 }); ok('moving doesn\'t loosen the budget', !d.ok, d);
  const log = standIn.db.audit.filter(function (x) { return /reo_plan_entries/.test(x.q) && x.before && x.after; });
  ok('each move is logged with where it was and where it went', log.length === 2 && JSON.parse(log[0].before).work_date === '2026-12-15' && JSON.parse(log[0].after).work_date === '2026-12-16', log.length);
  a = (await add('DUP', 0, 1)).result;
  d = await put(a.id, { work_date: '2027-01-18' }); ok('not onto another job\'s panel with the same number', !d.ok, d);
  const h = standIn.seedEntry({ week_monday: W, work_date: '2026-12-15', team_id: 4, ref: 'M1', budget_hours: 17 });
  d = await put(h, { work_date: '2026-12-16' }); ok('an over-budget workbook line can still be moved', d.ok && d.result.budget === 17, d);
  await call('DELETE', '/api/entries/' + h); ok('and removed', !(await bars(2)).some(function (b) { return b.id === h; }));
  const s = (await call('GET', '/api/search?week=' + W + '&team=1&q=DUP')).result.results[0];
  ok('search says where to jump to', s.at && s.at.week === W && s.at.day === 0 && s.at.id === a.id, s);

  console.log('Long cages');
  standIn.reset(PANELS);
  crew('2026-12-14', 1, 2); crew('2026-12-15', 1, 2);
  a = (await add('BIG', 0, 1, { start: '06:00' })).result;
  let mon = await bars(0); let tue = await bars(1);
  ok('30 hrs, 2 people: Monday fills and says it continues', /15 hrs/.test(mon[0].text) && /30 total/.test(mon[0].text) && /continues Tue/.test(mon.map(function (b) { return b.text; }).join(' ')), mon);
  // 15 h each; 10.5 h fit between 6:00 and 6:45 less three 45-minute breaks; 4.5 h left: 6:00-9:00, 9:45-11:15
  ok('Tuesday carries on to 11:15am', /continued/.test(tue[0].text) && /11:15am/.test(tue[tue.length - 1].text) && tue[0].id === a.id, tue);
  ok('nothing on Wednesday', (await bars(2)).length === 0, await bars(2));
  ok('one entry, budget counted once', standIn.db.entries.length === 1 && (await call('GET', '/api/budget?week=' + W)).result.totals.planned === 30);
  await add('SMALL', 2, 1, { start: '06:00' });
  let wed = (await bars(2))[0];
  ok('4 hrs shows as 2 hrs each, 4 total (no staff set: halved, as the workbook does)', /2 hrs/.test(wed.text) && /4 total/.test(wed.text), wed);
  crew('2026-12-16', 1, 1); wed = (await bars(2))[0];
  ok('one person on the team: not split', /4 hrs/.test(wed.text) && !/total/.test(wed.text), wed);
  await call('DELETE', '/api/entries/' + wed.id);
  await add('SMALL', 1, 1, { start: '' });
  tue = await bars(1);
  ok('a panel with no start time queues after it', tue.some(function (b) { return /SMALL/.test(b.title) && /11:15am to/.test(b.title); }), tue.map(function (b) { return b.title; }));
  crew('2026-12-15', 1, 2);
  tue = (await bars(1)).filter(function (b) { return b.id === a.id; });
  ok('4 people on Tuesday finish it sooner (8:15am)', /8:15am/.test(tue[tue.length - 1].text), tue);

  standIn.reset(PANELS);
  await add('HUGE', 4, 3, { start: '06:00' }); // Friday, no staff set: divided by 2, as the workbook does. 25 h each: Fri 10.5, Sat 10.5, Mon 4
  ok('three days, over the weekend: Friday, Saturday, then Monday', /continues Sat/.test((await bars(4)).pop().text) && /continues Mon/.test((await bars(5)).pop().text) && /10:45am/.test((await bars(0, NEXT)).pop().text) && (await bars(1, NEXT)).length === 0,
    [await bars(4), await bars(5), await bars(0, NEXT)]);

  console.log('\n' + pass + ' passed, ' + bad + ' failed');
  process.exit(bad ? 1 : 0);
}
main().catch(function (e) { console.error(e); process.exit(1); });

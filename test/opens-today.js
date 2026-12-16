// The app opens on today, whatever has or hasn't been planned. Run from the repo folder:  node test/opens-today.js
const standIn = require('./stand-in-db');
const app = require('../app/server.js');
let bad = 0;
const ok = function (n, c, got) { console.log((c ? '  ok    ' : '  FAIL  ') + n + (c ? '' : ' ' + JSON.stringify(got))); if (!c) bad++; };
const add = function (iso, n) { return new Date(new Date(iso).getTime() + n * 864e5).toISOString().slice(0, 10); };
const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });
const mon = add(today, -((new Date(today).getUTCDay() + 6) % 7));
app.server.listen(0, async function () {
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const plan = async function () { return (await (await fetch(base + '/api/plan')).json()).result; };
  standIn.reset([]);
  let p = await plan();
  ok('nothing planned at all: this week', p.week === mon, p.week);
  standIn.seedEntry({ week_monday: add(mon, -7), work_date: add(mon, -7), team_id: 1, ref: 'OLD', budget_hours: 2 });
  p = await plan();
  ok('only last week planned: still this week, and next week can be picked', p.week === mon && p.weeks.join() === [add(mon, -7), mon, add(mon, 7)].join(), p.weeks);
  standIn.seedEntry({ week_monday: add(mon, 21), work_date: add(mon, 21), team_id: 1, ref: 'AHEAD', budget_hours: 2 });
  p = await plan();
  ok('planned weeks ahead: still this week, list in order', p.week === mon && p.weeks.join() === p.weeks.slice().sort().join(), p.weeks);
  const h = await (await fetch(base + '/board')).text();
  const d = (new Date(today).getUTCDay() + 6) % 7;
  ok('the Board opens on today (Monday on a Sunday)', h.indexOf('/board?week=' + mon + '&day=' + (d > 5 ? 0 : d) + '" class="on"') > 0);
  console.log('\n' + (4 - bad) + ' passed, ' + bad + ' failed');
  process.exit(bad ? 1 : 0);
});

// Weeks can be picked and planned up to the week of 27 Dec 2027 (Glenn, 18 Dec 2026). The app still opens on the latest week with entries.
// Run from the repo folder:  node test/weeks-ahead.js
const standIn = require('./stand-in-db');
const app = require('../app/server.js');
let bad = 0; let n = 0;
const ok = function (t, c, got) { n++; console.log((c ? '  ok    ' : '  FAIL  ') + t + (c ? '' : ' ' + JSON.stringify(got))); if (!c) bad++; };
app.server.listen(0, async function () {
  const base = 'http://127.0.0.1:' + app.server.address().port;
  const plan = async function (w) { return (await (await fetch(base + '/api/plan' + (w ? '?week=' + w : ''))).json()).result; };
  standIn.reset([{ ref: 'FAR1', cast: '2027-12-30', fix: 6, kg: 300, job: '9100' }]);
  standIn.seedEntry({ week_monday: '2026-12-07', work_date: '2026-12-08', team_id: 1, ref: 'OLD', budget_hours: 2 });
  let p = await plan();
  ok('opens on the latest week with entries', p.week === '2026-12-07', p.week);
  ok('list runs every week to 27/12/2027', p.weeks[0] === '2026-12-07' && p.weeks[p.weeks.length - 1] === '2027-12-27' && p.weeks.length === 56, [p.weeks[0], p.weeks[p.weeks.length - 1], p.weeks.length]);
  const h = await (await fetch(base + '/board')).text();
  ok('the Board\'s week list has 27/12/2027', /27\/12\/2027/.test(h));
  const a = await (await fetch(base + '/api/entries', { method: 'POST', headers: { 'X-User-Name': 'Glenn test' }, body: JSON.stringify({ week: '2027-12-27', day: 1, team_id: 1, ref: 'FAR1', start: '07:00' }) })).json();
  ok('a panel can be planned in the week of 27/12/2027', a.ok && a.result.budget === 6, a);
  p = await plan('2027-12-27');
  ok('and it shows there', p.entries.length === 1, p.entries.length);
  ok('Week and Budget views open for that week', (await fetch(base + '/week?week=2027-12-27')).status === 200 && (await fetch(base + '/budget?week=2027-12-27')).status === 200);
  console.log('\n' + (n - bad) + ' passed, ' + bad + ' failed');
  process.exit(bad ? 1 : 0);
});

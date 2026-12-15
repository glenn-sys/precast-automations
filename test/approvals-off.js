// Approvals are switched off (Glenn, 16 Dec): nothing about them may show on any screen, even with over-budget panels in the week.
// Run from the repo folder:  node test/approvals-off.js
const standIn = require('./stand-in-db');
const app = require('../app/server.js');
let bad = 0;
const ok = function (n, c) { console.log((c ? '  ok    ' : '  FAIL  ') + n); if (!c) bad++; };
app.server.listen(0, async function () {
  const base = 'http://127.0.0.1:' + app.server.address().port;
  standIn.reset([{ ref: 'TOVER', cast: '2026-12-18', fix: 5 }]);
  standIn.seedEntry({ week_monday: '2026-12-14', work_date: '2026-12-14', team_id: 1, ref: 'TOVER', budget_hours: 12 });
  for (const u of ['/board?week=2026-12-14&day=0', '/week?week=2026-12-14', '/budget?week=2026-12-14', '/plan']) {
    const h = await (await fetch(base + u)).text();
    const text = h.replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>/g, '');
    ok(u + ' says nothing about approvals', !/approv|declined/i.test(text));
  }
  const p = (await (await fetch(base + '/api/plan?week=2026-12-14')).json()).result;
  const ck = p.checks[p.entries[0].check];
  ok('an over-budget panel still reads "Over by 7 hrs"', ck.label === 'Over by 7 hrs' && !ck.needsApproval);
  await fetch(base + '/api/entries/1', { method: 'PUT', body: JSON.stringify({ est: 3 }) });
  ok('saving makes no approval request', standIn.db.requests.length === 0);
  const r = await fetch(base + '/approve', { redirect: 'manual' });
  ok('the old Approvals address goes to the Board', r.status === 302 && r.headers.get('location') === '/board');
  process.exit(bad ? 1 : 0);
});

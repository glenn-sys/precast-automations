// Rework: its own red bar with a reason and who, never touching the budget. Made-up panels.
// Run from the repo folder:  node test/rework.js
const standIn = require('./stand-in-db');
const app = require('../app/server.js');
const reader = require('../app/board-reader.js');
const W = '2026-12-14';
let base; let bad = 0; let pass = 0;
const ok = function (n, c, got) { if (c) { pass++; console.log('  ok    ' + n); } else { bad++; console.log('  FAIL  ' + n + '\n          got: ' + JSON.stringify(got)); } };
async function call(m, u, b) { return (await fetch(base + u, { method: m, headers: { 'X-User-Name': 'Glenn test' }, body: b ? JSON.stringify(b) : undefined })).json(); }
const html = async function (u) { return (await fetch(base + u)).text(); };
const add = function (ref, day, team, more) { return call('POST', '/api/entries', Object.assign({ week: W, day: day, team_id: team, ref: ref, start: '07:00' }, more)); };
const WHY = 'Bars installed in the wrong position';
const rework = function (id, more) { return call('POST', '/api/rework', Object.assign({ entry_id: id, work_date: '2026-12-16', team_id: 2, start: '10:00', hours: 3, issue: WHY, who: ['Ann', 'Bob'] }, more)); };
const left = async function (ref) { return (await call('GET', '/api/search?week=' + W + '&team=1&q=' + ref)).result.results[0]; };

async function main() {
  await new Promise(function (r) { app.server.listen(0, r); });
  base = 'http://127.0.0.1:' + app.server.address().port;
  standIn.reset([{ ref: 'R1', cast: '2026-12-18', fix: 6, kg: 300, job: '9001' }, { ref: 'R0', cast: '2026-12-18', fix: 0, job: '9001' }]);
  ['Ann', 'Bob'].forEach(function (n, i) { standIn.db.crew.push({ work_date: new Date('2026-12-16'), team_id: 2, position: i, name: n, labour_hours: 8 }); });

  console.log('Adding');
  const p = (await add('R1', 0, 1, { hours: 4 })).result;
  const a = await rework(p.id);
  ok('another day and team, with hours, reason and who', a.ok && a.result.rework === 3 && a.result.day === 2 && a.result.team_id === 2 && a.result.ref === 'R1' && a.result.rework_issue === WHY && a.result.rework_who === 'Ann, Bob', a);
  let x = await rework(p.id, { issue: '' }); ok('a reason is needed', !x.ok && /reason/.test(x.error), x);
  x = await rework(p.id, { issue: '3. Drawings and specifications' }); ok('a heading isn\'t a reason', !x.ok, x);
  for (const h of ['', 0, -1, 'abc']) { x = await rework(p.id, { hours: h }); ok('hours of "' + h + '" refused', !x.ok, x); }
  x = await rework(p.id, { work_date: '2026-12-20' }); ok('not on a Sunday', !x.ok && /Sunday/.test(x.error), x);
  x = await rework(p.id, { work_date: '2062-12-18' }); ok('not years away', !x.ok, x);
  ok('only one got in, and it\'s logged', standIn.db.entries.length === 2 && standIn.db.audit.length === 2, standIn.db.audit.length);

  console.log('The budget');
  ok('the panel still has 2 of 6 hrs left', (await left('R1')).left === 2, await left('R1'));
  const bv = (await call('GET', '/api/budget?week=' + W)).result;
  ok('Budget view: 4 planned, rework not listed or counted', bv.rows.length === 1 && bv.totals.planned === 4, bv.totals);
  x = await add('R1', 1, 1); ok('the rest can still be planned', x.ok && x.result.budget === 2, x);
  const z = (await add('R0', 0, 3)).result;
  await rework(z.id); await call('DELETE', '/api/entries/' + z.id);
  x = await add('R0', 0, 4); ok('rework on a 0-hour panel doesn\'t count as planning it', x.ok, x);

  console.log('The Board');
  let h = await html('/board?week=' + W + '&day=2');
  ok('red bar shows the panel, reason and who', /title="R1 · Rework 3 hrs[^"]*Bars installed in the wrong position · Ann, Bob"/.test(h), (h.match(/title="[^"]*Rework[^"]*"/g) || []));
  ok('rework isn\'t split: 3 hrs from 10:00am runs to 1:00pm', /title="R1 · Rework 3 hrs · 10:00am to 1:00pm/.test(h), h.match(/title="R1[^"]*"/g));
  ok('3 + 3 hrs in the Rework total', /class="tot rw">6</.test(h), h.match(/class="tot rw"[^<]*</g));
  const empty = await html('/board?week=' + W + '&day=3');
  ok('every team has a Rework column, even with none that day', (empty.match(/class="rwcol"/g) || []).length === 9 && (empty.match(/>Rework<\/span>/g) || []).length === 9, (empty.match(/class="rwcol"/g) || []).length);
  ok('and a Rework total line', /class="tot rw"[^>]*>Rework</.test(empty));
  for (const s of h.match(/<script>[\s\S]*?<\/script>/g)) { try { new Function(s.replace(/<\/?script>/g, '')); } catch (e) { ok('page script parses', false, e.message); } }
  ok('Week and Trends still open', /R1/.test(await html('/week?week=' + W)) && /Trends/.test(await html('/trends')));

  console.log('Changing');
  x = await call('PUT', '/api/entries/' + a.result.id, { rework: 2.5, issue: 'Tied incorrectly', who: ['Bob'], work_date: '2026-12-17', team_id: 9, start: '11:00' });
  ok('hours, reason, who, day and any team', x.ok && x.result.rework === 2.5 && x.result.rework_issue === 'Tied incorrectly' && x.result.rework_who === 'Bob' && x.result.team_id === 9 && x.result.budget === null, x);
  x = await call('PUT', '/api/entries/' + a.result.id, { rework: 2, budget: 5 }); ok('can\'t be turned into budget hours', x.ok && x.result.budget === null, x);
  x = await call('PUT', '/api/entries/' + a.result.id, { issue: '' }); ok('the reason can\'t be blanked', !x.ok, x);
  x = await call('PUT', '/api/entries/' + p.id, { est: 5 }); ok('changing the panel leaves its own hours alone', x.ok && x.result.budget === 4 && x.result.rework === null, x);
  x = await call('DELETE', '/api/entries/' + a.result.id); ok('can be removed', x.ok, x);
  const old = standIn.seedEntry({ week_monday: W, work_date: '2026-12-15', team_id: 1, rework_hours: 2 });
  x = await call('PUT', '/api/entries/' + old, { rework: 3, issue: WHY }); ok('an old workbook rework line can be given a reason', x.ok && x.result.rework === 3, x);

  console.log('Reading the workbook');
  const rows = []; const t = 11.25 / 24;
  rows[5] = []; rows[5][1] = 6 / 24; rows[5][2] = 8; rows[5][5] = 2; rows[5][6] = 'P1'; rows[5][9] = 'P2'; // Budget for P1 and rework on P2, same row
  rows[26] = []; rows[26][1] = t; rows[26][41] = 4; rows[26][45] = 'P3'; // rework on its own, Team 5
  const e = reader.extractReoWeek('14.12.26', rows).entries;
  ok('rework on its own keeps its panel number', e.some(function (q) { return q.ref === 'P3' && q.rework_hours === 4 && q.team_id === 5 && q.budget_hours === null; }), e);
  ok('rework beside another panel\'s budget is kept apart', e.length === 3 && e.some(function (q) { return q.ref === 'P1' && q.budget_hours === 8 && q.rework_hours === null; }) && e.some(function (q) { return q.ref === 'P2' && q.rework_hours === 2 && q.budget_hours === null; }), e);

  console.log('\n' + pass + ' passed, ' + bad + ' failed');
  process.exit(bad ? 1 : 0);
}
main().catch(function (e) { console.error(e); process.exit(1); });

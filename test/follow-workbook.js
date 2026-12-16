// Keeping the app's copy the same as the Reo workbook, without touching anything done in the app. Made-up workbook, real layout.
// Run from the repo folder:  node test/follow-workbook.js
const path = require('path');
const ExcelJS = require(path.join(__dirname, '../app/node_modules/exceljs'));
const standIn = require('./stand-in-db');
const app = require('../app/server.js');
const W = '2026-12-14';
let base; let bad = 0; let pass = 0;
const ok = function (n, c, got) { if (c) { pass++; console.log('  ok    ' + n); } else { bad++; console.log('  FAIL  ' + n + '\n          got: ' + JSON.stringify(got)); } };
async function call(m, u, b) { return (await fetch(base + u, { method: m, headers: { 'X-User-Name': 'Glenn test' }, body: b && !Buffer.isBuffer(b) ? JSON.stringify(b) : b })).json(); }
// cells: { 'C6': 8, ... } on tab 14.12.26; column B holds the times
async function book(cells) {
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('14.12.26');
  for (let day = 0; day < 6; day++) for (let i = 0; i < 51; i++) ws.getCell('B' + (day * 63 + 6 + i)).value = (6 * 60 + i * 15) / 1440;
  Object.keys(cells).forEach(function (k) { if (cells[k] !== null) ws.getCell(k).value = cells[k]; });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const load = async function (cells) { return call('POST', '/api/reo/import', await book(cells)); };
const plan = async function () { return (await call('GET', '/api/plan?week=' + W)).result; };
const find = function (p, ref, team) { return p.entries.filter(function (e) { return e.ref === ref && (!team || e.team_id === team); }); };
// Mon Team 1: A 8 hrs at 6:00. Mon Team 2: B 6 hrs at 6:00, C 4 hrs at 10:00. Staff on both.
const FIRST = { C3: 'Ann', D3: 'Bob', L3: 'Cal', C6: 8, G6: 'A', K6: 300, L6: 6, P6: 'B', L22: 4, P22: 'C' };

async function main() {
  await new Promise(function (r) { app.server.listen(0, r); });
  base = 'http://127.0.0.1:' + app.server.address().port;
  standIn.reset([{ ref: 'A', cast: '2026-12-18', fix: 8 }, { ref: 'B', cast: '2026-12-18', fix: 6 }, { ref: 'C', cast: '2026-12-18', fix: 4 }, { ref: 'D', cast: '2026-12-18', fix: 5 }, { ref: 'E', cast: '2026-12-18', fix: 3 }]);
  let x = await load(FIRST); let p = await plan();
  ok('first read brings in the week and its staff', x.ok && x.result.added === 3 && p.entries.length === 3 && p.crew.length === 2, x);
  const ids = p.entries.map(function (e) { return e.id; }).join();
  x = await load(FIRST);
  ok('reading the same sheet again changes nothing', x.ok && x.result.added + x.result.changed + x.result.removed + x.result.crewDays === 0 && (await plan()).entries.map(function (e) { return e.id; }).join() === ids, x);

  console.log('The sheet moves on');
  const next = Object.assign({}, FIRST, { C6: 7, D6: 9, L22: null, P22: null, L3: 'Dee', AD25: null, AG25: 1, U69: 5, Y69: 'D' });
  const n = standIn.db.entries.length;
  x = await call('POST', '/api/reo/import?preview=1', await book(next));
  ok('a preview lists the changes and makes none', x.result.preview && x.result.added === 2 && x.result.details.length === 4 && standIn.db.entries.length === 3 && find(await plan(), 'A')[0].budget === 8, x.result);
  x = await call('POST', '/api/reo/import', await book(next)); p = await plan();
  ok('hours changed, with an Est added', find(p, 'A')[0].budget === 7 && find(p, 'A')[0].est === 9 && find(p, 'A')[0].id === Number(ids.split(',')[0]), find(p, 'A'));
  ok('a line taken off the sheet goes', find(p, 'C').length === 0, p.entries);
  ok('a new panel on Tuesday comes in', find(p, 'D').length === 1 && find(p, 'D')[0].day === 1 && find(p, 'D')[0].team_id === 3, find(p, 'D'));
  ok('so does new rework with no panel number', p.entries.some(function (e) { return e.rework === 1 && e.team_id === 4 && e.ref === ''; }), p.entries);
  ok('counts are right: 2 new, 1 changed, 1 gone', x.result.added === 2 && x.result.changed === 1 && x.result.removed === 1 && n === 3, x.result);
  ok('staff change too', p.crew.filter(function (c) { return c.team_id === 2; })[0].members[0].name === 'Dee' && x.result.crewDays === 1, p.crew);
  ok('the old lines are kept in the log', standIn.db.audit.some(function (a) { return /reo_import/.test(a.q) && /"before":\[/.test(a.after || ''); }));

  console.log('Things done in the app');
  await call('POST', '/api/entries', { week: W, day: 2, team_id: 5, ref: 'E' });
  await call('PUT', '/api/entries/' + find(p, 'B')[0].id, { est: 5 });
  const after = Object.assign({}, next, { L6: 5, AV6: 3, AZ6: 'E' });
  x = await load(after); p = await plan();
  ok('a panel planned in the app stays', find(p, 'E', 5).length === 1, find(p, 'E'));
  ok('and is reported when the sheet has it too', x.result.twice.length === 1 && /^In the app: E, Wed 16\/12 Team 5/.test(x.result.twice[0]), x.result.twice);
  ok('a sheet line changed in the app is left alone, and reported', find(p, 'B')[0].budget === 6 && find(p, 'B')[0].est === 5 && x.result.kept.length === 1, x.result.kept);

  console.log('Safety');
  const many = {}; for (let i = 0; i < 12; i++) { many['C' + (6 + i)] = 1; many['G' + (6 + i)] = 'M' + i; many['L' + (6 + i)] = 1; many['P' + (6 + i)] = 'N' + i; }
  await load(many); const big = (await plan()).entries.length;
  x = await load({ C6: 1, G6: 'M0' });
  ok('a sheet that suddenly looks half empty changes nothing', x.result.removed === 0 && x.result.skipped.length === 1 && (await plan()).entries.length === big, x.result);
  x = await load({ C2: 'TEAM 1' }); ok('nor does a blank one', x.ok && (await plan()).entries.length === big, x);

  console.log('\n' + pass + ' passed, ' + bad + ' failed');
  process.exit(bad ? 1 : 0);
}
main().catch(function (e) { console.error(e); process.exit(1); });

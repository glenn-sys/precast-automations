// The Rework page, and reading the workbook's Rework Log tab. Uses a made-up workbook with the real layout.
// Run from the repo folder:  node test/rework-log.js
const path = require('path');
const ExcelJS = require(path.join(__dirname, '../app/node_modules/exceljs'));
const standIn = require('./stand-in-db');
const app = require('../app/server.js');
let base; let bad = 0; let pass = 0;
const ok = function (n, c, got) { if (c) { pass++; console.log('  ok    ' + n); } else { bad++; console.log('  FAIL  ' + n + '\n          got: ' + JSON.stringify(got)); } };
async function call(m, u, b) { return (await fetch(base + u, { method: m, headers: { 'X-User-Name': 'Glenn test' }, body: b && !Buffer.isBuffer(b) ? JSON.stringify(b) : b })).json(); }
const at = function (h, m) { return (h + m / 60) / 24; };

async function book(logRows, noLog) {
  const wb = new ExcelJS.Workbook();
  const wk = wb.addWorksheet('09.11.26');
  // Monday 9 Nov. Team 1 plans A1 at 6:00; Team 5 reworks A2 at 11:15 (hours in AP, panel in AT); Team 2 reworks A9, which never made the log
  wk.getCell('B6').value = at(6, 0); wk.getCell('C6').value = 8; wk.getCell('G6').value = 'A1';
  wk.getCell('B27').value = at(11, 15); wk.getCell('AP27').value = 4; wk.getCell('AT27').value = 'A2';
  wk.getCell('B30').value = at(12, 0); wk.getCell('O30').value = 2; wk.getCell('S30').value = 'A9';
  if (!noLog) {
    const s = wb.addWorksheet('Rework Log');
    s.getCell('A1').value = 'REWORK LOG';
    s.getRow(3).values = ['Week', 'Date', 'Day', 'Project', 'Cast item', 'Issue', 'Who', 'Who (2)', 'Hours'];
    logRows.forEach(function (r, i) {
      r.forEach(function (v, c) { const cell = s.getRow(4 + i).getCell(c + 1); if (v !== null) cell.value = { formula: 'X' + (i + 1), result: v }; if (c < 2) cell.numFmt = 'd/mm/yy'; }); // the real tab is all formulas
    });
    s.getRow(4 + logRows.length).getCell(5).value = { formula: 'X99', result: '' }; // a spare, empty line
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
const D = function (iso) { return new Date(iso); };
const LOG = [
  [D('2026-11-09'), D('2026-11-09'), 'Monday', '1175 - Example Ave', 'A2', '3. Drawings and specifications', 'Ann', 'Bob', 4],
  [D('2026-11-09'), D('2026-11-10'), 'Tuesday', null, 'A3', 'Tied incorrectly', 'Ann', null, 6],
  [D('2026-11-09'), D('2026-11-11'), 'Wednesday', null, 'ZZ', null, 'Cal', null, 1],
  [D('2026-11-09'), D('2026-11-12'), 'Thursday', '1175 - Example Ave', 'A4', 'Tied incorrectly', 'Cal', null, 0]
];

async function main() {
  await new Promise(function (r) { app.server.listen(0, r); });
  base = 'http://127.0.0.1:' + app.server.address().port;
  standIn.reset([{ ref: 'A1', cast: '2026-11-12', fix: 8, job: '1175MH' }, { ref: 'A3', cast: '2026-11-13', fix: 5, job: '1175MH' }, { ref: 'A5', cast: '2026-12-18', fix: 5, job: '1190' }]);

  console.log('Import');
  // As the live app is now: the week is already in, with rework bars that lost their panel number
  standIn.seedEntry({ week_monday: '2026-11-09', work_date: '2026-11-09', team_id: 5, start_time: new Date('1970-01-01T11:15:00Z'), rework_hours: 4, source_cell: "'09.11.26'!AM27" });
  standIn.seedEntry({ week_monday: '2026-11-09', work_date: '2026-11-09', team_id: 2, start_time: new Date('1970-01-01T12:00:00Z'), rework_hours: 2, source_cell: "'09.11.26'!L30" });
  let x = await call('POST', '/api/reo/import', await book(LOG));
  ok('old bars get their panel numbers; the one line it didn\'t have is added', x.ok && x.result.changed === 2 && x.result.added === 1 && standIn.db.entries.length === 3 && standIn.db.entries[0].ref === 'A2', x);
  ok('4 lines read from the Rework Log', x.ok && x.result.reworkLog === 4 && standIn.db.log.length === 4, standIn.db.log);
  ok('the bar gets its reason and who', standIn.db.entries[0].rework_issue === 'Drawings and specifications' && standIn.db.entries[0].rework_who === 'Ann, Bob', standIn.db.entries[0]);
  x = await call('POST', '/api/reo/import', await book(LOG)); ok('importing again doesn\'t double it', x.ok && standIn.db.log.length === 4 && x.result.changed === 0 && x.result.added === 0, x);
  x = await call('POST', '/api/reo/import', await book([], true)); ok('a workbook without the tab doesn\'t wipe it', x.ok && standIn.db.log.length === 4, x);

  console.log('Totals');
  const get = async function (w) { return (await call('GET', '/api/rework?weeks=' + (w || 0))).result; };
  let r = await get();
  ok('same total as the log (11), bar not counted twice', r.total === 11 && r.rows.length === 4, r);
  ok('the 2 hrs that never made the log are reported', r.unlogged.hours === 2 && r.unlogged.count === 1, r.unlogged);
  ok('by reason, biggest first', r.byReason[0].name === 'Tied incorrectly' && r.byReason[0].hours === 6 && r.byReason[0].count === 2 && r.byReason[0].heading === 'Steel placement and dimensions', r.byReason);
  ok('heading-only and blank reasons are called out', r.byReason.some(function (q) { return q.name === 'Drawings and specifications (no exact reason)'; }) && r.byReason.some(function (q) { return q.name === 'No reason given'; }), r.byReason);
  ok('a blank job is filled from the Production Board, under the same name', r.byJob[0].name === '1175 - Example Ave' && r.byJob[0].hours === 10, r.byJob);
  ok('a panel it can\'t place says so', r.byJob.some(function (q) { return q.name === 'Job not known' && q.hours === 1; }), r.byJob);

  const who = function (n) { return r.byStaff.filter(function (q) { return q.name === n; })[0]; };
  ok('by staff: full hours for each person named, as the workbook does', who('Ann').hours === 10 && who('Ann').count === 2 && who('Bob').hours === 4 && r.byStaff[0].name === 'Ann', r.byStaff);

  console.log('Added on the Board');
  const p = (await call('POST', '/api/entries', { week: '2026-12-14', day: 2, team_id: 1, ref: 'A5' })).result;
  x = await call('POST', '/api/rework', { entry_id: p.id, work_date: '2026-12-16', team_id: 1, hours: 2.5, issue: 'Bars not tied securely', who: ['Cal'] });
  r = await get(); ok('counted, with its job, newest first', r.total === 13.5 && r.rows[0].ref === 'A5' && r.rows[0].job === '1190' && r.rows[0].entry_id === x.result.id, r.rows[0]);
  await call('POST', '/api/rework', { ref: 'A3', work_date: '2026-11-10', team_id: 1, hours: 6, issue: 'Tied incorrectly' });
  r = await get(); ok('the same rework in the app and the log counts once', r.total === 13.5, r.total);

  console.log('Pages');
  const h = await (await fetch(base + '/rework?weeks=0')).text();
  ok('page opens, with reason, job and staff tables', /By reason/.test(h) && /By job/.test(h) && /By staff member/.test(h) && /Tied incorrectly/.test(h));
  await call('POST', '/api/rework', { ref: 'A5', work_date: '2026-12-17', team_id: 1, hours: 3, issue: 'Detail sheet wrong', who: ['Cal'] });
  r = await get(); ok('hours from a wrong detail sheet are shown apart', who('Cal').sheet === 3 && who('Cal').hours === 6.5, who('Cal'));
  ok('it\'s under More', />Rework<\/a>/.test(await (await fetch(base + '/board')).text()));
  const tr = await (await fetch(base + '/trends')).text(); ok('Trends still opens', /Trends|No weeks/.test(tr));
  const ld = await (await fetch(base + '/load')).text();
  (ld.match(/<script>[\s\S]*?<\/script>/g) || []).forEach(function (s) { try { new Function(s.replace(/<\/?script>/g, '')); } catch (e) { ok('load page script parses', false, e.message); } });

  console.log('\n' + pass + ' passed, ' + bad + ' failed');
  process.exit(bad ? 1 : 0);
}
main().catch(function (e) { console.error(e); process.exit(1); });

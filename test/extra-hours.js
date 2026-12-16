// Extra hours: Emerson can plan past a panel's budget if he says why. They show as not in budget until Paul approves them (Glenn, 17 Dec).
// Run from the repo folder:  node test/extra-hours.js   (stand-in database, made-up panels and PIN)
process.env.APPROVER_PIN = '0000';
const standIn = require('./stand-in-db');
const app = require('../app/server.js');
const W = '2026-12-14';
let base; let bad = 0; let pass = 0;
const ok = function (n, c, got) { if (c) { pass++; console.log('  ok    ' + n); } else { bad++; console.log('  FAIL  ' + n + '\n          got: ' + JSON.stringify(got)); } };
async function call(m, u, b) { return (await fetch(base + u, { method: m, headers: { 'X-User-Name': 'Glenn test' }, body: b ? JSON.stringify(b) : undefined })).json(); }
const add = function (ref, day, team, more) { return call('POST', '/api/entries', Object.assign({ week: W, day: day, team_id: team, ref: ref, start: '07:00' }, more)); };
const put = function (id, b) { return call('PUT', '/api/entries/' + id, b); };
const decide = function (id, d, hours, pin, note) { return call('POST', '/api/extra-hours/' + id + '/decide', { decision: d, hours: hours, pin: pin || '0000', note: note }); };
const row = function (id) { return standIn.db.entries.filter(function (e) { return e.id === id; })[0]; };
const html = async function (u) { return (await fetch(base + u)).text(); };
const bars = async function (day) {
  return ((await html('/board?week=' + W + '&day=' + day)).match(/<div class="bar[\s\S]*?<\/div>/g) || []).map(function (b) {
    return { x: / xh/.test(b), top: Number(b.match(/top:(\d+)px/)[1]), title: b.match(/title="([^"]*)"/)[1], text: b.replace(/<[^>]+>/g, ' ').replace(/ +/g, ' ').trim() };
  });
};
const text = function (list) { return list.filter(function (x) { return x.x; }).map(function (x) { return x.text; }).join(' | '); };
const only = function (list) { const xs = list.filter(function (x) { return x.x; }); return xs.length && list.length > xs.length && list.every(function (x) { return x.x || x.top < xs[0].top; }); };
const PANELS = [{ ref: 'X10', cast: '2026-12-18', fix: 10, kg: 500, job: '9001' }, { ref: 'XZ', cast: '2026-12-18', fix: 0, kg: 20, job: '9001' },
  { ref: 'XL', cast: '2026-12-18', fix: 22, kg: 900, job: '9002' }];
const WHY = 'Drawing changed';

async function main() {
  await new Promise(function (r) { app.server.listen(0, r); });
  base = 'http://127.0.0.1:' + app.server.address().port;
  let a; let b; let c;

  console.log('Planning more than the budget');
  standIn.reset(PANELS);
  a = await add('X10', 0, 1, { hours: 14 });
  ok('needs a reason, and says how many hours are extra', !a.ok && a.over === 4 && /Say why/.test(a.error), a);
  a = await add('X10', 0, 1, { hours: 14, reason: '  ' });
  ok('a blank reason doesn\'t count', !a.ok, a);
  a = await add('X10', 0, 1, { hours: 14, reason: WHY });
  ok('saves as 10 in budget and 4 extra, waiting', a.ok && a.result.budget === 10 && a.result.extra === 4 && a.result.extra_status === 'pending' && a.result.kg === 500, a);
  b = await bars(0);
  ok('its own piece, under the budget bar', only(b) && /Not in budget/.test(text(b)) && /Awaiting Paul/.test(text(b)) && /Drawing changed/.test(b[b.length - 1].title), b);
  ok('the day\'s total counts them and says they\'re over', />14 <small[^>]*>\(4 over\)/.test(await html('/board?week=' + W + '&day=0')));
  ok('the menu shows one waiting', /Approvals \(1\)/.test(await html('/board?week=' + W + '&day=0')));
  c = (await call('GET', '/api/plan?week=' + W)).result;
  ok('the Budget and Week views read it as not in budget', c.checks['FIX|X10'].status === 'over' && /4 hrs waiting for Paul/.test(c.checks['FIX|X10'].label) && c.checks['FIX|X10'].diff === 4, c.checks);
  for (const u of ['/week?week=' + W, '/budget?week=' + W, '/plan', '/approve', '/trends', '/rework']) ok(u + ' opens', !/^\{"ok":false/.test(await html(u)));
  ok('so does the Excel export', (await fetch(base + '/budget/export?week=' + W)).status === 200);

  console.log('Paul decides');
  const id = a.result.id;
  b = await decide(id, 'approve', 4, '1111');
  ok('only with his PIN', !b.ok && row(id).extra_status === 'pending', b);
  b = await decide(id, 'approve', 3);
  ok('not if the hours have changed since he looked', !b.ok && /has changed to 4/.test(b.error), b);
  b = await decide(id, 'approve', 4);
  ok('approved', b.ok && row(id).extra_status === 'approved', b);
  b = await decide(id, 'decline', 4);
  ok('and only once', !b.ok, b);
  b = await bars(0);
  ok('the Board says approved', /Extra approved/.test(text(b)) && !/Awaiting/.test(text(b)), b);
  ok('nothing left over in the day\'s total', !/ over\)<\/small>/.test(await html('/board?week=' + W + '&day=0')));
  b = await put(id, { hours: 13 });
  ok('taking hours off keeps the approval', b.ok && b.result.extra === 3 && b.result.extra_status === 'approved', b);
  b = await put(id, { work_date: '2026-12-15', team_id: 2 });
  ok('so does moving it', b.ok && b.result.extra === 3 && b.result.extra_status === 'approved' && b.result.budget === 10, b);
  b = await put(id, { hours: 15 });
  ok('adding more sends it back to Paul', b.ok && b.result.extra === 5 && b.result.extra_status === 'pending' && !b.result.extra_decided_by, b);
  b = await decide(id, 'decline', 5, null, 'Use Team 3');
  ok('declined, with a note', b.ok && /Declined/.test(text(await bars(1))) && /Use Team 3/.test((await bars(1)).pop().title), b);
  b = await put(id, { start: '08:00' });
  ok('a declined one stays declined when only the time changes', b.ok && b.result.extra_status === 'declined', b);
  b = await put(id, { reason: 'Extra bars added on site' });
  ok('a new reason asks again', b.ok && b.result.extra_status === 'pending' && b.result.extra === 5, b);
  b = await put(id, { hours: 10 });
  ok('back within budget clears it', b.ok && b.result.extra === null && row(id).extra_reason === null && row(id).extra_status === null, b);
  ok('every step is logged', standIn.db.audit.length === 9, standIn.db.audit.length);

  console.log('A panel that\'s already planned');
  standIn.reset(PANELS);
  a = (await add('X10', 0, 1)).result;
  b = await add('X10', 1, 2, { hours: 3 });
  ok('more hours without a reason are refused', !b.ok && /already planned/.test(b.error), b);
  b = await add('X10', 1, 2, { hours: 3, reason: WHY });
  ok('with a reason: 3 extra for another team, no KG counted twice', b.ok && b.result.budget === 0 && b.result.extra === 3 && b.result.kg === null, b);
  c = (await call('GET', '/api/search?week=' + W + '&team=1&q=X10')).result.results[0];
  ok('the list says so', c.full && /Tue 15\/12 Team 2 \(3 hrs, 3 not in budget\)/.test(c.where), c);
  await put(a.id, { hours: 8 });
  ok('taking 2 off the first team brings 2 of the extra into budget', Number(row(b.result.id).budget_hours) === 2 && row(b.result.id).extra_hours === 1 && row(b.result.id).extra_status === 'pending', row(b.result.id));
  await call('DELETE', '/api/entries/' + a.id);
  ok('removing the first one clears the rest', Number(row(b.result.id).budget_hours) === 3 && row(b.result.id).extra_hours === null, row(b.result.id));
  c = await add('X10', 0, 1);
  ok('and the panel still adds up to its 10 hrs', c.ok && c.result.budget === 7, c);

  console.log('Odd ones');
  standIn.reset(PANELS);
  a = await add('XZ', 0, 1, { hours: 2, reason: WHY });
  ok('a panel with no hours on the Production Board: all extra', a.ok && a.result.budget === 0 && a.result.extra === 2, a);
  a = await add('NOPE', 0, 1, { hours: 2, reason: WHY });
  ok('a panel that isn\'t on the Production Board is still refused', !a.ok, a);
  a = await add('XL', 0, 3, { hours: 26, reason: WHY, start: '06:00' });
  const mon = await bars(0); const tue = await bars(1);
  ok('a long cage carries its extra hours on to the next day, after the budget ones', a.ok && mon.filter(function (x) { return x.x; }).length === 1 && tue.length >= 2 && !tue[0].x && tue[1].x && tue[1].top > tue[0].top, [mon, tue]);
  const r = await call('POST', '/api/rework', { entry_id: a.result.id, work_date: '2026-12-16', team_id: 3, start: '07:00', hours: 1, issue: 'Tied incorrectly', who: ['Ben'] });
  ok('rework never counts as extra', r.ok && !standIn.db.entries.filter(function (e) { return e.id === r.result.id; })[0].extra_hours, r);

  console.log('\n' + pass + ' passed, ' + bad + ' failed');
  process.exit(bad ? 1 : 0);
}
main().catch(function (e) { console.error(e); process.exit(1); });

// Clock app (Precast HQ): clock in and out with a photo and location, and put every hour against a task.
// Pages: / the clock (phone), /crew supervisors.
// API (the screens use these; the AI agent can use the same named functions in clock.js later):
//   GET  /api/names          names for the sign-in screen
//   POST /api/sign-in        { person_id, pin }
//   POST /api/sign-out
//   GET  /api/me             where I'm at now
//   GET  /api/work?type=&q=  panels and jobs to pick from
//   POST /api/clock-in       { task, photo, gps }
//   POST /api/switch         { task }
//   POST /api/clock-out      { photo, gps }
//   GET  /api/my-week?week=
//   GET  /api/photo/:id
//   Supervisors only: GET /api/crew?day=   POST /api/shifts/:id/finish { time, reason }   POST /api/entries/:id { hours_kind, variation_note } or { task }   GET /api/hours?from=&to=   GET /api/reo-forecast?week=
//   GET /api/jobs   job budgets (supervisors look).   Managers only: POST /api/jobs { job, name, scope, hours: { FIX: 120, ... }, is_new }
//   Managers only: GET /api/payroll?week=   GET /api/payroll/ipayroll.csv?week=&jobs=1   GET /api/payroll/timesheet.csv?week=   POST /api/payroll/id { person_id, payroll_id }
// Nothing here writes to a workbook, the Production Board copy or the Reo Planner's tables.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { IS_TEST_DB } = require('./db');
const clock = require('./clock');
const signIn = require('./sign-in');
const jobs = require('./jobs');
const payroll = require('./payroll');
const { reoForecast } = require('./reo-forecast');
const { addDemoStaff } = require('./demo-staff');

const FILES = { '/': 'index.html', '/crew': 'crew.html', '/app.js': 'app.js', '/crew.js': 'crew.js', '/shared.js': 'shared.js', '/styles.css': 'styles.css', '/logo.png': 'logo.png',
  '/poppins-latin-400-normal.woff2': 'poppins-latin-400-normal.woff2', '/poppins-latin-500-normal.woff2': 'poppins-latin-500-normal.woff2' };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2' };

function send(res, code, body, headers) {
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, headers));
  res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function readJson(req) {
  return new Promise(function (ok, bad) {
    if (!/^application\/json/.test(req.headers['content-type'] || '')) return bad(new clock.Refused('Wrong kind of request.'));
    let size = 0;
    const chunks = [];
    req.on('data', function (c) { size += c.length; if (size > 700000) { bad(new clock.Refused('Too big.', 413)); req.destroy(); } else chunks.push(c); });
    req.on('end', function () { try { ok(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') || {}); } catch (e) { bad(new clock.Refused("Couldn't read that.")); } });
    req.on('error', bad);
  });
}
function cookie(req, value, maxAge) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || process.env.WEBSITE_SITE_NAME ? '; Secure' : '';
  return { 'Set-Cookie': 'clock=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + maxAge + secure };
}

let ready = null;
function getReady() { if (!ready) ready = addDemoStaff().catch(function (e) { ready = null; throw e; }); return ready; }

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const get = req.method === 'GET';
  const post = req.method === 'POST';
  if (get && FILES[p]) {
    return send(res, 200, fs.readFileSync(path.join(__dirname, 'public', FILES[p])), { 'Content-Type': TYPES[path.extname(FILES[p])], 'Cache-Control': 'no-cache' });
  }
  if (p.indexOf('/api/') !== 0) return send(res, 404, { error: 'Not found.' });
  await getReady();

  if (get && p === '/api/names') return send(res, 200, { names: await clock.getNames(), teams: clock.TEAMS, test: IS_TEST_DB });
  if (post && p === '/api/sign-in') {
    const d = await readJson(req);
    const r = await signIn.signIn(d.person_id, d.pin);
    return r.error ? send(res, r.code, { error: r.error }) : send(res, 200, { ok: true }, cookie(req, r.cookie, r.maxAge));
  }
  if (post && p === '/api/sign-out') return send(res, 200, { ok: true }, cookie(req, 'x', 0));

  const me = await signIn.whoIs(req.headers.cookie);
  if (!me) return send(res, 401, { error: 'Sign in first.' });
  if (get && p === '/api/me') return send(res, 200, Object.assign(await clock.getMe(me), { work_types: clock.WORK_TYPES.map(function (w) { return { id: w.id, name: w.name }; }), teams: clock.TEAMS }));
  if (get && p === '/api/work') return send(res, 200, await clock.findWork(me.id, url.searchParams.get('type'), url.searchParams.get('q')));
  if (post && p === '/api/clock-in') return send(res, 200, await clock.clockIn(me, await readJson(req)));
  if (post && p === '/api/switch') return send(res, 200, await clock.switchTask(me, await readJson(req)));
  if (post && p === '/api/clock-out') return send(res, 200, await clock.clockOut(me, await readJson(req)));
  if (get && p === '/api/my-week') return send(res, 200, await clock.myWeek(me, url.searchParams.get('week')));
  const photo = /^\/api\/photo\/(\d+)$/.exec(p);
  if (get && photo) {
    const data = await clock.getPhoto(me, photo[1]);
    return data ? send(res, 200, Buffer.from(data), { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' }) : send(res, 404, { error: 'No photo.' });
  }

  if (p.indexOf('/api/payroll') === 0) {
    if (me.role !== 'manager') return send(res, 403, { error: 'Only a manager can see payroll.' });
    const week = url.searchParams.get('week');
    if (get && p === '/api/payroll') return send(res, 200, await payroll.getWeek(week));
    if (post && p === '/api/payroll/id') { const d = await readJson(req); return send(res, 200, await payroll.setPayrollId(me, d.person_id, d.payroll_id)); }
    const file = !get ? null : p === '/api/payroll/ipayroll.csv' ? await payroll.ipayrollFile(me, week, url.searchParams.get('jobs') === '1') : p === '/api/payroll/timesheet.csv' ? await payroll.timesheetFile(week) : null;
    if (file) return send(res, 200, Buffer.from(file.body, 'utf8'), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="' + file.name + '"' });
  }

  const finish = /^\/api\/shifts\/(\d+)\/finish$/.exec(p);
  const entry = /^\/api\/entries\/(\d+)$/.exec(p);
  if (p === '/api/crew' || p === '/api/hours' || p === '/api/reo-forecast' || p === '/api/jobs' || finish || entry) {
    if (!clock.isSupervisor(me)) return send(res, 403, { error: 'Only supervisors can see this page.' });
    if (get && p === '/api/crew') return send(res, 200, Object.assign(await clock.getCrew(url.searchParams.get('day')), { work_types: clock.WORK_TYPES, teams: clock.TEAMS, my_team: me.team, role: me.role }));
    if (get && p === '/api/hours') return send(res, 200, await clock.hoursByJob(url.searchParams.get('from'), url.searchParams.get('to')));
    if (get && p === '/api/reo-forecast') return send(res, 200, await reoForecast(url.searchParams.get('week')));
    if (get && p === '/api/jobs') return send(res, 200, Object.assign(await jobs.getJobs(), { can_edit: me.role === 'manager' }));
    if (post && p === '/api/jobs') {
      if (me.role !== 'manager') return send(res, 403, { error: 'Only a manager can set a budget.' });
      return send(res, 200, Object.assign(await jobs.saveJob(me, await readJson(req)), { can_edit: true }));
    }
    if (post && entry) return send(res, 200, await clock.changeEntry(me, entry[1], await readJson(req)));
    if (post && finish) return send(res, 200, await clock.setFinish(me, finish[1], await readJson(req)));
  }
  return send(res, 404, { error: 'Not found.' });
}

const server = http.createServer(function (req, res) {
  handle(req, res).catch(function (e) {
    if (e instanceof clock.Refused) return send(res, e.code, { error: e.message });
    console.error(req.method, req.url, e);
    if (!res.headersSent) send(res, 500, { error: "Something went wrong and nothing was saved. Try again." });
  });
});
if (require.main === module) server.listen(process.env.PORT || 8080, function () { console.log('Clock running'); });
module.exports = server;

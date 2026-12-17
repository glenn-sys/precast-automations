// The week's hours, ready for payroll. Two downloads from the same numbers:
//   1. the file iPayroll takes (https://dev.ipayroll.co.nz/uploading, "Spreadsheet" format): id, name, hours, cost centre
//   2. an itemised timesheet for Paul: every clock in and out, with the job each hour went to
// iPayroll's file has no place for clock times, which is why there are two.
const { query } = require('./db');
const clock = require('./clock');
const nz = require('./nz-time');

// To confirm with Paul: the code iPayroll uses for ordinary hours (T1 is the example in iPayroll's own guide), and any overtime rule.
// Until then every hour goes in as ordinary time.
const ORDINARY = process.env.IPAYROLL_ORDINARY || 'T1';
const MIN = 60000;

async function getWeek(week) {
  const now = clock.now();
  const from = nz.monday(nz.isDay(week) ? week : nz.day(now));
  const to = nz.addDays(from, 6);
  const staff = {};
  (await query('SELECT id, name, team, payroll_id FROM people')).forEach(function (p) { staff[p.id] = { id: p.id, name: p.name, team: p.team, payroll_id: p.payroll_id || '', shifts: [], minutes: 0, days: {} }; });
  const open = []; const unfinished = [];
  (await clock.shiftsWhere('s.started_at >= @a AND s.started_at < @b', { a: nz.at(from), b: nz.at(nz.addDays(to, 1)) })).forEach(function (s) {
    const p = staff[s.person_id];
    p.shifts.push(s);
    if (s.status === 'open') open.push(p.name);
    if (s.status === 'needs_finish') unfinished.push(p.name);
  });
  const people = Object.keys(staff).map(function (k) { return staff[k]; }).filter(function (p) { return p.shifts.length; })
    .sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
  people.forEach(function (p) {
    let minutes = 0; let given = 0;
    p.lines = [];
    p.shifts.filter(function (s) { return s.status === 'done'; }).forEach(function (s) {
      s.tasks.forEach(function (t) {
        // Hours to two decimals, rounded along the running total, so the lines always add up to the person's week exactly.
        const worked = Math.round((new Date(t.ended) - new Date(t.started)) / MIN) - t.off;
        minutes += worked;
        const upTo = Math.round(minutes / 60 * 100);
        const hours = (upTo - given) / 100;
        given = upTo;
        p.days[s.day] = Math.round(((p.days[s.day] || 0) + hours) * 100) / 100;
        p.lines.push({ day: s.day, clocked_in: s.started, clocked_out: s.ended, job: t.job, ref: t.ref, note: t.note, work_type: t.work_type, variation: t.variation, start: t.started, finish: t.ended, off: t.off, hours: hours, fixed_by: s.fixed_by });
      });
    });
    p.hours = given / 100;
    delete p.shifts; delete p.minutes;
  });
  const uniq = function (l) { return l.filter(function (x, i) { return l.indexOf(x) === i; }); };
  return { now: clock.clockNow.now(), from: from, to: to, people: people, total: Math.round(people.reduce(function (n, p) { return n + p.hours; }, 0) * 100) / 100,
    // What has to be sorted before the iPayroll file is safe to send: anything here would mean someone paid short.
    not_ready: { open: uniq(open), unfinished: uniq(unfinished), no_id: people.filter(function (p) { return !p.payroll_id; }).map(function (p) { return p.name; }) } };
}

const dmy = function (iso) { return iso.slice(8) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4); };
const time = function (d) { return new Date(d).toLocaleTimeString('en-NZ', { timeZone: 'Pacific/Auckland', hour: 'numeric', minute: '2-digit', hour12: true }).replace(/\s/g, '').toLowerCase(); };
const dayName = function (iso) { return new Date(iso).toLocaleDateString('en-NZ', { timeZone: 'UTC', weekday: 'short' }); };
// iPayroll's file is plain ASCII with no quoting, so commas and accents come out. It ignores names; they're there for people.
const plain = function (s) { return String(s || '').normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/[",]/g, ' ').trim(); };
// Text that a spreadsheet could mistake for a formula is kept as text.
const cell = function (v) { let s = String(v === null || v === undefined ? '' : v); if (typeof v === 'string' && /^[=+\-@\t]/.test(s)) s = "'" + s; return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

// The file to upload to iPayroll. byJob puts each job's hours on its own line, with the job number as the cost centre.
async function ipayrollFile(manager, week, byJob) {
  const w = await getWeek(week);
  const n = w.not_ready;
  if (n.open.length || n.unfinished.length || n.no_id.length) throw new clock.Refused("This week isn't ready for payroll yet.", 409);
  if (!w.people.some(function (p) { return p.hours > 0; })) throw new clock.Refused('No hours that week.', 404);
  const lines = ['id,name,' + ORDINARY + ',costCentre'];
  w.people.forEach(function (p) {
    const jobs = {};
    p.lines.forEach(function (l) { const k = byJob ? l.job : ''; jobs[k] = (jobs[k] || 0) + Math.round(l.hours * 100); });
    Object.keys(jobs).sort().forEach(function (j) { if (jobs[j] > 0) lines.push([plain(p.payroll_id), plain(p.name), (jobs[j] / 100).toFixed(2), plain(j)].join(',')); });
  });
  await clock.log(query, manager.name, 'payroll_export', w.from, null, { by_job: !!byJob, people: w.people.length, hours: w.total });
  return { name: 'iPayroll week ' + w.from + '.csv', body: lines.join('\r\n') + '\r\n' };
}

// Every login for the week, for a person to read or check. Opens in Excel.
async function timesheetFile(week) {
  const w = await getWeek(week);
  const work = {};
  clock.WORK_TYPES.forEach(function (t) { work[t.id] = t.name; });
  const lines = [['Staff', 'iPayroll ID', 'Day', 'Date', 'Clocked in', 'Clocked out', 'Job', 'Panel or task', 'Work', 'From', 'To', 'Break off (min)', 'Hours', 'Variation', 'Note']];
  w.people.forEach(function (p) {
    p.lines.forEach(function (l) {
      lines.push([p.name, p.payroll_id, dayName(l.day), dmy(l.day), time(l.clocked_in), time(l.clocked_out), l.job, l.ref || l.note || 'Whole job', work[l.work_type] || l.work_type, time(l.start), time(l.finish), l.off, l.hours.toFixed(2), l.variation, l.fixed_by ? 'Finish time set by ' + l.fixed_by : '']);
    });
    lines.push([p.name, p.payroll_id, 'TOTAL', '', '', '', '', '', '', '', '', '', p.hours.toFixed(2), '', '']);
  });
  lines.push(['ALL STAFF', '', 'TOTAL', '', '', '', '', '', '', '', '', '', w.total.toFixed(2), '', '']);
  return { name: 'Timesheet week ' + w.from + '.csv', body: '\ufeff' + lines.map(function (l) { return l.map(cell).join(','); }).join('\r\n') + '\r\n' };
}

async function setPayrollId(manager, personId, value) {
  const id = String(value || '').trim();
  if (!/^[A-Za-z0-9._\-]{1,50}$/.test(id)) throw new clock.Refused('Enter the Person ID exactly as it is in iPayroll.');
  const p = (await query('SELECT id, payroll_id FROM people WHERE id = @p', { p: Number(personId) || 0 }))[0];
  if (!p) throw new clock.Refused("Can't find that person.", 404);
  const taken = (await query('SELECT name FROM people WHERE payroll_id = @v AND id <> @p', { v: id, p: p.id }))[0];
  if (taken) throw new clock.Refused(taken.name + ' already has that ID.', 409);
  await query('UPDATE people SET payroll_id = @v WHERE id = @p', { v: id, p: p.id });
  await clock.log(query, manager.name, 'people', p.id, { payroll_id: p.payroll_id }, { payroll_id: id });
  return { ok: true };
}
module.exports = { getWeek, ipayrollFile, timesheetFile, setPayrollId };

// The clock's named functions. The screens call these, and the AI agent can call the same ones later.
// Every time comes from the server, never the phone, so nobody can change their phone's clock to change their hours.
const { query, inOneGo } = require('./db');
const nz = require('./nz-time');

// The work types are the Production Board's own hour columns, so clocked hours can be set against each panel's budget.
const WORK_TYPES = [
  { id: 'C&B', name: 'Cut & bend', column: 'cb_hrs' },
  { id: 'FIX', name: 'Steel fixing', column: 'fix_hrs' },
  { id: 'CHIP', name: 'Chippy', column: 'chip_hrs' },
  { id: 'PRO', name: 'Production', column: 'pro_hrs' },
  { id: 'POUR', name: 'Pouring', column: null }, // the Production Board has no hours column for pouring
  { id: 'FIN', name: 'Finishing', column: 'fin_hrs' },
  { id: 'YARD', name: 'Yard', column: 'yard_hrs' },
  { id: 'OTHER', name: 'Other', column: null }
];
// The teams people belong to (Glenn, 17 Dec). Reo does two types of work. Finishing is here because the Production Board has hours for it.
const TEAMS = [
  { id: 'YARD', name: 'Yard', work: ['YARD'] },
  { id: 'REO', name: 'Reo', work: ['FIX', 'C&B'] },
  { id: 'PRO', name: 'Production', work: ['PRO'] },
  { id: 'POUR', name: 'Pouring', work: ['POUR'] },
  { id: 'CHIP', name: 'Chippy', work: ['CHIP'] },
  { id: 'FIN', name: 'Finishing', work: ['FIN'] }
];
const BREAK_MINUTES = 30; // smoko and lunch come off, half an hour in all (Glenn, 17 Dec)...
const BREAK_AFTER_HOURS = 4; // ...once a day, from a shift of 4 hours or more
const FORGOT_HOURS = 16; // still clocked in after this long = forgot to clock out

const clockNow = { now: function () { return new Date(); } }; // the tests move this
// Whole minutes, so the hours shown always match the times shown, and the tasks always add up to the shift.
const now = function () { return new Date(Math.floor(clockNow.now().getTime() / 60000) * 60000); };

class Refused extends Error { constructor(message, code) { super(message); this.code = code || 400; } }

// One change at a time per person, so a double tap can't clock someone in twice.
const queues = {};
function oneAtATime(personId, work) {
  const run = (queues[personId] || Promise.resolve()).then(work, work);
  const tail = run.catch(function () { });
  queues[personId] = tail;
  tail.then(function () { if (queues[personId] === tail) delete queues[personId]; });
  return run;
}

function log(q, who, table, id, before, after) {
  return q('INSERT INTO audit_log (who, at, table_name, record_id, before_json, after_json) VALUES (@who, @at, @t, @id, @b, @a)',
    { who: who, at: now(), t: table, id: String(id), b: before ? JSON.stringify(before) : null, a: after ? JSON.stringify(after) : null });
}

// ---------- the Production Board's panels (read only, re-read every 2 minutes) ----------
let board = null;
async function getBoard() {
  if (board && Date.now() - board.at < 120000) return board.items;
  const rows = await query('SELECT id, cast_date, job_number, ref, cb_hrs, fix_hrs, chip_hrs, pro_hrs, fin_hrs, yard_hrs FROM production_items WHERE removed = 0 ORDER BY cast_date, bed_row');
  const items = rows.map(function (r) {
    const hours = {};
    WORK_TYPES.forEach(function (w) { if (w.column) hours[w.id] = Number(r[w.column]) || 0; });
    return { id: r.id, cast: new Date(r.cast_date).toISOString().slice(0, 10), job: String(r.job_number).trim(), ref: String(r.ref).trim(), hours: hours };
  });
  board = { at: Date.now(), items: items };
  return items;
}
// Every job staff can clock on to: the Production Board's, plus any a manager has set up.
async function getJobList() {
  const seen = {};
  (await getBoard()).forEach(function (x) { if (!seen[x.job.toUpperCase()]) seen[x.job.toUpperCase()] = { job: x.job, name: '' }; });
  (await query('SELECT job_number, name FROM job_scopes')).forEach(function (s) {
    const k = s.job_number.toUpperCase();
    if (!seen[k]) seen[k] = { job: s.job_number, name: '' };
    seen[k].name = s.name || '';
  });
  return Object.keys(seen).map(function (k) { return seen[k]; });
}
function forgetBoard() { board = null; }

const same = function (a, b) { return String(a || '').trim().toUpperCase() === String(b || '').trim().toUpperCase(); };
const panelOut = function (x, why) { return { kind: 'panel', item_id: x.id, ref: x.ref, job: x.job, cast: x.cast, why: why || '' }; };
const entryTask = function (e) {
  return { work_type: e.work_type, job: e.job_number || '', ref: e.ref || '', cast: e.cast_date ? new Date(e.cast_date).toISOString().slice(0, 10) : '', note: e.note || '', item_id: e.production_item_id };
};

// What the Reo Planner has down for today, so steel fixers see it first. Read only.
async function plannedToday(workType, items, today) {
  if (workType !== 'FIX' && workType !== 'C&B') return [];
  const rows = await query('SELECT e.ref, e.team_id, t.name AS team FROM reo_plan_entries e JOIN reo_teams t ON t.id = e.team_id' +
    ' WHERE e.work_date = @d AND e.ref IS NOT NULL ORDER BY e.team_id, e.id', { d: today });
  const seen = {};
  const out = [];
  rows.forEach(function (r) {
    if ((r.team_id === 9) !== (workType === 'C&B')) return;
    const hit = items.filter(function (x) { return same(x.ref, r.ref) && x.cast >= today; })[0]; // the next cast on or after today, as the Reo Planner does
    if (hit && !seen[hit.id]) { seen[hit.id] = 1; out.push(panelOut(hit, 'Planned today, ' + r.team)); }
  });
  return out;
}

// The list to pick a task from. With nothing typed: planned today, then what they worked on lately, then what's cast next.
async function findWork(personId, workType, typed) {
  const type = WORK_TYPES.filter(function (w) { return w.id === workType; })[0];
  if (!type) throw new Refused('Pick a type of work first.');
  const items = await getBoard();
  const today = nz.day(now());
  const q = String(typed || '').trim().toUpperCase();
  if (q) {
    const near = items.filter(function (x) { return x.cast >= nz.addDays(today, -28) && x.cast <= nz.addDays(today, 84); });
    const score = function (x) {
      const ref = x.ref.toUpperCase();
      const job = x.job.toUpperCase();
      return ref === q ? 0 : ref.indexOf(q) === 0 ? 1 : job.indexOf(q) === 0 ? 2 : ref.indexOf(q) > 0 || job.indexOf(q) > 0 ? 3 : 9;
    };
    const gap = function (x) { return Math.abs(Date.parse(x.cast) - Date.parse(today)); };
    const hits = near.filter(function (x) { return score(x) < 9; }).sort(function (a, b) { return score(a) - score(b) || gap(a) - gap(b); });
    const jobs = (await getJobList()).filter(function (j) { return j.job.toUpperCase().indexOf(q) === 0 || j.name.toUpperCase().indexOf(q) >= 0; });
    return { panels: hits.slice(0, 30).map(function (x) { return panelOut(x); }), jobs: jobs.slice(0, 4), more: Math.max(0, hits.length - 30) };
  }
  const list = await plannedToday(workType, items, today);
  const has = function (id) { return list.some(function (p) { return p.item_id === id; }); };
  const lately = await query('SELECT job_number, ref, cast_date FROM time_entries WHERE person_id = @p AND work_type = @w AND ref IS NOT NULL AND started_at > @since ORDER BY started_at DESC',
    { p: personId, w: workType, since: new Date(now().getTime() - 7 * 86400000) });
  lately.forEach(function (r) {
    const t = entryTask(r);
    const hit = items.filter(function (x) { return same(x.ref, t.ref) && same(x.job, t.job) && x.cast >= nz.addDays(today, -14); })[0];
    if (hit && !has(hit.id) && list.length < 12) list.push(panelOut(hit, 'You worked on this'));
  });
  // Pouring happens on the cast day itself, so pourers see today's panels first.
  items.filter(function (x) { return x.cast >= today && (workType === 'POUR' || x.hours[workType] > 0); }).slice(0, 40)
    .forEach(function (x) { if (!has(x.id) && list.length < 25) list.push(panelOut(x, workType === 'POUR' && x.cast === today ? 'Pouring today' : '')); });
  return { panels: list, jobs: [], more: 0 };
}

// Turns what the phone sent into a checked task. The panel must still be what the person saw when they picked it.
async function checkTask(task) {
  const t = task || {};
  if (!WORK_TYPES.some(function (w) { return w.id === t.work_type; })) throw new Refused('Pick a type of work.');
  const note = String(t.note || '').trim().slice(0, 200) || null;
  if (t.kind === 'panel') {
    const hit = (await getBoard()).filter(function (x) { return same(x.ref, t.ref) && same(x.job, t.job) && x.cast === t.cast; })[0];
    if (!hit) throw new Refused('That panel has just moved on the Production Board. Pick it again.', 409);
    return { work_type: t.work_type, job: hit.job, ref: hit.ref, cast: hit.cast, item: hit.id, note: note };
  }
  if (t.kind === 'job') {
    const hit = (await getJobList()).filter(function (x) { return same(x.job, t.job); })[0];
    if (!hit) throw new Refused("That job number isn't set up.");
    return { work_type: t.work_type, job: hit.job, ref: null, cast: null, item: null, note: note };
  }
  if (t.kind === 'other') {
    if (!note) throw new Refused("Say what you're working on.");
    return { work_type: t.work_type, job: null, ref: null, cast: null, item: null, note: note };
  }
  throw new Refused("Pick what you're working on.");
}

// Staff can clock on to a job as a variation, saying what it is (Glenn, 18 Dec).
async function checkPick(task) {
  const t = await checkTask(task);
  t.variation = null;
  if (task.is_variation) {
    t.variation = String(task.variation || '').trim().slice(0, 200);
    if (!t.variation) throw new Refused('Say what the variation is.');
    if (!t.job) throw new Refused('Pick the job the variation belongs to.');
  }
  return t;
}

function checkPhoto(photo) {
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(photo || ''));
  const data = m ? Buffer.from(m[1], 'base64') : null;
  if (!data || data.length < 100 || data[0] !== 0xFF || data[1] !== 0xD8) throw new Refused('A photo is needed. Try again.');
  if (data.length > 400000) throw new Refused('That photo is too big. Try again.');
  return data;
}
// No location isn't a reason to stop someone starting work: it's saved as blank and the supervisor sees "No location".
function checkGps(g) {
  const ok = g && typeof g.lat === 'number' && typeof g.lng === 'number' && Math.abs(g.lat) <= 90 && Math.abs(g.lng) <= 180;
  return ok ? { lat: Math.round(g.lat * 1e6) / 1e6, lng: Math.round(g.lng * 1e6) / 1e6, acc: Math.min(1000000, Math.round(Number(g.accuracy) || 0)) } : { lat: null, lng: null, acc: null };
}

function addEntry(q, shiftId, personId, t, at) {
  return q('INSERT INTO time_entries (shift_id, person_id, work_type, job_number, ref, cast_date, production_item_id, note, hours_kind, variation_note, started_at) OUTPUT INSERTED.id' +
    ' VALUES (@s, @p, @w, @job, @ref, @cast, @item, @note, @kind, @vary, @at)', { kind: t.variation ? 'variation' : 'normal', vary: t.variation, s: shiftId, p: personId, w: t.work_type, job: t.job, ref: t.ref, cast: t.cast, item: t.item, note: t.note, at: at });
}
async function openShift(personId) { return (await query("SELECT * FROM shifts WHERE person_id = @p AND status = 'open'", { p: personId }))[0] || null; }
const forgot = function (s) { return now() - new Date(s.started_at) > FORGOT_HOURS * 3600000; };

// The break that comes off a shift ending now: none from a short one, and only one a day.
async function breakFor(s, end) {
  const started = new Date(s.started_at);
  if (end - started < BREAK_AFTER_HOURS * 3600000) return 0;
  const day = nz.day(started);
  const others = await query("SELECT started_at, ended_at, break_minutes FROM shifts WHERE person_id = @p AND id <> @id AND status = 'done' AND started_at >= @a AND started_at < @b",
    { p: s.person_id, id: s.id, a: nz.at(day), b: nz.at(nz.addDays(day, 1)) });
  // Clocked out for lunch themselves? Then it's already off.
  return others.some(function (o) { return o.break_minutes > 0 || Math.abs(started - new Date(o.ended_at)) >= BREAK_MINUTES * 60000; }) ? 0 : BREAK_MINUTES;
}
// Shares a shift's break over its tasks by how long each took, in whole minutes, so the tasks still add up to the shift.
function shareBreak(tasks, minutes) {
  const total = tasks.reduce(function (n, t) { return n + (new Date(t.ended) - new Date(t.started)); }, 0);
  let done = 0; let given = 0;
  tasks.forEach(function (t) {
    done += new Date(t.ended || t.started) - new Date(t.started);
    const upTo = total > 0 ? Math.round(minutes * done / total) : 0;
    t.off = upTo - given;
    given = upTo;
  });
  return tasks;
}

function clockIn(person, d) {
  return oneAtATime(person.id, async function () {
    const photo = checkPhoto(d.photo);
    const gps = checkGps(d.gps);
    const task = await checkPick(d.task || {});
    const at = now();
    const open = await openShift(person.id);
    if (open && !forgot(open)) throw new Refused("You're already clocked in.", 409);
    await inOneGo(async function (q) {
      // Yesterday's forgotten shift is put aside for the supervisor, so it doesn't stop anyone starting today.
      if (open) {
        await q("UPDATE shifts SET status = 'needs_finish' WHERE id = @id", { id: open.id });
        await log(q, person.name, 'shifts', open.id, { status: 'open' }, { status: 'needs_finish' });
      }
      // Back from a lunch they clocked out for: give back the half hour taken off the morning.
      const before = await q("SELECT id, ended_at FROM shifts WHERE person_id = @p AND status = 'done' AND started_at >= @a AND break_minutes > 0", { p: person.id, a: nz.at(nz.day(at)) });
      for (const b of before) {
        if (at - new Date(b.ended_at) < BREAK_MINUTES * 60000) continue;
        await q('UPDATE shifts SET break_minutes = 0 WHERE id = @id', { id: b.id });
        await log(q, person.name, 'shifts', b.id, { break_minutes: BREAK_MINUTES }, { break_minutes: 0 });
      }
      const ph = await q('INSERT INTO clock_photos (person_id, taken_at, data) OUTPUT INSERTED.id VALUES (@p, @at, @data)', { p: person.id, at: at, data: photo });
      const s = await q("INSERT INTO shifts (person_id, status, started_at, in_photo_id, in_lat, in_lng, in_accuracy) OUTPUT INSERTED.id VALUES (@p, 'open', @at, @ph, @lat, @lng, @acc)",
        { p: person.id, at: at, ph: ph[0].id, lat: gps.lat, lng: gps.lng, acc: gps.acc });
      await addEntry(q, s[0].id, person.id, task, at);
      await log(q, person.name, 'shifts', s[0].id, null, { clocked_in: at, task: task });
    });
    return getMe(person);
  });
}

function switchTask(person, d) {
  return oneAtATime(person.id, async function () {
    const task = await checkPick(d.task || {});
    const s = await openShift(person.id);
    if (!s || forgot(s)) throw new Refused("You're not clocked in.", 409);
    const cur = (await query('SELECT * FROM time_entries WHERE shift_id = @s AND ended_at IS NULL', { s: s.id }))[0];
    const c = entryTask(cur);
    if (same(c.ref, task.ref) && same(c.job, task.job) && c.cast === (task.cast || '') && c.work_type === task.work_type && same(c.note, task.note) && same(cur.hours_kind === 'variation' ? cur.variation_note : '', task.variation)) throw new Refused("You're already on that.", 409);
    const at = now();
    await inOneGo(async function (q) {
      // Picked the wrong one and changed it within the same minute: drop the empty piece.
      if (at <= new Date(cur.started_at)) await q('DELETE FROM time_entries WHERE id = @id', { id: cur.id });
      else await q('UPDATE time_entries SET ended_at = @at WHERE id = @id', { at: at, id: cur.id });
      const e = await addEntry(q, s.id, person.id, task, at);
      await log(q, person.name, 'time_entries', e[0].id, { was_on: c }, { switched: at, task: task });
    });
    return getMe(person);
  });
}

function clockOut(person, d) {
  return oneAtATime(person.id, async function () {
    const photo = checkPhoto(d.photo);
    const gps = checkGps(d.gps);
    const s = await openShift(person.id);
    if (!s) throw new Refused("You're not clocked in.", 409);
    if (forgot(s)) throw new Refused("You didn't clock out last time. Your supervisor will set that finish time.", 409);
    const at = now();
    const off = await breakFor(s, at);
    await inOneGo(async function (q) {
      const ph = await q('INSERT INTO clock_photos (person_id, taken_at, data) OUTPUT INSERTED.id VALUES (@p, @at, @data)', { p: person.id, at: at, data: photo });
      await q('UPDATE time_entries SET ended_at = @at WHERE shift_id = @s AND ended_at IS NULL', { at: at, s: s.id });
      await q("UPDATE shifts SET status = 'done', ended_at = @at, break_minutes = @off, out_photo_id = @ph, out_lat = @lat, out_lng = @lng, out_accuracy = @acc WHERE id = @s",
        { at: at, off: off, ph: ph[0].id, lat: gps.lat, lng: gps.lng, acc: gps.acc, s: s.id });
      await log(q, person.name, 'shifts', s.id, null, { clocked_out: at, break_minutes: off });
    });
    return getMe(person);
  });
}

// ---------- reading it back ----------
function shiftOut(s, entries) {
  const status = s.status === 'open' && forgot(s) ? 'needs_finish' : s.status;
  return {
    id: s.id, person_id: s.person_id, status: status, started: s.started_at, ended: s.ended_at, day: nz.day(new Date(s.started_at)),
    in_photo: s.in_photo_id, out_photo: s.out_photo_id,
    in_place: s.in_lat === null ? null : { lat: Number(s.in_lat), lng: Number(s.in_lng), accuracy: s.in_accuracy },
    out_place: s.out_lat === null ? null : { lat: Number(s.out_lat), lng: Number(s.out_lng), accuracy: s.out_accuracy },
    fixed_by: s.fixed_by || '', fixed_reason: s.fixed_reason || '', break_minutes: s.break_minutes,
    tasks: shareBreak(entries.filter(function (e) { return e.shift_id === s.id; }).map(function (e) { return Object.assign({ id: e.id, started: e.started_at, ended: e.ended_at, variation: e.hours_kind === 'variation' ? e.variation_note || 'Variation' : '' }, entryTask(e)); }), s.break_minutes)
  };
}
async function shiftsWhere(where, params) {
  const s = await query('SELECT s.* FROM shifts s WHERE ' + where + ' ORDER BY s.started_at, s.id', params);
  if (!s.length) return [];
  const e = await query('SELECT e.* FROM time_entries e JOIN shifts s ON s.id = e.shift_id WHERE ' + where + ' ORDER BY e.started_at, e.id', params);
  return s.map(function (x) { return shiftOut(x, e); });
}

async function getNames() { return query('SELECT id, name, team FROM people WHERE active = 1 ORDER BY name'); }

async function getMe(person) {
  const from = nz.at(nz.day(now()));
  const list = await shiftsWhere("s.person_id = @p AND (s.started_at >= @from OR s.status IN ('open', 'needs_finish'))", { p: person.id, from: from });
  return {
    now: clockNow.now(), person: { id: person.id, name: person.name, role: person.role, team: person.team, work_type: person.work_type },
    shift: list.filter(function (s) { return s.status === 'open'; })[0] || null,
    today: list.filter(function (s) { return s.status === 'done'; }),
    unfinished: list.filter(function (s) { return s.status === 'needs_finish'; })
  };
}

async function myWeek(person, week) {
  const start = nz.monday(nz.isDay(week) ? week : nz.day(now()));
  return { now: clockNow.now(), week: start, shifts: await shiftsWhere('s.person_id = @p AND s.started_at >= @a AND s.started_at < @b', { p: person.id, a: nz.at(start), b: nz.at(nz.addDays(start, 7)) }) };
}

// ---------- supervisors ----------
async function getCrew(day) {
  const today = nz.day(now());
  const d = nz.isDay(day) ? day : today;
  const list = await shiftsWhere("(s.started_at >= @a AND s.started_at < @b) OR s.status IN ('open', 'needs_finish')", { a: nz.at(d), b: nz.at(nz.addDays(d, 1)) });
  const people = await query('SELECT id, name, team FROM people WHERE active = 1 ORDER BY name');
  const names = {};
  (await query('SELECT id, name, team FROM people')).forEach(function (p) { names[p.id] = p; });
  list.forEach(function (s) { s.name = names[s.person_id].name; s.team = names[s.person_id].team; });
  return {
    now: clockNow.now(), day: d, is_today: d === today,
    on: d === today ? list.filter(function (s) { return s.status === 'open'; }) : [],
    unfinished: list.filter(function (s) { return s.status === 'needs_finish'; }),
    done: list.filter(function (s) { return s.status === 'done' && s.day === d; }),
    not_in: people.filter(function (p) { return !list.some(function (s) { return s.person_id === p.id && s.day === d; }); }).map(function (p) { return { name: p.name, team: p.team }; })
  };
}

// Someone forgot to clock out: a supervisor sets when they finished, and why. Both are kept on the shift.
async function setFinish(supervisor, shiftId, d) {
  const found = (await query('SELECT person_id FROM shifts WHERE id = @id', { id: Number(shiftId) || 0 }))[0];
  if (!found) throw new Refused("Can't find that shift.", 404);
  return oneAtATime(found.person_id, async function () {
    const s = (await query('SELECT * FROM shifts WHERE id = @id', { id: Number(shiftId) }))[0];
    if (s.status === 'done') throw new Refused('That shift already has a finish time.', 409);
    if (!forgot(s) && s.status === 'open') throw new Refused('They might still be working. They need to clock out themselves.', 409);
    const reason = String(d.reason || '').trim().slice(0, 400);
    if (!reason) throw new Refused('Add a short reason.');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time || '')) throw new Refused('Enter the finish time.');
    const started = new Date(s.started_at);
    let end = nz.at(nz.day(started), d.time);
    if (end <= started) end = nz.at(nz.addDays(nz.day(started), 1), d.time); // a night shift that ran past midnight
    if (end - started > FORGOT_HOURS * 3600000 || end > now()) throw new Refused("That finish time doesn't fit with when they started.");
    const last = (await query('SELECT * FROM time_entries WHERE shift_id = @s AND ended_at IS NULL', { s: s.id }))[0];
    if (end <= new Date(last.started_at)) throw new Refused('They switched tasks after that time, so they were still working then.');
    const off = await breakFor(s, end);
    await inOneGo(async function (q) {
      await q('UPDATE time_entries SET ended_at = @at WHERE shift_id = @s AND ended_at IS NULL', { at: end, s: s.id });
      await q("UPDATE shifts SET status = 'done', ended_at = @at, break_minutes = @off, fixed_by = @by, fixed_reason = @why WHERE id = @s", { at: end, off: off, by: supervisor.name, why: reason, s: s.id });
      await log(q, supervisor.name, 'shifts', s.id, { status: s.status }, { finish_set: end, reason: reason, break_minutes: off });
    });
    return { ok: true };
  });
}

// A supervisor marks a task as a variation (or back to normal), or puts it on the right task. Times never change here.
async function changeEntry(supervisor, entryId, d) {
  const found = (await query('SELECT person_id FROM time_entries WHERE id = @id', { id: Number(entryId) || 0 }))[0];
  if (!found) throw new Refused("Can't find that task.", 404);
  return oneAtATime(found.person_id, async function () {
    const e = (await query('SELECT * FROM time_entries WHERE id = @id', { id: Number(entryId) }))[0];
    if (!e) throw new Refused("Can't find that task.", 404);
    const before = Object.assign(entryTask(e), { hours_kind: e.hours_kind, variation_note: e.variation_note });
    if (d.hours_kind !== undefined) {
      if (d.hours_kind !== 'normal' && d.hours_kind !== 'variation') throw new Refused('Pick normal or variation.');
      const note = d.hours_kind === 'variation' ? String(d.variation_note || '').trim().slice(0, 200) : null;
      if (note === '') throw new Refused('Say what the variation is.');
      if (d.hours_kind === 'variation' && !e.job_number) throw new Refused('Put it on a job first. A variation has to belong to one.');
      await inOneGo(async function (q) {
        await q('UPDATE time_entries SET hours_kind = @k, variation_note = @n WHERE id = @id', { k: d.hours_kind, n: note, id: e.id });
        await log(q, supervisor.name, 'time_entries', e.id, before, { hours_kind: d.hours_kind, variation_note: note });
      });
    } else {
      const t = await checkTask(d.task);
      if (!t.job && e.hours_kind === 'variation') throw new Refused("That's marked as a variation, so it has to stay on a job.");
      await inOneGo(async function (q) {
        await q('UPDATE time_entries SET work_type = @w, job_number = @job, ref = @ref, cast_date = @cast, production_item_id = @item, note = @note WHERE id = @id',
          { w: t.work_type, job: t.job, ref: t.ref, cast: t.cast, item: t.item, note: t.note, id: e.id });
        await log(q, supervisor.name, 'time_entries', e.id, before, { task: t });
      });
    }
    return { ok: true };
  });
}

// Hours by job, then panel, then type of work. A shift still waiting for a finish time isn't counted until it has one.
async function hoursByJob(from, to) {
  const a = nz.isDay(from) ? from : nz.monday(nz.day(now()));
  const b = nz.isDay(to) ? to : nz.addDays(a, 6);
  const list = await shiftsWhere('s.started_at >= @a AND s.started_at < @b', { a: nz.at(a), b: nz.at(nz.addDays(b, 1)) });
  const rows = {};
  let total = 0;
  let variation = 0;
  let waiting = 0;
  list.forEach(function (s) {
    if (s.status === 'needs_finish') { waiting += 1; return; }
    s.tasks.forEach(function (t) {
      const ms = new Date(t.ended || now()) - new Date(t.started) - t.off * 60000;
      const k = JSON.stringify([t.job, t.ref || t.note, t.cast, t.work_type, t.variation]);
      if (!rows[k]) rows[k] = { job: t.job, ref: t.ref, cast: t.cast, note: t.ref ? '' : t.note, work_type: t.work_type, variation: t.variation, ms: 0, people: [] };
      rows[k].ms += ms;
      if (rows[k].people.indexOf(s.person_id) < 0) rows[k].people.push(s.person_id);
      total += ms;
      if (t.variation) variation += ms;
    });
  });
  return {
    from: a, to: b, total_ms: total, variation_ms: variation, waiting: waiting,
    rows: Object.keys(rows).map(function (k) { const r = rows[k]; r.people = r.people.length; return r; })
      .sort(function (x, y) { return (x.job === '') - (y.job === '') || (x.job < y.job ? -1 : x.job > y.job ? 1 : 0) || (x.variation !== '') - (y.variation !== '') || (x.ref < y.ref ? -1 : x.ref > y.ref ? 1 : 0); })
  };
}

const isSupervisor = function (p) { return p.role === 'supervisor' || p.role === 'manager'; }; // a manager can do all a supervisor can

// Supervisors see any photo, everyone else only their own.
async function getPhoto(person, id) {
  const r = (await query('SELECT person_id, data FROM clock_photos WHERE id = @id', { id: Number(id) || 0 }))[0];
  return r && (isSupervisor(person) || r.person_id === person.id) ? r.data : null;
}

module.exports = { now, log, isSupervisor, getJobList, getBoard, shiftsWhere, changeEntry, WORK_TYPES, TEAMS, Refused, clockNow, forgetBoard, getNames, getMe, findWork, clockIn, switchTask, clockOut, myWeek, getCrew, setFinish, hoursByJob, getPhoto };

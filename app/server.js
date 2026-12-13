// Reo Planner demo app.
// Pages:
//   /       status page (database check + counts)
//   /load   load the history files (production_items.csv, reo_plan_entries.csv, sync_issues.csv)
//   /planner  Reo Planner week screen (pass 1: view only). /planner?week=YYYY-MM-DD
// The app reaches the database with its own Azure identity (no password).
const http = require('http');
const sql = require('mssql');

const dbConfig = {
  server: 'precast-demo-sql-glenn.database.windows.net',
  database: process.env.DB_NAME || 'reo-demo-test',
  authentication: { type: 'azure-active-directory-msi-app-service', options: {} },
  options: { encrypt: true },
  requestTimeout: 120000
};

let poolPromise = null;
function getPool() {
  if (!poolPromise) {
    poolPromise = sql.connect(dbConfig).catch(function (e) { poolPromise = null; throw e; });
  }
  return poolPromise;
}

// ---------- helpers ----------
function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function page(title, body, wide) {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(title) + '</title>' +
    '<style>body{font-family:Segoe UI,Arial,sans-serif;padding:32px;color:#222;' + (wide ? '' : 'max-width:900px') + '}' +
    'a{color:#1f4e79}table{border-collapse:collapse}td,th{padding:4px 10px;border-bottom:1px solid #ddd;text-align:left}' +
    '.ok{color:#2e7d32}.bad{color:#c00000}button{padding:8px 16px;font-size:15px}</style></head><body>' +
    '<p><a href="/">Status</a> · <a href="/planner">Reo Planner</a> · <a href="/load">Load data</a></p>' + body + '</body></html>';
}

function parseCsv(text) {
  // Simple CSV reader: handles quoted fields, commas and doubled quotes inside quotes.
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  if (rows.length === 0) return [];
  const head = rows[0].map(function (h) { return h.trim(); });
  return rows.slice(1).map(function (r) {
    const o = {};
    for (let k = 0; k < head.length; k++) o[head[k]] = r[k] === undefined ? '' : r[k];
    return o;
  });
}

function isoDate(d) {
  return d ? new Date(d).toISOString().slice(0, 10) : '';
}

function fmtNum(v) {
  if (v === null || v === undefined) return '';
  const n = Number(v);
  return String(Math.round(n * 100) / 100);
}

function fmtTime(t) {
  if (!t) return '';
  const d = new Date(t);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  return h + ':' + (m < 10 ? '0' : '') + m;
}

function num(v) {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number(v);
  return isNaN(n) ? null : n;
}

const TEAM_IDS = { 'Team 1': 1, 'Team 2': 2, 'Team 3': 3, 'Team 4': 4, 'Team 5': 5, 'Team 6': 6, 'Team 7': 7, 'Team 8': 8, 'C&B': 9 };

function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    let size = 0;
    const chunks = [];
    req.on('data', function (c) {
      size += c.length;
      if (size > limit) { reject(new Error('Upload too big')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', function () { resolve(Buffer.concat(chunks).toString('utf8')); });
    req.on('error', reject);
  });
}

// ---------- named functions (the screens and, later, the AI agent call these) ----------
async function getStatus() {
  const pool = await getPool();
  const r = await pool.request().query(
    'SELECT (SELECT COUNT(*) FROM reo_teams) AS teams,' +
    ' (SELECT COUNT(*) FROM jobs) AS jobs,' +
    ' (SELECT COUNT(*) FROM production_items) AS items,' +
    ' (SELECT COUNT(*) FROM reo_plan_entries) AS entries,' +
    ' (SELECT COUNT(DISTINCT week_monday) FROM reo_plan_entries) AS weeks,' +
    ' (SELECT MIN(cast_date) FROM production_items) AS first_cast,' +
    ' (SELECT MAX(cast_date) FROM production_items) AS last_cast');
  return r.recordset[0];
}

async function getPlannerWeeks() {
  const pool = await getPool();
  const r = await pool.request().query('SELECT DISTINCT week_monday FROM reo_plan_entries ORDER BY week_monday');
  return r.recordset.map(function (x) { return isoDate(x.week_monday); });
}

async function getPlannerWeek(weekMonday) {
  const pool = await getPool();
  const r = await pool.request()
    .input('w', sql.Date, new Date(weekMonday))
    .query('SELECT e.id, e.work_date, e.team_id, e.ref, e.start_time, e.budget_hours, e.est_hours,' +
      ' e.actual_hours, e.rework_hours, e.reo_kg FROM reo_plan_entries e WHERE e.week_monday = @w' +
      ' ORDER BY e.work_date, e.team_id, e.start_time, e.id');
  const t = await pool.request().query('SELECT id, name FROM reo_teams ORDER BY id');
  return { teams: t.recordset, entries: r.recordset };
}

async function loadHistory(files, who) {
  const items = parseCsv(files.production_items || '');
  const entries = parseCsv(files.reo_plan_entries || '');
  const issues = parseCsv(files.sync_issues || '');
  if (items.length === 0 || entries.length === 0) {
    throw new Error('Both production_items.csv and reo_plan_entries.csv are needed.');
  }

  const pool = await getPool();
  const tx = new sql.Transaction(pool);
  await tx.begin();
  try {
    // Start clean: this is a one-off history load for the demo.
    await new sql.Request(tx).query(
      'DELETE FROM reo_plan_entries; DELETE FROM production_items; DELETE FROM jobs;' +
      ' DELETE FROM sync_issues; DELETE FROM sync_runs;');

    const run = await new sql.Request(tx)
      .input('who', sql.NVarChar(200), who)
      .query("INSERT INTO sync_runs (started_at, result, note) OUTPUT INSERTED.id VALUES (SYSUTCDATETIME(), 'running', 'History load from workbook copies by ' + @who)");
    const runId = run.recordset[0].id;

    // Jobs
    const jobDates = {};
    items.forEach(function (it) {
      const j = jobDates[it.job] || { first: it.cast_date, last: it.cast_date };
      if (it.cast_date < j.first) j.first = it.cast_date;
      if (it.cast_date > j.last) j.last = it.cast_date;
      jobDates[it.job] = j;
    });
    const jobs = new sql.Table('jobs');
    jobs.columns.add('job_number', sql.NVarChar(50), { nullable: false });
    jobs.columns.add('first_seen', sql.Date, { nullable: true });
    jobs.columns.add('last_seen', sql.Date, { nullable: true });
    Object.keys(jobDates).forEach(function (j) {
      jobs.rows.add(j, new Date(jobDates[j].first), new Date(jobDates[j].last));
    });
    await new sql.Request(tx).bulk(jobs);

    // Production Board items
    const pi = new sql.Table('production_items');
    pi.columns.add('cast_date', sql.Date, { nullable: false });
    pi.columns.add('bed_row', sql.Int, { nullable: false });
    pi.columns.add('job_number', sql.NVarChar(50), { nullable: false });
    pi.columns.add('ref', sql.NVarChar(100), { nullable: false });
    ['m3', 'cb_hrs', 'fix_hrs', 'chip_hrs', 'pro_hrs', 'fin_hrs', 'yard_hrs'].forEach(function (c) {
      pi.columns.add(c, sql.Decimal(12, 4), { nullable: true });
    });
    pi.columns.add('dollars', sql.Decimal(14, 2), { nullable: true });
    pi.columns.add('reo_kg', sql.Decimal(12, 4), { nullable: true });
    pi.columns.add('lm', sql.Decimal(12, 4), { nullable: true });
    pi.columns.add('source_cell', sql.NVarChar(20), { nullable: true });
    items.forEach(function (it) {
      pi.rows.add(new Date(it.cast_date), Number(it.bed_row), it.job, it.ref,
        num(it.m3), num(it.cb), num(it.fix), num(it.chip), num(it.pro), num(it.fin), num(it.yard),
        num(it.dollars), num(it.reo_kg), num(it.lm), it.source_cell);
    });
    await new sql.Request(tx).bulk(pi);

    // Reo Planner history: Budget, Est, Actual, Rework hours and KG per entry
    const pe = new sql.Table('reo_plan_entries');
    pe.columns.add('week_monday', sql.Date, { nullable: false });
    pe.columns.add('work_date', sql.Date, { nullable: false });
    pe.columns.add('team_id', sql.Int, { nullable: false });
    pe.columns.add('ref', sql.NVarChar(100), { nullable: true });
    pe.columns.add('budget_hours', sql.Decimal(8, 2), { nullable: true });
    pe.columns.add('source', sql.NVarChar(20), { nullable: false });
    pe.columns.add('source_cell', sql.NVarChar(40), { nullable: true });
    pe.columns.add('created_by', sql.NVarChar(200), { nullable: true });
    pe.columns.add('start_time', sql.Time(0), { nullable: true });
    pe.columns.add('est_hours', sql.Decimal(8, 2), { nullable: true });
    pe.columns.add('actual_hours', sql.Decimal(8, 2), { nullable: true });
    pe.columns.add('rework_hours', sql.Decimal(8, 2), { nullable: true });
    pe.columns.add('reo_kg', sql.Decimal(12, 2), { nullable: true });
    let skipped = 0;
    entries.forEach(function (e) {
      const team = TEAM_IDS[e.team];
      if (!team) { skipped++; return; }
      let start = null;
      const t = String(e.start_time || '').split(':');
      if (t.length === 2) start = new Date(Date.UTC(1970, 0, 1, Number(t[0]), Number(t[1])));
      pe.rows.add(new Date(e.week_monday), new Date(e.work_date), team, e.ref === '' ? null : e.ref,
        num(e.budget_hours), 'history', e.source_cell, who, start,
        num(e.est_hours), num(e.actual_hours), num(e.rework_hours), num(e.reo_kg));
    });
    await new sql.Request(tx).bulk(pe);

    // Flagged Production Board rows
    for (let i = 0; i < issues.length; i++) {
      const s = issues[i];
      await new sql.Request(tx)
        .input('run', sql.Int, runId)
        .input('d', sql.Date, s.cast_date ? new Date(s.cast_date) : null)
        .input('cell', sql.NVarChar(20), s.cell)
        .input('reason', sql.NVarChar(200), s.reason)
        .input('contents', sql.NVarChar(400), s.contents)
        .query('INSERT INTO sync_issues (run_id, cast_date, cell, reason, contents) VALUES (@run, @d, @cell, @reason, @contents)');
    }

    await new sql.Request(tx)
      .input('id', sql.Int, runId)
      .input('read', sql.Int, items.length + entries.length)
      .input('loaded', sql.Int, items.length + entries.length - skipped)
      .input('flagged', sql.Int, issues.length)
      .query("UPDATE sync_runs SET finished_at = SYSUTCDATETIME(), result = 'ok', rows_read = @read, rows_loaded = @loaded, rows_flagged = @flagged WHERE id = @id");

    await new sql.Request(tx)
      .input('who', sql.NVarChar(200), who)
      .input('after', sql.NVarChar(sql.MAX), JSON.stringify({ items: items.length, entries: entries.length - skipped, issues: issues.length }))
      .query("INSERT INTO audit_log (who, table_name, record_id, after_json) VALUES (@who, 'history_load', 'all', @after)");

    await tx.commit();
    return { jobs: Object.keys(jobDates).length, items: items.length, entries: entries.length - skipped, skipped: skipped, issues: issues.length };
  } catch (e) {
    try { await tx.rollback(); } catch (e2) { /* already rolled back */ }
    throw e;
  }
}

// ---------- pages ----------
async function statusPage() {
  try {
    const s = await getStatus();
    const fmt = function (d) { return d ? new Date(d).toISOString().slice(0, 10) : '-'; };
    return page('Reo Planner demo', '<h1>Reo Planner demo</h1><p class="ok">Database ' + esc(dbConfig.database) + ' connected.</p>' +
      '<table><tr><th>Reo teams</th><td>' + s.teams + '</td></tr>' +
      '<tr><th>Jobs</th><td>' + s.jobs + '</td></tr>' +
      '<tr><th>Production Board items</th><td>' + s.items + ' (' + fmt(s.first_cast) + ' to ' + fmt(s.last_cast) + ')</td></tr>' +
      '<tr><th>Reo Planner entries</th><td>' + s.entries + ' across ' + s.weeks + ' weeks</td></tr></table>');
  } catch (e) {
    return page('Reo Planner demo', '<h1>Reo Planner demo</h1><p class="bad">Database problem: ' + esc(e.message) + '</p>');
  }
}

const COLS = [
  { key: 'budget_hours', label: 'Budget' },
  { key: 'est_hours', label: 'Est' },
  { key: 'actual_hours', label: 'Actual' },
  { key: 'rework_hours', label: 'Rework' },
  { key: 'reo_kg', label: 'KG' }
];
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

async function plannerPage(query) {
  const weeks = await getPlannerWeeks();
  if (weeks.length === 0) return page('Reo Planner', '<h1>Reo Planner</h1><p>No weeks loaded yet.</p>');
  let week = (query.get('week') || '').trim();
  if (weeks.indexOf(week) < 0) week = weeks[weeks.length - 1];
  const idx = weeks.indexOf(week);
  const data = await getPlannerWeek(week);
  const teams = data.teams;

  // Group entries: day (0-6) -> team id -> list
  const days = {};
  data.entries.forEach(function (e) {
    const d = Math.round((new Date(e.work_date) - new Date(week)) / 86400000);
    if (!days[d]) days[d] = {};
    if (!days[d][e.team_id]) days[d][e.team_id] = [];
    days[d][e.team_id].push(e);
  });

  function sumOf(list, key) {
    let t = 0; let any = false;
    list.forEach(function (e) { if (e[key] !== null && e[key] !== undefined) { t += Number(e[key]); any = true; } });
    return any ? t : null;
  }

  // Header
  let head1 = '<tr><th class="day" rowspan="2">Day</th>';
  let head2 = '<tr>';
  teams.forEach(function (t) {
    head1 += '<th class="team" colspan="' + (COLS.length + 1) + '">' + esc(t.name) + '</th>';
    head2 += '<th class="tb">Ref</th>';
    COLS.forEach(function (c) { head2 += '<th class="n">' + c.label + '</th>'; });
  });
  head1 += '</tr>'; head2 += '</tr>';

  // Week totals row
  let weekRow = '<tr class="wk"><td class="day">Week total</td>';
  teams.forEach(function (t) {
    const list = data.entries.filter(function (e) { return e.team_id === t.id; });
    weekRow += '<td class="tb"></td>';
    COLS.forEach(function (c) { weekRow += '<td class="n">' + fmtNum(sumOf(list, c.key)) + '</td>'; });
  });
  weekRow += '</tr>';

  // Day blocks
  let body = '';
  for (let d = 0; d < 7; d++) {
    if (d === 6 && !days[6]) continue;
    const byTeam = days[d] || {};
    let rows = 1;
    teams.forEach(function (t) { if (byTeam[t.id] && byTeam[t.id].length > rows) rows = byTeam[t.id].length; });
    const date = new Date(new Date(week).getTime() + d * 86400000);
    const label = DAY_NAMES[d] + ' ' + date.getUTCDate() + '/' + (date.getUTCMonth() + 1);
    for (let r = 0; r < rows; r++) {
      body += '<tr' + (r === 0 ? ' class="first"' : '') + '>';
      if (r === 0) body += '<td class="day" rowspan="' + (rows + 1) + '">' + label + '</td>';
      teams.forEach(function (t) {
        const e = (byTeam[t.id] || [])[r];
        if (!e) {
          body += '<td class="tb"></td>';
          COLS.forEach(function () { body += '<td class="n"></td>'; });
          return;
        }
        const time = fmtTime(e.start_time);
        body += '<td class="tb">' + (time ? '<span class="tm">' + time + '</span> ' : '') + esc(e.ref || '') + '</td>';
        COLS.forEach(function (c) { body += '<td class="n">' + fmtNum(e[c.key]) + '</td>'; });
      });
      body += '</tr>';
    }
    // Day total row
    body += '<tr class="tot">';
    teams.forEach(function (t) {
      const list = byTeam[t.id] || [];
      body += '<td class="tb">Total</td>';
      COLS.forEach(function (c) { body += '<td class="n">' + fmtNum(sumOf(list, c.key)) + '</td>'; });
    });
    body += '</tr>';
  }

  // Week picker
  let opts = '';
  weeks.forEach(function (w) {
    const dt = new Date(w);
    opts += '<option value="' + w + '"' + (w === week ? ' selected' : '') + '>Week of ' +
      dt.getUTCDate() + '/' + (dt.getUTCMonth() + 1) + '/' + dt.getUTCFullYear() + '</option>';
  });
  const prev = idx > 0 ? '<a href="/planner?week=' + weeks[idx - 1] + '">&larr; Previous</a>' : '<span class="off">&larr; Previous</span>';
  const next = idx < weeks.length - 1 ? '<a href="/planner?week=' + weeks[idx + 1] + '">Next &rarr;</a>' : '<span class="off">Next &rarr;</span>';

  const css = '<style>' +
    '.bar{display:flex;gap:16px;align-items:center;margin-bottom:12px}.bar select{font-size:15px;padding:4px}.off{color:#aaa}' +
    '.wrap{overflow-x:auto;border:1px solid #ccc}' +
    'table.pl{border-collapse:collapse;font-size:12px;white-space:nowrap}' +
    'table.pl th,table.pl td{border:1px solid #e2e2e2;padding:3px 6px}' +
    'table.pl th{background:#1f4e79;color:#fff;font-weight:600;text-align:center}' +
    'table.pl th.team{border-left:3px solid #fff}' +
    'table.pl .tb{border-left:3px solid #1f4e79;min-width:110px}' +
    'table.pl .n{text-align:right;min-width:42px}' +
    'table.pl .day{position:sticky;left:0;background:#f3f6fa;font-weight:600;min-width:80px;z-index:1}' +
    'table.pl th.day{background:#1f4e79}' +
    'table.pl tr.first td{border-top:2px solid #1f4e79}' +
    'table.pl tr.tot td{background:#eef3f8;font-weight:600}' +
    'table.pl tr.wk td{background:#fff4d6;font-weight:700}' +
    '.tm{color:#777}' +
    '</style>';

  return page('Reo Planner', css + '<h1>Reo Planner</h1>' +
    '<div class="bar">' + prev +
    '<select onchange="location.href=\'/planner?week=\'+this.value">' + opts + '</select>' + next +
    '<span>' + data.entries.length + ' entries this week</span></div>' +
    '<div class="wrap"><table class="pl"><thead>' + head1 + head2 + '</thead><tbody>' + weekRow + body + '</tbody></table></div>', true);
}

function loadPage() {
  return page('Load data', '<h1>Load history</h1>' +
    '<p>Choose the three files: <b>production_items.csv</b>, <b>reo_plan_entries.csv</b> and <b>sync_issues.csv</b>. ' +
    'This replaces any history already loaded.</p>' +
    '<p><input type="file" id="files" multiple accept=".csv"></p>' +
    '<p><button id="go">Load</button></p><p id="msg"></p>' +
    '<script>' +
    'document.getElementById("go").onclick=async function(){' +
    ' var m=document.getElementById("msg");var f=document.getElementById("files").files;var body={};' +
    ' for(var i=0;i<f.length;i++){var n=f[i].name.toLowerCase();var t=await f[i].text();' +
    '  if(n.indexOf("production_items")>=0)body.production_items=t;' +
    '  else if(n.indexOf("reo_plan_entries")>=0)body.reo_plan_entries=t;' +
    '  else if(n.indexOf("sync_issues")>=0)body.sync_issues=t;}' +
    ' m.textContent="Loading...";' +
    ' var r=await fetch("/load",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});' +
    ' var j=await r.json();' +
    ' m.innerHTML=j.ok?"<span class=ok>Loaded: "+j.result.jobs+" jobs, "+j.result.items+" Production Board items, "+j.result.entries+" Reo Planner entries, "+j.result.issues+" flagged rows.</span> <a href=/>See status</a>":"<span class=bad>"+j.error+"</span>";' +
    '};</script>');
}

http.createServer(async function (req, res) {
  const url = req.url.split('?')[0];
  const query = new URLSearchParams(req.url.split('?')[1] || '');
  const who = req.headers['x-ms-client-principal-name'] || 'Glenn (demo)';
  try {
    if (req.method === 'POST' && url === '/load') {
      const body = JSON.parse(await readBody(req, 10 * 1024 * 1024));
      const result = await loadHistory(body, who);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, result: result }));
      return;
    }
    let html;
    if (url === '/load') html = loadPage();
    else if (url === '/') html = await statusPage();
    else if (url === '/planner') html = await plannerPage(query);
    else { res.writeHead(404); res.end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: e.message }));
  }
}).listen(process.env.PORT || 8080);

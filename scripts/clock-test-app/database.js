// Sets up the test database for the clock's test app. Run in Azure Cloud Shell, signed in as the database admin (no password needed):
//   node database.js tidy    removes the made-up Aroha Demo's shifts (made by check.js)
//   node database.js look    only looks: what's in the test database
//   node database.js setup   makes the clock's own tables and gives the test app its access
//   node database.js fill    brings the test copy of the Reo board up to date enough to try the clock: staff names and a made-up plan
// Only ever changes the test database. The app may read everything there, but only write to the clock's own tables.
// 'fill' reads the staff names from the live Reo board (one SELECT, nothing written there) and never prints them.
const { execSync } = require('child_process');
const path = require('path');
const clockDir = path.join(__dirname, '..', '..', 'clock');
const sql = require(path.join(clockDir, 'node_modules', 'mssql'));
const { ensureSchema } = require(path.join(clockDir, 'schema.js'));

const reoSchema = require(path.join(__dirname, '..', '..', 'app', 'schema.js')); // the Reo Planner's own table updates
const nz = require(path.join(clockDir, 'nz-time.js'));

const SERVER = 'precast-demo-sql-glenn.database.windows.net';
const DATABASE = 'reo-demo-test';
const APP = 'precast-clock-test';
const OWN = ['people', 'shifts', 'time_entries', 'clock_photos', 'job_scopes', 'job_budget_hours'];

(async function () {
  const token = execSync('az account get-access-token --resource https://database.windows.net/ --query accessToken -o tsv').toString().trim();
  const open = function (database) {
    return new sql.ConnectionPool({ server: SERVER, database: database, options: { encrypt: true }, authentication: { type: 'azure-active-directory-access-token', options: { token: token } } }).connect();
  };
  const pool = await open(DATABASE);
  const q = async function (s) { return (await pool.request().query(s)).recordset; };
  const name = (await q('SELECT DB_NAME() AS n'))[0].n;
  if (name !== DATABASE) throw new Error('Wrong database: ' + name);

  if (process.argv[2] === 'look') {
    console.log('tables:', (await q("SELECT name FROM sys.tables ORDER BY name")).map(function (r) { return r.name; }).join(', '));
    console.log('panels:', JSON.stringify((await q('SELECT COUNT(*) AS n, MIN(cast_date) AS first, MAX(cast_date) AS last, MAX(updated_at) AS updated FROM production_items WHERE removed = 0'))[0]));
    console.log('plan:', JSON.stringify((await q('SELECT COUNT(*) AS n, MIN(work_date) AS first, MAX(work_date) AS last FROM reo_plan_entries WHERE ref IS NOT NULL'))[0]));
    console.log('names:', JSON.stringify((await q('SELECT COUNT(DISTINCT name) AS different_names FROM reo_crew_members'))[0]));
  } else if (process.argv[2] === 'setup') {
    console.log('tables made:', (await ensureSchema(pool)).join(', ') || 'none, already there');
    if (!(await q("SELECT 1 AS x FROM sys.database_principals WHERE name = '" + APP + "'")).length) await q('CREATE USER [' + APP + '] FROM EXTERNAL PROVIDER');
    await q('GRANT SELECT ON SCHEMA::dbo TO [' + APP + ']');
    for (const t of OWN) await q('GRANT INSERT, UPDATE, DELETE ON dbo.' + t + ' TO [' + APP + ']');
    await q('GRANT INSERT ON dbo.audit_log TO [' + APP + ']');
    await q('GRANT INSERT ON dbo.app_settings TO [' + APP + ']');
    console.log('access:', (await q("SELECT p.permission_name AS a, COALESCE(OBJECT_NAME(p.major_id), 'everything') AS b, p.class FROM sys.database_permissions p JOIN sys.database_principals u ON u.principal_id = p.grantee_principal_id WHERE u.name = '" + APP + "' AND p.permission_name <> 'CONNECT'"))
      .map(function (r) { return r.a + ' ' + (r.class === 3 ? 'everything' : r.b); }).join(', '));
  } else if (process.argv[2] === 'fill') {
    console.log('Reo Planner updates this copy was missing:', (await reoSchema.ensureSchema(pool)).join(', ') || 'none');
    const today = nz.day(new Date());
    if (!(await q("SELECT TOP (1) 1 AS x FROM reo_crew_members WHERE source = 'clock-test'")).length) {
      const live = await open('reo-demo');
      const names = (await live.request().query('SELECT TOP (40) name FROM reo_crew_members GROUP BY name ORDER BY COUNT(*) DESC, name')).recordset;
      await live.close();
      for (let i = 0; i < names.length; i++) {
        await pool.request().input('d', today).input('p', i + 1).input('n', names[i].name)
          .query("INSERT INTO reo_crew_members (work_date, team_id, position, name, source, created_by) VALUES (@d, 1, @p, @n, 'clock-test', 'clock test app')");
      }
      console.log('staff names copied:', names.length);
    }
    if (!(await q("SELECT TOP (1) 1 AS x FROM reo_plan_entries WHERE source = 'clock-test'")).length) {
      const panels = (await pool.request().input('a', nz.addDays(today, 1)).input('b', nz.addDays(today, 14))
        .query('SELECT TOP (20) id, ref, cast_date, fix_hrs, cb_hrs FROM production_items WHERE removed = 0 AND fix_hrs > 0 AND cast_date >= @a AND cast_date <= @b ORDER BY cast_date, bed_row')).recordset;
      const add = async function (p, day, team, hrs, extra) {
        await pool.request().input('w', nz.monday(day)).input('d', day).input('t', team).input('ref', p.ref).input('b', sql.Decimal(8, 2), hrs).input('i', p.id)
          .input('x', sql.Decimal(8, 2), extra || null).input('xr', extra ? 'Made up, to try the clock' : null).input('xs', extra ? 'pending' : null)
          .query("INSERT INTO reo_plan_entries (week_monday, work_date, team_id, ref, budget_hours, production_item_id, source, created_by, start_time, extra_hours, extra_reason, extra_status)" +
            " VALUES (@w, @d, @t, @ref, @b, @i, 'clock-test', 'clock test app', '06:00', @x, @xr, @xs)");
      };
      let n = 0;
      for (let i = 0; i < panels.length; i++) {
        const last = nz.addDays(new Date(panels[i].cast_date).toISOString().slice(0, 10), -1);
        let day = nz.addDays(today, Math.floor(i / 5));
        if (day > last) day = last;
        if (new Date(day).getUTCDay() === 0) day = nz.addDays(day, day === last ? -1 : 1); // no Sundays
        await add(panels[i], day, i % 5 + 1, Number(panels[i].fix_hrs), i === 3 ? 2 : 0); n++;
        if (i < 4 && Number(panels[i].cb_hrs) > 0) { await add(panels[i], day, 9, Number(panels[i].cb_hrs)); n++; }
      }
      console.log('made-up plan lines added:', n);
    }
  } else if (process.argv[2] === 'tidy') {
    const mine = "person_id IN (SELECT id FROM people WHERE name = 'Aroha Demo')";
    for (const t of ['time_entries', 'shifts', 'clock_photos']) console.log('removed from ' + t + ':', (await pool.request().query('DELETE FROM ' + t + ' WHERE ' + mine)).rowsAffected[0]);
  } else console.log('Use: node database.js look | setup | fill | tidy');
  await pool.close();
  console.log('DONE');
})().catch(function (e) { console.error('FAILED', e.message); process.exit(1); });

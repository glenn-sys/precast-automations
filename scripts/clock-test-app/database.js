// Sets up the test database for the clock's test app. Run in Azure Cloud Shell, signed in as the database admin (no password needed):
//   node database.js look    only looks: what's in the test database
//   node database.js setup   makes the clock's own tables and gives the test app its access
// Only ever works on the test database. The app may read everything there, but only write to the clock's own tables.
const { execSync } = require('child_process');
const path = require('path');
const clockDir = path.join(__dirname, '..', '..', 'clock');
const sql = require(path.join(clockDir, 'node_modules', 'mssql'));
const { ensureSchema } = require(path.join(clockDir, 'schema.js'));

const DATABASE = 'reo-demo-test';
const APP = 'precast-clock-test';
const OWN = ['people', 'shifts', 'time_entries', 'clock_photos'];

(async function () {
  const token = execSync('az account get-access-token --resource https://database.windows.net/ --query accessToken -o tsv').toString().trim();
  const pool = await sql.connect({ server: 'precast-demo-sql-glenn.database.windows.net', database: DATABASE, options: { encrypt: true },
    authentication: { type: 'azure-active-directory-access-token', options: { token: token } } });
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
  } else console.log('Use: node database.js look | setup');
  await pool.close();
  console.log('DONE');
})().catch(function (e) { console.error('FAILED', e.message); process.exit(1); });

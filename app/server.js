// Reo Planner demo: "it works" page.
// Shows who is signed in (from App Service sign-in) and checks the app can read the test database
// using its own Azure identity (no password).
const http = require('http');
const sql = require('mssql');

const dbConfig = {
  server: 'precast-demo-sql-glenn.database.windows.net',
  database: process.env.DB_NAME || 'reo-demo-test',
  authentication: { type: 'azure-active-directory-msi-app-service', options: {} },
  options: { encrypt: true }
};

async function checkDatabase() {
  try {
    const pool = await sql.connect(dbConfig);
    const r = await pool.request().query('SELECT COUNT(*) AS teams FROM reo_teams');
    return 'Connected to ' + dbConfig.database + ': ' + r.recordset[0].teams + ' reo teams found.';
  } catch (e) {
    return 'Database problem: ' + e.message;
  }
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

http.createServer(async (req, res) => {
  const who = req.headers['x-ms-client-principal-name'] || 'unknown';
  const db = await checkDatabase();
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<!DOCTYPE html><html><head><title>Reo Planner demo</title></head>' +
    '<body style="font-family:Segoe UI,Arial,sans-serif;padding:40px">' +
    '<h1>Reo Planner demo: it works</h1>' +
    '<p>Signed in as <b>' + esc(who) + '</b></p>' +
    '<p>' + esc(db) + '</p></body></html>');
}).listen(process.env.PORT || 8080);

// The shared Azure SQL database. The app signs in with its own Azure identity, so there's no password anywhere.
const sql = require('mssql');
const { ensureSchema } = require('./schema');

const config = {
  server: process.env.DB_SERVER || 'precast-demo-sql-glenn.database.windows.net',
  database: process.env.DB_NAME || 'reo-demo-test',
  authentication: { type: 'azure-active-directory-msi-app-service', options: {} },
  options: { encrypt: true },
  requestTimeout: 60000
};
const IS_TEST_DB = /-test$/.test(config.database);

let pool = null;
function getPool() {
  if (!pool) {
    pool = sql.connect(config).then(async function (p) { await ensureSchema(p); return p; })
      .catch(function (e) { pool = null; throw e; });
  }
  return pool;
}

function bind(request, params) {
  Object.keys(params || {}).forEach(function (k) {
    const v = params[k];
    if (v instanceof Date) request.input(k, sql.DateTime2(3), v);
    else if (Buffer.isBuffer(v)) request.input(k, sql.VarBinary(sql.MAX), v);
    else if (typeof v === 'number' && !Number.isInteger(v)) request.input(k, sql.Decimal(12, 6), v);
    else if (typeof v === 'number') request.input(k, sql.Int, v);
    else request.input(k, sql.NVarChar(sql.MAX), v === undefined ? null : v);
  });
  return request;
}

async function query(text, params) {
  const p = await getPool();
  return (await bind(p.request(), params).query(text)).recordset || [];
}

// Everything inside either all saves or none of it does.
async function inOneGo(work) {
  const tx = new sql.Transaction(await getPool());
  await tx.begin();
  try {
    const out = await work(async function (text, params) { return (await bind(new sql.Request(tx), params).query(text)).recordset || []; });
    await tx.commit();
    return out;
  } catch (e) {
    try { await tx.rollback(); } catch (x) { /* already undone */ }
    throw e;
  }
}

module.exports = { query, inOneGo, IS_TEST_DB };

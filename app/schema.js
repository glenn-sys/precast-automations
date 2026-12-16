// Creates any missing tables when the app starts, so a fresh database (e.g. the live one) is ready to use.
// Only adds what's missing: it never drops or changes existing data.
const STEPS = [
  ["jobs", "CREATE TABLE jobs (job_number NVARCHAR(50) NOT NULL PRIMARY KEY, first_seen DATE NULL, last_seen DATE NULL)"],
  ["production_items", "CREATE TABLE production_items (id INT IDENTITY(1,1) PRIMARY KEY, cast_date DATE NOT NULL, bed_row INT NOT NULL," +
    " job_number NVARCHAR(50) NOT NULL, ref NVARCHAR(100) NOT NULL, m3 DECIMAL(12,4) NULL, cb_hrs DECIMAL(12,4) NULL, fix_hrs DECIMAL(12,4) NULL," +
    " chip_hrs DECIMAL(12,4) NULL, pro_hrs DECIMAL(12,4) NULL, fin_hrs DECIMAL(12,4) NULL, yard_hrs DECIMAL(12,4) NULL, dollars DECIMAL(14,2) NULL," +
    " reo_kg DECIMAL(12,4) NULL, lm DECIMAL(12,4) NULL, source_cell NVARCHAR(20) NULL, removed BIT NOT NULL DEFAULT 0," +
    " updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), CONSTRAINT uq_item UNIQUE (cast_date, bed_row));" +
    " CREATE INDEX ix_items_ref ON production_items (ref)"],
  ["reo_teams", "CREATE TABLE reo_teams (id INT PRIMARY KEY, name NVARCHAR(20) NOT NULL, dept NVARCHAR(5) NOT NULL);" +
    " INSERT INTO reo_teams VALUES (1,'Team 1','FIX'),(2,'Team 2','FIX'),(3,'Team 3','FIX'),(4,'Team 4','FIX'),(5,'Team 5','FIX')," +
    "(6,'Team 6','FIX'),(7,'Team 7','FIX'),(8,'Team 8','FIX'),(9,'C&B','C&B')"],
  ["reo_plan_entries", "CREATE TABLE reo_plan_entries (id INT IDENTITY(1,1) PRIMARY KEY, week_monday DATE NOT NULL, work_date DATE NOT NULL," +
    " team_id INT NOT NULL REFERENCES reo_teams(id), ref NVARCHAR(100) NULL, budget_hours DECIMAL(8,2) NULL," +
    " production_item_id INT NULL REFERENCES production_items(id), source NVARCHAR(20) NOT NULL, source_cell NVARCHAR(40) NULL," +
    " created_by NVARCHAR(200) NULL, created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), start_time TIME NULL, est_hours DECIMAL(8,2) NULL," +
    " actual_hours DECIMAL(8,2) NULL, rework_hours DECIMAL(8,2) NULL, reo_kg DECIMAL(12,2) NULL);" +
    " CREATE INDEX ix_plan_week ON reo_plan_entries (week_monday)"],
  ["users", "CREATE TABLE users (id INT IDENTITY(1,1) PRIMARY KEY, entra_id NVARCHAR(100) NOT NULL UNIQUE, name NVARCHAR(200) NOT NULL, role NVARCHAR(20) NOT NULL)"],
  ["sync_runs", "CREATE TABLE sync_runs (id INT IDENTITY(1,1) PRIMARY KEY, started_at DATETIME2 NOT NULL, finished_at DATETIME2 NULL, result NVARCHAR(20) NULL," +
    " rows_read INT NULL, rows_loaded INT NULL, rows_flagged INT NULL, workbook_modified DATETIME2 NULL, note NVARCHAR(400) NULL)"],
  ["sync_issues", "CREATE TABLE sync_issues (id INT IDENTITY(1,1) PRIMARY KEY, run_id INT NOT NULL REFERENCES sync_runs(id), cast_date DATE NULL," +
    " cell NVARCHAR(20) NULL, reason NVARCHAR(200) NOT NULL, contents NVARCHAR(400) NULL)"],
  ["audit_log", "CREATE TABLE audit_log (id BIGINT IDENTITY(1,1) PRIMARY KEY, who NVARCHAR(200) NOT NULL, at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()," +
    " table_name NVARCHAR(100) NOT NULL, record_id NVARCHAR(100) NOT NULL, before_json NVARCHAR(MAX) NULL, after_json NVARCHAR(MAX) NULL)"],
  ["automation_rules", "CREATE TABLE automation_rules (id INT IDENTITY(1,1) PRIMARY KEY, name NVARCHAR(200) NOT NULL, check_name NVARCHAR(100) NOT NULL," +
    " schedule NVARCHAR(100) NULL, recipients NVARCHAR(400) NULL, enabled BIT NOT NULL DEFAULT 1);" +
    " INSERT INTO automation_rules (name, check_name, schedule, recipients, enabled) VALUES ('Daily reo budget check', 'reo_budget_check', 'Mon-Sat 4pm', NULL, 0)"],
  ["automation_runs", "CREATE TABLE automation_runs (id INT IDENTITY(1,1) PRIMARY KEY, rule_id INT NOT NULL REFERENCES automation_rules(id)," +
    " run_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), result NVARCHAR(20) NULL, summary NVARCHAR(MAX) NULL, email_sent BIT NOT NULL DEFAULT 0)"],
  ["app_settings", "CREATE TABLE app_settings (name NVARCHAR(100) NOT NULL PRIMARY KEY, value NVARCHAR(MAX) NULL)"],
  // 14 Dec 2026: who is on each team each day (the Board view splits budget hours by headcount), with their BioTime labour hours.
  ["reo_crew_members", "CREATE TABLE reo_crew_members (id INT IDENTITY(1,1) PRIMARY KEY, work_date DATE NOT NULL, team_id INT NOT NULL REFERENCES reo_teams(id)," +
    " position INT NOT NULL, name NVARCHAR(100) NOT NULL, labour_hours DECIMAL(6,2) NULL, source NVARCHAR(20) NOT NULL, created_by NVARCHAR(200) NULL," +
    " updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME());" +
    " CREATE INDEX ix_crew_date ON reo_crew_members (work_date)"],
  // 15 Dec 2026: the first version of over-budget approvals. Not used since 17 Dec (see extra_hours below); kept so past requests aren't lost.
  ["budget_requests", "CREATE TABLE budget_requests (id INT IDENTITY(1,1) PRIMARY KEY, week_monday DATE NOT NULL, dept NVARCHAR(5) NOT NULL," +
    " ref NVARCHAR(100) NOT NULL, ref_key NVARCHAR(100) NOT NULL, board_hours DECIMAL(8,2) NOT NULL, planned_hours DECIMAL(8,2) NOT NULL," +
    " reason NVARCHAR(400) NULL, status NVARCHAR(20) NOT NULL, requested_by NVARCHAR(200) NULL, requested_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()," +
    " updated_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(), decided_by NVARCHAR(200) NULL, decided_at DATETIME2 NULL, decision_note NVARCHAR(400) NULL);" +
    " CREATE INDEX ix_req_week ON budget_requests (week_monday, dept, ref_key)"],
  // 16 Dec 2026: a copy of the workbook's Rework Log tab, for the Rework page. Replaced whole at each import; nobody edits it in the app.
  ["rework_log", "CREATE TABLE rework_log (id INT IDENTITY(1,1) PRIMARY KEY, work_date DATE NOT NULL, project NVARCHAR(200) NULL, ref NVARCHAR(100) NULL," +
    " issue NVARCHAR(200) NULL, who NVARCHAR(400) NULL, hours DECIMAL(8,2) NOT NULL, imported_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME())"]
];

// Columns added after the first tables were made (for databases created before then).
const COLUMNS = [
  ["reo_plan_entries", "start_time", "TIME NULL"],
  ["reo_plan_entries", "est_hours", "DECIMAL(8,2) NULL"],
  ["reo_plan_entries", "actual_hours", "DECIMAL(8,2) NULL"],
  ["reo_plan_entries", "rework_hours", "DECIMAL(8,2) NULL"],
  ["reo_plan_entries", "reo_kg", "DECIMAL(12,2) NULL"],
  // 16 Dec 2026: why a panel was reworked (a reason from rework-issues.js) and who, names separated by commas
  ["reo_plan_entries", "rework_issue", "NVARCHAR(120) NULL"],
  ["reo_plan_entries", "rework_who", "NVARCHAR(400) NULL"],
  // 17 Dec 2026: hours past the panel's Production Board budget, why, and what Paul said. status: pending, approved, declined
  ["reo_plan_entries", "extra_hours", "DECIMAL(8,2) NULL"],
  ["reo_plan_entries", "extra_reason", "NVARCHAR(400) NULL"],
  ["reo_plan_entries", "extra_status", "NVARCHAR(20) NULL"],
  ["reo_plan_entries", "extra_by", "NVARCHAR(200) NULL"],
  ["reo_plan_entries", "extra_at", "DATETIME2 NULL"],
  ["reo_plan_entries", "extra_decided_by", "NVARCHAR(200) NULL"],
  ["reo_plan_entries", "extra_decided_at", "DATETIME2 NULL"],
  ["reo_plan_entries", "extra_note", "NVARCHAR(400) NULL"]
];

async function ensureSchema(pool) {
  const made = [];
  for (let i = 0; i < STEPS.length; i++) {
    const name = STEPS[i][0];
    const r = await pool.request().query("SELECT OBJECT_ID('dbo." + name + "', 'U') AS id");
    if (r.recordset[0].id === null) {
      await pool.request().batch(STEPS[i][1]);
      made.push(name);
    }
  }
  for (let i = 0; i < COLUMNS.length; i++) {
    const c = COLUMNS[i];
    const r = await pool.request().query("SELECT COL_LENGTH('dbo." + c[0] + "', '" + c[1] + "') AS len");
    if (r.recordset[0].len === null) {
      await pool.request().batch('ALTER TABLE ' + c[0] + ' ADD ' + c[1] + ' ' + c[2]);
      made.push(c[0] + '.' + c[1]);
    }
  }
  const nullable = await pool.request().query(
    "SELECT is_nullable FROM sys.columns WHERE object_id = OBJECT_ID('dbo.reo_plan_entries') AND name = 'budget_hours'");
  if (nullable.recordset.length && !nullable.recordset[0].is_nullable) {
    await pool.request().batch('ALTER TABLE reo_plan_entries ALTER COLUMN budget_hours DECIMAL(8,2) NULL');
    made.push('reo_plan_entries.budget_hours nullable');
  }
  return made;
}

module.exports = { ensureSchema: ensureSchema };

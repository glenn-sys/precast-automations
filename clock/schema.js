// The clock's tables. They sit in the same database as the Reo Planner and the Production Board copy.
// Only adds what's missing: never drops or changes existing data, and never touches the Reo Planner's tables.
//
// How it fits together:
//   people        one list of staff for the whole system (the clock first; the Reo Planner's teams and iPayroll can use it later)
//   shifts        one clock-in to one clock-out
//   time_entries  the shift cut into back-to-back pieces, one per task. Each piece ends the moment the next one starts,
//                 so the task hours always add up to the clocked hours.
//   job_scopes, job_budget_hours  what's in scope for a job and the hours allowed for each type of work
//   clock_photos  the photo taken at each clock-in and clock-out
//
// time_entries keeps its own copy of the job, panel and cast date. The Production Board copy stores a panel by its date and bed,
// so when a panel moves, that row can turn into a different panel. production_item_id is only a pointer.
const STEPS = [
  ['people', "CREATE TABLE people (id INT IDENTITY(1,1) PRIMARY KEY, name NVARCHAR(100) NOT NULL, role NVARCHAR(20) NOT NULL DEFAULT 'worker'," +
    ' team NVARCHAR(10) NULL, work_type NVARCHAR(10) NULL, payroll_id NVARCHAR(50) NULL, pin_hash NVARCHAR(200) NULL, active BIT NOT NULL DEFAULT 1, created_at DATETIME2 NOT NULL)'],
  ['clock_photos', 'CREATE TABLE clock_photos (id INT IDENTITY(1,1) PRIMARY KEY, person_id INT NOT NULL REFERENCES people(id), taken_at DATETIME2 NOT NULL, data VARBINARY(MAX) NOT NULL)'],
  ['shifts', 'CREATE TABLE shifts (id INT IDENTITY(1,1) PRIMARY KEY, person_id INT NOT NULL REFERENCES people(id), status NVARCHAR(20) NOT NULL,' +
    ' started_at DATETIME2 NOT NULL, ended_at DATETIME2 NULL, in_photo_id INT NULL, out_photo_id INT NULL,' +
    ' in_lat DECIMAL(9,6) NULL, in_lng DECIMAL(9,6) NULL, in_accuracy INT NULL, out_lat DECIMAL(9,6) NULL, out_lng DECIMAL(9,6) NULL, out_accuracy INT NULL,' +
    ' fixed_by NVARCHAR(100) NULL, fixed_reason NVARCHAR(400) NULL)',
    "CREATE UNIQUE INDEX ux_shift_open ON shifts (person_id) WHERE status = 'open'", // nobody can be clocked in twice
    'CREATE INDEX ix_shift_started ON shifts (started_at)'],
  ['time_entries', 'CREATE TABLE time_entries (id INT IDENTITY(1,1) PRIMARY KEY, shift_id INT NOT NULL REFERENCES shifts(id), person_id INT NOT NULL REFERENCES people(id),' +
    " work_type NVARCHAR(10) NOT NULL, hours_kind NVARCHAR(20) NOT NULL DEFAULT 'normal', job_number NVARCHAR(50) NULL, ref NVARCHAR(100) NULL, cast_date DATE NULL," +
    ' production_item_id INT NULL, note NVARCHAR(200) NULL, started_at DATETIME2 NOT NULL, ended_at DATETIME2 NULL)',
    'CREATE INDEX ix_time_shift ON time_entries (shift_id)',
    'CREATE INDEX ix_time_job ON time_entries (job_number, ref)'],
  ['job_scopes', 'CREATE TABLE job_scopes (job_number NVARCHAR(50) NOT NULL PRIMARY KEY, name NVARCHAR(100) NULL, scope NVARCHAR(MAX) NULL, updated_by NVARCHAR(100) NOT NULL, updated_at DATETIME2 NOT NULL)'],
  ['job_budget_hours', 'CREATE TABLE job_budget_hours (job_number NVARCHAR(50) NOT NULL REFERENCES job_scopes(job_number), work_type NVARCHAR(10) NOT NULL, hours DECIMAL(12,2) NOT NULL, PRIMARY KEY (job_number, work_type))']
];

// Added after the tables were first made
const COLUMNS = [
  ['shifts', 'break_minutes', 'INT NOT NULL DEFAULT 0'], // smoko and lunch, taken off when the shift ends
  ['time_entries', 'variation_note', 'NVARCHAR(200) NULL'] // what the variation is, when hours_kind is 'variation'
];

async function ensureSchema(pool) {
  const made = [];
  for (const step of STEPS) {
    const r = await pool.request().query("SELECT OBJECT_ID('dbo." + step[0] + "', 'U') AS id");
    if (r.recordset[0].id === null) {
      for (const s of step.slice(1)) await pool.request().batch(s);
      made.push(step[0]);
    }
  }
  for (const c of COLUMNS) {
    const r = await pool.request().query("SELECT COL_LENGTH('dbo." + c[0] + "', '" + c[1] + "') AS len");
    if (r.recordset[0].len === null) {
      await pool.request().batch('ALTER TABLE ' + c[0] + ' ADD ' + c[1] + ' ' + c[2]);
      made.push(c[0] + '.' + c[1]);
    }
  }
  return made;
}

module.exports = { ensureSchema, STEPS };

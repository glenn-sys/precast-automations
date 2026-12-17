// Test staff, so the clock can be tried out. Only ever added to the test database, and only when it has no staff yet.
// Names come from the Reo Planner's own staff list in that database and are dealt out across the teams (Glenn, 17 Dec),
// so which team someone lands in means nothing. No real names are written in this code: the repo is public.
const { query, IS_TEST_DB } = require('./db');
const { hashPin } = require('./sign-in');
const { TEAMS } = require('./clock');

const PER_TEAM = 4; // the first in each team is its supervisor: PIN 2222. Everyone else: 1111
const SPARE = ['Aroha', 'Ben', 'Caleb', 'Dani', 'Eli', 'Finn', 'Grace', 'Hemi', 'Isla', 'Jack', 'Kiri', 'Leo', 'Mia', 'Nikau', 'Olive', 'Pita', 'Quinn', 'Ruby', 'Sam', 'Tane', 'Uma', 'Vic', 'Wiremu', 'Zoe']
  .map(function (n) { return n + ' Demo'; }); // made up, for when the Reo Planner's list is short

async function reoNames() {
  if (!(await query("SELECT OBJECT_ID('dbo.reo_crew_members', 'U') AS id"))[0].id) return [];
  const rows = await query('SELECT name, COUNT(*) AS n FROM reo_crew_members GROUP BY name ORDER BY COUNT(*) DESC, name');
  const seen = {};
  return rows.map(function (r) { return String(r.name || '').trim().replace(/\s+/g, ' '); })
    .filter(function (n) { const k = n.toUpperCase(); if (!/^[^\d]{2,}$/.test(n) || seen[k]) return false; seen[k] = 1; return true; });
}

// Made-up iPayroll IDs, so the payroll file can be tried. Only if nobody has one yet.
async function addTestIds() {
  if (!IS_TEST_DB || (await query('SELECT 1 AS x FROM people WHERE payroll_id IS NOT NULL')).length) return;
  for (const p of await query('SELECT id FROM people')) await query('UPDATE people SET payroll_id = @v WHERE id = @p', { v: 'TEST' + String(p.id).padStart(2, '0'), p: p.id });
}

// Stands in for Paul: the only one who can set job budgets. PIN 3333.
async function addManager() {
  if (!IS_TEST_DB || (await query("SELECT 1 AS x FROM people WHERE role = 'manager'")).length) return;
  await query("INSERT INTO people (name, role, pin_hash, active, created_at) VALUES ('Manager Demo', 'manager', @h, 1, @at)", { h: hashPin('3333'), at: new Date() });
}

async function addDemoStaff() {
  if (!IS_TEST_DB || (await query('SELECT COUNT(*) AS n FROM people'))[0].n > 0) { await addManager(); await addTestIds(); return 0; }
  const names = (await reoNames()).concat(SPARE).slice(0, TEAMS.length * PER_TEAM);
  for (let i = 0; i < names.length; i++) {
    const team = TEAMS[i % TEAMS.length];
    const turn = Math.floor(i / TEAMS.length);
    const role = turn === 0 ? 'supervisor' : 'worker';
    await query('INSERT INTO people (name, role, team, work_type, pin_hash, active, created_at) VALUES (@n, @r, @t, @w, @h, 1, @at)',
      { n: names[i], r: role, t: team.id, w: team.work[turn % team.work.length], h: hashPin(role === 'supervisor' ? '2222' : '1111'), at: new Date() });
  }
  await addManager();
  await addTestIds();
  return names.length;
}
module.exports = { addDemoStaff };

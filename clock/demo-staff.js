// Made-up staff, so the clock can be tried out. Only ever added to the test database, and only when it has no staff yet.
const { query, IS_TEST_DB } = require('./db');
const { hashPin } = require('./sign-in');

const STAFF = [ // everyone's PIN is 1111, and the supervisor's is 2222
  ['Aroha Demo', 'worker', 'FIX'], ['Ben Demo', 'worker', 'FIX'], ['Caleb Demo', 'worker', 'CHIP'], ['Dani Demo', 'worker', 'PRO'],
  ['Eli Demo', 'worker', 'FIN'], ['Finn Demo', 'worker', 'YARD'], ['Sam Supervisor', 'supervisor', 'FIX']
];

async function addDemoStaff() {
  if (!IS_TEST_DB || (await query('SELECT COUNT(*) AS n FROM people'))[0].n > 0) return 0;
  for (const s of STAFF) {
    await query('INSERT INTO people (name, role, work_type, pin_hash, active, created_at) VALUES (@n, @r, @w, @h, 1, @at)',
      { n: s[0], r: s[1], w: s[2], h: hashPin(s[1] === 'supervisor' ? '2222' : '1111'), at: new Date() });
  }
  return STAFF.length;
}
module.exports = { addDemoStaff };

// Name and 4-digit PIN. PINs are stored scrambled (never readable). Five wrong tries locks that name for 5 minutes.
const crypto = require('crypto');
const { query } = require('./db');

const DAYS = 30; // how long a phone stays signed in
const tries = {};

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(String(pin), salt, 32).toString('hex');
}
function pinMatches(pin, stored) {
  const s = String(stored || '').split(':');
  if (s.length !== 2) return false;
  return crypto.timingSafeEqual(crypto.scryptSync(String(pin), s[0], 32), Buffer.from(s[1], 'hex'));
}

// The key that signs the "stay signed in" cookie. Made by the app on first use and kept in the database, so nobody has to handle it.
let keyPromise = null;
function key() {
  if (!keyPromise) {
    keyPromise = (async function () {
      const find = function () { return query("SELECT value FROM app_settings WHERE name = 'clock_cookie_key'"); };
      let r = await find();
      if (!r.length) {
        try { await query("INSERT INTO app_settings (name, value) VALUES ('clock_cookie_key', @v)", { v: crypto.randomBytes(32).toString('hex') }); } catch (e) { /* another copy got there first */ }
        r = await find();
      }
      return r[0].value;
    })().catch(function (e) { keyPromise = null; throw e; });
  }
  return keyPromise;
}

// A changed PIN or a person made inactive signs every one of their phones out.
async function sign(person, until) {
  return crypto.createHmac('sha256', await key()).update(person.id + '.' + until + '.' + person.pin_hash).digest('hex');
}

async function signIn(personId, pin) {
  const t = tries[personId] || { n: 0, until: 0 };
  if (t.until > Date.now()) return { error: 'Too many wrong tries. Wait 5 minutes, or ask your supervisor.', code: 429 };
  const p = (await query('SELECT id, name, role, pin_hash FROM people WHERE id = @id AND active = 1', { id: Number(personId) || 0 }))[0];
  if (!p || !/^\d{4}$/.test(String(pin)) || !pinMatches(pin, p.pin_hash)) {
    t.n += 1;
    if (t.n >= 5) { t.until = Date.now() + 5 * 60000; t.n = 0; }
    tries[personId] = t;
    return { error: "That PIN isn't right. Try again.", code: 401 };
  }
  delete tries[personId];
  const until = Date.now() + DAYS * 86400000;
  return { cookie: p.id + '.' + until + '.' + await sign(p, until), maxAge: DAYS * 86400 };
}

async function whoIs(cookieHeader) {
  const m = /(?:^|;\s*)clock=(\d+)\.(\d+)\.([0-9a-f]{64})/.exec(cookieHeader || '');
  if (!m || Number(m[2]) < Date.now()) return null;
  const p = (await query('SELECT id, name, role, team, work_type, pin_hash FROM people WHERE id = @id AND active = 1', { id: Number(m[1]) }))[0];
  if (!p) return null;
  const good = await sign(p, m[2]);
  if (!crypto.timingSafeEqual(Buffer.from(good), Buffer.from(m[3]))) return null;
  return { id: p.id, name: p.name, role: p.role, team: p.team, work_type: p.work_type };
}

module.exports = { hashPin, signIn, whoIs };

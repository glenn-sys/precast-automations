// Times are stored in UTC and shown in New Zealand time. A shift belongs to the NZ day it started on.
const PARTS = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

function parts(d) {
  const o = {};
  PARTS.formatToParts(d).forEach(function (p) { o[p.type] = p.value; });
  return o;
}
function day(d) { const p = parts(d); return p.year + '-' + p.month + '-' + p.day; }
function offset(d) { const p = parts(d); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(d.getTime() / 1000) * 1000; }

// The moment a NZ date and time ("2026-12-17", "07:30") happens. Right on daylight saving change days too.
function at(isoDay, hhmm) {
  const wall = Date.parse(isoDay + 'T' + (hhmm || '00:00') + ':00Z');
  let d = new Date(wall - offset(new Date(wall)));
  d = new Date(wall - offset(d));
  return d;
}
function addDays(isoDay, n) { return new Date(Date.parse(isoDay) + n * 86400000).toISOString().slice(0, 10); }
function isDay(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(Date.parse(s)); }
function monday(isoDay) { return addDays(isoDay, -((new Date(isoDay).getUTCDay() + 6) % 7)); }

module.exports = { day, at, addDays, isDay, monday };

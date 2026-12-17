// Small helpers both pages use.
const $ = function (id) { return document.getElementById(id); };
function esc(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
const NZ = { timeZone: 'Pacific/Auckland' };
function clockTime(d) { return new Date(d).toLocaleTimeString('en-NZ', Object.assign({ hour: 'numeric', minute: '2-digit', hour12: true }, NZ)).replace(/\s/g, '').toLowerCase(); }
function dayName(d, long) { return new Date(d).toLocaleDateString('en-NZ', Object.assign(long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' }, NZ)).replace(',', ''); }
function castDay(iso) { return new Date(iso + 'T00:00Z').toLocaleDateString('en-NZ', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).replace(',', ''); }
function isoPlus(iso, n) { return new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10); }
function hm(ms) { const m = Math.max(0, Math.floor(ms / 60000)); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm'; }

// The server's clock is the one that counts, so the screen counts from it, not from the phone's own time.
let skew = 0;
function setNow(serverNow) { skew = new Date(serverNow) - Date.now(); }
function nowMs() { return Date.now() + skew; }

let TYPE_NAMES = {};
function setTypes(list) { list.forEach(function (w) { TYPE_NAMES[w.id] = w.name; }); }
let TEAMS = [];
function teamName(id) { const t = TEAMS.filter(function (x) { return x.id === id; })[0]; return t ? t.name : ''; }
function taskTitle(t) { return t.ref || (t.job ? 'Job ' + t.job : t.note); }
function taskSub(t) { return [TYPE_NAMES[t.work_type] || t.work_type, t.ref ? 'Job ' + t.job : t.job ? 'Whole job' : '', t.ref && t.note ? t.note : ''].filter(Boolean).join(' · '); }

async function api(path, body) {
  let r;
  try {
    r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch (e) { throw Object.assign(new Error("No signal. That hasn't been saved. Try again when you have signal."), { offline: true }); }
  const d = await r.json().catch(function () { return { error: 'Something went wrong. Try again.' }; });
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong. Try again.'), { code: r.status });
  return d;
}

// The day as one bar, cut into tasks. Widths match the time spent.
function dayBar(shift) {
  const end = shift.ended ? +new Date(shift.ended) : nowMs();
  const total = Math.max(1, end - new Date(shift.started));
  return '<div class="bar" role="img" aria-label="' + esc(shift.tasks.map(function (t) { return taskTitle(t) + ' ' + hm((t.ended ? new Date(t.ended) : end) - new Date(t.started)); }).join(', ')) + '">' +
    shift.tasks.map(function (t) {
      const w = ((t.ended ? new Date(t.ended) : end) - new Date(t.started)) / total * 100;
      return '<i class="t-' + esc(t.work_type.replace('&', '')) + (t.ended ? '' : ' live') + '" style="width:' + Math.max(0.5, w) + '%">' + (w > 18 ? '<b>' + esc(taskTitle(t)) + '</b>' : '') + '</i>';
    }).join('') + '</div><div class="bar-ends"><span>' + clockTime(shift.started) + '</span><span>' + (shift.ended ? clockTime(shift.ended) : 'now') + '</span></div>';
}
// Hours that count: the time between clock in and out, less the break.
function workedMs(s) { return (s.ended ? +new Date(s.ended) : nowMs()) - new Date(s.started) - (s.break_minutes || 0) * 60000; }
function taskList(shift, edit) {
  return '<ul class="tasks">' + shift.tasks.map(function (t) {
    const end = t.ended ? +new Date(t.ended) : shift.status === 'needs_finish' ? null : nowMs();
    return '<li><i class="dot t-' + esc(t.work_type.replace('&', '')) + '"></i><div><strong>' + esc(taskTitle(t)) + '</strong><span>' + esc(taskSub(t)) + '</span>' + (t.variation ? '<span class="vary">Variation: ' + esc(t.variation) + '</span>' : '') + (edit ? edit(t) : '') + '</div>' +
      '<div class="r"><strong>' + (end === null ? '–' : hm(end - new Date(t.started) - (t.off || 0) * 60000)) + '</strong><span>' + clockTime(t.started) + ' to ' + (t.ended ? clockTime(t.ended) : end === null ? '?' : 'now') + '</span></div></li>';
  }).join('') + '</ul>' + (shift.break_minutes ? '<p class="mute small">' + shift.break_minutes + 'm taken off for smoko and lunch</p>' : '');
}

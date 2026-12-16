// Rework page: every rework entry, with totals by reason, by job and by staff member (Glenn, 16 Dec), to find the common problems.
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function esc(s) {
  return String(s === null || s === undefined ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function hrs(n) { return String(Math.round(n * 100) / 100); }
function day(iso) { const d = new Date(iso); return DAYS[d.getUTCDay()] + ' ' + d.getUTCDate() + '/' + (d.getUTCMonth() + 1) + '/' + String(d.getUTCFullYear()).slice(2); }
function entries(n) { return n + (n === 1 ? ' entry' : ' entries'); }

function ranking(list, total) {
  const top = list.length ? Math.max(list[0].hours, 0.01) : 1;
  return list.map(function (x) {
    return '<tr><td>' + esc(x.name) + (x.heading ? '<small>' + esc(x.heading) + '</small>' : '') + '</td>' +
      '<td class="br"><i style="width:' + (x.hours / top * 100).toFixed(0) + '%"></i></td>' +
      '<td class="n"><b>' + hrs(x.hours) + '</b></td><td class="n">' + (total ? Math.round(x.hours / total * 100) : 0) + '%</td><td class="n">' + x.count + '</td></tr>';
  }).join('');
}

function staffTable(list) {
  const top = list.length ? Math.max(list[0].hours, 0.01) : 1;
  return '<table><thead><tr><th>Name</th><th></th><th class="n">Hours</th><th class="n">Detail sheet wrong</th><th class="n">Entries</th></tr></thead><tbody>' + list.map(function (x) {
    return '<tr><td>' + esc(x.name) + '</td><td class="br"><i style="width:' + (x.hours / top * 100).toFixed(0) + '%"></i></td><td class="n"><b>' + hrs(x.hours) + '</b></td>' +
      '<td class="n">' + (x.sheet ? hrs(x.sheet) : '–') + '</td><td class="n">' + x.count + '</td></tr>';
  }).join('') + '</tbody></table>';
}

function renderRework(r) {
  let range = '';
  [[4, 'Last 4 weeks'], [13, 'Last 3 months'], [26, 'Last 6 months'], [0, 'All']].forEach(function (o) {
    range += '<a class="sw' + (r.weeks === o[0] ? ' on' : '') + '"' + (r.weeks === o[0] ? ' aria-current="true"' : '') + ' href="/rework?weeks=' + o[0] + '">' + o[1] + '</a>';
  });
  let body = '<div class="tbar"><h1>Rework</h1><div class="rng">' + range + '</div></div>';
  if (!r.rows.length) {
    body += '<div class="card2"><p>No rework in this period.</p></div>';
  } else {
    const head = function (name) { return '<thead><tr><th>' + name + '</th><th></th><th class="n">Hours</th><th class="n">Share</th><th class="n">Entries</th></tr></thead>'; };
    body += '<p class="tot"><b>' + hrs(r.total) + ' hrs</b> across ' + entries(r.rows.length) + '</p>' +
      '<div class="two"><section class="card2"><h2>By reason</h2><table>' + head('Reason') + '<tbody>' + ranking(r.byReason, r.total) + '</tbody></table></section>' +
      '<section class="card2"><h2>By job</h2><table>' + head('Job') + '<tbody>' + ranking(r.byJob, r.total) + '</tbody></table></section>' +
      '<section class="card2"><h2>By staff member</h2>' + staffTable(r.byStaff) +
      '<p class="note">When two people are named, the full hours count for both, the same as the workbook, so these add up to more than the total. "Detail sheet wrong" is the part of their hours that came from a wrong detail sheet.</p></section></div>';
    let list = '';
    r.rows.forEach(function (x) {
      const href = '/board?week=' + x.week + '&day=' + x.day + (x.entry_id ? '&hl=' + x.entry_id : '');
      list += '<tr><td class="nw"><a href="' + href + '">' + esc(day(x.date)) + '</a></td><td>' + esc(x.ref || '–') + '</td><td>' + esc(x.job) + '</td><td>' + esc(x.reason) + '</td>' +
        '<td>' + esc(x.who || '–') + '</td><td class="n"><b>' + hrs(x.hours) + '</b></td><td class="src">' + (x.source === 'workbook' ? 'Workbook' : 'Board') + '</td></tr>';
    });
    body += '<section class="card2"><h2>Every entry</h2><div class="scroll"><table class="list"><thead><tr><th>Day</th><th>Panel</th><th>Job</th><th>Reason</th><th>Who</th><th class="n">Hours</th><th>From</th></tr></thead><tbody>' + list + '</tbody></table></div></section>';
  }
  body += '<p class="foot">Rework isn\'t part of any panel\'s budget. Add it on the <a href="/board">Board</a>: click a panel, then Add rework.' +
    (r.logRead ? ' "Workbook" lines come from the Rework Log tab, last read ' + esc(r.logRead) + '.' : '') +
    (r.unlogged.count ? ' Not counted here: ' + hrs(r.unlogged.hours) + ' hrs of older red bars on the Board that couldn\'t be matched to a line in the Rework Log.' : '') + '</p>';
  const css = '<style>.tbar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}.tbar h1{margin:0;font-size:24px}.rng{display:flex;gap:6px;flex-wrap:wrap}' +
    '.sw{display:inline-flex;align-items:center;border:1px solid #C6C7C9;background:#fff;color:#1F2328;border-radius:999px;padding:7px 14px;font-size:12px;font-weight:500;text-decoration:none;min-height:36px;box-sizing:border-box}.sw.on{background:#253C5A;border-color:#253C5A;color:#fff}' +
    '.tot{font-size:15px;margin:10px 0 16px}.tot b{font-size:24px;font-weight:600;margin-right:4px}' +
    '.two{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start;margin-bottom:16px}.two .card2{flex:1 1 480px;min-width:0}.note{font-size:12px;color:#4B5563;margin:10px 0 0}' +
    '.card2{background:#fff;border:1px solid #E3E4E6;border-radius:12px;padding:18px 20px}.card2 h2{margin:0 0 10px;font-size:17px;font-weight:600}' +
    'table{width:100%;border-collapse:collapse;font-size:13px}th{text-align:left;font-size:12px;font-weight:500;color:#4B5563;padding:4px 8px 6px 0}td{padding:8px 8px 8px 0;border-top:1px solid #EEF0F2;vertical-align:top}' +
    '.n{text-align:right;white-space:nowrap}td small{display:block;font-size:11px;color:#4B5563}.br{width:26%;vertical-align:middle}.br i{display:block;height:10px;min-width:2px;background:#B91C1C;border-radius:2px}' +
    '.scroll{overflow-x:auto}.list{min-width:760px}.list th,.list td{padding-right:14px}.nw{white-space:nowrap}.src{color:#4B5563}.foot{font-size:12px;color:#4B5563;margin:14px 0 0;max-width:90ch}b{font-weight:600}</style>';
  return { body: body, css: css };
}

module.exports = { renderRework: renderRework };

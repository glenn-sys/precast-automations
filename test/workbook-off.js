// Once Emerson plans in the app, the Reo workbook is switched off (REO_REFRESH=off): nothing can bring its lines back by accident.
// Run from the repo folder:  node test/workbook-off.js
process.env.REO_REFRESH = 'off'; process.env.REO_SHAREPOINT_URL = 'https://example.com/x'; process.env.BOARD_SOURCE = 'sharepoint'; process.env.BOARD_SHAREPOINT_URL = 'https://example.com/y';
const standIn = require('./stand-in-db');
const app = require('../app/server.js');
let bad = 0;
const ok = function (n, c, got) { console.log((c ? '  ok    ' : '  FAIL  ') + n + (c ? '' : ' ' + JSON.stringify(got))); if (!c) bad++; };
app.server.listen(0, async function () {
  const base = 'http://127.0.0.1:' + app.server.address().port;
  standIn.reset([]);
  const h = await (await fetch(base + '/load')).text();
  ok('no update button or upload for the Reo workbook', !/id="reoSp"|id="reoGo"|id="reoFile"/.test(h) && /Switched off/.test(h));
  ok('the Production Board button is still there', /id="spGo"/.test(h) && /id="pbGo"/.test(h));
  const r = await (await fetch(base + '/api/reo/import', { method: 'POST', body: 'x' })).json();
  ok('an import is refused', !r.ok && /switched off/.test(r.error), r);
  console.log('\n' + (3 - bad) + ' passed, ' + bad + ' failed');
  process.exit(bad ? 1 : 0);
});

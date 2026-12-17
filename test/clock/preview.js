// Runs the clock on made-up panels with the stand-in database: node test/clock/preview.js, then open http://localhost:8099
// POST /__time { day, time } moves the clock, for screenshots.
const { seed } = require('./stand-in-sql');
const clock = require('../../clock/clock');
const nz = require('../../clock/nz-time');
const server = require('../../clock/server');
let shift = 0;
clock.clockNow.now = function () { return new Date(Date.now() + shift); };
const today = nz.day(new Date());
const P = [['9001', 'PA20', 2, 17, 6], ['9001', 'PA21', 2, 12.5, 6], ['9001', 'PA22', 3, 9, 4], ['9002', 'WP4', 1, 6.5, 3], ['9002', 'WP5', 4, 6.5, 3], ['9003', 'ST1', 5, 22, 8], ['9003', 'ST2', 5, 22, 8], ['9002', 'WP6', 6, 7, 3]];
seed(P.map(function (p) { return { job: p[0], ref: p[1], cast: nz.addDays(today, p[2]), fix: p[3], chip: p[4], pro: 3, fin: 2, yard: 1 }; }),
  [{ day: today, team: 1, ref: 'PA20', hrs: 17 }, { day: today, team: 2, ref: 'WP4', hrs: 6.5 }, { day: today, team: 3, ref: 'PA22', hrs: 9 }, { day: today, team: 9, ref: 'PA20', hrs: 2 },
    { day: nz.addDays(today, 1), team: 1, ref: 'WP5', hrs: 6.5, extra: 1.5, status: 'pending' }, { day: nz.addDays(today, 1), team: 2, ref: 'ST1', hrs: 12 }, { day: nz.addDays(today, 2), team: 3, ref: 'ST1', hrs: 10 }]);
const listeners = server.listeners('request').slice();
server.removeAllListeners('request');
server.on('request', function (req, res) {
  if (req.url !== '/__time') return listeners[0](req, res);
  let b = ''; req.on('data', function (c) { b += c; }); req.on('end', function () { const d = JSON.parse(b); shift = nz.at(nz.addDays(today, d.day || 0), d.time) - Date.now(); res.end('ok'); });
});
server.listen(8099, function () { console.log('http://localhost:8099'); });

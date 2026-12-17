# Clock (the BioTime replacement): handover

Last updated: 17 Dec 2026. Branch `clock-build`. **On Azure as a test app only, not live: https://precast-clock-test.azurewebsites.net/** (supervisors: `/crew`). It won't ship until it's completely ready (Glenn, 17 Dec).

## Paul's list (17 Dec)
Photo, GPS, works on a phone, clock in and out, job numbers to log hours against, individual tracking, job scope and budget with variation work itemised apart from normal hours, Labour Tracker, supervisors assign jobs and tasks to their team in line with budget. **Clocked hours must land accurately on the actual task.** Payroll is iPayroll. GPS only at clock in and clock out. This replaces every earlier BioTime plan.

## Build order
1. **Clock in and out, against a task: built and tested here, 17 Dec.**
   - **Linked to the Reo board's forecast, 17 Dec** (`clock/reo-forecast.js`, "Reo forecast" tab for supervisors). See below.
2. **Normal or variation hours, breaks, and fixing a wrong task: built 17 Dec.**
3. **Job scope and budgets, entered by hand: built 17 Dec.**
4. Supervisors assign jobs and tasks, with the budget showing.
5. Labour Tracker. 6. iPayroll (`payroll_id` is ready on each person).

## How it fits the whole system
- Same database as the Reo Planner. Its own app in `clock/`, so working on it can't break the live Reo Planner.
- `people` is meant to be the one staff list for every part of the system.
- Tasks are picked from the Production Board's panels (`production_items`). Steel fixers and cut & bend see what the Reo Planner has for that day first.
- **Teams (Glenn, 17 Dec):** Yard, Reo (steel fixing and cut & bend), Production, Pouring, Chippy. Finishing is kept as a sixth because the Production Board has hours for it; to confirm. Staff see their own team's work first, with "Helping another team?" for the rest. Supervisors start on their own team.
- Work types are the Production Board's own hour columns (C&B, FIX, CHIP, PRO, FIN, YARD), plus Pouring (no hours column on the board, so no budget to compare with yet) and Other, so actual hours can sit beside each panel's budget.
- It only reads the Production Board copy and the Reo Planner's tables. It never writes to them or to a workbook.

## Rules in the code
- A shift is cut into back-to-back pieces, one per task (`time_entries`), so task hours always add up to clocked hours.
- Times come from the server, kept to the whole minute, stored in UTC, shown in NZ time. A shift belongs to the day it started.
- Each piece keeps its own copy of job, panel and cast date, because a Production Board row can turn into a different panel when the board changes.
- Photo is required. No location still lets them clock in, and shows as "No location".
- Still clocked in after 16 hours = forgot. It's set aside, isn't counted, and doesn't stop them starting the next day. A supervisor sets the finish time with a reason.
- Nobody can be clocked in twice: the database refuses it.
- Name and 4-digit PIN. PINs are stored scrambled. 5 wrong tries locks that name for 5 minutes.
- Every change goes to `audit_log`.

## Reo forecast
- One line per panel planned that week: hours planned on the Reo board, hours clocked, what's left or over, who's on it now, last day worked.
- Read only. Nothing is written to the Reo Planner, and its Board looks the same as before.
- Compares totals: the plan stores 17 hours, the Board draws 8.5 each for two people, the clock adds up everyone's hours. 17 is the one to compare.
- Follows the Reo Planner's own rules: one plan across weeks and teams, 28 days before to 14 days after the cast day, the next cast on or after the planned day, cut & bend apart from steel fixing. Rework bars and declined extra hours aren't forecast; pending extra hours are, and say so.
- Flags: over forecast, cast day passed with nothing clocked, and reo hours on a panel nobody planned.
- Clocked rework counts in a panel's hours, because the clock can't tell rework apart yet.
- **To decide with Paul: the Board's Actual.** On 14 Dec he said Actual = BioTime labour hours. On 15 Dec he said it's when the job really finished, off the floor whiteboard, not BioTime. Don't feed clocked hours into Actual until he picks.

## Breaks and variations (Glenn, 17 Dec)
- **Smoko and lunch: half an hour off in all.** Taken when the shift ends, once a day, shared over the tasks by how long each took. Our assumption: only from a shift of 4 hours or more, and not if they clocked out for lunch themselves. `BREAK_MINUTES` and `BREAK_AFTER_HOURS` in `clock.js`.
- **PARKED, needs a rework (Glenn, 18 Dec): a variation is extra work the client asked for that isn't in the job's scope, so it has no budget hours.** It isn't a tag on a task. Plan he said was "closer": its own item under a job, saying what the client asked for, that anyone can add and anyone can clock on to. The tick box on the staff screen is gone. What's below is how the code still stands until then.
- Staff clock on to a variation themselves (Glenn, 18 Dec; this replaces "the supervisor decides" from 17 Dec). They tick "This is a variation", say what it is, and pick the job or panel. No approval step. A supervisor or manager can still mark one, or put it back to normal hours. It's itemised on its own line in Hours by job, and doesn't count against the Reo forecast.
- A supervisor can move a task's hours to the right panel or job. The times don't change. Both are in `audit_log`.
- **Parked for later (Glenn):** clocked hours filling in Actual on the Reo board; public holidays, annual leave and other leave.
- Glenn wants suggestions kept to pieces that make a real difference to the build, not small features.

## Job budgets
- A job has a name, what's in scope, and budget hours for each type of work (`job_scopes`, `job_budget_hours`, `clock/jobs.js`). Until someone sets them, it shows the Production Board's hours added up, which only go back to 4 Aug 2026.
- Only a **manager** sets them (a new role, for Paul). Supervisors can look. Workers can't.
- Adding a job that isn't on the Production Board makes it one staff can clock on to.
- Normal hours come off the budget. Variations are listed under the job and stay out of it.
- The page adds up every shift each time it opens. Fine for now; keep a running total once there's a year or so of shifts.
- **On record for later (Glenn, 17 Dec): Paul uploads any job scope document, and it fills in the job page and the budget by itself.** Not now: Glenn doesn't want any AI in the app yet. It should fill in these same fields, and Paul should approve before staff can clock on.

## Photo and location
- Supervisors and managers see the photo and a map of where the person was, side by side, for clock in and clock out (Glenn, 18 Dec: that's the point of having GPS with the photo). Team tab, tap a person.
- The map is OpenStreetMap's free embed, loaded only when someone opens a person, so that one spot (no name) goes to OpenStreetMap.

## Payroll (built 18 Dec)
- **The focus (Glenn, 18 Dec): one line from start to finish.** Clock in, GPS, photo, pick the job, hours for the week, export to iPayroll. Do this well before adding more.
- Payroll tab, managers only (`clock/payroll.js`). Week is Monday to Sunday by the day a shift starts.
- **iPayroll file:** their "Spreadsheet" format from https://dev.ipayroll.co.nz/uploading: `id,name,T1,costCentre`. Uploaded by hand into an open payroll. It only holds ID, hours and cost centre, never clock times.
- **Itemised timesheet:** every login, with times, job, break and hours, and a total for each person. Opens in Excel.
- The iPayroll file won't download while anyone that week is still clocked in, needs a finish time, or has no iPayroll ID. Otherwise someone would be paid short.
- Hours are rounded to two decimals along the running total, so every line adds up to the week exactly.
- **To confirm with Paul:** (1) the code for ordinary hours (we use `T1`, the example in iPayroll's guide; setting `IPAYROLL_ORDINARY`); (2) overtime: everything goes in as ordinary time for now; (3) are job numbers set up in iPayroll as cost centres? If not, iPayroll rejects the file, and "Split hours by job number" has to be unticked; (4) is their pay week Monday to Sunday?
- Not tested against a real iPayroll account.

## Testing
- `npm install` isn't needed: `node test/clock/clock-test.js` (82 checks), `node test/clock/reo-forecast-test.js` (21 checks), `node test/clock/jobs-test.js` (18 checks), `node test/clock/payroll-test.js` (21 checks) and `node test/clock/preview.js` (try it at localhost:8099). Needs Node 22.5 or newer.
- Test staff are added only to a database whose name ends in `-test`: 24 people, 4 a team. Names come from the Reo Planner's staff list in that database, dealt out across the teams, topped up with made-up "Demo" names if it's short. **Never write real names in this repo.** PIN 1111, 2222 for the one supervisor in each team, 3333 for Manager Demo (stands in for Paul).
- The stand-in isn't Azure SQL. The app itself was checked on `reo-demo-test` on 17 Dec (`scripts/clock-test-app/check.js`, 13 checks). **Still to check: a real iPhone and Android camera.**

## The test app on Azure
- Web app `precast-clock-test`, resource group `precast-demo`, on the same hosting plan as the Reo Planner (B1, they share it). `DB_NAME=reo-demo-test`. No passwords: it uses its own Azure identity.
- The database only lets it write to its own four tables, plus add to `audit_log` and `app_settings`. It can read the rest. So it can't change the Reo Planner's data.
- The app can't make tables itself. After a change to `clock/schema.js`, run `database.js setup` first.
- **To update it** (Azure Cloud Shell, Bash, in Glenn's Chrome; pushes don't deploy it):
  1. `git clone --depth 1 -b clock-build https://github.com/glenn-sys/precast-automations pa && cd pa/clock && npm install --omit=dev`
  2. `zip -qr ~/clock.zip . && az webapp deploy -g precast-demo -n precast-clock-test --src-path ~/clock.zip --type zip`
  3. `cd ~ && node pa/scripts/clock-test-app/check.js; node pa/scripts/clock-test-app/database.js tidy`
- Test data (`database.js fill`, 17 Dec): 16 staff names read from the live Reo board, topped up to 24 with "Demo" names, and 24 made-up plan lines (`source = 'clock-test'`). The test copy of the Production Board is from 15 Dec and doesn't refresh.

## Not decided or not built
- Clocking with no signal: refused with a message, nothing saved.
- A page to add staff and set PINs.
- Photos sit in the database for now (about 30 KB each). Move to file storage before real use: the live database is 2 GB.

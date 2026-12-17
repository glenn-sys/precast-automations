# Clock (the BioTime replacement): handover

Last updated: 17 Dec 2026. Branch `clock-build`. **Not on Azure yet, not live.** It won't ship until it's completely ready (Glenn, 17 Dec).

## Paul's list (17 Dec)
Photo, GPS, works on a phone, clock in and out, job numbers to log hours against, individual tracking, job scope and budget with variation work itemised apart from normal hours, Labour Tracker, supervisors assign jobs and tasks to their team in line with budget. **Clocked hours must land accurately on the actual task.** Payroll is iPayroll. GPS only at clock in and clock out. This replaces every earlier BioTime plan.

## Build order
1. **Clock in and out, against a task: built and tested here, 17 Dec.**
2. Job hours: normal or variation (`hours_kind` is already in the table; nothing sets it yet), and a supervisor changing a wrong task afterwards.
3. Job scope and budgets.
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

## Testing
- `npm install` isn't needed: `node test/clock/clock-test.js` (64 checks) and `node test/clock/preview.js` (try it at localhost:8099). Needs Node 22.5 or newer.
- Test staff are added only to a database whose name ends in `-test`: 24 people, 4 a team. Names come from the Reo Planner's staff list in that database, dealt out across the teams, topped up with made-up "Demo" names if it's short. **Never write real names in this repo.** PIN 1111, or 2222 for the one supervisor in each team.
- The stand-in isn't Azure SQL. **The first run on `reo-demo-test` is still to be checked**, and so is a real iPhone and Android camera.

## Not decided or not built
- Breaks: smoko and lunch aren't taken off, so they count against whatever task is running. Ask Paul.
- Clocking with no signal: refused with a message, nothing saved.
- A page to add staff and set PINs.
- Photos sit in the database for now (about 30 KB each). Move to file storage before real use: the live database is 2 GB.

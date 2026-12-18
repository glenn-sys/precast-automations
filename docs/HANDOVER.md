# Handover

Last updated: 17 Dec 2026, 1:15pm. **Wrapped up for now (Glenn).** Nothing is half-built and nothing is waiting to go live.

**For a new chat:** read this, `CLAUDE.md` and `DEMO-RULES.md`, then wait for Glenn's instruction. Don't start any task on your own. The step-by-step plan is `claude/reo-planner-build-plan.md` in the claude.ai Project "Precast" (not in this repo). Paul's brief is `claude/demo-build-handover.md` in the same place.

## Where things stand
- **Live: https://precast-reo-demo-gsa9ewerhsb5caen.newzealandnorth-01.azurewebsites.net/** on the live database `reo-demo`. `main` and the branch `reo-planner-build` hold the same code.
- Plan steps 1, 2, 3 and 5 are done and live: locked budget, click to plan, change on the Board, long cages.
- **Extra hours with Paul's approval are live** (17 Dec, 9:38am, commit 2c6c671). Checked on the live app as "Glenn test" (plan over, raise, add to a planned panel, remove); test entries removed. Approve and Decline weren't pressed on live, because they log as Paul.
- The Board is stripped back to planning only (Glenn, 16 Dec).
- **Emerson is training on the app** (Glenn, 17 Dec), still using the workbook until he switches. See "Switching Emerson over" below.
- An email to Paul with both guides was drafted 17 Dec; Glenn sends it himself.
- Not answered yet: are Johnathon and Jonathan the same person? They count as two on the Rework page.

## What the Board does (`/board`, the front page)
**Its one job: which team ties which panel, and when. Add nothing else unless Glenn asks.**
- **Plan:** click a time under a team, type a job number or panel, press Enter. Hours and KG come from the Production Board.
- **Extra hours** (Glenn, 17 Dec): typing more than what's left asks why. They save as their own striped piece, "Not in budget, awaiting Paul". On a panel that's already planned: "+ Add more hours" in the list.
- **Share a cage:** lower the Hours field; the next team is offered what's left. KG splits with the hours.
- **Change:** click a bar to move it (day, team, start), set Hours, Est, Actual or Rework, or remove it.
- **Long cages** run on from 6:00am the next day, Saturday to Monday. One entry, one budget; only the drawing is split.
- **Already planned** panels are greyed out; "Show me" jumps to them.
- **Budget and Rework columns always show for every team**, like the workbook (Glenn, 16 Dec). Click a time in the Rework column, pick the panel, and the rework box opens. Est and Actual only show for a team that has some that day. No flags or warning colours on the Board, except extra hours.
- **Teams fold** (Paul, 16 Dec): the arrow on a team folds it to a thin strip, click the strip to open it. "Hide empty teams" folds every team with nothing on that day (not on a day with nothing planned at all). Remembered on that device only. A folded team still shows its hours, and still prints.
- Other pages are under **More**: Week, Budget, Rework, Trends, Status, Load data. The old Plan form is at `/plan`; a team's name still opens it to set staff.

## Rules in the code
- **One panel, one budget, counted across weeks:** from 28 days before the cast date to 14 days after. Planning outside those dates is refused, because it wouldn't be counted.
- Fixing (Teams 1 to 8) and Cut & Bend (team 9) have separate budgets. Moving between them is refused.
- An entry only stores the panel number (Ref), and jobs do reuse Refs. An entry is taken to be for the next cast on or after its day; another job's panel isn't counted. Not covered: two jobs casting the same Ref within a week or two, where the budgets get added together (none found on 16 Dec).
- A workbook line that's over budget can go down. Going up is extra hours.
- A panel with 0 hours on the Production Board can go in once, with a budget of 0. Any hours typed for it are extra.
- **Extra hours are kept apart from the budget** on the same entry: `extra_hours`, `extra_reason`, `extra_status` (pending, approved, declined), who and when. So `budget_hours` never goes over the Production Board.
  - Paul approves or declines on `/approve` with his 4-digit PIN (`APPROVER_PIN` in Azure; that device stays signed in 90 days). The menu shows "Approvals (2)" when something is waiting. There's no email alert.
  - Lowering or moving approved hours keeps the approval. Raising them, or a new reason on declined ones, goes back to Paul.
  - Declined hours stay on the Board in solid red until Emerson takes them off.
  - If budget frees up on that panel, its extra hours move into the budget by themselves (`settleExtras`).
  - Overspends typed in the workbook aren't sent to Paul, only extra hours planned in the app. The panel has to be on the Production Board.
- **Rework never touches the budget.** A rework entry has rework hours and no budget (`isRework`), so it's left out of Planned, what's left on a panel, and the budget checks. Same as the workbook: Budget hours = the Budget columns, Actual hours = labour hours, Diff = Budget - Actual. Rework isn't added or taken off; its time is already inside labour, so it shows up as going over.
- The workbook holds rework in two places typed separately (the red bars and the Rework table that feeds the Rework Log), and they disagree: 47 hrs against 91 hrs, 12 Oct to 14 Nov.
- **Bars show each person's hours, like the workbook** (Paul, 16 Dec): a 17 hr panel on a team of 2 reads "8.5 hrs", with "17 total" under it. **Always divided by 2, whoever is on the team** (Glenn, 16 Dec), the same as the workbook. `SPLIT` in `board-view.js`. (On 15 Dec Paul had talked about using the real head count; this replaces it.)
- Rework isn't split: it's total hours, not budgeted per person (Glenn, 16 Dec). `whole` in `LANES`.
- Carry-over doesn't know about public holidays.
- **Weeks can be planned up to the week of 27 Dec 2027** (Glenn, 18 Dec 2026): `LAST_WEEK` in `server.js`. Move it on when the year runs out. The app still opens on the latest week with entries.
- Changes save one at a time, so a double click can't add a panel twice. Every change goes to `audit_log`.

## Files (`app/`)
- `server.js` pages, API and named functions (`addEntry`, `updateEntry`, `moveTo`, `shareHours`, `searchBoard`, `placedFor`).
- `board-view.js` the Board: drawing (`layLane`, `carriedInto`), the planning box and the edit box (browser code inside strings: mind the quoting).
- `plan.js` the old Plan form. `trends-view.js` Trends. `board-reader.js` reads the workbooks. `rework-issues.js` the rework reasons. `rework-view.js` the Rework page. `sharepoint.js` reads the live Production Board. `schema.js` creates missing tables on start.

## Testing and going live
- `npm install` in `app/`, then from the repo folder:
  - `node test/step1-budget-lock.js` (42 checks)
  - `node test/move-and-carry.js` (22 checks)
  - `node test/extra-hours.js` (38 checks)
  - `node test/rework.js` (28 checks)
  - `node test/rework-log.js` (18 checks)
  - `node test/follow-workbook.js` (15 checks)
  - `node test/workbook-off.js` (3 checks)
  - `node test/weeks-ahead.js` (6 checks)
- `test/stand-in-db.js` fakes the database in memory, so nothing touches Azure. An unknown query throws: add it there when the code gains a new one.
- Build on `reo-planner-build`. **Ask Glenn before every push to `main`:** a push that changes `app/` updates the live app (about 1.5 minutes, then 1 to 2 more to restart).
- Then check it in Glenn's Chrome (Claude's workspace can't reach the app). Use next week, the name "Glenn test", and remove the test entries after.
- To look at how the workbook does something, open the TEST copy in Viewing mode, not the live one.

## Next
1. **Rework: done, live since 16 Dec, about 3pm (Glenn OK'd it).** The Rework Log was copied in up to 17 Dec; the workbook import is now switched off.
   - How it works: click a panel, **Add rework**: hours, start, team, day, Reason (required), Who. It saves as its own red bar, like the workbook. Click a red bar to change or remove it. A Rework total always shows under Planned.
   - Reasons are in `app/rework-issues.js`, copied from the live workbook's Lists tab (89 reasons, 8 headings; headings can't be picked).
   - **Rework page** (`/rework`, under More): total, by reason, by job, every entry; last 4 weeks, 3 months, 6 months or all. By staff member too (Glenn asked, 16 Dec): full hours for each person named, as the workbook does, with the part from a wrong detail sheet shown apart. Names are counted as typed, so Johnathon and Jonathan are two people. Trends' rework chart uses the same list.
   - **Rework Log import:** the same import button also reads the workbook's Rework Log tab into `rework_log` (a copy, replaced each time; never wiped if the tab is missing) and gives matching red bars their reason. Check after the first import: 91 hrs, 21 lines, 12 Oct to 9 Nov.
   - Nothing is counted twice: the log counts, not the workbook's red bars. If a panel's rework for a day is added in the app, that's used instead of the log's line. Red bars that never made the log are shown as "not counted".
   - First live import, 16 Dec 3:04pm: 91 hrs, 21 lines, matches the log. GE38 (9 Nov) got its panel number. The other 19 old red bars (43 hrs: 15 in the week of 12 Oct, 4 in the week of 2 Nov) have **no panel number in the workbook**: only hours were typed (checked 16 Dec with the import's `reworkUnnamed` report). They show as "Rework" on the Board. Nothing to fix in the app. The live workbook also has a new 1 hr rework on Mon 14 Dec, Team 4 (no panel, not in the log); it came in with the first workbook update.
   - **Live since 16 Dec, about 3:25pm:** bars showing each person's hours and rework drawn at full length, that report, a clearer note on the Rework page, and two fixes to the rework box (Enter on a panel no longer tries to save; Save stays on screen).
2. **Staff on the Board** (plan step 4), with "Same as yesterday". Then the old form can go. Until then it still lets someone add hours with no panel number.
3. **Panel list with "tied on"** (step 6). Fix the Budget and Week views with it: they check one week at a time, so a cage split over two weeks wrongly reads "Under".
4. **Week summary**, budget vs labour (step 7).
5. **Speed test:** five panels on the Board against five in a test copy of the workbook. Needs a person.

## Switching Emerson over
1. Done 17 Dec: extra hours live, `APPROVER_PIN` is set. Glenn's own Chrome is signed in as Paul on `/approve`.
2. Done 17 Dec, about 9:57am: last read of the workbook (nothing new), then `REO_REFRESH=off` set in Azure (Glenn OK'd). The Production Board link is still on.
3. Done 17 Dec: the flow "Reo Budget Check – Live" (4pm email) is turned off in Power Automate. Turn it back on there if needed.
4. Done 17 Dec, about 10:13am: the 56 entries on Sat 12 and Mon 14 to Thu 17 Dec were removed from the app (Glenn OK'd), for Emerson to put in as training. The staff stayed. Logged in `audit_log` as "Glenn (training reset)". The workbook wasn't touched.
5. Live 17 Dec, 10:12am (commit 274f3c9): with `REO_REFRESH=off`, "Load data" has no Reo workbook button or upload, and an import is refused (`test/workbook-off.js`).
   - **They're still using the workbook** while Emerson trains (Glenn, 17 Dec), so the app and the workbook will differ until he switches.
   - The app opens on the latest week with entries. Glenn doesn't want that changed (17 Dec): people can pick the week.
   - The 4pm email stays off: redundant now they're moving to the app (Glenn, 17 Dec).
6. Done: two guides, one for Emerson and one for Paul (see Links).

## Watch out for
- **The Reo workbook is switched off since 17 Dec** (`REO_REFRESH=off`). How it worked while it was on (16 to 17 Dec): Every 10 minutes, when the file has changed, and from "Update from SharePoint now" on `/load`. Read only.
  - Lines are matched by their cell. New, changed and removed lines follow the sheet; so do staff and the Rework Log.
  - Anything planned or changed in the app is never touched. If the same panel is in both, `/load` lists it under "On the Board twice" and a person removes one.
  - A blank week, or one that suddenly has less than half its lines, is left alone. Old lines are kept in `audit_log` (`reo_import`).
  - `POST /api/reo/sharepoint?preview=1` lists what would change without changing it.
- The team KG total also counts KG lines from the workbook that have no hours, the same as the workbook's own total.

## SharePoint link (approved 15 Dec)
- Read only. File: Production Board_2023.xlsx in the PrecastHQLimited site (address in app setting `BOARD_SHAREPOINT_URL`).
- **Done:** Sites.Read.All (application) added to app registration `precast-reo-demo` (client ID 4052a8f0-f337-4b5c-9210-b59428a6daeb); **Paul approved it 15 Dec** (shows "Granted for Precast HQ Limited").
- **Live since 15 Dec:** secret `reo-planner-sharepoint` (expires 14/12/2028) in `GRAPH_CLIENT_SECRET`, `BOARD_SOURCE=sharepoint`. `BOARD_SHAREPOINT_URL` must be the `/sites/PrecastHQLimited/_layouts/15/Doc.aspx?...` form (the `/:x:/r/` share link fails).
- **App now on the live database `reo-demo`** (15 Dec, `DB_NAME=reo-demo`). Production Board loaded (1,307 panels). Reo workbook first imported 15 Dec; followed automatically since 16 Dec.
- It refreshes on start and every 10 minutes, only when the file changed. Read only: never writes to the workbook.

## Daily budget-check email (Power Automate)
- Flow "Reo Budget Check – Live", Mon-Sat 4:00pm. Reads both live workbooks (read only), emails Glenn, Paul and Emerson.
- **Turned off 17 Dec**, because Emerson plans in the app now.

## Still open
- Staff sign-in. Staff colours by employer from the workbook aren't shown.
- Production Board job budget table (row 171 down) not mapped.
- "Precast owns it": move the code to a Precast-owned GitHub account (planned, not done).

## Links
- Emerson's guide (Claude Doc, made-up panels): https://claude.ai/artifact/Dqx5u3QL2hVmWfj8K5jF3q
- Paul's guide (approvals, budget, rework, trends): https://claude.ai/artifact/2G9AUpNsBBC3PDvbRoQQjN
- Presentation (Miro, 14 Dec): https://miro.com/app/board/uXjVEEdUhvE=/
- Current and future state (Claude Doc): https://claude.ai/artifact/GEcq1xSjQtghQoChamkBbQ
- Pilot build guide (Claude Doc): https://claude.ai/artifact/Urhnh1G9217JENcnGLtMri
- The copies in `docs/` were taken on 11 Dec 2026. If they differ, the Claude Docs are newer.

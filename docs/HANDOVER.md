# Handover

Last updated: 15 Dec 2026, 10:00am.

**For a new chat:** read this and `CLAUDE.md`, then `DEMO-RULES.md`, then wait for Glenn's instruction. Don't start any task on your own. The detailed handover is `claude/demo-build-handover.md` in the claude.ai Project "Precast" (not in this repo).

## Where things stand (14 Dec, evening)
- **Paul saw the demo on 14 Dec and said go.** The Reo Planner is now **the real thing: the first shipped piece of the system** (Glenn, 14 Dec). Paul wants Emerson using it **before the end of this week**.
- Paul's asks from the meeting: a visual board like the workbook day tab (built: Board view); budget straight from the Production Board, read only and live (built, waiting on admin approval); stay focused on the Reo Planner until that's working.
- **Still no sign-in** (Glenn, 14 Dec: not critical, the data isn't commercially sensitive; it waits until after the admin approval). A "Your name" box in the header logs changes under a name instead.
- Approach and pilot docs: `current-and-future-state.md`, `pilot-build-guide.md`.

## The app (Reo Planner)
- Live address: https://precast-reo-demo-gsa9ewerhsb5caen.newzealandnorth-01.azurewebsites.net/
- Code: `app/`. Deploys on push to main (`.github/workflows/deploy-reo-demo.yml`), about a minute and a half.
  - `server.js` pages, API and named functions; `plan.js` Plan screen; `board-view.js` Board view;
    `board-reader.js` reads the workbooks (only the tabs needed, low memory); `sharepoint.js` reads the live Production Board; `schema.js` creates missing tables on start.
- Database: still `reo-demo-test` (header says "Test database"). **Switch to the live database `reo-demo` by setting the app setting `DB_NAME=reo-demo`**; tables are created on start, then load data on `/load`.
- Screens:
  - `/` Plan (Emerson): day, team, panel; Budget, Est, Actual, Rework, KG; **Staff card** (who's on the team that day + BioTime labour hours).
  - **Paul's two views, with a switch between them (15 Dec, Glenn's call):**
    - `/board` **15-minute board** (concept E): teams across, 6:00am-6:45pm down the left in 15-minute rows (switch to 30 min / 1 hour). Lanes for Budget, Est, Actual (Rework off by default), each bar from its entry's own start time, **hours divided by the people on the team**, ending with hours per person and finish time; orange foot when past 6:45pm; overlaps side by side; smoko and team meeting greyed (bars pause). Flags under each team: week budget check, labour vs Actual, no Actuals, no staff, runs past the day. Empty teams narrow; teams with no staff and no entries hidden. Print for the whiteboard (A3 landscape).
    - `/trends` **Trends** (concept D), `getTrends`, `/api/trends?weeks=N`: steel fixing only. Actual vs budget and vs Emerson's estimate (only panels with both), kg per hour by week and team, how each job ran (jobs with 10+ panels), share of panels with an Actual, rework. Last 4 / 8 / all weeks. Entries are grouped into panels (Ref + team + day) first. Weeks with no Actuals yet are left out.
    - Design concepts A-E on the canvas: https://claude.ai/artifact/9Mw68YaUv2FSpjP6NARBxK
  - `/week`, `/budget` (+ Export to Excel), `/status` (now shows Production Board refreshes and unreadable rows), `/load`.
- `/load` (no more wipe-everything load):
  - Production Board: upload a copy, or "Refresh from SharePoint now". Panels matched on cast date + bed row; added, updated, or marked removed. **Reo entries are never touched.**
  - Reo workbook import: adds weeks not already in the app, plus staff and labour hours for team-days with none. Never overwrites.
- Rules in one place: `RULES` at the top of `server.js`; breaks in `BREAKS` at the top of `board-view.js`.
- In the workbook each column (Budget, Est, Actual, Rework) can start at its own time, so one panel can be several entries (e.g. PA19 on 7 Dec). The Board view shows them the same way.

## Over-budget approvals (built 15 Dec, Glenn's design for Paul)
- Paul's problem: Emerson plans hours beyond the Production Board budget. Fix: Emerson plans in the app; budget comes from the live Production Board.
- Over budget still **saves** (Emerson's workflow doesn't change) but the Ref shows **red, UNAPPROVED** on the Plan screen, Board (bar + banner, also on the printout), Week and Budget views. A request goes to `/approve` automatically; Emerson can add a reason.
- Paul approves or declines on `/approve` after entering a **4-digit PIN** (Glenn's call, 15 Dec). The PIN is the app setting `APPROVER_PIN` (Glenn sets it in Azure; never in the repo). The device then stays signed in for 90 days. 5 wrong PINs lock PIN entry for 15 minutes. Without the PIN the page is view only. Optional `APPROVER_NAME` (default Paul).
- A 4-digit PIN is light security; fine while the data isn't sensitive. Move approval to Paul's Microsoft sign-in later.
- Approved: blue, "Approved over budget", covers up to the hours approved. More hours later: a new request. Declined: stays red until back within budget or a new reason. Back within budget: pending request withdrawn.
- Table `budget_requests`; named functions `syncBudgetRequest`, `getRequests`, `decideRequest`; every change in `audit_log` (table `budget_requests`). 
- From the week of 14 Dec (`APPROVALS_FROM`, default 2026-12-14) **every** overspend goes to Paul, planned in the app or in the workbook (Glenn, 15 Dec). Earlier weeks stay as history: red, never asked about. `syncAllRequests` runs after a workbook import, after each Production Board refresh, and 20 s after start-up. Not live for Emerson yet: Glenn is showing Paul first.
- Email alert to Paul: not built (later).
- Reo workbook can be imported straight from SharePoint: setting `REO_SHAREPOINT_URL`, button "Import from SharePoint now" on `/load` (read only). Share-link addresses (`/:x:/r/...`) now work too.

## SharePoint link (approved 15 Dec)
- Read only. File: Production Board_2023.xlsx in the PrecastHQLimited site (address in app setting `BOARD_SHAREPOINT_URL`).
- **Done:** Sites.Read.All (application) added to app registration `precast-reo-demo` (client ID 4052a8f0-f337-4b5c-9210-b59428a6daeb); **Paul approved it 15 Dec** (shows "Granted for Precast HQ Limited").
- **Live since 15 Dec:** secret `reo-planner-sharepoint` (expires 14/12/2028) in `GRAPH_CLIENT_SECRET`, `BOARD_SOURCE=sharepoint`. `BOARD_SHAREPOINT_URL` must be the `/sites/PrecastHQLimited/_layouts/15/Doc.aspx?...` form (the `/:x:/r/` share link fails).
- **App now on the live database `reo-demo`** (15 Dec, `DB_NAME=reo-demo`). Production Board loaded (1,307 panels). Reo workbook not imported yet.
- It refreshes on start and every 10 minutes, only when the file changed. Read only: never writes to the workbook.

## Daily budget-check email (Power Automate)
- Flow "Reo Budget Check – Live", Mon-Sat 4:00pm. Reads both live workbooks (read only), emails Glenn, Paul and Emerson. Subject still starts "TEST:".
- 14 Dec: first scheduled run didn't start (start time set to exactly 16:00); fixed, run manually OK. **Confirm Tue 15 Dec 4pm run starts on its own.**
- Once Emerson plans in the app instead of the workbook, this email will be checking the old workbook. Decide then whether to retire it.

## Next
1. Glenn: import the Reo workbook on `/load` (test database) so staff names and labour hours show on the Board; upload the Production Board copy too.
2. Client secret → switch SharePoint on → switch to the live database `reo-demo` and load it.
3. Questions for Paul: can Emerson change the Budget hours (Paul said he can't override them; today he can, so a panel can be split across days)? How should Rework show on the Board (today: its own red bar from the start time)?
4. Confirm Tue 15 Dec 4pm budget-check email.

## Still open
- Staff sign-in (after the approval).
- Staff colours (Extrastaff / PHQ / Tradestaff) from the workbook aren't shown yet.
- Production Board job budget table (row 171 down) not mapped.
- "Precast owns it": move the code to a Precast-owned GitHub account (planned, not done).

## Presentation for Paul (Miro, 14 Dec, presented)
- Board: https://miro.com/app/board/uXjVEEdUhvE=/ , deck "Precast HQ: from spreadsheets to one connected system" (13 slides).

## Evidence for Paul
- Paul's own check tab of 30 Nov 2026 found 31 lines to change and 10 not found, of 114: about 1 in 3 wrong.

## Other links
- Current and future state (Claude Doc): https://claude.ai/artifact/GEcq1xSjQtghQoChamkBbQ
- Pilot build guide (Claude Doc): https://claude.ai/artifact/Urhnh1G9217JENcnGLtMri
- The copies in `docs/` were taken on 11 Dec 2026. If they differ, the Claude Docs are newer.

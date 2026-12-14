# Handover

Last updated: 14 Dec 2026, 4:20pm.

**For a new chat:** read this and `CLAUDE.md`, then `DEMO-RULES.md`, then wait for Glenn's instruction. Don't start any task on your own. The detailed demo handover is `claude/demo-build-handover.md` in the claude.ai Project "Precast" (not in this repo).

## Where things stand (14 Dec)
- Paul has agreed to move off SharePoint workbooks onto one connected system.
- The approach is decided: Azure SQL database plus a custom front end, in Precast's Microsoft account. See `current-and-future-state.md`.
- The pilot is decided: the **Reo Planner only**. See `pilot-build-guide.md`.
- **A working demo is built and live** (for Glenn to show Paul, due COB Mon 14 Dec). Prototype rules: `DEMO-RULES.md`.
- **A presentation deck is built in Miro** for the same meeting (see below).
- **The daily budget-check email is live** in Power Automate (see below).

## The demo (Reo Planner)
- Live app: https://precast-reo-demo-gsa9ewerhsb5caen.newzealandnorth-01.azurewebsites.net/
- Code: `app/` (`server.js`, `plan.js`, `logo.png`). Deploys automatically on push to main (`.github/workflows/deploy-reo-demo.yml`), about a minute.
- No login, password or IP lock on the demo (Glenn's call). Security is for the live build only.
- Runs on the Azure database `reo-demo-test`, loaded with history from copies of both workbooks: 1,307 Production Board items, 1,200 Reo plan entries across 9 weeks (12 Oct to 7 Dec). `/load` wipes everything.
- Screens:
  - `/` Plan (Emerson): pick day, team and panel; Budget, Est, Actual, Rework, KG; budget checked as he types.
  - `/week` Week view: workbook-style grid, all teams side by side, flags in red and amber.
  - `/budget` Budget view (Paul, added 14 Dec): every panel planned that week, planned hrs vs Production Board budget, difference and status, biggest problems first. Filters: day, Fix or C&B, show (all / problems only / one status). Tiles, status counts, "By job" totals. Ref opens it on the Plan screen. **Export to Excel** (`/budget/export`, .xlsx with Panels and By job sheets). With one day picked, hours are still week totals plus a "That day" column.
  - `/status`, `/load`.
- Rules in one place: `RULES` at the top of `app/server.js` (0.1 hr tolerance; cast date this week ±1; C&B team uses C&B hours, Teams 1-8 FIX).
- Named functions: `getPlan`, `checkWeek`, `searchBoard`, `getBudgetView`, `addEntry`, `updateEntry`, `deleteEntry`. Every change writes `audit_log`.
- Checked 14 Dec on the extracted data: week of 7 Dec shows 67 panels, 4 over, 4 under, 4 no Ref, 55 match (same as the Week view).

## Presentation for Paul (Miro)
- Board: https://miro.com/app/board/uXjVEEdUhvE=/ , deck "Precast HQ: from spreadsheets to one connected system" (12 slides, 1920x1080).
- Order: cover; Today (8 systems, retyping arrows); What that costs you; Bolted on, or built in (Paul's Claude agents run from a laptop vs built in one place); How the new system works (3 layers + what happens when Emerson saves); From workbook to database (real PA41 rows; change log row is illustrative); The future state (new detailed diagram, 14 Dec); What it costs to run (NZ$ only, plus GST: pilot about $42/month, full system $65-115, ceiling under $170); Your data is safe; Your code is safe, and yours; Getting there (5 steps with gates); Live demo; What we need from you (4 asks).
- Tone (Glenn): don't patronise Paul about the current state. He has built Claude agents that run reports off the data; frame them as proof of value that sits outside the system and depends on a laptop.
- The older "Future state" frame sits beside "Current state" on the board.
- Open points: "Precast owns it" (code moved to a Precast-owned GitHub account) is a plan, not done. Full-system costs not yet confirmed in Azure's pricing calculator for New Zealand North.

## Daily budget-check email (Power Automate)
- Flow "Reo Budget Check – Live", Mon-Sat 4:00pm NZ time. Reads the live Reo Digital Planning Board and Production Board_2023 (read only), logs to `Budget Check Log.xlsx`, emails Glenn, Paul and Emerson. Subject still starts "TEST:". Scripts: `scripts/pilot-budget-check/` and Glenn's OneDrive Office Scripts.
- **14 Dec: the first scheduled 4pm run never started**, because the start time was set to exactly 2026-12-14T16:00:00. Start time changed to 2026-12-14T00:00:00 and saved (4:12pm). Run manually at 4:13pm: all steps succeeded, email sent. The data is read at run time (about a minute before the email), not at the start time.
- **Next: confirm the Tue 15 Dec 4pm run starts on its own.** Glenn: it must go out at 4pm every day or it's useless.

## Next
1. Confirm Tue 15 Dec 4pm budget-check run.
2. Present to Paul; then apply his feedback (rules are in one place).
3. Check the demo's flags against Paul's `Check 7.12.26` tab (needs the Reo workbook attached).
4. Optional: system name ("The Data Yard" is Glenn's idea, not decided).

## Still open before the live build
- Who holds Precast's Microsoft admin login (the demo runs in Precast HQ Limited's Azure tenant, signed in as Glenn).
- Exact New Zealand North prices from Azure's pricing calculator.
- Paul to agree that Emerson uses the new screen during the trial; pass mark and trial length.
- Production Board job budget table (row 171 down) not mapped yet.

## Evidence for Paul
- Paul's own check tab of 30 Nov 2026 found 31 lines to change and 10 not found, of 114: about 1 in 3 wrong.
- Our check for Mon 30 Nov found 5 of 12 off, including SCN1200A-9 at 72 hours against a 29-hour budget.

## Other links
- Current and future state (Claude Doc): https://claude.ai/artifact/GEcq1xSjQtghQoChamkBbQ
- Pilot build guide (Claude Doc): https://claude.ai/artifact/Urhnh1G9217JENcnGLtMri
- Front end concept mockup: https://claude.ai/artifact/2PhMiEjieSuzhYFgGpDsJM
- The copies in `docs/` were taken on 11 Dec 2026. If they differ, the Claude Docs are newer.

## Parked
- An earlier pilot compared the Reo board with the Weekly Labour Tracker. That was the wrong check, so it's parked.

# Handover

Last updated: 12 Dec 2026.

**For a new chat:** read this and `CLAUDE.md`, then wait for Glenn's instruction. Don't start any task on your own.

## Where things stand
- Paul has agreed to move off SharePoint workbooks onto one connected system.
- The approach is decided: Azure SQL database plus a custom front end, in Precast's Microsoft account. See `current-and-future-state.md`.
- The pilot is decided: the **Reo Planner only**. See `pilot-build-guide.md`.
- **Nothing has been built yet.** Both documents are written. The next step is getting access from Precast.

## Live documents (Claude Docs, the editable versions)
- Current and future state (for Paul): https://claude.ai/artifact/GEcq1xSjQtghQoChamkBbQ
- Reo Planner pilot build guide: https://claude.ai/artifact/Urhnh1G9217JENcnGLtMri
- Reo Planner front end concept mockup: https://claude.ai/artifact/2PhMiEjieSuzhYFgGpDsJM
- Miro, "Precast HQ: moving off spreadsheets": https://miro.com/app/board/uXjVEEAeC_0=/
- Miro systems map: https://miro.com/app/board/uXjVEEibnWY=/

The copies in this repo's `docs/` folder were taken on 11 Dec 2026. If they differ, the Claude Docs versions are newer.

## Blockers before the build can start
- Who holds Precast's Microsoft admin login?
- Does Precast already have an Azure subscription?
- Exact New Zealand North prices, from Azure's pricing calculator.
- Paul to agree that Emerson uses the new screen in place of the Reo workbook during the trial.
- Current copies of both workbooks, to map the Reo board columns that aren't mapped yet and the Production Board job budget table (row 171 down).

## Budget checker: going live (12 Dec 2026)
- Paul wants the end-of-day budget check as a daily table by panel, cumulative through the week. Design: `budget-check-email-design.md`.
- Glenn is building it on the live Reo Digital Planning Board and Production Board (read only).
- Build steps:
  1. Create the **Budget Check Log** workbook (tab `Log`, headers in the design doc) in the test folder. **Next step.**
  2. New script: write each day's results into the log.
  3. Update Script 2 to read the log and produce the new email.
  4. Add the log step to the Power Automate flow, point it at the live workbooks, send to Glenn first.
  5. Switch the email to Paul once a few days' numbers check out.

## What already works
- The Power Automate budget check pilot: flow "Reo Budget Check – Pilot".
  - It runs two Office Scripts (in `scripts/pilot-budget-check/`) on test copies of the Reo Digital Planning Board and the Production Board, then emails Glenn.
  - Test run for Mon 30 Nov 2026: 12 items, 5 to change, 0 not found, 7 match.
  - It has not been shown to Paul yet.
  - It is replaced by the new system's daily check once the pilot runs (build guide, step 5).

## Evidence for Paul
- Paul's own check tab of 30 Nov 2026 found 31 lines to change and 10 not found, of 114: about 1 in 3 wrong.
- Our check for Mon 30 Nov found 5 of 12 off, including SCN1200A-9 at 72 hours against a 29-hour budget.

## Parked
- An earlier pilot compared the Reo board with the Weekly Labour Tracker. That was the wrong check, so it's parked.

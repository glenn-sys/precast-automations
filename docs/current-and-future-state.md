# Precast HQ: from spreadsheets to one connected system

Copy of the Claude Doc as of 11 Dec 2026. The live version: https://claude.ai/artifact/GEcq1xSjQtghQoChamkBbQ

## Purpose
Precast HQ will move off its SharePoint workbooks and onto one central system, starting with a pilot on the Reo Planner. This document covers where the business is today, where it's heading, and how the build answers Paul's three concerns: creeping cost, disruption to daily work, and the safety of company data.

## Current state
Precast runs on Microsoft 365. Most production data is kept in large Excel workbooks on SharePoint, with several separate platforms beside them. None of these share data, so the same information is typed in more than once.

| System | What it does | Where the data lives |
| --- | --- | --- |
| Production Board | Daily production by bed: job #, panel Ref, m3, hours by stage (C&B, FIX, CHIP, PRO, FIN, YARD), $, reo kg, lm; job budget table. Also printed as the board and the daily sheet | Excel on SharePoint |
| Reo Digital Planning Board | Forecasts reo team work and budget hours, taken from the Production Board | Excel on SharePoint |
| Weekly Labour Tracker | Project labour hours. Takes hours from BioTime and the Reo Planner; sends hours to payroll and to the budget-vs-actual dashboards | Excel on SharePoint |
| Other team workbooks | Input figures plus graphs and reports used for commercial decisions | Excel on SharePoint |
| BioTime | Clock in/out (with photo) on the office wall iPad; hours go to the Labour Tracker and on to payroll | BioTime platform |
| SiteDocs | Site documentation and forms | SiteDocs platform |
| CONQA | Concrete testing and procurement | CONQA platform |
| Dispatch | Shows the teams the day's production and which trucks collect which panels | Physical whiteboard |
| Budget check | Production Board vs Reo Planner budget; Power Automate pilot works | Runs on the workbooks |

The workbooks hold about 200,000 formulas, and many people type into the same files.

## Problems
- **Errors feed commercial decisions.** Paul's 30 Nov check found 31 to change and 10 not found, of 114: about 1 in 3 wrong. Our check for Mon 30 Nov found 5 of 12 off, including SCN1200A-9 at 72 hours against a 29-hour budget.
- **One file, many hands.** Any formula can be overwritten by mistake.
- **Slow and fragile.** The files are heavy, and the layout (a 12-column block per day) is hard to query.
- **Double entry.** The same data is typed into several workbooks and BioTime.
- **Checks depend on memory.** Someone has to remember to run them.

## Future state
One app on top of one central database. "Keep Excel for looking, stop using it for storing."

- One app, with a screen per department: Production Board, Reo Planner, dispatch, time and attendance, site documents, internal documentation.
- One central database (Azure SQL). Records are linked by shared IDs: job #, panel Ref, staff ID, date.
- Excel stays for reports. They pull from the database and refresh on a click.
- The Production Board can still be printed, and payroll keeps its feed.
- Checks run on a schedule and email the right person.
- An AI agent comes after the data is clean.
- Built, not bought: Precast owns it, with no per-user fees.
- CONQA: whether it stays separate is still to be decided.

## How we get there
1. **Map the whole data picture first**, on paper: every department's data and the shared IDs.
2. **Pilot: the Reo Planner only.** The Production Board stays in Excel and is copied in automatically, one way only. Emerson plans on the new screen, which checks the budget as he types. Gate: fewer errors than the old Reo workbook.
3. **Move the Production Board:** its own entry screen, print views and history.
4. **Add departments one at a time.** Paul picks the order. Gate: each one replaces a cost or removes an error source.
5. **Add the AI agent.** Questions first, then tasks, then automations.

## Costs
Two flat monthly Azure bills (hosting and database), with no per-user fees. About US$23 a month for the pilot, and about US$40 to US$70 for the full system. See `costs.md`.

The trap to avoid: Power Apps with a real database, and Power Automate's database connector, are both paid per-user premium features. Neither is used.

## Reliability and disruption
- The Production Board isn't touched in the pilot.
- No double typing: panels and budgets arrive automatically.
- One screen and one person first. The old Reo workbook is kept as a fallback.
- Bad data is flagged, not hidden.
- The database runs on a fixed-price tier that doesn't pause.

## Security and backups
- The data sits in Azure under Precast's account, in the New Zealand North region (Auckland).
- Staff sign in with their Microsoft logins, and each role sees only its screens.
- Microsoft secures the database and hosting. The app's logins, permissions and change log are ours to build and test.
- The copy job can read one SharePoint site only, and can't write to it.
- Backups are automatic, with point-in-time restore: 7 days on Basic, up to 35 on Standard. A monthly long-term copy is added for live use.
- Data and backups are encrypted.
- The system depends on Glenn day to day. Standard technology and documentation mean another developer could take it over.

## Built to grow
- SharePoint Lists were rejected because they can't link records and would need a rebuild later.
- Shared IDs are the spine every department hangs off.
- A new department means new screens on the same database.

## AI agent
Paul and Glenn chat to an agent through a connector on their existing Claude accounts. Claude Pro allows custom connectors.

- **Questions:** a read-only pass to the whole database.
- **Tasks:** done through the same named functions the screens use, with a preview and confirm before any change.
- **Automations:** stored as rules with a run log. The agent can create, change, pause and repair them by prompt.
- **The limit:** it doesn't rewrite the system's code from chat. Code changes go through a test copy first.

## Decisions and next steps
- [ ] Agree the approach (Azure SQL plus a custom front end)
- [ ] Agree the pilot: Reo Planner only, with the Production Board copied in read-only
- [ ] Emerson uses the new screen during the trial
- [ ] Confirm the Azure account and who holds the Microsoft admin login
- [ ] Confirm costs in Azure's pricing calculator
- [ ] Agree the pass mark and the trial length
- [ ] Map every department's data and shared IDs
- [ ] Decide on CONQA
- [ ] Paul picks the next department

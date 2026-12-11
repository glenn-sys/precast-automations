# Reo Planner pilot: build guide

Copy of the Claude Doc as of 11 Dec 2026. The live version: https://claude.ai/artifact/Urhnh1G9217JENcnGLtMri

This is documentation only. Nothing here has been built yet.

## What the pilot is
The pilot replaces the Reo Digital Planning Board workbook with a Reo Planner screen. The screen reads its panels and budgets from a central Azure database, which is fed automatically from the live Production Board.

**In the pilot**
- A central database in Azure, under Precast's Microsoft account
- A copy job that reads the Production Board workbook on SharePoint and loads it into the database, one way only
- A one-off load of the existing Reo Planner weeks
- The Reo Planner screen for Emerson, with the budget checked as he types
- A budget view and Excel reports for Paul
- The daily budget check, moved from Power Automate into the new system

**Not in the pilot**
- Any change to the Production Board workbook or how the team uses it
- A Production Board entry screen, the printed board or the daily sheet
- Dispatch, time and attendance, site documents, internal documentation
- The AI agent (the pilot only follows the design rules that make it possible later)

## How it fits together
```
Production Board workbook ──copy job (read only)──► Azure SQL database ◄──reads/saves──► Reo Planner screen (Emerson)
Reo Planning Board workbook ──one-off history load──►        │
                                                             ├──► Excel reports (Paul)
                                                             └──► Automatic budget check (daily email to Paul)
```
Data moves one way from the Production Board into the database. Only the Reo Planner screen writes new data.

## Decisions to confirm before building
These are recommendations. None has been agreed yet.

| Decision | Recommended | Why |
| --- | --- | --- |
| Where it runs | Microsoft Azure, New Zealand North (Auckland). Fall back to Australia East if a service isn't offered there | Same Microsoft account; data kept in NZ |
| Database | Azure SQL Database, Basic (2 GB) to start, Standard S0 when needed | Fixed price, always on, automatic backups |
| App hosting | Azure App Service, Basic B1, one app | One place runs the screen, the copy job and the checks |
| Code language | TypeScript throughout: React for the screens, Node.js behind them | One language; widely known |
| Staff login | Microsoft login (Entra ID), Precast accounts only, using App Service's built-in sign-in | No new passwords; no login code to write |
| App to database | Managed identity | No database password stored anywhere |
| App to SharePoint | Microsoft Graph with Sites.Selected, read only, one site | Can read that one site and nothing else |
| Code storage | This repo, deployed to Azure by GitHub Actions | Every change tracked |
| Copy job timing | Every 30 minutes, 5am to 7pm, Mon to Sat, plus a "Sync now" button | Fresh enough for planning |

Rules:
- No passwords, keys or company data in GitHub, ever. Settings live in Azure.
- SharePoint access is read only. No code path writes to a workbook.

## What we need from Precast
**From the Microsoft admin**
- [ ] An Azure subscription under Precast's Microsoft account, with a payment card on it (or confirmation one exists)
- [ ] Glenn's Precast account given rights to create resources in it
- [ ] One-off approval for the app to read the Production Board's SharePoint site (Sites.Selected, read only)
- [ ] One-off approval for the app to send the daily check email from a Precast mailbox

**From Paul**
- [ ] Emerson uses the new screen in place of the Reo workbook during the trial
- [ ] Trial length and pass mark
- [ ] The OK to point the copy job at the live Production Board, after it's proven on the test copy

**Files**
- [ ] Current copies of both workbooks, to map the columns still listed as unknown

## The two source workbooks
Both layouts were confirmed while building the budget check pilot (see `scripts/pilot-budget-check/`), which read these same cells in a working test run for Mon 30 Nov 2026.

### Production Board (read by the copy job, every run)
| What | Where |
| --- | --- |
| Tab | `Production Board 2023` |
| One day | A block of 12 columns, side by side across the sheet |
| The 12 columns, in order | Job #, Ref, m3, C&B, FIX, CHIP, PRO, FIN, YARD, $, Reo Kg, lm |
| Date of each block | Row 1, in the block's first column (Excel date) |
| Beds | Rows 4 to 95 |
| Totals | Row 96 (not copied) |
| Real dates start | 4 Aug 2026, column CJR |
| Job budget table | From row 171 (not yet mapped) |

Skip rows with a blank Job # or blank Ref, and rows where Job # is `SETUP`.

### Reo Digital Planning Board (read once, for history)
| What | Where |
| --- | --- |
| Tabs | One per week, named for the Monday as `dd.mm.yy` (e.g. `30.11.26`). Some tab names have stray spaces |
| Days | Mon to Sat stacked down the tab, 63 rows per day, rows 1 to 378 |
| Columns used | A to CF |
| Entry row | Column B holds a time of day |
| Budget hours, Steel Fixing | C, L, U, AD, AM, AV, BE, BO (Teams 1 to 8) |
| Budget hours, Cut & Bend | BX |
| Ref | 4 columns right of its budget hours |

- The Reo board holds Refs only, no job numbers. The job number comes from matching the Ref to the Production Board.
- One Ref can be split across days and teams. Its budget is the total across the week.
- Some entries have hours but no Ref.

### Not yet mapped
- The other columns in each team's block on the Reo board
- The Production Board job budget table (row 171 down)
- Whether Refs are unique across jobs

## Database design
| Table | One row is | Main columns | Filled by |
| --- | --- | --- | --- |
| `jobs` | A job | job number, first seen, last seen | Copy job |
| `production_items` | One bed on one day of the Production Board | cast date, bed row, job number, Ref, m3, C&B, FIX, CHIP, PRO, FIN, YARD hrs, $, reo kg, lm, source cell, removed flag | Copy job |
| `reo_teams` | A reo team | name (Team 1 to 8, C&B), dept (FIX / C&B) | Set up once |
| `reo_plan_entries` | One planned block of reo work | work date, team, Ref, budget hours, linked production item, source (screen / history), source cell | Screen; history load |
| `users` | A person who can sign in | Microsoft account ID, name, role (planner / manager / admin) | Admin |
| `sync_runs` | One copy-job run | start, finish, result, rows read / loaded / flagged, workbook last-modified | Copy job |
| `sync_issues` | One row the copy job refused | run, cell, reason, cell contents | Copy job |
| `audit_log` | One change by a person | who, when, table, record, before, after | Every save |
| `automation_rules` | One automation | name, check, schedule, recipients, on/off | Admin now; AI agent later |
| `automation_runs` | One automation run | rule, when, result, summary, email sent | System |
| `app_settings` | One setting | name, value | Admin |

Rules:
- A production item is identified by cast date and bed row. Changed cells update the row. A row that disappears is marked removed, never deleted.
- The Production Board tables are read-only in the app. Only the copy job writes to them.
- Refs are matched trimmed and case-insensitive.
- Totals are never stored. Views such as `v_reo_plan_vs_budget` work them out.
- Excel and the AI agent read the views through a separate read-only login.

## Step 1: set up Azure
1. Sign in to the Azure portal with a Precast account that has rights on the subscription.
2. Set a monthly budget alert on the subscription.
3. Create a resource group in New Zealand North.
4. Create the Azure SQL server and database: Basic size, Microsoft-account sign-in only, Glenn as admin, backups left on.
5. Create a second small database for testing.
6. Create an App Service plan (Basic B1, Linux) and one Node.js web app. Turn on "Always On" and the managed identity.
7. Turn on built-in Microsoft sign-in, limited to Precast accounts, required on every page.
8. Give the app's identity read/write access to the database. Create the read-only reports login.
9. Give the app's identity Sites.Selected, then have the admin grant read access to the one SharePoint site.
10. Connect this repo to the web app for automatic deploys.

**Done when:** a Precast account sees an "it works" page, a non-Precast account is refused, and the app can list the files in the Production Board's SharePoint folder.

## Step 2: the copy job (Production Board to Azure)
**One run**
1. Check the workbook's last-modified time. If it hasn't changed, stop.
2. Download a copy through Microsoft Graph.
3. Open `Production Board 2023` and read values, not formulas.
4. Find each day's block from row 1 dates.
5. Take blocks from 4 weeks back to 8 weeks ahead. The first run takes everything from 4 Aug 2026.
6. Read rows 4 to 95, all 12 columns.
7. Skip blank and `SETUP` rows.
8. Flag (don't load) rows with a Ref but no Job # or the reverse, text in a number cell, or the same Ref twice on one day under different jobs.
9. Load good rows. Add new jobs. Update changed rows. Mark missing rows as removed.
10. Write flagged rows to `sync_issues`.
11. Record the run in `sync_runs`.

**Build order**
1. Build it against the test copy in `Automation Testing Glenn`, writing to the test database.
2. Run one known week and check it by hand.
3. Add the schedule and the "Sync now" button.
4. Add a sync status page.
5. With Paul's OK, point it at the live workbook.

**Done when:** for the week of 30 Nov 2026, the row count and FIX / C&B hours per Ref match the workbook, and only genuinely wrong rows are flagged.

**Watch for:** the workbook is large. If downloading the whole file is too slow on B1, read just the needed cell range through Microsoft Graph instead.

## Step 3: load the Reo Planner history (once)
1. Download a copy of the Reo Digital Planning Board.
2. Find every `dd.mm.yy` tab, ignoring stray spaces.
3. Read rows 1 to 378. Every 63 rows is one day, Mon to Sat.
4. On rows where column B holds a time, read the nine budget columns.
5. For each budget cell above zero, take the Ref 4 columns to the right.
6. Save one entry per cell, with source "history load".
7. Link each entry to its Production Board item by Ref: prefer a cast date this week ±1, otherwise the nearest.
8. Entries with no Ref, or a Ref not on the board, are loaded and marked unlinked.

**Done when:** Mon 30 Nov 2026 gives the same result as the pilot email: 12 items, 5 to change, 0 not found, 7 match.

## Step 4: the Reo Planner front end
Built from the concept mockup: https://claude.ai/artifact/2PhMiEjieSuzhYFgGpDsJM

**Screen 1: week planner (Emerson)**
- Pick a week and a day. Teams 1 to 8 and C&B side by side.
- Search a Ref from the Production Board, which shows job #, cast date, reo kg and budget hours.
- Type the hours. The Ref's week total is shown against budget and goes red when over.
- A Ref can be split across days and teams.
- Refs not on the board can't be picked. A "no Ref yet" entry is allowed and flagged until linked.
- Every save goes to the change log.

**Screen 2: budget view (Paul)**
- Every Ref in a week: planned, budget, difference, job.
- Filter to over / under / unlinked. Group by job. Export to Excel.

**Screen 3: sync status (Paul and Glenn)**
- Last copy time and result. The flagged rows with cell references.

| Role | Who | Can do |
| --- | --- | --- |
| Planner | Emerson | Add and change reo plan entries |
| Manager | Paul | See everything, export; no editing the plan |
| Admin | Glenn | Everything, plus settings and roles |

**Build order**
1. Named functions first (e.g. `listPanelsForWeek`, `addPlanEntry`, `getPlanVsBudget`).
2. Screen 1 on the test database.
3. Sit with Emerson and map the fields he uses that aren't covered yet.
4. Screens 2 and 3.

**Done when:** Emerson can plan a full day on the test database without the workbook, and over-budget entries are flagged as he types.

## Step 5: budget check, reports and agent-ready rules
**Daily budget check**
1. Store it as the first row in `automation_rules`.
2. Same rules as the pilot: within 0.1 hrs counts as a match, biggest gap first.
3. Same email layout Paul has seen.
4. Log every run in `automation_runs`.
5. Switch off the Power Automate flow once the new check has matched it for a week.

**Excel reports**
1. Create views: planned vs budget by Ref, job and week.
2. In Excel: Get Data, then Azure SQL database, signed in with the read-only access.
3. Build Paul's first report workbook on the views.
4. Allow the office's internet address through the database firewall.

**Agent-ready rules:** named functions, automations as rules, `audit_log` on every change, read-only login on views only.

**Done when:** Paul gets the daily email from the new system, and his Excel report refreshes with one click.

## Step 6: testing and the trial
**Before the trial**
- [ ] Copy job matches the test Production Board for three different weeks
- [ ] History load reproduces the 30 Nov 2026 pilot result
- [ ] A non-Precast account is refused; a planner can't reach admin; the read-only login can't write
- [ ] A deliberate bad row is flagged, not loaded
- [ ] A restore from backup has been tested
- [ ] Emerson has walked through a full day on the test database

**Going live**
1. Paul's OK.
2. Point the copy job at the live Production Board and run the full load.
3. Run the history load on the live Reo board.
4. Emerson plans on the new screen. The Reo workbook is kept, untouched, as the fallback.

**During the trial:** check sync status daily in week one. Track over-budget catches, flagged rows, and planning time versus the workbook.

**If it has to be rolled back:** Emerson goes back to the Reo workbook. The Production Board was never changed. Entries can be exported to Excel.

## Running costs
See `costs.md`. About US$23 a month for the pilot.

## Risks
| Risk | Response |
| --- | --- |
| Production Board errors get copied in | Flag bad rows; never load them silently |
| Production Board layout changes | Check the layout every run; stop with a clear message |
| Workbook too big to download quickly | Read only the needed range through Graph |
| Emerson keeps using the old workbook | Agree up front with Paul; keep the screen faster than the sheet |
| The screen misses fields Emerson needs | Map the current board with him first |
| One person maintains the system | Standard tech, code in GitHub, docs kept current |

## Open questions
- [ ] Who holds Precast's Microsoft admin login?
- [ ] Does Precast already have an Azure subscription?
- [ ] Are all the services available in New Zealand North, and at what price?
- [ ] Can a Ref repeat across jobs?
- [ ] What else does Emerson record on the Reo board?
- [ ] Is the Reo plan printed or displayed for the teams?
- [ ] Does the office have a fixed internet address?
- [ ] Which mailbox sends the daily check?
- [ ] Trial length and pass mark?

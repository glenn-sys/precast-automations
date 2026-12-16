# Precast HQ: connected system

## Start here
- **Read `DEMO-RULES.md` first.** Since 14 Dec 2026 the Reo Planner is the real thing (first shipped piece), not a demo. Keep it simple; build admin-dependent parts switched off.
- Read `docs/HANDOVER.md` first. It has where things stand and what's next.
- Then wait for Glenn's instruction. Don't start building, drafting or emailing on your own.

## What this repo is
- The build for Precast HQ's move off SharePoint Excel workbooks onto one connected system.
- Client: Paul (Precast HQ). Builder: Glenn.
- The end goal: one central database plus one front end (web app) for every department. Excel is kept for reports only.
- Current phase: **Reo Planner**, live since 16 Dec 2026 and being shown to Paul. Emerson isn't using it yet.

## Key documents
- `docs/current-and-future-state.md`: the plan Paul agreed. Why, costs, security, AI agent.
- `docs/pilot-build-guide.md`: the step-by-step build for the Reo Planner pilot.
- `docs/costs.md`: Azure running costs, pilot and full system.
- `scripts/pilot-budget-check/`: the Power Automate pilot's Office Scripts. They hold the confirmed workbook layouts and the budget-match rules.

## Decisions made (11 Dec 2026)
- One central database: **Azure SQL**, in Precast's own Microsoft account.
- **Custom front end**, not Power Apps (Power Apps with a real database means paid per-user licences).
- **Not SharePoint Lists**: can't link records properly and can't grow into the full system.
- Pilot is the **Reo Planner only**. The Production Board stays in Excel. A copy job reads it into the database, one way only, never writing back.
- An AI agent comes later. It goes through a connector on the Claude accounts Paul and Glenn already have. Design for it from day one (see rules below).

## Build rules
- Every action is a named function. Screens call those functions, and the AI agent will call the same ones later.
- Automations are stored as rows in `automation_rules`, with every run logged in `automation_runs`. They are not hard-coded.
- Every change a person makes is written to `audit_log`.
- **CRITICAL: nothing we build may ever write to, edit or save the live workbooks** (Reo Digital Planning Board, Production Board). Apps, scripts and flows only read them. Anything we write goes to our own files or the database.
- When opening a live workbook in the browser (by Glenn or by Claude in Glenn's Chrome), use **Viewing mode only**. Editing mode autosaves under Glenn's name even if nothing is typed.
- **No passwords, keys, company data or workbook copies in this repo, ever.** The repo is public on purpose (Paul's choice; don't raise it). Settings live in Azure.
- Test on the test copies and the stand-in database (`test/`) first. Touch live data only after Paul's OK.
- **The Board does one job: which team ties which panel, and when** (Glenn, 16 Dec). Keep it uncluttered; don't add to it unless Glenn asks.
- **Ask Glenn before every push to `main`.** It updates the live app.

## Paul's three concerns (every choice must answer these)
- **Creeping cost.** No new subscriptions, no per-user fees. Every new piece must replace a cost or remove an error source.
- **Disruption.** Nobody's daily work changes until the new thing has proven itself. The old workbooks are kept as a fallback.
- **Data safety.** The data stays in Precast's Microsoft account, is backed up automatically, and every change is logged.

## How to work with Glenn
- Short bullets, plain English, no jargon. Explain technical things in everyday terms.
- One step at a time. Give the step, then wait for Glenn to say it's done or ask about it.
- When giving code, give the whole file to replace. Never a snippet to paste into an existing file.
- Give confident recommendations with reasons. Glenn will push back, and expects honest pushback in return.
- Don't add tools, systems or integrations Glenn hasn't mentioned. Ask instead.
- Check costs and limits properly before recommending anything.
- Don't comment on Glenn's pricing, quoting or billing.
- Emails to Paul: short, direct, only what he needs to decide.
- Office Scripts: no function-expression callbacks (`.sort(function…)` is rejected). Use plain loops.
- Power Automate or Azure portal steps: plain numbered clicks that match the screen.
- Only use what was confirmed for this project. Don't pull in details from other Precast work (SiteDocs demo, drawing scanner, detailing sheets) unless Glenn brings them up.

## The client's setup
- Microsoft 365: Outlook, SharePoint, Excel, Teams. Paul also has Claude Pro and Copilot.
- Workbooks live in SharePoint: Group - Precast HQ Limited / Documents.
- Glenn's test copies are in the `Automation Testing Glenn` folder there.

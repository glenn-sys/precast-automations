# Precast HQ automations

## Current phase
- **Discovery and planning.** Nothing is decided or being built yet.
- Don't jump ahead to building. Don't assume answers to the open questions.

## What this repo is
- Automations that remove double entry between Precast HQ's systems, one check at a time.
- First automation the client has asked for: every day, match **Reo Planner** hours against **Labour Tracker** hours and alert the client when they don't match.
- Systems map (Miro): https://miro.com/app/board/uXjVEEibnWY=/

## How to work with Glenn
- Short bullets, plain English. No jargon, no analogies. Say what a thing is and what it does.
- One step at a time. Give the step, then wait for Glenn to say it's done or ask about it.
- When giving code, give the whole file to replace. Never a snippet to paste into an existing file.
- Give the client options with honest pros and cons, not one solution pushed.
- Don't add tools, systems or integrations Glenn hasn't mentioned. Ask instead.
- Check costs and limits properly before recommending anything.
- Don't comment on Glenn's pricing, quoting or billing.
- Emails to the client: short, direct, only what he needs to decide.

## The client's setup
- Microsoft 365: Outlook, SharePoint, Excel, Teams.
- Accounts he wants to use: Claude Pro and Copilot. He is the only user.
- Keep extra cost at $0 where possible.

## Systems (confirmed 9 Dec 2026)
- **Job flow:** Job won → PM → budget uploaded to the Production Board (PB) → PB (printed board + daily sheet) → Reo Planner.
- **BioTime:** clock in/out, project hours, sitework hours → Labour Tracker.
- **Labour Tracker (Excel):** project labour. Takes hours from BioTime and the Reo Planner. Sends hours to payroll and to Excel dashboards (budget vs actual).
- **Reo Planner (Excel):** cut and bend, fix. Tables for Chip (mould builders), Pro (production), Fin (finishing), Yard and Siteworks.
- **Existing daily check email:** PB budget hours vs Reo Planner hours, matched / not matched.
- **CONQA:** concrete testing and procurement.

## Recommended option for the hours check (not decided)
- Three options were put to the client: Claude agent, Copilot, Power Automate.
- Recommended: runs on **Power Automate** (included in Microsoft 365 business plans, standard connectors only).
- An **Office Script** in Excel compares the two files line by line.
- Alert by Outlook or Teams, listing only the mismatches.
- Claude Pro helps build it and investigate mismatches. Copilot answers questions about the data.
- Build flows under a company Microsoft account, not a personal login.
- Avoid premium connectors, Dataverse and outside databases unless there's a clear reason.

## Needed before any build (if this option is chosen)
1. Both Excel files saved on SharePoint or OneDrive.
2. Hours set up as Excel tables (Format as Table).
3. The same job number in both files.

## Open questions for the client
- Copilot: paid Microsoft 365 Copilot licence, or free Copilot Chat?
- Microsoft 365 plan name (admin centre → Billing → Your products).
- Where the Reo Planner and Labour Tracker files are saved, and whether they share a job number.
- Is Reo Planner vs Labour Tracker a new check, or does it replace the PB vs Reo Planner check?

## Possible build order (not started)
1. Tidy the tables and job number.
2. Office Script.
3. Power Automate flow.
4. Alert.
5. Test with the client.

# Demo build rules: read before any demo work

The Reo Planner demo is a **working prototype for Glenn to show Paul**. It is not the live system. (Glenn, 13 Dec 2026)

## Keep it simple
- Build only what the demo needs to work and look real.
- **Never ask for Precast admin, Microsoft 365 admin or anyone else's approval.** If a step needs it, find a simpler demo route, or park it for the live build and note it. Don't stop the build for it.
- Don't add security, scaling or process steps the demo doesn't need. Those belong to the live build.
- **No security for the demo.** There's no commercially sensitive data in it. It must open from any internet connection, with no login, password or IP lock. Don't suggest adding any. (Glenn, 14 Dec, repeated.)

## How the demo is set up
- Azure: Glenn's subscription in Precast's tenant, resource group `precast-demo`.
- Access: open to any internet connection (IP lock removed 14 Dec). No Microsoft staff sign-in for the demo.
- Data: one-off load from copies of the two workbooks. No SharePoint link, no copy job.
- Code: `app/` deploys automatically to the web app on every push to `main` (`.github/workflows/deploy-reo-demo.yml`).

## Parked for the live build (only once Paul says go)
- Microsoft staff sign-in and admin consent.
- SharePoint access and the automatic copy job.
- Budget alerts, daily email from a Precast mailbox, read-only reports login.

## Still applies
- No workbook copies or company data in this repo.
- Short replies, one topic at a time, three actions at a time.

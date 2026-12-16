# Build rules for the Reo Planner: read before any app work

**14 Dec 2026: this is no longer a demo.** Paul said go, and the Reo Planner is the first shipped piece of the real system (Glenn). It's live; Emerson isn't using it yet (16 Dec).

## Keep it simple
- Build what Emerson and Paul need to use it day to day. Nothing more.
- **No sign-in yet** (Glenn, 14 Dec). The data isn't commercially sensitive. Sign-in comes after the Microsoft admin approval; don't push it before then. The "Your name" box logs who made each change.
- Don't stop the build waiting for an admin approval: build it switched off, ready to turn on.

## Protect Emerson's work
- Nothing may wipe or overwrite entries made on the Plan screen. The workbook update only changes lines that came from the workbook, never ones planned or changed in the app (Glenn, 16 Dec). Production Board refreshes never touch Reo entries.
- Test on `reo-demo-test` first. The live database is `reo-demo` (app setting `DB_NAME`).
- Every change is logged in `audit_log`.

## Still applies
- **Critical: nothing we build ever writes to, edits or saves the live workbooks.** Read only, always. Open live files in Viewing mode only.
- No workbook copies, company data, passwords or secrets in this repo.
- Short replies, one topic at a time, three actions at a time.

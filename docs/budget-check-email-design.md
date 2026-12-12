# Budget checker: daily + weekly email design

Approved direction: 11 Dec 2026. Visual design (sample data): https://claude.ai/artifact/Kaw828wyR6SjVP3D59igZV

## What Paul gets
- One email at the end of each work day (Mon to Sat).
- Reo Digital Planning Board budget hours checked against the Production Board, by panel number (Ref).
- Same colours as Paul's old checker: green MATCH, red CHANGE.
- Cumulative through the week, so a panel that is still wrong days later stands out.

## Email layout
- **Subject:** `Reo budget check - <Day date> - <N> need attention (<X> open 3 days)`. When everything matches: `... - All matched`.
- **Count tiles (4):** Need attention (red), Not fixed 3+ days (amber), Fixed this week (green), Matching (grey).
- **1. Needs attention today:** one row per panel that doesn't match today.
  - Columns: Panel, Job, Planner hrs, Board hrs, Diff, Change needed, Open since, Status.
  - Diff = planner minus board. `+` = planner over budget, `-` = under.
  - Open since = first day this week it was CHANGE, plus `Day N` or `New today`.
  - Oldest first. At 3+ days the row turns amber and says `DAY 3 - CHECK WHY`.
- **2. This week so far:** one row per panel that has been CHANGE at any point this week.
  - Columns Mon to Sat with a MATCH or CHANGE pill per day. `-` = not in the planner that day. Days still to come are greyed.
  - Week status: `Open N days`, `New today` or `Fixed <day>`.
  - Under the table: `<N> other panels have matched every day they've been checked this week.`
- **3. Not found:** Panel, Planner hrs, Planner cell, Reason (`Not on the Production Board` or `No panel number typed in the planner`).
- **Legend:** MATCH = within 0.1 hrs of the board. CHANGE = budget doesn't match. Amber row = not fixed for 3+ days. `-` = not in planner that day.

## Build notes
- Email HTML is table-based with inline styles only. Outlook desktop shows square corners and Segoe UI/Arial; web, new Outlook and phones match the design.
- The weekly view needs a memory: a separate **Budget Check Log** workbook in the test folder (tab `Log`).
  - Headers A to H: `Date | Panel | Dept | Job | Planner hrs | Board hrs | Status | Cell`.
  - Each run adds that day's results. The next run reads the week's rows for the grid, Open since and Fixed counts.
  - Never a tab inside the Reo board or the Production Board. The live workbooks are only read.
- Sent to Glenn first while the live numbers are checked, then switched to Paul.

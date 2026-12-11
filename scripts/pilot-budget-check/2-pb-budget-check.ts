// Budget checker Script 2: PB Budget Check
// Office Script saved in the Production Board test copy.
// Inputs reportDate + reoResult (Script 1 output). Reads Production Board 2023 from 4 weeks before to 8 weeks after
// the week, matches each Ref (this week ±1 preferred, else nearest cast date), FIX or C&B hrs, tolerance 0.1 hr.
// Returns subject + html email. Tested: 2026-11-30 gives 5 to change, 0 not found, 7 match.
// Used by the Power Automate flow "Reo Budget Check – Pilot".

interface PlanItem {
  dept: string;
  ref: string;
  hrs: number;
  entries: number;
  cells: string;
}

interface PlanResult {
  found: boolean;
  tab: string;
  day: string;
  items: PlanItem[];
  note: string;
}

interface BoardHit {
  job: string;
  date: number;
  fix: number;
  cb: number;
  cell: string;
}

interface EmailReport {
  subject: string;
  html: string;
}

function main(workbook: ExcelScript.Workbook, reportDate: string, reoResult: string): EmailReport {
  let tolerance = 0.1;
  let months: string[] = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  let dayLong: string[] = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  // Date
  let parts: string[] = String(reportDate).trim().split("-");
  let y = parseInt(parts[0], 10);
  let m = parseInt(parts[1], 10);
  let dd = parseInt(parts[2], 10);
  if (parts.length !== 3 || isNaN(y) || isNaN(m) || isNaN(dd)) {
    return report("Reo Planner budget check - date problem", "<p>Date must be YYYY-MM-DD. Got: " + esc(reportDate) + "</p>");
  }
  let d = new Date(Date.UTC(y, m - 1, dd));
  let dow = d.getUTCDay();
  let dateLabel = dayLong[dow] + " " + String(dd) + " " + months[m - 1] + " " + String(y);
  let reportSerial = toSerial(y, m, dd);
  let mondaySerial = reportSerial - (dow === 0 ? 6 : dow - 1);

  // Planner result from Script 1
  let plan: PlanResult = { found: false, tab: "", day: "", items: [], note: "" };
  try {
    plan = JSON.parse(reoResult) as PlanResult;
  } catch (e) {
    plan.note = "Couldn't read the Reo Digital Planning Board result.";
  }
  if (!plan.found || plan.items.length === 0) {
    let msg = plan.note !== "" ? plan.note : "No planner entries found.";
    return report("Reo Planner budget check - " + dateLabel + " - nothing to check",
      "<div style='font-family:Segoe UI,Arial,sans-serif;font-size:14px'><p><b>Reo Planner budget check: " + esc(dateLabel) + "</b></p><p>" + esc(msg) + "</p></div>");
  }

  // Production Board: read only the dates we need (4 weeks before to 8 weeks after the week)
  let ws = workbook.getWorksheet("Production Board 2023");
  if (!ws) {
    return report("Reo Planner budget check - " + dateLabel + " - problem", "<p>Couldn't find the tab 'Production Board 2023'.</p>");
  }
  let startSerial = mondaySerial - 28;
  let endSerial = mondaySerial + 56;
  let nearStart = mondaySerial - 7;
  let nearEnd = mondaySerial + 12;

  let colCount = ws.getUsedRange().getColumnCount();
  let dates = ws.getRangeByIndexes(0, 0, 1, colCount).getValues()[0];
  let firstCol = -1;
  let lastCol = -1;
  for (let c = 0; c < dates.length; c++) {
    let dv = dates[c];
    if (typeof dv === "number" && dv >= startSerial && dv <= endSerial) {
      if (firstCol < 0) {
        firstCol = c;
      }
      lastCol = c;
    }
  }
  if (firstCol < 0) {
    return report("Reo Planner budget check - " + dateLabel + " - problem", "<p>No Production Board dates found around " + esc(dateLabel) + ".</p>");
  }
  let width = Math.min((lastCol - firstCol) + 12, colCount - firstCol);
  let v = ws.getRangeByIndexes(0, firstCol, 96, width).getValues();

  // Index every cast item by Ref
  let refKeys: string[] = [];
  let refHits: BoardHit[][] = [];
  for (let c = 0; c + 4 < width; c++) {
    let dv = v[0][c];
    if (typeof dv === "number" && dv >= startSerial && dv <= endSerial) {
      for (let r = 3; r < 95; r++) {
        let job = String(v[r][c]).trim();
        let ref = String(v[r][c + 1]).trim();
        if (job !== "" && ref !== "" && job.toUpperCase() !== "SETUP") {
          let key = ref.toUpperCase();
          let idx = refKeys.indexOf(key);
          if (idx < 0) {
            refKeys.push(key);
            refHits.push([]);
            idx = refKeys.length - 1;
          }
          refHits[idx].push({ job: job, date: dv, fix: num(v[r][c + 4]), cb: num(v[r][c + 3]), cell: colLetter(firstCol + c + 1) + String(r + 1) });
        }
      }
    }
  }

  // Compare
  let changeRows: string[] = [];
  let changeSize: number[] = [];
  let notFoundRows = "";
  let matchList: string[] = [];
  let changeCount = 0;
  let notFoundCount = 0;
  let matchCount = 0;

  for (let i = 0; i < plan.items.length; i++) {
    let it = plan.items[i];
    let planHrs = Number(it.hrs) || 0;
    let refLabel = it.ref === "" ? "(no Ref)" : it.ref;

    if (it.ref === "") {
      notFoundCount++;
      notFoundRows += nfRow(it.dept, refLabel, planHrs, it.cells, "No Ref typed in the planner");
      continue;
    }
    let idx = refKeys.indexOf(it.ref.toUpperCase());
    if (idx < 0) {
      notFoundCount++;
      notFoundRows += nfRow(it.dept, refLabel, planHrs, it.cells, "Not on the Production Board");
      continue;
    }

    // Prefer cast dates in this week plus one week either side; otherwise use the nearest cast date
    let hits = refHits[idx];
    let use: BoardHit[] = [];
    for (let h = 0; h < hits.length; h++) {
      if (hits[h].date >= nearStart && hits[h].date <= nearEnd) {
        use.push(hits[h]);
      }
    }
    let note = "";
    if (use.length === 0) {
      let best = hits[0];
      for (let h = 1; h < hits.length; h++) {
        if (Math.abs(hits[h].date - reportSerial) < Math.abs(best.date - reportSerial)) {
          best = hits[h];
        }
      }
      for (let h = 0; h < hits.length; h++) {
        if (hits[h].date === best.date) {
          use.push(hits[h]);
        }
      }
      note = "Cast date outside this week &plusmn;1 - check date";
    }

    let boardHrs = 0;
    for (let h = 0; h < use.length; h++) {
      boardHrs += it.dept === "C&B" ? use[h].cb : use[h].fix;
    }
    let job = use[0].job;
    let castDate = fmtDate(use[0].date, months);
    let diff = planHrs - boardHrs;

    if (Math.abs(diff) <= tolerance) {
      matchCount++;
      matchList.push(esc(it.dept + " " + refLabel));
    } else {
      changeCount++;
      let sign = diff > 0 ? "+" : "";
      let rowHtml = "<tr style='border-bottom:1px solid #ddd'>" +
        "<td>" + esc(it.dept) + "</td>" +
        "<td><b>" + esc(refLabel) + "</b></td>" +
        "<td>" + esc(job) + "</td>" +
        "<td align='right'>" + fmt(planHrs) + "</td>" +
        "<td align='right'>" + fmt(boardHrs) + "</td>" +
        "<td align='right' style='color:" + (diff > 0 ? "#c00000" : "#1f4e79") + "'><b>" + sign + fmt(diff) + "</b></td>" +
        "<td>Set to " + fmt(boardHrs) + " hrs</td>" +
        "<td>" + esc(it.cells) + "</td>" +
        "<td>" + esc(castDate) + (note !== "" ? "<br><span style='color:#b36b00'>" + note + "</span>" : "") + "</td></tr>";
      changeRows.push(rowHtml);
      changeSize.push(Math.abs(diff));
    }
  }

  // Biggest gaps first
  let order: number[] = [];
  for (let i = 0; i < changeRows.length; i++) {
    order.push(i);
  }
  for (let i = 0; i < order.length; i++) {
    for (let j = i + 1; j < order.length; j++) {
      if (changeSize[order[j]] > changeSize[order[i]]) {
        let tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
      }
    }
  }

  // Email
  let total = changeCount + notFoundCount + matchCount;
  let html = "<div style='font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#222'>";
  html += "<p><b>Reo Planner budget check: " + esc(dateLabel) + "</b><br>Reo Digital Planning Board tab " + esc(plan.tab) + " vs Production Board</p>";
  if (changeCount === 0 && notFoundCount === 0) {
    html += "<p style='font-size:16px'>&#9989; <b>All " + String(total) + " items match the Production Board.</b></p>";
  } else {
    html += "<p style='font-size:16px'>&#9888;&#65039; <b>" + String(changeCount) + " to change, " + String(notFoundCount) + " not found</b>, " + String(matchCount) + " match (of " + String(total) + ").</p>";
  }

  if (changeCount > 0) {
    html += "<p><b>To change</b> (planner budget doesn't match the Production Board)</p>";
    html += "<table style='border-collapse:collapse' cellpadding='5'>";
    html += "<tr style='background:#1f4e79;color:#fff'><th align='left'>Dept</th><th align='left'>Ref</th><th align='left'>Job</th><th align='right'>Planner hrs</th><th align='right'>Prod Board hrs</th><th align='right'>Diff</th><th align='left'>Change</th><th align='left'>Planner cell(s)</th><th align='left'>Cast date</th></tr>";
    for (let i = 0; i < order.length; i++) {
      html += changeRows[order[i]];
    }
    html += "</table>";
  }

  if (notFoundCount > 0) {
    html += "<p><b>Not found</b></p>";
    html += "<table style='border-collapse:collapse' cellpadding='5'>";
    html += "<tr style='background:#eee'><th align='left'>Dept</th><th align='left'>Ref</th><th align='right'>Planner hrs</th><th align='left'>Planner cell(s)</th><th align='left'>Reason</th></tr>";
    html += notFoundRows;
    html += "</table>";
  }

  if (matchCount > 0) {
    html += "<p><b>Match (" + String(matchCount) + "):</b> " + matchList.join(", ") + "</p>";
  }

  html += "<p style='color:#666;font-size:12px'>Planner hrs = total budget for that Ref across the week tab. Gaps of " + String(tolerance) + " hrs or less count as a match. Production Board searched this week plus one week either side, then the nearest cast date.</p>";
  html += "</div>";

  let subject = "Reo Planner budget check - " + dateLabel + " - " +
    (changeCount === 0 && notFoundCount === 0 ? "All matched" : String(changeCount) + " to change, " + String(notFoundCount) + " not found");
  console.log(subject);
  return report(subject, html);
}

function nfRow(dept: string, ref: string, hrs: number, cells: string, reason: string): string {
  return "<tr style='border-bottom:1px solid #ddd'>" +
    "<td>" + esc(dept) + "</td>" +
    "<td>" + esc(ref) + "</td>" +
    "<td align='right'>" + fmt(hrs) + "</td>" +
    "<td>" + esc(cells) + "</td>" +
    "<td>" + esc(reason) + "</td></tr>";
}

function report(subject: string, html: string): EmailReport {
  return { subject: subject, html: html };
}

function toSerial(y: number, m: number, d: number): number {
  return Date.UTC(y, m - 1, d) / 86400000 + 25569;
}

function fmtDate(serial: number, months: string[]): string {
  let dt = new Date(Math.round((serial - 25569) * 86400000));
  let names: string[] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return names[dt.getUTCDay()] + " " + String(dt.getUTCDate()) + " " + months[dt.getUTCMonth()];
}

function colLetter(c: number): string {
  let s = "";
  let n = c + 1;
  while (n > 0) {
    let rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function fmt(n: number): string {
  return String(Math.round(n * 100) / 100);
}

function num(x: string | number | boolean): number {
  if (typeof x === "number") {
    return x;
  }
  let f = parseFloat(String(x));
  return isNaN(f) ? 0 : f;
}

function esc(s: string): string {
  return String(s).split("&").join("&amp;").split("<").join("&lt;").split(">").join("&gt;");
}

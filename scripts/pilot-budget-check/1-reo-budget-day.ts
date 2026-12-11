// Budget checker Script 1: Reo Budget Day
// Office Script saved in the Reo Digital Planning Board test copy.
// Input reportDate (YYYY-MM-DD). Reads that week's tab, groups budget entries by Dept (FIX teams 1-8 / C&B) + Ref
// across the week, returns JSON of Refs entered on the report day (plus no-Ref entries).
// Tested 10 Dec 2026 against 30.11.26 data. Used by the Power Automate flow "Reo Budget Check – Pilot".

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

function main(workbook: ExcelScript.Workbook, reportDate: string): string {
  let dayNames: string[] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  let result: PlanResult = { found: false, tab: "", day: "", items: [], note: "" };

  // Date
  let parts: string[] = String(reportDate).trim().split("-");
  let y = parseInt(parts[0], 10);
  let m = parseInt(parts[1], 10);
  let dd = parseInt(parts[2], 10);
  if (parts.length !== 3 || isNaN(y) || isNaN(m) || isNaN(dd)) {
    result.note = "Date must be YYYY-MM-DD. Got: " + String(reportDate);
    return finish(result);
  }
  let d = new Date(Date.UTC(y, m - 1, dd));
  let dow = d.getUTCDay();
  if (dow === 0) {
    result.note = "Sunday is not a work day.";
    return finish(result);
  }
  let monday = new Date(d.getTime() - (dow - 1) * 86400000);
  let tabName = pad(monday.getUTCDate()) + "." + pad(monday.getUTCMonth() + 1) + "." + String(monday.getUTCFullYear()).slice(2);
  result.tab = tabName;
  result.day = dayNames[dow - 1];

  // Find the week tab (ignores stray spaces in tab names)
  let ws: ExcelScript.Worksheet | undefined = undefined;
  let sheets = workbook.getWorksheets();
  for (let i = 0; i < sheets.length; i++) {
    if (sheets[i].getName().trim() === tabName) {
      ws = sheets[i];
    }
  }
  if (!ws) {
    result.note = "No week tab named " + tabName + " in the Reo Digital Planning Board.";
    return finish(result);
  }

  // Monday to Saturday: rows 1 to 378, columns A to CF
  let v = ws.getRangeByIndexes(0, 0, 378, 84).getValues();

  // Budget columns: Teams 1-8 = Steel Fixing, BX = Cut & Bend. The Ref is typed 4 columns to the right.
  let cols: number[] = [2, 11, 20, 29, 38, 47, 56, 66, 75];
  let teamNames: string[] = ["Team 1", "Team 2", "Team 3", "Team 4", "Team 5", "Team 6", "Team 7", "Team 8", "C&B"];

  // Every entry in the week, grouped by department + Ref (items can be split over several days)
  let keys: string[] = [];
  let groups: PlanItem[] = [];
  let onReportDay: boolean[] = [];
  let noRef: PlanItem[] = [];

  for (let r = 0; r < v.length; r++) {
    let t = v[r][1];
    if (typeof t === "number" && t > 0 && t < 1) {
      let dayIndex = Math.floor(r / 63);
      for (let k = 0; k < cols.length; k++) {
        let c = cols[k];
        let hrs = num(v[r][c]);
        if (hrs > 0) {
          let dept = c === 75 ? "C&B" : "FIX";
          let ref = String(v[r][c + 4]).trim();
          let cell = dayNames[dayIndex] + " " + teamNames[k] + " " + colLetter(c) + String(r + 1);
          if (ref === "") {
            if (dayIndex === dow - 1) {
              noRef.push({ dept: dept, ref: "", hrs: hrs, entries: 1, cells: cell });
            }
          } else {
            let key = dept + "|" + ref.toUpperCase();
            let idx = keys.indexOf(key);
            if (idx < 0) {
              keys.push(key);
              groups.push({ dept: dept, ref: ref, hrs: 0, entries: 0, cells: "" });
              onReportDay.push(false);
              idx = keys.length - 1;
            }
            groups[idx].hrs += hrs;
            groups[idx].entries += 1;
            groups[idx].cells += (groups[idx].cells === "" ? "" : ", ") + cell;
            if (dayIndex === dow - 1) {
              onReportDay[idx] = true;
            }
          }
        }
      }
    }
  }

  // Keep only Refs entered on the report day (their hours = total for the week)
  for (let i = 0; i < groups.length; i++) {
    if (onReportDay[i]) {
      result.items.push(groups[i]);
    }
  }
  for (let i = 0; i < noRef.length; i++) {
    result.items.push(noRef[i]);
  }
  result.found = true;
  if (result.items.length === 0) {
    result.note = "No budget entries on " + result.day + " in tab " + tabName + ".";
  }
  return finish(result);
}

function finish(result: PlanResult): string {
  console.log("Tab: " + result.tab + " / Day: " + result.day + " / Items: " + String(result.items.length) + (result.note !== "" ? " / Note: " + result.note : ""));
  for (let i = 0; i < result.items.length && i < 5; i++) {
    let it = result.items[i];
    console.log("  " + it.dept + " / " + (it.ref === "" ? "(no Ref)" : it.ref) + " / " + it.hrs.toFixed(2) + " hrs / " + it.cells);
  }
  return JSON.stringify(result);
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

function pad(n: number): string {
  return (n < 10 ? "0" : "") + String(n);
}

function num(x: string | number | boolean): number {
  if (typeof x === "number") {
    return x;
  }
  let f = parseFloat(String(x));
  return isNaN(f) ? 0 : f;
}

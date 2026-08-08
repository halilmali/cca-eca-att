// ============================================================================
//  Admin reports: review absences by CCA/ECA and export to an Excel (.xls) file
// ============================================================================
import { listActivities, getAttendanceForActivities, getStudentsByIds } from "./data.js";
import {
  todayStr,
  escapeHtml,
  toast,
  showLoading,
  STATUS,
  STATUS_META,
  $,
} from "./ui.js";

let lastExport = null;

export async function renderReportsView(container, headerEl) {
  headerEl.innerHTML = `
    <h1 class="view-title">Absence reports</h1>
    <p class="view-sub">Review attendance and absence details by CCA/ECA, then export to Excel</p>`;

  showLoading(container, "Loading activities…");
  const activities = await listActivities();

  if (!activities.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">📊</div>
        <h3>No activities yet</h3>
        <p>Create CCAs and ECAs in the Admin section before generating reports.</p>
      </div>`;
    return;
  }

  const from = new Date();
  from.setDate(from.getDate() - 29);
  const fromStr = `${from.getFullYear()}-${String(from.getMonth() + 1).padStart(2, "0")}-${String(from.getDate()).padStart(2, "0")}`;

  container.innerHTML = `
    <div class="card filter-card">
      <div class="filter-head">
        <h3>Report filters</h3>
      </div>
      <div class="filter-body">
        <div class="filter-block">
          <label class="filter-label">Activities</label>
          <div class="filter-activities" id="rep-activities">
            ${["CCA", "ECA"]
              .map(
                (type) => `
                <div class="act-group">
                  <h4>${type}</h4>
                  <div class="act-grid">
                    ${activities
                      .filter((a) => a.type === type)
                      .map(
                        (a) => `<label class="act-check is-on">
                          <input type="checkbox" value="${escapeHtml(a.id)}" checked>
                          <span>${escapeHtml(a.name)}</span>
                        </label>`
                      )
                      .join("") || `<p class="muted">No ${type}s created.</p>`}
                  </div>
                </div>`
              )
              .join("")}
          </div>
          <label class="link-like" id="rep-toggle-all">Deselect all</label>
        </div>
        <div class="filter-block filter-inline">
          <label class="filter-label">From
            <input type="date" class="input" id="rep-from" value="${fromStr}">
          </label>
          <label class="filter-label">To
            <input type="date" class="input" id="rep-to" value="${todayStr()}">
          </label>
          <label class="filter-label">Show
            <select class="input" id="rep-status">
              <option value="all">All records</option>
              <option value="absences" selected>Absences only (with & without reason)</option>
              <option value="late">Lates only</option>
              <option value="present">Present only</option>
            </select>
          </label>
        </div>
      </div>
      <div class="filter-actions">
        <button class="btn btn--primary" id="rep-generate">Generate report</button>
        <button class="btn btn-outline" id="rep-export" disabled>⬇ Export to Excel (.xls)</button>
      </div>
    </div>
    <div id="rep-results"></div>`;

  const results = $("#rep-results");
  const exportBtn = $("#rep-export");

  const allSelected = () => [...$("#rep-activities").querySelectorAll("input:checked")].map((cb) => cb.value);
  const toggleAll = $("#rep-toggle-all");
  toggleAll.addEventListener("click", () => {
    const all = [...$("#rep-activities").querySelectorAll("input")];
    const anyOn = all.some((cb) => cb.checked);
    all.forEach((cb) => {
      cb.checked = !anyOn;
      cb.closest(".act-check").classList.toggle("is-on", !anyOn);
    });
    toggleAll.textContent = anyOn ? "Select all" : "Deselect all";
  });

  $("#rep-generate").addEventListener("click", async () => {
    const ids = allSelected();
    if (!ids.length) {
      toast("Select at least one activity.", "error");
      return;
    }
    const fromDate = $("#rep-from").value;
    const toDate = $("#rep-to").value;
    if (!fromDate || !toDate || fromDate > toDate) {
      toast("Check the date range.", "error");
      return;
    }
    const statusFilter = $("#rep-status").value;

    showLoading(results, "Building report…");
    try {
      const records = await getAttendanceForActivities(ids);
      const inRange = records.filter((r) => r.date >= fromDate && r.date <= toDate);
      const byStatus =
        statusFilter === "all"
          ? inRange
          : statusFilter === "absences"
          ? inRange.filter((r) => r.status === STATUS.ABSENT_VALID || r.status === STATUS.ABSENT_INVALID)
          : inRange.filter((r) => r.status === statusFilter);

      const students = await getStudentsByIds(byStatus.map((r) => r.studentId));
      const studentMap = new Map(students.map((s) => [s.id, s]));
      const activityMap = new Map(ids.map((id) => [id, activities.find((a) => a.id === id)]));

      lastExport = byStatus
        .map((r) => {
          const student = studentMap.get(r.studentId) || {};
          const activity = activityMap.get(r.activityId) || {};
          return {
            Date: r.date,
            Activity: activity.name || r.activityId,
            Type: activity.type || "",
            Student: student.name || "Unknown",
            Grade: student.grade || "",
            Class: student.className || "",
            Status: STATUS_META[r.status]?.label || r.status,
            Reason: r.reason || "",
            Note: r.note || "",
            "Recorded by": r.recordedByName || r.recordedByEmail || "",
            Notified: r.notifiedTo && r.notifiedTo.length ? r.notifiedTo.join(" + ") : "",
          };
        })
        .sort((a, b) => (a.Date + a.Activity + a.Student).localeCompare(b.Date + b.Activity + b.Student));

      renderResults(results, lastExport, activityMap, studentMap, inRange.length);
      exportBtn.disabled = !lastExport.length;
    } catch (err) {
      results.innerHTML = `<div class="empty-state"><p>Couldn't build the report: ${escapeHtml(err.message)}</p></div>`;
    }
  });

  exportBtn.addEventListener("click", () => {
    if (!lastExport || !lastExport.length) return;
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(lastExport);
    ws["!cols"] = [
      { wch: 11 }, { wch: 26 }, { wch: 5 }, { wch: 24 }, { wch: 7 }, { wch: 8 },
      { wch: 24 }, { wch: 34 }, { wch: 30 }, { wch: 22 }, { wch: 14 },
    ];
    XLSX.utils.book_append_sheet(wb, ws, "Attendance");
    XLSX.writeFile(wb, `CCA-ECA-Absence-Report-${todayStr()}.xls`, { bookType: "xls" });
    toast("Report exported", "success");
  });
}

function renderResults(resultsEl, rows, activityMap, studentMap, totalInRange) {
  const absences = rows.filter((r) => r.Status.startsWith("Absent")).length;
  const lates = rows.filter((r) => r.Status === "Late").length;

  resultsEl.innerHTML = `
    <div class="rep-summary">
      <span class="sum sum-total">${rows.length} record${rows.length === 1 ? "" : "s"}</span>
      <span class="sum sum--absent-valid">${absences} absences</span>
      <span class="sum sum--late">${lates} lates</span>
      <span class="sum sum--present">${rows.length - absences - lates} other</span>
    </div>
    <div class="table-card">
      <table class="data-table data-table--report">
        <thead><tr>
          <th>Date</th><th>Activity</th><th>Student</th><th>Grade</th><th>Class</th>
          <th>Status</th><th>Reason</th><th>Recorded by</th><th>Notified</th>
        </tr></thead>
        <tbody>
          ${rows
            .map(
              (r) => `<tr>
                <td>${escapeHtml(r.Date)}</td>
                <td class="cell-strong">${escapeHtml(r.Activity)}</td>
                <td>${escapeHtml(r.Student)}</td>
                <td>${escapeHtml(r.Grade)}</td>
                <td>${escapeHtml(r.Class)}</td>
                <td>${statusBadge(r.Status)}</td>
                <td class="cell-wrap">${escapeHtml(r.Reason || r.Note || "—")}</td>
                <td>${escapeHtml(r["Recorded by"])}</td>
                <td>${escapeHtml(r.Notified || "—")}</td>
              </tr>`
            )
            .join("") || `<tr><td colspan="9" class="table-empty"><p>No records match these filters.</p></td></tr>`}
        </tbody>
      </table>
    </div>`;
}

function statusBadge(statusLabel) {
  const meta = Object.values(STATUS_META).find((m) => m.label === statusLabel);
  return meta ? `<span class="badge badge--${meta.cls}">${escapeHtml(statusLabel)}</span>` : `<span class="badge">${escapeHtml(statusLabel)}</span>`;
}

// ============================================================================
//  Admin views: manage activities (CCAs/ECAs), teachers and students
// ============================================================================
import { session } from "./auth.js";
import {
  listActivities,
  saveActivity,
  deleteActivity,
  setActivityStudents,
  activityTeacherEmails,
  activityTeacherNames,
  getStudentsForActivity,
  getAttendanceMap,
  listUsers,
  createTeacher,
  updateTeacher,
  deleteTeacher,
  createAdmin,
  updateAdmin,
  demoteAdmin,
  getUser,
  listStudents,
  saveStudent,
  deleteStudent,
  syncStudentActivityIds,
} from "./data.js";
import {
  todayStr,
  todayDayNum,
  fmtDateLabel,
  fmtDaysShort,
  escapeHtml,
  toast,
  confirmDialog,
  openDialog,
  closeDialog,
  $,
  showLoading,
  friendlyError,
} from "./ui.js";
import { openImportDialog } from "./import.js";
import { sendEmail, getGmailToken } from "./firebase.js";
import { CONFIG } from "./config.js";

export async function renderAdminView(container, headerEl, initialTab = "activities") {
  headerEl.innerHTML = `
    <h1 class="view-title">Admin</h1>
    <p class="view-sub">Manage CCAs/ECAs, teachers and students</p>`;

  container.innerHTML = `
    <div class="tabs" role="tablist">
      <button class="tab is-active" data-tab="activities" role="tab">Activities</button>
      <button class="tab" data-tab="teachers" role="tab">Teachers</button>
      <button class="tab" data-tab="admins" role="tab">Admins</button>
      <button class="tab" data-tab="students" role="tab">Students</button>
    </div>
    <div id="admin-content"></div>`;

  const content = $("#admin-content");

  container.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      container.querySelectorAll(".tab").forEach((t) => t.classList.toggle("is-active", t === tab));
      openTab(tab.dataset.tab, content);
    });
  });

  const initial = container.querySelector(`.tab[data-tab="${initialTab}"]`);
  if (initial && initialTab !== "activities") initial.click();
  else openTab("activities", content);
}

async function openTab(tab, content) {
  showLoading(content, "Loading…");
  if (tab === "activities") await renderActivitiesTab(content);
  else if (tab === "teachers") await renderTeachersTab(content);
  else if (tab === "admins") await renderAdminsTab(content);
  else if (tab === "students") await renderStudentsTab(content);
}

// ---------------------------------------------------------------------------
//  Attendance due (admin): today's scheduled activities still missing attendance
// ---------------------------------------------------------------------------
export async function renderPendingView(container, headerEl) {
  headerEl.innerHTML = `
    <h1 class="view-title">Attendance due</h1>
    <p class="view-sub">${fmtDateLabel(todayStr())} — activities scheduled today whose attendance is still missing or incomplete</p>`;

  showLoading(container, "Checking today's attendance…");

  const all = await listActivities();
  const today = todayStr();
  const dayNum = todayDayNum();
  const todays = all.filter((a) => (a.days || []).includes(dayNum));

  // An activity counts as "due" when not every enrolled student has a
  // recorded status for today (skipping empty rosters — nothing to mark).
  const due = [];
  for (const a of todays) {
    const students = await getStudentsForActivity(a.id);
    if (!students.length) continue;
    const map = await getAttendanceMap(a.id, today, students.map((s) => s.id));
    const recorded = students.filter((s) => map[s.id] && map[s.id].status).length;
    if (recorded < students.length) due.push({ activity: a, total: students.length, recorded });
  }

  if (!todays.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🗓️</div>
        <h3>No activities today</h3>
        <p>Nothing is scheduled for today, so there's nothing to take attendance for.</p>
      </div>`;
    return;
  }
  if (!due.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🎉</div>
        <h3>All caught up</h3>
        <p>Attendance has been recorded for all ${todays.length} activit${todays.length === 1 ? "y" : "ies"} scheduled today.</p>
      </div>`;
    return;
  }

  // Most urgent first: entirely untaken, then partial, then by time / name.
  due.sort(
    (x, y) =>
      x.recorded - y.recorded ||
      (x.activity.time || "").localeCompare(y.activity.time || "") ||
      (x.activity.name || "").localeCompare(y.activity.name || "")
  );

  container.innerHTML = `
    <div class="table-toolbar">
      <p class="table-hint">${due.length} of ${todays.length} scheduled activit${todays.length === 1 ? "y" : "ies"} today ${due.length === 1 ? "still needs" : "still need"} attendance. Activities with no enrolled students are not shown. Reminders are sent from your own email address.</p>
      <div class="toolbar-actions">
        <button class="btn btn--primary" id="btn-remind-all" type="button">✉ Remind all</button>
      </div>
    </div>
    <div class="table-card">
      <table class="data-table">
        <thead><tr><th>Activity</th><th>Type</th><th>Time</th><th>Teacher(s)</th><th>Attendance</th><th class="th-actions">Actions</th></tr></thead>
        <tbody>${due
          .map(({ activity: a, total, recorded }) => {
            const teachers = activityTeacherNames(a).join(", ");
            const teacherEmails = activityTeacherEmails(a);
            return `<tr>
              <td class="cell-strong">${escapeHtml(a.name)}</td>
              <td><span class="badge badge--${a.type === "CCA" ? "cca" : "eca"}">${escapeHtml(a.type || "CCA")}</span></td>
              <td>${escapeHtml(a.time || "—")}</td>
              <td>${escapeHtml(teachers || "—")}</td>
              <td>${
                recorded === 0
                  ? `<span class="badge badge--absent-invalid">Not taken</span>`
                  : `<span class="badge badge--late">${recorded}/${total} recorded</span>`
              }</td>
              <td class="cell-actions">
                ${
                  teacherEmails.length
                    ? `<button class="btn btn-outline btn-sm" data-act="remind" data-id="${escapeHtml(a.id)}" type="button" title="Email the teacher(s) in charge">✉ Remind</button>`
                    : `<span class="muted" title="No teacher assigned">—</span>`
                }
              </td>
            </tr>`;
          })
          .join("")}
        </tbody>
      </table>
    </div>`;

  $("#btn-remind-all").addEventListener("click", async () => {
    const ok = await confirmDialog({
      title: "Remind all teachers?",
      message: `Send a reminder email to every teacher in charge of the ${due.length} activit${due.length === 1 ? "y" : "ies"} still missing attendance today?`,
      confirmLabel: "Send reminders",
    });
    if (ok) remindTeachers(due, $("#btn-remind-all"), container);
  });
  const tbody = container.querySelector("tbody");
  tbody.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-act='remind']");
    if (!btn) return;
    const item = due.find((d) => d.activity.id === btn.dataset.id);
    if (item) remindTeachers([item], btn, container);
  });
}

// ---------------------------------------------------------------------------
//  Reminder emails (admin → teachers who haven't taken attendance)
// ---------------------------------------------------------------------------
function reminderSubject(count) {
  return `[${CONFIG.schoolName}] Attendance reminder — ${count === 1 ? "1 activity" : `${count} activities`} (${fmtDateLabel(todayStr())})`;
}

function reminderHtml(adminName, activities) {
  const list = activities
    .map((a) => `<li><strong>${escapeHtml(a.name)}</strong> (${escapeHtml(a.type || "CCA")}${a.time ? ` · ${escapeHtml(a.time)}` : ""})</li>`)
    .join("");
  return `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#1f2430">
      <h2 style="color:#3747c9">Attendance reminder</h2>
      <p>Hi,</p>
      <p>This is a reminder that attendance has not been fully recorded yet for the following activit${activities.length === 1 ? "y" : "ies"} on <strong>${escapeHtml(fmtDateLabel(todayStr()))}</strong>:</p>
      <ul>${list}</ul>
      <p>Please open the CCA–ECA Attendance app and complete the register at your earliest convenience. Thank you!</p>
      <p>— ${escapeHtml(adminName || "School admin")}, ${escapeHtml(CONFIG.schoolName)}</p>
      <hr style="border:none;border-top:1px solid #e4e8f2">
      <p style="color:#6b7280;font-size:12px">Sent via the ${escapeHtml(CONFIG.schoolName)} CCA–ECA attendance system.</p>
    </div>`;
}

/**
 * Email reminder(s) to the teachers in charge of the given due items.
 * One email per teacher, covering all their pending activities.
 */
async function remindTeachers(items, btn, container) {
  const byTeacher = new Map();
  for (const { activity } of items) {
    const emails = activityTeacherEmails(activity);
    const names = activityTeacherNames(activity);
    emails.forEach((email, i) => {
      if (!byTeacher.has(email)) byTeacher.set(email, { name: names[i] || email, activities: [] });
      byTeacher.get(email).activities.push({ name: activity.name, type: activity.type, time: activity.time });
    });
  }

  if (!byTeacher.size) {
    toast("None of these activities have a teacher assigned.", "info");
    return;
  }

  const original = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner spinner--sm"></span> Sending…`;
  let sent = 0;
  const failed = [];
  try {
    for (const [email, t] of byTeacher) {
      try {
        await sendEmail({
          from: session.email,
          to: email,
          subject: reminderSubject(t.activities.length),
          html: reminderHtml(session.name, t.activities),
        });
        sent++;
      } catch (err) {
        if (err.code === 403 || /permission/i.test(err.message)) throw err; // stop — needs re-grant
        failed.push(t.name);
      }
    }
    if (sent) toast(sent === 1 ? "Reminder sent" : `Reminders sent to ${sent} teachers`, "success");
    if (failed.length) toast(`Couldn't reach: ${failed.join(", ")}`, "error");
  } catch (err) {
    showEmailPermissionBanner(err, container);
  } finally {
    btn.disabled = false;
    btn.innerHTML = original;
  }
}

function showEmailPermissionBanner(err, container) {
  if ($("#pending-perm")) return;
  const banner = document.createElement("div");
  banner.id = "pending-perm";
  banner.className = "card";
  banner.innerHTML = `
    <h3 style="margin:0 0 6px;font-size:15px;color:#b91c1c">Email permission needed</h3>
    <p style="margin:0 0 12px;font-size:13.5px;color:var(--text-2)">${escapeHtml(err.message || "Google could not send the email.")} Click below to grant the send-email permission, then press Remind again.</p>
    <button class="btn btn--primary btn-sm" id="btn-grant-email" type="button">🔑 Grant email permission</button>`;
  (container || document.querySelector("#view-content") || document.body).appendChild(banner);
  $("#btn-grant-email").addEventListener("click", async () => {
    try {
      await getGmailToken({ force: true, consent: true });
      toast("Permission granted — press Remind again.", "success");
    } catch (e) {
      toast(e.message || "Permission not granted.", "error");
    }
  });
}

// ---------------------------------------------------------------------------
//  Activities
// ---------------------------------------------------------------------------
async function renderActivitiesTab(content) {
  const activities = await listActivities();
  const users = await listUsers();
  const teacherLabel = (a) => activityTeacherNames(a).join(", ");
  const teacherSearchText = (a) => [...activityTeacherNames(a), ...activityTeacherEmails(a)].join(" ").toLowerCase();

  const refreshTab = () => renderActivitiesTab(content);

  content.innerHTML = `
    <div class="table-toolbar">
      <input type="search" class="input input--search" placeholder="Search activities…" aria-label="Search activities">
      <div class="toolbar-actions">
        <button class="btn btn-outline" id="btn-import-activities">⬆ Import (.xls)</button>
        <button class="btn btn--primary" id="btn-add-activity">+ Add activity</button>
      </div>
    </div>
    <div class="table-card">
      <table class="data-table">
        <thead><tr>
          <th>Activity</th><th>Type</th><th>Days</th><th>Time</th><th>Teachers</th><th>Students</th><th class="th-actions">Actions</th>
        </tr></thead>
        <tbody id="act-tbody"></tbody>
      </table>
    </div>`;

  const tbody = $("#act-tbody");

  function renderRows(filter = "") {
    const q = filter.toLowerCase();
    tbody.innerHTML = activities
      .filter((a) => !q || (a.name || "").toLowerCase().includes(q) || (a.type || "").toLowerCase().includes(q) || teacherSearchText(a).includes(q))
      .map(
        (a) => `
        <tr data-id="${escapeHtml(a.id)}">
          <td class="cell-strong">${escapeHtml(a.name)}</td>
          <td><span class="badge badge--${a.type === "CCA" ? "cca" : "eca"}">${escapeHtml(a.type || "CCA")}</span></td>
          <td>${escapeHtml(fmtDaysShort(a.days))}</td>
          <td>${escapeHtml(a.time || "—")}</td>
          <td>${escapeHtml(teacherLabel(a) || "—")}</td>
          <td>${(a.studentIds || []).length}</td>
          <td class="cell-actions">
            <button class="btn btn-outline btn-sm" data-act="edit" title="Edit">✎ Edit</button>
            <button class="btn btn-outline btn-sm" data-act="roster" title="Enroll students">👥 Roster</button>
            <button class="btn btn-outline btn-sm btn--danger-text" data-act="delete" title="Delete">🗑</button>
          </td>
        </tr>`
      )
      .join("") || `<tr><td colspan="7" class="table-empty"><p>No activities found.</p></td></tr>`;
  }

  renderRows();
  content.querySelector(".input--search").addEventListener("input", (e) => renderRows(e.target.value));

  $("#btn-add-activity").addEventListener("click", () => openActivityDialog(null, users, refreshTab));
  $("#btn-import-activities").addEventListener("click", () => openImportDialog("activities", refreshTab));
  tbody.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const row = btn.closest("tr");
    const id = row.dataset.id;
    const activity = activities.find((a) => a.id === id);
    if (btn.dataset.act === "edit") openActivityDialog(activity, users, refreshTab);
    else if (btn.dataset.act === "roster") openRosterDialog(activity, refreshTab);
    else if (btn.dataset.act === "delete") {
      const ok = await confirmDialog({
        title: `Delete "${activity.name}"?`,
        message: "This removes the activity, its roster links and all its attendance records. This cannot be undone.",
        confirmLabel: "Delete activity",
        danger: true,
      });
      if (ok) {
        try {
          await deleteActivity(id);
          activities.splice(activities.indexOf(activity), 1);
          renderRows();
          toast("Activity deleted", "success");
        } catch (err) {
          toast(`Couldn't delete: ${friendlyError(err)}`, "error");
        }
      }
    }
  });
}

let activityCtx = null;
function openActivityDialog(activity, users, onSaved) {
  activityCtx = { activity, onSaved };
  $("#act-dialog-title").textContent = activity ? "Edit activity" : "Add activity";
  $("#act-name").value = activity ? activity.name : "";
  $("#act-type").value = activity ? activity.type : "CCA";
  $("#act-time").value = activity ? activity.time || "" : "";

  const days = activity ? activity.days || [] : [];
  const daysWrap = $("#act-days");
  daysWrap.innerHTML = [1, 2, 3, 4, 5, 6, 7]
    .map((d) => `<label class="day-cb ${days.includes(d) ? "is-on" : ""}"><input type="checkbox" value="${d}" ${days.includes(d) ? "checked" : ""}><span>${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][d - 1]}</span></label>`)
    .join("");
  daysWrap.querySelectorAll("input").forEach((cb) =>
    cb.addEventListener("change", () => cb.closest(".day-cb").classList.toggle("is-on", cb.checked))
  );

  const current = new Set(activityTeacherEmails(activity));
  const picker = $("#act-teachers");
  picker.innerHTML = users.length
    ? `<div class="act-grid">` +
      users
        .map(
          (u) => `<label class="act-check ${current.has(u.id) ? "is-on" : ""}">
            <input type="checkbox" value="${escapeHtml(u.id)}" ${current.has(u.id) ? "checked" : ""}>
            <span>${escapeHtml(u.name || u.id)}<small>${escapeHtml(u.id)}${u.role === "admin" ? " · admin" : ""}</small></span>
          </label>`
        )
        .join("") +
      `</div>`
    : `<p class="muted">No teachers yet — add them in the Teachers tab first.</p>`;
  picker.querySelectorAll("input").forEach((cb) =>
    cb.addEventListener("change", () => cb.closest(".act-check").classList.toggle("is-on", cb.checked))
  );

  $("#act-error").hidden = true;
  openDialog($("#dialog-activity"));
  setTimeout(() => $("#act-name").focus(), 50);
}

$("#act-save").addEventListener("click", async () => {
  if (!activityCtx) return;
  const name = $("#act-name").value.trim();
  if (!name) {
    $("#act-error").textContent = "Activity name is required.";
    $("#act-error").hidden = false;
    return;
  }
  const days = [...$("#act-days").querySelectorAll("input:checked")].map((cb) => Number(cb.value));
  const teacherEmails = [...$("#act-teachers").querySelectorAll("input:checked")].map((cb) => cb.value);
  const users = await listUsers();
  const byEmail = new Map(users.map((u) => [u.id, u]));
  const teachers = teacherEmails.map((em) => byEmail.get(em)).filter(Boolean);

  const btn = $("#act-save");
  btn.disabled = true;
  try {
    const id = await saveActivity(
      {
        name,
        type: $("#act-type").value,
        days: days.length ? days : [1, 2, 3, 4, 5],
        time: $("#act-time").value,
        teacherIds: teachers.map((t) => t.id),
        teacherNames: teachers.map((t) => t.name || t.id),
        // Clear the legacy singular fields so removed teachers don't linger.
        teacherId: "",
        teacherName: "",
      },
      activityCtx.activity ? activityCtx.activity.id : null
    );
    closeDialog($("#dialog-activity"));
    toast(activityCtx.activity ? "Activity updated" : "Activity added", "success");
    activityCtx.onSaved();
    activityCtx = null;
  } catch (err) {
    $("#act-error").textContent = `Couldn't save: ${friendlyError(err)}`;
    $("#act-error").hidden = false;
  } finally {
    btn.disabled = false;
  }
});

$("#act-cancel").addEventListener("click", () => {
  closeDialog($("#dialog-activity"));
  activityCtx = null;
});

let rosterCtx = null;
async function openRosterDialog(activity, onSaved) {
  rosterCtx = { activityId: activity.id, onSaved };
  $("#roster-title").textContent = `Enroll students — ${activity.name}`;
  const students = await listStudents();
  const enrolled = new Set(activity.studentIds || []);

  const list = $("#roster-list");
  const render = (q = "") => {
    const filter = q.toLowerCase();
    list.innerHTML = students
      .filter((s) => !filter || (s.name || "").toLowerCase().includes(filter) || (s.grade || "").toLowerCase().includes(filter))
      .map(
        (s) => `
        <label class="check-row roster-item ${enrolled.has(s.id) ? "is-checked" : ""}">
          <input type="checkbox" value="${escapeHtml(s.id)}" ${enrolled.has(s.id) ? "checked" : ""}>
          <span><strong>${escapeHtml(s.name)}</strong><br><small>${escapeHtml([s.grade, s.className].filter(Boolean).join(" · ") || "—")}</small></span>
        </label>`
      )
      .join("") || `<p class="table-empty">No students match.</p>`;
  };
  render();
  $("#roster-search").value = "";
  $("#roster-search").oninput = (e) => render(e.target.value);
  $("#roster-list").onchange = (e) => {
    if (e.target.matches("input[type=checkbox]")) e.target.closest(".roster-item").classList.toggle("is-checked", e.target.checked);
  };
  openDialog($("#dialog-roster"));
}

$("#roster-save").addEventListener("click", async () => {
  if (!rosterCtx) return;
  const ids = [...$("#roster-list").querySelectorAll("input:checked")].map((cb) => cb.value);
  const btn = $("#roster-save");
  btn.disabled = true;
  try {
    await setActivityStudents(rosterCtx.activityId, ids);
    closeDialog($("#dialog-roster"));
    toast("Roster updated", "success");
    rosterCtx.onSaved();
    rosterCtx = null;
  } catch (err) {
    toast(`Couldn't save roster: ${friendlyError(err)}`, "error");
  } finally {
    btn.disabled = false;
  }
});

$("#roster-cancel").addEventListener("click", () => {
  closeDialog($("#dialog-roster"));
  rosterCtx = null;
});

// ---------------------------------------------------------------------------
//  Teachers
// ---------------------------------------------------------------------------
async function renderTeachersTab(content) {
  const users = await listUsers();
  const teachers = users.filter((u) => u.role === "teacher");
  const activities = await listActivities();

  content.innerHTML = `
    <div class="table-toolbar">
      <p class="table-hint">Only these email addresses can sign in to the app. Teachers are whitelisted here.</p>
      <div class="toolbar-actions">
        <button class="btn btn-outline" id="btn-import-teachers">⬆ Import (.xls)</button>
        <button class="btn btn--primary" id="btn-add-teacher">+ Add teacher</button>
      </div>
    </div>
    <div class="table-card">
      <table class="data-table">
        <thead><tr><th>Name</th><th>Email</th><th>Activities</th><th class="th-actions">Actions</th></tr></thead>
        <tbody id="tch-tbody"></tbody>
      </table>
    </div>`;

  const tbody = $("#tch-tbody");
  tbody.innerHTML = teachers
    .map((t) => {
      const count = activities.filter((a) => activityTeacherEmails(a).includes(t.id)).length;
      return `
      <tr data-email="${escapeHtml(t.id)}">
        <td class="cell-strong">${escapeHtml(t.name || "—")}</td>
        <td>${escapeHtml(t.id)}</td>
        <td>${count}</td>
        <td class="cell-actions">
          <button class="btn btn-outline btn-sm" data-act="edit">✎ Edit</button>
          ${t.id === session.email ? `<span class="muted">(you)</span>` : `<button class="btn btn-outline btn-sm btn--danger-text" data-act="delete">🗑</button>`}
        </td>
      </tr>`;
    })
    .join("") || `<tr><td colspan="4" class="table-empty"><p>No teachers yet. Add the first one to whitelist their email.</p></td></tr>`;

  $("#btn-add-teacher").addEventListener("click", () => openUserDialog({ mode: "teacher", user: null, onSaved: () => renderTeachersTab(content) }));
  $("#btn-import-teachers").addEventListener("click", () => openImportDialog("teachers", () => renderTeachersTab(content)));
  tbody.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const email = btn.closest("tr").dataset.email;
    const teacher = teachers.find((t) => t.id === email);
    if (btn.dataset.act === "edit") openUserDialog({ mode: "teacher", user: teacher, onSaved: () => renderTeachersTab(content) });
    else if (btn.dataset.act === "delete") {
      const ok = await confirmDialog({
        title: `Remove ${teacher.name || teacher.id}?`,
        message: "This teacher will be removed and unassigned from all activities. They will no longer be able to sign in.",
        confirmLabel: "Remove teacher",
        danger: true,
      });
      if (ok) {
        try {
          await deleteTeacher(email);
          toast("Teacher removed", "success");
          renderTeachersTab(content);
        } catch (err) {
          toast(`Couldn't remove: ${friendlyError(err)}`, "error");
        }
      }
    }
  });
}

// ---------------------------------------------------------------------------
//  Admins (manage administrators, stored in the users collection like teachers)
// ---------------------------------------------------------------------------
async function renderAdminsTab(content) {
  const users = await listUsers();
  const admins = users.filter((u) => u.role === "admin");

  content.innerHTML = `
    <div class="table-toolbar">
      <p class="table-hint">Administrators have full control: activities, teachers, students and reports. Administrators are stored as user records, just like teachers.</p>
      <div class="toolbar-actions">
        <button class="btn btn--primary" id="btn-add-admin">+ Add administrator</button>
      </div>
    </div>
    <div class="table-card">
      <table class="data-table">
        <thead><tr><th>Name</th><th>Email</th><th class="th-actions">Actions</th></tr></thead>
        <tbody id="adm-tbody"></tbody>
      </table>
    </div>`;

  const tbody = $("#adm-tbody");
  const canDemote = admins.length > 1; // never remove the last administrator
  tbody.innerHTML = admins
    .map(
      (a) => `
      <tr data-email="${escapeHtml(a.id)}">
        <td class="cell-strong">${escapeHtml(a.name || "—")}</td>
        <td>${escapeHtml(a.id)}</td>
        <td class="cell-actions">
          <button class="btn btn-outline btn-sm" data-act="edit">✎ Edit</button>
          ${a.id === session.email
            ? `<span class="muted">(you)</span>`
            : canDemote
              ? `<button class="btn btn-outline btn-sm btn--danger-text" data-act="demote" title="Demote to teacher">↩ Demote</button>`
              : `<span class="muted">last admin</span>`}
        </td>
      </tr>`
    )
    .join("") || `<tr><td colspan="3" class="table-empty"><p>No administrators yet.</p></td></tr>`;

  $("#btn-add-admin").addEventListener("click", () => openUserDialog({ mode: "admin", user: null, onSaved: () => renderAdminsTab(content) }));
  tbody.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const email = btn.closest("tr").dataset.email;
    const admin = admins.find((a) => a.id === email);
    if (btn.dataset.act === "edit") openUserDialog({ mode: "admin", user: admin, onSaved: () => renderAdminsTab(content) });
    else if (btn.dataset.act === "demote") {
      const ok = await confirmDialog({
        title: `Demote ${admin.name || admin.id}?`,
        message: "They will become a regular teacher — they keep access to the app but lose admin controls.",
        confirmLabel: "Demote to teacher",
        danger: true,
      });
      if (ok) {
        try {
          await demoteAdmin(email);
          toast("Administrator demoted to teacher", "success");
          renderAdminsTab(content);
        } catch (err) {
          toast(`Couldn't demote: ${friendlyError(err)}`, "error");
        }
      }
    }
  });
}

// ---------------------------------------------------------------------------
//  Shared add/edit dialog for teachers and admins
// ---------------------------------------------------------------------------
let userCtx = null; // { mode: 'teacher' | 'admin', user, onSaved }

function openUserDialog({ mode, user, onSaved }) {
  userCtx = { mode, user, onSaved };
  const isAdminMode = mode === "admin";
  $("#tch-dialog-title").textContent = user
    ? isAdminMode ? "Edit administrator" : "Edit teacher"
    : isAdminMode ? "Add administrator" : "Add teacher";
  $("#tch-dialog-sub").textContent = isAdminMode
    ? "Adding an email makes them an Administrator with full control of the app. Existing teachers are promoted."
    : "Adding a teacher's email whitelists it — they'll be able to sign in.";
  $("#tch-name").value = user ? user.name || "" : "";
  $("#tch-email").value = user ? user.id : "";
  $("#tch-email").disabled = !!user;
  $("#tch-error").hidden = true;
  openDialog($("#dialog-teacher"));
  setTimeout(() => $("#tch-name").focus(), 50);
}

$("#tch-save").addEventListener("click", async () => {
  if (!userCtx) return;
  const { mode } = userCtx;
  const isAdminMode = mode === "admin";
  const name = $("#tch-name").value.trim();
  const email = $("#tch-email").value.trim().toLowerCase();
  if (!name || !email) {
    $("#tch-error").textContent = "Name and email are required.";
    $("#tch-error").hidden = false;
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    $("#tch-error").textContent = "That email address doesn't look valid.";
    $("#tch-error").hidden = false;
    return;
  }
  if (!userCtx.user) {
    const existing = await getUser(email);
    if (existing && existing.role === "admin") {
      $("#tch-error").textContent = "This account is already an administrator.";
      $("#tch-error").hidden = false;
      return;
    }
    if (existing && mode === "teacher") {
      $("#tch-error").textContent = "A user with this email already exists.";
      $("#tch-error").hidden = false;
      return;
    }
    // admin mode + existing teacher → promote; no existing user → create
  }
  const btn = $("#tch-save");
  btn.disabled = true;
  try {
    if (userCtx.user) {
      if (isAdminMode) await updateAdmin(email, { name });
      else await updateTeacher(email, { name });
    } else if (isAdminMode) {
      await createAdmin({ name, email });
    } else {
      await createTeacher({ name, email });
    }
    closeDialog($("#dialog-teacher"));
    toast(
      userCtx.user
        ? isAdminMode ? "Administrator updated" : "Teacher updated"
        : isAdminMode ? "Administrator added — they have full access" : "Teacher added — they can now sign in",
      "success"
    );
    userCtx.onSaved();
    userCtx = null;
  } catch (err) {
    $("#tch-error").textContent = `Couldn't save: ${friendlyError(err)}`;
    $("#tch-error").hidden = false;
  } finally {
    btn.disabled = false;
  }
});

$("#tch-cancel").addEventListener("click", () => {
  closeDialog($("#dialog-teacher"));
  userCtx = null;
});

// ---------------------------------------------------------------------------
//  Students
// ---------------------------------------------------------------------------
async function renderStudentsTab(content) {
  const students = await listStudents();
  const activities = await listActivities();

  content.innerHTML = `
    <div class="table-toolbar">
      <input type="search" class="input input--search" placeholder="Search students…" aria-label="Search students">
      <div class="toolbar-actions">
        <button class="btn btn-outline" id="btn-import-students">⬆ Import (.xls)</button>
        <button class="btn btn--primary" id="btn-add-student">+ Add student</button>
      </div>
    </div>
    <div class="table-card">
      <table class="data-table">
        <thead><tr>
          <th>Name</th><th>Grade</th><th>Class</th><th>Parent email</th><th>CT email</th><th>Activities</th><th class="th-actions">Actions</th>
        </tr></thead>
        <tbody id="stu-tbody"></tbody>
      </table>
    </div>`;

  const tbody = $("#stu-tbody");

  function renderRows(filter = "") {
    const q = filter.toLowerCase();
    tbody.innerHTML = students
      .filter((s) => !q || (s.name || "").toLowerCase().includes(q) || (s.grade || "").toLowerCase().includes(q) || (s.className || "").toLowerCase().includes(q))
      .map(
        (s) => `
        <tr data-id="${escapeHtml(s.id)}">
          <td class="cell-strong">${escapeHtml(s.name)}</td>
          <td>${escapeHtml(s.grade || "—")}</td>
          <td>${escapeHtml(s.className || "—")}</td>
          <td>${escapeHtml(s.parentEmail || "—")}</td>
          <td>${escapeHtml(s.ctEmail || "—")}</td>
          <td>${(s.activityIds || []).length}</td>
          <td class="cell-actions">
            <button class="btn btn-outline btn-sm" data-act="edit">✎ Edit</button>
            <button class="btn btn-outline btn-sm btn--danger-text" data-act="delete">🗑</button>
          </td>
        </tr>`
      )
      .join("") || `<tr><td colspan="7" class="table-empty"><p>No students found.</p></td></tr>`;
  }

  renderRows();
  content.querySelector(".input--search").addEventListener("input", (e) => renderRows(e.target.value));

  $("#btn-add-student").addEventListener("click", () => openStudentDialog(null, activities, () => renderStudentsTab(content)));
  $("#btn-import-students").addEventListener("click", () => openImportDialog("students", () => renderStudentsTab(content)));
  tbody.addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const id = btn.closest("tr").dataset.id;
    const student = students.find((s) => s.id === id);
    if (btn.dataset.act === "edit") openStudentDialog(student, activities, () => renderStudentsTab(content));
    else if (btn.dataset.act === "delete") {
      const ok = await confirmDialog({
        title: `Delete ${student.name}?`,
        message: "The student will be removed from all activities and their attendance records will be deleted.",
        confirmLabel: "Delete student",
        danger: true,
      });
      if (ok) {
        try {
          await deleteStudent(id);
          students.splice(students.indexOf(student), 1);
          renderRows();
          toast("Student deleted", "success");
        } catch (err) {
          toast(`Couldn't delete: ${friendlyError(err)}`, "error");
        }
      }
    }
  });
}

let studentCtx = null;
function openStudentDialog(student, activities, onSaved) {
  studentCtx = { student, onSaved };
  $("#stu-dialog-title").textContent = student ? "Edit student" : "Add student";
  $("#stu-name").value = student ? student.name : "";
  $("#stu-grade").value = student ? student.grade || "" : "";
  $("#stu-class").value = student ? student.className || "" : "";
  $("#stu-parent").value = student ? student.parentEmail || "" : "";
  $("#stu-ct").value = student ? student.ctEmail || "" : "";

  const enrolled = new Set(student ? student.activityIds || [] : []);
  const groups = {
    CCA: activities.filter((a) => a.type === "CCA"),
    ECA: activities.filter((a) => a.type === "ECA"),
  };
  $("#stu-acts").innerHTML = ["CCA", "ECA"]
    .map(
      (type) => `
      <div class="act-group">
        <h4>${type}</h4>
        <div class="act-grid">
          ${groups[type]
            .map(
              (a) => `<label class="act-check ${enrolled.has(a.id) ? "is-on" : ""}">
                <input type="checkbox" value="${escapeHtml(a.id)}" ${enrolled.has(a.id) ? "checked" : ""}>
                <span>${escapeHtml(a.name)}</span>
              </label>`
            )
            .join("") || `<p class="muted">No ${type}s created yet.</p>`}
        </div>
      </div>`
    )
    .join("");

  $("#stu-acts").querySelectorAll("input").forEach((cb) => cb.addEventListener("change", () => cb.closest(".act-check").classList.toggle("is-on", cb.checked)));
  $("#stu-error").hidden = true;
  openDialog($("#dialog-student"));
  setTimeout(() => $("#stu-name").focus(), 50);
}

$("#stu-save").addEventListener("click", async () => {
  if (!studentCtx) return;
  const name = $("#stu-name").value.trim();
  if (!name) {
    $("#stu-error").textContent = "Student name is required.";
    $("#stu-error").hidden = false;
    return;
  }
  const emails = ["#stu-parent", "#stu-ct"].map((sel) => $(sel).value.trim().toLowerCase());
  for (const em of emails) {
    if (em && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
      $("#stu-error").textContent = "One of the email addresses doesn't look valid.";
      $("#stu-error").hidden = false;
      return;
    }
  }

  const before = studentCtx.student ? studentCtx.student.activityIds || [] : [];
  const after = [...$("#stu-acts").querySelectorAll("input:checked")].map((cb) => cb.value);

  const btn = $("#stu-save");
  btn.disabled = true;
  try {
    const id = studentCtx.student ? studentCtx.student.id : null;
    const savedId = await saveStudent(
      {
        name,
        grade: $("#stu-grade").value.trim(),
        className: $("#stu-class").value.trim(),
        parentEmail: $("#stu-parent").value.trim().toLowerCase() || "",
        ctEmail: $("#stu-ct").value.trim().toLowerCase() || "",
        activityIds: after,
      },
      id
    );
    await syncStudentActivityIds(savedId, before, after);
    closeDialog($("#dialog-student"));
    toast(studentCtx.student ? "Student updated" : "Student added", "success");
    studentCtx.onSaved();
    studentCtx = null;
  } catch (err) {
    $("#stu-error").textContent = `Couldn't save: ${friendlyError(err)}`;
    $("#stu-error").hidden = false;
  } finally {
    btn.disabled = false;
  }
});

$("#stu-cancel").addEventListener("click", () => {
  closeDialog($("#dialog-student"));
  studentCtx = null;
});

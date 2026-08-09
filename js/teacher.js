// ============================================================================
//  Teacher views: today's attendance + personal history + email notifications
// ============================================================================
import { session } from "./auth.js";
import {
  listActivities,
  listActivitiesByTeacher,
  activityTeacherEmails,
  getStudentsForActivity,
  getAttendanceMap,
  getActivityAttendance,
  getStudentsByIds,
  saveAttendance,
  saveAttendanceBatch,
  deleteAttendanceFor,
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
  STATUS,
  STATUS_META,
  ABSENT_STATUSES,
  $,
  showLoading,
  friendlyError,
} from "./ui.js";
import { sendEmail, getGmailToken } from "./firebase.js";
import { CONFIG } from "./config.js";

// ---------------------------------------------------------------------------
//  Today's attendance
// ---------------------------------------------------------------------------
export async function renderAttendanceView(container, headerEl) {
  headerEl.innerHTML = `
    <h1 class="view-title">Today's attendance</h1>
    <p class="view-sub">${fmtDateLabel(todayStr())} — sessions scheduled for today</p>`;

  showLoading(container, "Loading today's sessions…");

  const all = await listActivitiesByTeacher(session.email);
  const mine = all.filter((a) => activityTeacherEmails(a).includes(session.email));
  const todays = mine.filter((a) => (a.days || []).includes(todayDayNum()));

  if (!todays.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🗓️</div>
        <h3>No sessions today</h3>
        <p>None of your CCAs/ECAs are scheduled today. You'll see your roster here on the day of each session.</p>
        ${mine.length ? `<p class="empty-hint">Your activities: ${escapeHtml(mine.map((a) => a.name).join(", "))}</p>` : ""}
      </div>`;
    return;
  }

  container.innerHTML = "";
  for (const activity of todays) {
    await renderActivityCard(container, activity);
  }
}

async function renderActivityCard(container, activity) {
  const students = await getStudentsForActivity(activity.id);
  const date = todayStr();
  const savedMap = await getAttendanceMap(activity.id, date, students.map((s) => s.id));

  // Local working state per student.
  const state = new Map();
  for (const s of students) {
    const rec = savedMap[s.id];
    state.set(s.id, rec ? { status: rec.status, reason: rec.reason || "", note: rec.note || "", notifiedTo: rec.notifiedTo || [] } : null);
  }

  const card = document.createElement("section");
  card.className = "card activity-card";
  card.dataset.activityId = activity.id;

  const head = document.createElement("div");
  head.className = "activity-head";
  head.innerHTML = `
    <div class="activity-id">
      <span class="badge badge--${activity.type === "CCA" ? "cca" : "eca"}">${escapeHtml(activity.type || "CCA")}</span>
      <h2 class="activity-name">${escapeHtml(activity.name)}</h2>
      <p class="activity-meta">${escapeHtml(fmtDaysShort(activity.days))} · ${escapeHtml(activity.time || "—")}</p>
    </div>
    <div class="activity-tools">
      <button class="btn btn-outline btn-sm" data-action="all-present" title="Mark every student present">All present</button>
      <button class="btn btn-outline btn-sm" data-action="all-absent" title="Mark every student absent">All absent</button>
      <button class="btn btn-outline btn-sm btn--danger-text" data-action="reset">Reset</button>
    </div>`;
  card.appendChild(head);

  const summary = document.createElement("div");
  summary.className = "activity-summary";
  card.appendChild(summary);

  if (!students.length) {
    const empty = document.createElement("div");
    empty.className = "table-empty";
    empty.innerHTML = `<p>No students enrolled yet — ask an admin to add students to this activity.</p>`;
    card.appendChild(empty);
    container.appendChild(card);
    renderSummary(summary, state, students.length);
    return;
  }

  const table = document.createElement("table");
  table.className = "att-table";
  const tbody = document.createElement("tbody");

  for (const student of students) {
    const tr = document.createElement("tr");
    tr.className = "att-row";
    tr.dataset.sid = student.id;

    const studentCell = document.createElement("td");
    studentCell.className = "att-student";
    const metaBits = [student.grade, student.className].filter(Boolean).join(" · ");
    studentCell.innerHTML = `
      <div class="att-name">${escapeHtml(student.name)}</div>
      ${metaBits ? `<div class="att-meta">${escapeHtml(metaBits)}</div>` : ""}
      <div class="att-reason" hidden></div>`;

    const stampCell = document.createElement("td");
    stampCell.className = "att-stamps";
    const stampTpl = {
      [STATUS.PRESENT]: { short: "P", label: "Present" },
      [STATUS.LATE]: { short: "L", label: "Late" },
      [STATUS.ABSENT_VALID]: { short: "A", label: "Absent · valid" },
      [STATUS.ABSENT_INVALID]: { short: "A", label: "Absent · no reason" },
    };
    for (const [status, meta] of Object.entries(stampTpl)) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `stamp stamp--${STATUS_META[status].cls}`;
      btn.dataset.status = status;
      btn.title = STATUS_META[status].label;
      btn.innerHTML = `<span class="stamp-short">${meta.short}</span><span class="stamp-label">${escapeHtml(meta.label)}</span>`;
      stampCell.appendChild(btn);
    }

    const notifyCell = document.createElement("td");
    notifyCell.className = "att-notify";
    notifyCell.innerHTML = `<button type="button" class="btn btn-outline btn-sm btn-notify" hidden><span class="btn-icon">✉</span> Notify</button>`;
    tr.appendChild(studentCell);
    tr.appendChild(stampCell);
    tr.appendChild(notifyCell);
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  card.appendChild(table);
  container.appendChild(card);

  // Wire up interactions
  const refresh = () => {
    for (const student of students) {
      const st = state.get(student.id);
      const tr = card.querySelector(`tr[data-sid="${student.id}"]`);
      if (!tr) continue;
      const stamps = tr.querySelectorAll(".stamp");
      for (const s of stamps) s.classList.toggle("is-active", s.dataset.status === (st ? st.status : ""));
      const reasonEl = tr.querySelector(".att-reason");
      if (st && st.status === STATUS.ABSENT_VALID && st.reason) {
        reasonEl.textContent = `Reason: ${st.reason}${st.note ? ` — ${st.note}` : ""}`;
        reasonEl.hidden = false;
      } else {
        reasonEl.textContent = "";
        reasonEl.hidden = true;
      }
      const notifyBtn = tr.querySelector(".btn-notify");
      const absentish = st && ABSENT_STATUSES.includes(st.status);
      if (notifyBtn) {
        notifyBtn.hidden = !absentish;
        notifyBtn.classList.toggle("is-done", !!(st && st.notifiedTo && st.notifiedTo.length));
        notifyBtn.innerHTML = st && st.notifiedTo && st.notifiedTo.length
          ? `<span class="btn-icon">✓</span> Sent`
          : `<span class="btn-icon">✉</span> Notify`;
      }
    }
    renderSummary(summary, state, students.length);
  };

  async function applyStatus(studentId, status, reason, note) {
    if (card.dataset.saving) return;
    card.dataset.saving = "1";
    const tr = card.querySelector(`tr[data-sid="${studentId}"]`);
    const stamps = tr ? tr.querySelectorAll(".stamp") : [];
    for (const s of stamps) s.classList.add("is-saving");
    try {
      await saveAttendance(activity.id, studentId, date, {
        status,
        reason: reason || null,
        note: note || null,
        recordedByEmail: session.email,
        recordedByName: session.name,
      });
      state.set(studentId, { status, reason: reason || "", note: note || "", notifiedTo: state.get(studentId)?.notifiedTo || [] });
      refresh();
    } catch (err) {
      toast(`Couldn't save attendance: ${friendlyError(err)}`, "error");
    } finally {
      delete card.dataset.saving;
      for (const s of stamps) s.classList.remove("is-saving");
    }
  }

  async function markAll(status, reason, note) {
    if (card.dataset.saving) return;
    card.dataset.saving = "1";
    try {
      const writes = students.map((s) => ({
        studentId: s.id,
        status,
        reason: reason || null,
        note: note || null,
        recordedByEmail: session.email,
        recordedByName: session.name,
      }));
      await saveAttendanceBatch(activity.id, date, writes);
      for (const s of students) {
        state.set(s.id, { status, reason: reason || "", note: note || "", notifiedTo: state.get(s.id)?.notifiedTo || [] });
      }
      refresh();
      toast(status === STATUS.PRESENT ? "All students marked present" : "All students marked absent", "success");
    } catch (err) {
      toast(`Couldn't save attendance: ${friendlyError(err)}`, "error");
    } finally {
      delete card.dataset.saving;
    }
  }

  card.addEventListener("click", async (e) => {
    const stamp = e.target.closest(".stamp");
    if (stamp) {
      const tr = stamp.closest("tr");
      const status = stamp.dataset.status;
      if (status === STATUS.ABSENT_VALID) {
        openReasonDialog({
          activity,
          studentId: tr.dataset.sid,
          studentName: tr.querySelector(".att-name").textContent,
          current: state.get(tr.dataset.sid) || {},
          onSubmit: (reason, note) => applyStatus(tr.dataset.sid, STATUS.ABSENT_VALID, reason, note),
        });
      } else {
        applyStatus(tr.dataset.sid, status, null, null);
      }
      return;
    }
    const actionBtn = e.target.closest("[data-action]");
    if (actionBtn) {
      const action = actionBtn.dataset.action;
      if (action === "all-present") {
        markAll(STATUS.PRESENT);
      } else if (action === "all-absent") {
        const ok = await confirmDialog({
          title: "Mark everyone absent?",
          message: `All ${students.length} enrolled students will be marked absent without a reason. You can edit individual students afterwards.`,
          confirmLabel: "Mark all absent",
          danger: true,
        });
        if (ok) markAll(STATUS.ABSENT_INVALID, null, null);
      } else if (action === "reset") {
        const ok = await confirmDialog({
          title: "Reset today's attendance?",
          message: "All records for this activity today will be deleted.",
          confirmLabel: "Reset",
          danger: true,
        });
        if (ok) {
          try {
            await deleteAttendanceFor(activity.id, date, students.map((s) => s.id));
            state.clear();
            for (const s of students) state.set(s.id, null);
            refresh();
            toast("Attendance reset for today", "success");
          } catch (err) {
            toast(`Couldn't reset: ${friendlyError(err)}`, "error");
          }
        }
      }
      return;
    }
    const notifyBtn = e.target.closest(".btn-notify");
    if (notifyBtn) {
      const tr = notifyBtn.closest("tr");
      const studentId = tr.dataset.sid;
      const student = students.find((s) => s.id === studentId);
      const st = state.get(studentId) || {};
      openNotifyDialog({
        activity,
        student,
        date,
        record: { ...st, status: st.status },
        onSent: (notifiedTo) => {
          state.set(studentId, { ...(state.get(studentId) || {}), notifiedTo });
          refresh();
        },
      });
    }
  });

  refresh();
}

function renderSummary(summaryEl, state, total) {
  const counts = { present: 0, late: 0, absent_valid: 0, absent_invalid: 0 };
  let recorded = 0;
  for (const st of state.values()) {
    if (st && st.status) {
      counts[st.status] = (counts[st.status] || 0) + 1;
      recorded++;
    }
  }
  const parts = [
    `<span class="sum sum--present">${counts.present} present</span>`,
    `<span class="sum sum--late">${counts.late} late</span>`,
    `<span class="sum sum--absent-valid">${counts.absent_valid} absent (valid)</span>`,
    `<span class="sum sum--absent-invalid">${counts.absent_invalid} absent (no reason)</span>`,
  ];
  summaryEl.innerHTML = `<span class="sum-total">${recorded} of ${total} recorded</span>${parts.join("")}`;
}

// ---------------------------------------------------------------------------
//  History
// ---------------------------------------------------------------------------
export async function renderHistoryView(container, headerEl) {
  headerEl.innerHTML = `
    <h1 class="view-title">My history</h1>
    <p class="view-sub">Past attendance records for your CCAs/ECAs</p>`;

  showLoading(container, "Loading your records…");

  const mine = (await listActivitiesByTeacher(session.email)).filter((a) => activityTeacherEmails(a).includes(session.email));
  if (!mine.length) {
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon">🗂️</div>
        <h3>No activities assigned</h3>
        <p>You don't lead any CCAs/ECAs yet. Ask an admin to assign you to activities.</p>
      </div>`;
    return;
  }

  container.innerHTML = "";
  for (const activity of mine) {
    const records = await getActivityAttendance(activity.id);

    const section = document.createElement("section");
    section.className = "card";
    section.innerHTML = `
      <div class="history-head">
        <span class="badge badge--${activity.type === "CCA" ? "cca" : "eca"}">${escapeHtml(activity.type || "CCA")}</span>
        <h2>${escapeHtml(activity.name)}</h2>
        <span class="history-count">${records.length} record${records.length === 1 ? "" : "s"}</span>
      </div>`;
    container.appendChild(section);

    if (!records.length) {
      section.insertAdjacentHTML("beforeend", `<div class="table-empty"><p>No attendance has been recorded yet.</p></div>`);
      continue;
    }

    // Group records by date, newest first.
    const byDate = new Map();
    for (const r of records) {
      if (!byDate.has(r.date)) byDate.set(r.date, []);
      byDate.get(r.date).push(r);
    }
    const dates = [...byDate.keys()].sort().reverse();

    const students = await getStudentsByIds(records.map((r) => r.studentId));
    const nameById = new Map(students.map((s) => [s.id, s]));

    for (const date of dates) {
      const dayRecords = byDate.get(date);
      const counts = { present: 0, late: 0, absent_valid: 0, absent_invalid: 0 };
      for (const r of dayRecords) if (counts[r.status] !== undefined) counts[r.status]++;

      const dayBlock = document.createElement("div");
      dayBlock.className = "history-day";
      const dayHead = document.createElement("div");
      dayHead.className = "history-day-head";
      dayHead.innerHTML = `
        <h3>${fmtDateLabel(date)}</h3>
        <div class="chips">
          ${Object.entries(counts)
            .map(([k, v]) => `<span class="chip chip--${k}">${v} ${k.replace("_", " ")}</span>`)
            .join("")}
        </div>`;
      dayBlock.appendChild(dayHead);

      const table = document.createElement("table");
      table.className = "att-table att-table--compact";
      const tbody = document.createElement("tbody");
      for (const r of dayRecords) {
        const student = nameById.get(r.studentId) || { name: "Unknown student" };
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td class="att-student">
            <div class="att-name">${escapeHtml(student.name)}</div>
            ${student.grade ? `<div class="att-meta">${escapeHtml([student.grade, student.className].filter(Boolean).join(" · "))}</div>` : ""}
          </td>
          <td>${statusBadgeHtml(r.status)}</td>
          <td class="att-note">${escapeHtml(r.reason ? "Reason: " + r.reason + (r.note ? " — " + r.note : "") : (r.note || "—"))}</td>
          <td class="att-meta-cell">${escapeHtml(r.recordedByName || r.recordedByEmail || "—")}${r.recordedAt ? ` · ${escapeHtml(fmtTimeOfDay(r.recordedAt))}` : ""}</td>
          <td class="att-notify">
            ${ABSENT_STATUSES.includes(r.status)
              ? `<button type="button" class="btn btn-outline btn-sm btn-notify" data-date="${escapeHtml(date)}" data-sid="${escapeHtml(r.studentId)}">
                   <span class="btn-icon">${r.notifiedTo && r.notifiedTo.length ? "✓" : "✉"}</span> ${r.notifiedTo && r.notifiedTo.length ? "Sent" : "Notify"}
                 </button>`
              : ""}
          </td>`;
        tbody.appendChild(tr);
      }
      table.appendChild(tbody);
      dayBlock.appendChild(table);

      // Wire up notify buttons for this date block.
      dayBlock.addEventListener("click", (e) => {
        const btn = e.target.closest(".btn-notify");
        if (!btn) return;
        const record = dayRecords.find((r) => r.studentId === btn.dataset.sid);
        if (!record) return;
        const student = nameById.get(record.studentId) || { name: "Unknown student" };
        openNotifyDialog({
          activity,
          student,
          date: record.date,
          record,
          onSent: (notifiedTo) => {
            btn.querySelector(".btn-icon").textContent = "✓";
            btn.textContent = " Sent";
          },
        });
      });

      section.appendChild(dayBlock);
    }
  }
}

function statusBadgeHtml(status) {
  const meta = STATUS_META[status];
  if (!meta) return `<span class="badge">—</span>`;
  return `<span class="badge badge--${meta.cls}">${escapeHtml(meta.label)}</span>`;
}

// ---------------------------------------------------------------------------
//  Reason dialog (for "Absent with valid reason")
// ---------------------------------------------------------------------------
let reasonCtx = null;

function openReasonDialog(ctx) {
  reasonCtx = ctx;
  $("#reason-student").textContent = ctx.studentName;
  $("#reason-activity").textContent = `${ctx.activity.name} · ${fmtDateLabel(todayStr())}`;
  $("#reason-text").value = ctx.current && ctx.current.reason ? ctx.current.reason : "";
  $("#reason-note").value = ctx.current && ctx.current.note ? ctx.current.note : "";
  $("#reason-error").hidden = true;
  $("#reason-save").disabled = false;
  openDialog($("#dialog-reason"));
  setTimeout(() => $("#reason-text").focus(), 50);
}

$("#reason-save").addEventListener("click", () => {
  const reason = $("#reason-text").value.trim();
  if (!reason) {
    $("#reason-error").hidden = false;
    return;
  }
  closeDialog($("#dialog-reason"));
  if (reasonCtx) {
    const ctx = reasonCtx;
    reasonCtx = null;
    ctx.onSubmit(reason, $("#reason-note").value.trim());
  }
});

$("#reason-cancel").addEventListener("click", () => {
  closeDialog($("#dialog-reason"));
  reasonCtx = null;
});

// ---------------------------------------------------------------------------
//  Notification dialog (email to parents / CTs)
// ---------------------------------------------------------------------------
let notifyCtx = null;

function openNotifyDialog(ctx) {
  notifyCtx = ctx;
  const { activity, student, date, record } = ctx;
  $("#notify-student").textContent = student.name;
  $("#notify-activity").textContent = `${activity.name} · ${fmtDateLabel(date)}`;

  const statusText = record && record.status ? STATUS_META[record.status].label : "Absent";
  $("#notify-status").textContent = statusText;
  $("#notify-reason").textContent = record && record.reason ? record.reason : "";
  $("#notify-reason").hidden = !(record && record.reason);

  const parentBox = $("#notify-parent");
  const parentEmail = student.parentEmail || "";
  parentBox.innerHTML = parentEmail
    ? `<label class="check-row"><input type="checkbox" id="notify-parent-cb"> <span><strong>Parent</strong><br><small>${escapeHtml(parentEmail)}</small></span></label>`
    : `<label class="check-row is-disabled"><input type="checkbox" disabled> <span><strong>Parent</strong><br><small>No email on file</small></span></label>`;

  const ctBox = $("#notify-ct");
  const ctEmail = student.ctEmail || "";
  ctBox.innerHTML = ctEmail
    ? `<label class="check-row"><input type="checkbox" id="notify-ct-cb"> <span><strong>Classroom Teacher (CT)</strong><br><small>${escapeHtml(ctEmail)}</small></span></label>`
    : `<label class="check-row is-disabled"><input type="checkbox" disabled> <span><strong>Classroom Teacher (CT)</strong><br><small>No email on file</small></span></label>`;

  $("#notify-note").value = "";
  $("#notify-error").hidden = true;
  $("#notify-grant").hidden = true;
  $("#notify-send").disabled = false;
  $("#notify-send").innerHTML = "Send notification";
  openDialog($("#dialog-notify"));
}

$("#notify-send").addEventListener("click", async () => {
  if (!notifyCtx) return;
  const { activity, student, date } = notifyCtx;
  const recipients = [];
  if ($("#notify-parent-cb") && $("#notify-parent-cb").checked && student.parentEmail) recipients.push(student.parentEmail);
  if ($("#notify-ct-cb") && $("#notify-ct-cb").checked && student.ctEmail) recipients.push(student.ctEmail);

  if (!recipients.length) {
    $("#notify-error").textContent = "Choose at least one recipient (parent or classroom teacher).";
    $("#notify-error").hidden = false;
    return;
  }

  const btn = $("#notify-send");
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner spinner--sm"></span> Sending…`;
  $("#notify-error").hidden = true;
  $("#notify-grant").hidden = true;

  const statusLabel = STATUS_META[notifyCtx.record.status]?.label || "Absent";
  const subject = `[${CONFIG.schoolName}] Absence notification — ${student.name}`;
  const html = `
    <div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#1f2430">
      <h2 style="color:#3747c9">Absence notification</h2>
      <p>Dear Parent / Classroom Teacher,</p>
      <p>This is to inform you that <strong>${escapeHtml(student.name)}</strong>${
        student.grade ? ` (${escapeHtml([student.grade, student.className].filter(Boolean).join(", "))})` : ""
      } was recorded as <strong>${escapeHtml(statusLabel.toLowerCase())}</strong> for the activity
      <strong>${escapeHtml(activity.name)}</strong> on <strong>${escapeHtml(fmtDateLabel(date))}</strong>.</p>
      ${notifyCtx.record.reason ? `<p><strong>Reason given:</strong> ${escapeHtml(notifyCtx.record.reason)}</p>` : ""}
      ${$("#notify-note").value.trim() ? `<p><strong>Message from the teacher:</strong> ${escapeHtml($("#notify-note").value.trim())}</p>` : ""}
      <p>Recorded by: ${escapeHtml(session.name)}</p>
      <hr style="border:none;border-top:1px solid #e4e8f2">
      <p style="color:#6b7280;font-size:12px">Sent via the ${escapeHtml(CONFIG.schoolName)} CCA–ECA attendance system.</p>
    </div>`;

  try {
    await sendEmail({ from: session.email, to: recipients.join(","), subject, html });
    closeDialog($("#dialog-notify"));
    const notifiedTo = [];
    if (student.parentEmail && $("#notify-parent-cb") && $("#notify-parent-cb").checked) notifiedTo.push("parent");
    if (student.ctEmail && $("#notify-ct-cb") && $("#notify-ct-cb").checked) notifiedTo.push("ct");
    await saveAttendance(activity.id, student.id, date, {
      notifiedTo,
      notifiedAt: new Date(),
      status: notifyCtx.record.status || STATUS.ABSENT_INVALID,
      reason: notifyCtx.record.reason || null,
      recordedByEmail: session.email,
      recordedByName: session.name,
    });
    toast(`Notification sent to ${recipients.join(", ")}`, "success");
    if (notifyCtx.onSent) notifyCtx.onSent(notifiedTo);
    notifyCtx = null;
  } catch (err) {
    btn.disabled = false;
    btn.innerHTML = "Send notification";
    $("#notify-error").textContent = err.message;
    $("#notify-error").hidden = false;
    if (err.code === 403 || /permission/i.test(err.message)) {
      $("#notify-grant").hidden = false;
    }
  }
});

$("#notify-grant").addEventListener("click", async () => {
  try {
    await getGmailToken({ force: true, consent: true });
    $("#notify-error").textContent = "Permission granted — try sending again.";
    $("#notify-error").hidden = false;
  } catch (err) {
    $("#notify-error").textContent = err.message;
    $("#notify-error").hidden = false;
  }
});

$("#notify-cancel").addEventListener("click", () => {
  closeDialog($("#dialog-notify"));
  notifyCtx = null;
});

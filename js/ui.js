// ============================================================================
//  Small UI helpers: DOM, toasts, dialogs, dates, status metadata
// ============================================================================

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function initials(name = "") {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join("");
}

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------
export function toast(message, type = "info", timeout = 3800) {
  const container = $("#toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast toast--${type}`;
  el.innerHTML = `
    <span class="toast-icon" aria-hidden="true">${type === "success" ? "✓" : type === "error" ? "!" : "i"}</span>
    <span class="toast-msg">${escapeHtml(message)}</span>
  `;
  container.appendChild(el);
  requestAnimationFrame(() => el.classList.add("toast--show"));
  setTimeout(() => {
    el.classList.remove("toast--show");
    el.addEventListener("transitionend", () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 400); // fallback
  }, timeout);
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------
export function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 1 = Monday … 7 = Sunday (ISO weekday) */
export function todayDayNum() {
  const iso = new Date().getDay(); // 0 = Sunday
  return iso === 0 ? 7 : iso;
}

export const DAY_NAMES = { 1: "Mon", 2: "Tue", 3: "Wed", 4: "Thu", 5: "Fri", 6: "Sat", 7: "Sun" };
export const DAY_NAMES_FULL = { 1: "Monday", 2: "Tuesday", 3: "Wednesday", 4: "Thursday", 5: "Friday", 6: "Saturday", 7: "Sunday" };

export function fmtDateLabel(dateStr) {
  // "2026-02-12" → "Thu, 12 Feb 2026"
  if (!dateStr) return "";
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

export function fmtTimeOfDay(ts) {
  if (!ts) return "";
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

export function fmtDaysShort(days = []) {
  return [...days].sort((a, b) => a - b).map((d) => DAY_NAMES[d] || "").filter(Boolean).join(", ");
}

// ---------------------------------------------------------------------------
// Status metadata (attendance)
// ---------------------------------------------------------------------------
export const STATUS = {
  PRESENT: "present",
  LATE: "late",
  ABSENT_VALID: "absent_valid",
  ABSENT_INVALID: "absent_invalid",
};

export const STATUS_META = {
  present: { label: "Present", short: "P", cls: "present" },
  late: { label: "Late", short: "L", cls: "late" },
  absent_valid: { label: "Absent · valid reason", short: "A", cls: "absent-valid" },
  absent_invalid: { label: "Absent · no reason", short: "A", cls: "absent-invalid" },
};

export const ABSENT_STATUSES = [STATUS.ABSENT_VALID, STATUS.ABSENT_INVALID, STATUS.LATE];

export function statusBadge(status) {
  const meta = STATUS_META[status];
  if (!meta) return "";
  return `<span class="badge badge--${meta.cls}">${escapeHtml(meta.label)}</span>`;
}

// ---------------------------------------------------------------------------
// Dialogs (native <dialog>)
// ---------------------------------------------------------------------------
export function openDialog(el) {
  if (typeof el.showModal === "function") el.showModal();
}

export function closeDialog(el) {
  if (typeof el.close === "function") el.close();
}

let confirmResolve = null;
export function confirmDialog({ title = "Are you sure?", message = "", confirmLabel = "Confirm", danger = false }) {
  const dlg = $("#dialog-confirm");
  if (!dlg) return Promise.resolve(false);
  $("#confirm-title").textContent = title;
  $("#confirm-msg").innerHTML = message;
  const okBtn = $("#confirm-ok");
  okBtn.textContent = confirmLabel;
  okBtn.classList.toggle("btn--danger", danger);
  okBtn.classList.toggle("btn--primary", !danger);
  openDialog(dlg);
  return new Promise((resolve) => {
    confirmResolve = resolve;
  });
}

export function settleConfirm(result) {
  if (confirmResolve) {
    confirmResolve(result);
    confirmResolve = null;
  }
  closeDialog($("#dialog-confirm"));
}

// Wire the shared confirm dialog once.
$("#confirm-ok")?.addEventListener("click", () => settleConfirm(true));
$("#confirm-cancel")?.addEventListener("click", () => settleConfirm(false));

// ---------------------------------------------------------------------------
// Misc
// ---------------------------------------------------------------------------
export function showLoading(container, message = "Loading…") {
  container.innerHTML = `<div class="empty-state"><div class="spinner"></div><p>${escapeHtml(message)}</p></div>`;
}

/** Turn common Firestore errors into actionable messages. */
export function friendlyError(err) {
  const msg = err && err.message ? err.message : String(err);
  if (/permission|insufficient|denied/i.test(msg)) {
    return "You don't have permission for this action. Check that your Firestore rules are deployed (firebase deploy --only firestore) and that your account has the right role (admin/teacher).";
  }
  return msg;
}

export function debounce(fn, ms = 250) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

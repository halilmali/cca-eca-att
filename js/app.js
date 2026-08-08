// ============================================================================
//  App entry point: bootstrap, authorization gate, navigation router
// ============================================================================
import { auth } from "./firebase.js";
import { onAuthStateChanged } from "firebase/auth";
import { CONFIG, isConfigured } from "./config.js";
import { loginWithGoogle, resolveSession, setSession, logout } from "./auth.js";
import { renderAttendanceView, renderHistoryView } from "./teacher.js";
import { renderAdminView, renderPendingView } from "./admin.js";
import { renderReportsView } from "./reports.js";
import { escapeHtml, toast, $ } from "./ui.js";

const loginView = $("#login-view");
const appView = $("#app-view");
const setupBanner = $("#setup-banner");
const contentEl = $("#view-content");
const headerEl = $("#view-header");

$("#login-sub").textContent = CONFIG.schoolName;
$("#sidebar-school").textContent = CONFIG.schoolName;

const ICONS = {
  today: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v4M16 2v4M3 10h18"/><rect x="3" y="4" width="18" height="18" rx="2"/></svg>`,
  history: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/></svg>`,
  pending: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`,
  activities: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/></svg>`,
  teachers: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  admins: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg>`,
  students: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10L12 5 2 10l10 5 10-5z"/><path d="M6 12v5c0 1.66 2.69 3 6 3s6-1.34 6-3v-5"/></svg>`,
  reports: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="M7 14v3M12 10v7M17 6v11"/></svg>`,
};

const NAV = [
  { view: "today", label: "Today's attendance", icon: "today", roles: ["teacher", "admin"] },
  { view: "history", label: "My history", icon: "history", roles: ["teacher", "admin"] },
  { view: "pending", label: "Attendance due", icon: "pending", roles: ["admin"] },
  { view: "activities", label: "Activities", icon: "activities", roles: ["admin"] },
  { view: "teachers", label: "Teachers", icon: "teachers", roles: ["admin"] },
  { view: "admins", label: "Admins", icon: "admins", roles: ["admin"] },
  { view: "students", label: "Students", icon: "students", roles: ["admin"] },
  { view: "reports", label: "Reports", icon: "reports", roles: ["admin"] },
];

const RENDERERS = {
  today: renderAttendanceView,
  history: renderHistoryView,
  pending: renderPendingView,
  activities: (c, h) => renderAdminView(c, h, "activities"),
  teachers: (c, h) => renderAdminView(c, h, "teachers"),
  admins: (c, h) => renderAdminView(c, h, "admins"),
  students: (c, h) => renderAdminView(c, h, "students"),
  reports: renderReportsView,
};

// ---------------------------------------------------------------------------
//  Setup banner (shown while js/config.js is unconfigured)
// ---------------------------------------------------------------------------
if (!isConfigured()) {
  setupBanner.classList.remove("hidden");
  const btn = $("#btn-google-login");
  btn.disabled = true;
  btn.classList.add("is-disabled");
  btn.innerHTML = `<span>Setup required — see js/config.js</span>`;
}

// ---------------------------------------------------------------------------
//  Login / logout
// ---------------------------------------------------------------------------
async function handleLoginClick() {
  const btn = $("#btn-google-login");
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner spinner--sm"></span> Signing in…`;
  try {
    const s = await loginWithGoogle();
    if (s) {
      startApp(s);
    } else {
      showUnauthorized();
    }
  } catch (err) {
    toast(`Sign-in failed: ${err.message}`, "error");
  } finally {
    btn.disabled = !isConfigured();
    btn.innerHTML = `<svg class="g-logo" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.4 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3l5.7-5.7C34.3 6.1 29.4 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/></svg><span>Sign in with Google</span>`;
  }
}

$("#btn-google-login").addEventListener("click", handleLoginClick);

$("#btn-signout-unauthorized").addEventListener("click", async () => {
  await logout();
  $("#unauthorized-panel").hidden = true;
  $("#login-card-actions").hidden = false;
});

// ---------------------------------------------------------------------------
//  App shell
// ---------------------------------------------------------------------------
function buildNav(role) {
  const nav = $("#sidebar-nav");
  nav.innerHTML = NAV.filter((n) => n.roles.includes(role))
    .map((n) => `<button class="nav-item" data-view="${n.view}">${ICONS[n.icon]}<span>${escapeHtml(n.label)}</span></button>`)
    .join("");
  nav.querySelectorAll(".nav-item").forEach((item) => {
    item.addEventListener("click", () => navigate(item.dataset.view));
  });
}

function startApp(s) {
  setSession(s);
  loginView.classList.add("hidden");
  appView.classList.remove("hidden");

  $("#user-avatar").textContent = (s.name || s.email || "?").slice(0, 1).toUpperCase();
  $("#user-name").textContent = s.name || s.email;
  $("#user-role").textContent = s.role === "admin" ? "Administrator" : "Teacher";
  $("#user-email").textContent = s.email;

  buildNav(s.role);
  navigate("today");
}

async function navigate(view) {
  const item = document.querySelector(`.nav-item[data-view="${view}"]`);
  document.querySelectorAll(".nav-item").forEach((i) => i.classList.toggle("is-active", i === item));
  contentEl.innerHTML = "";
  const renderer = RENDERERS[view];
  if (renderer) await renderer(contentEl, headerEl);
}

$("#btn-logout").addEventListener("click", async () => {
  await logout();
  appView.classList.add("hidden");
  loginView.classList.remove("hidden");
  toast("Signed out", "info");
});

// ---------------------------------------------------------------------------
//  Auth bootstrap
// ---------------------------------------------------------------------------
function showUnauthorized() {
  $("#login-card-actions").hidden = true;
  const panel = $("#unauthorized-panel");
  panel.hidden = false;
  $("#unauthorized-email").textContent = auth.currentUser ? auth.currentUser.email : "";
}

onAuthStateChanged(auth, async (user) => {
  if (user) {
    try {
      const s = await resolveSession(user);
      if (s) startApp(s);
      else showUnauthorized();
    } catch (err) {
      console.error(err);
      showUnauthorized();
    }
  } else {
    loginView.classList.remove("hidden");
    appView.classList.add("hidden");
    $("#login-card-actions").hidden = false;
    $("#unauthorized-panel").hidden = true;
  }
});

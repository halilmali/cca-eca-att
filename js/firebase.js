// ============================================================================
//  Firebase initialization + client-side Gmail sending via Google OAuth.
//  The sign-in provider requests the gmail.send scope, so the access token we
//  get at login can be used to send absence emails through the Gmail API
//  directly from the browser (no backend required).
// ============================================================================
import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider } from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import { CONFIG } from "./config.js";

export const app = initializeApp(CONFIG.firebase);
export const auth = getAuth(app);
export const db = getFirestore(app);

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.send";

export const googleProvider = new GoogleAuthProvider();
googleProvider.addScope(GMAIL_SCOPE);
googleProvider.setCustomParameters({ prompt: "select_account" });

// ---------------------------------------------------------------------------
// Gmail access-token management
// ---------------------------------------------------------------------------
let gmailToken = null; // { token, at }
let tokenRequest = null;

function requestTokenViaGIS(promptMode) {
  return new Promise((resolve, reject) => {
    const gsi = window.google?.accounts?.oauth2;
    if (!gsi) {
      reject(new Error("Google Identity Services could not be loaded. Check your connection and try again."));
      return;
    }
    const client = gsi.initTokenClient({
      client_id: CONFIG.googleClientId,
      scope: GMAIL_SCOPE,
      prompt: promptMode,
      callback: (resp) => {
        if (resp && resp.access_token) {
          gmailToken = { token: resp.access_token, at: Date.now() };
          resolve(resp.access_token);
        } else {
          reject(new Error("Email permission was not granted."));
        }
      },
      error_callback: (err) =>
        reject(new Error(err && err.message ? err.message : "Google could not refresh email access. Re-authorize to continue.")),
    });
    client.requestAccessToken();
  });
}

/** Store the access token returned by the Firebase Google sign-in. */
export function storeOAuthToken(accessToken) {
  if (accessToken) gmailToken = { token: accessToken, at: Date.now() };
}

/**
 * Get a fresh Gmail access token.
 * - Reuses a stored token if it is younger than ~55 minutes.
 * - Otherwise asks Google Identity Services for one (silent when consent was
 *   already granted; a consent popup only appears if you pass consent: true).
 */
export async function getGmailToken({ force = false, consent = false } = {}) {
  if (!force && gmailToken && Date.now() - gmailToken.at < 55 * 60 * 1000) return gmailToken.token;
  if (tokenRequest && !consent) return tokenRequest;
  const mode = consent ? "consent" : "";
  tokenRequest = requestTokenViaGIS(mode).finally(() => {
    tokenRequest = null;
  });
  return tokenRequest;
}

// ---------------------------------------------------------------------------
// Gmail API sending
// ---------------------------------------------------------------------------
function base64Url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64Str(str) {
  return btoa(unescape(encodeURIComponent(str))); // UTF-8 safe
}

function encodeHeader(str) {
  return /^[\x20-\x7E]+$/.test(str) ? str : "=?UTF-8?B?" + base64Str(str) + "?=";
}

export function buildMime({ from, to, subject, html }) {
  const lines = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Str(html),
  ];
  return base64Url(new TextEncoder().encode(lines.join("\r\n")));
}

/**
 * Send an email through the Gmail API as the signed-in user.
 * Throws an Error with a human-readable message on failure.
 */
export async function sendEmail({ from, to, subject, html }) {
  if (!from || !to) throw new Error("Missing sender or recipient address.");
  const raw = buildMime({ from, to, subject, html });

  const attempt = async (token) =>
    fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    });

  let res = await attempt(await getGmailToken());
  if (res.status === 401) {
    // Token expired / revoked — fetch a fresh one and retry once.
    res = await attempt(await getGmailToken({ force: true }));
  }

  if (!res.ok) {
    let message = `Email could not be sent (HTTP ${res.status}).`;
    if (res.status === 403) {
      message = "Email permission is missing or was revoked for this Google account.";
    } else {
      try {
        const data = await res.json();
        if (data && data.error && data.error.message) message = `Email could not be sent: ${data.error.message}`;
      } catch (_) {
        /* keep default message */
      }
    }
    const err = new Error(message);
    err.code = res.status;
    throw err;
  }
  const data = await res.json().catch(() => ({}));
  return { id: data.id };
}

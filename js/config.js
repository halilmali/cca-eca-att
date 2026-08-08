// ============================================================================
//  CCA–ECA ATTENDANCE — CONFIGURATION
//  Fill in the values below from your Firebase project, then reload the app.
//  Full step-by-step instructions: see README.md
// ============================================================================

export const CONFIG = {
  firebase: {
    // Firebase console → Project settings → Your apps → your web app → SDK setup
    apiKey: "AIzaSyDcBzgDbrLj5-k4OgZOA1ONXiGhiPe6G5s",
  authDomain: "sisb-cca-eca-523e9.firebaseapp.com",
  projectId: "sisb-cca-eca-523e9",
  storageBucket: "sisb-cca-eca-523e9.firebasestorage.app",
  messagingSenderId: "570257203711",
  appId: "1:570257203711:web:5130c0c31fe10af81d07ca"
  },

  // Google OAuth "Web client ID" — the same client Firebase uses for sign-in.
  // Find it: Firebase console → Project settings → Your apps → Web app → "Web client ID"
  // (also visible in Google Cloud Console → APIs & Services → Credentials,
  //  under "Web client (auto created by Firebase)").
  googleClientId: "570257203711-cm8q38bpqjgbjfocdd8j052q5qg7ckef.apps.googleusercontent.com",

  // Accounts with these emails automatically become Admins on first sign-in
  // (only while a user record for them does not exist yet).
  // ⚠️ Left EMPTY on purpose: this file is committed to a public repo, so no
  // personal email is hardcoded here. The first administrator is created in
  // the Firestore console instead (README §1.9); further admins are added
  // in-app (Admin → Admins). To re-enable first-sign-in bootstrap, list the
  // email(s) here AND in the isBootstrapAdmin() allowlist in firestore.rules.
  bootstrapAdminEmails: [],

  // Branding shown in the UI
  schoolName: "SISB Thonburi",
  appName: "CCA–ECA Attendance",
};

export const isConfigured = () => !CONFIG.firebase.apiKey.startsWith("YOUR_");

// ============================================================================
//  Authentication: Google sign-in + access gate.
//
//  - Only emails present in the users/{email} collection can use the app.
//  - Emails in CONFIG.bootstrapAdminEmails become Admins on first sign-in.
//  - The Google provider carries the gmail.send scope, so the returned
//    access token can send absence emails via the Gmail API.
// ============================================================================
import { auth, googleProvider, storeOAuthToken, getGmailToken } from "./firebase.js";
import { GoogleAuthProvider, signInWithPopup, signOut } from "firebase/auth";
import { CONFIG } from "./config.js";
import { getUser, ensureUser } from "./data.js";

/** { email, name, role } for the current authorized user, or null. */
export let session = null;

export function setSession(s) {
  session = s;
}

export async function loginWithGoogle() {
  const result = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (credential && credential.accessToken) storeOAuthToken(credential.accessToken);
  // Warm up a silent GIS token so the first email send is instant.
  getGmailToken().catch(() => {});
  return resolveSession(result.user);
}

/** Returns a session for an authorized account, or null if the email is not whitelisted. */
export async function resolveSession(fbUser) {
  if (!fbUser || !fbUser.email) return null;
  const email = fbUser.email;

  // First-run admin bootstrap. Reads are wrapped so a missing/denied record
  // (brand-new user) is treated as "not whitelisted yet" instead of throwing.
  let existing = null;
  try {
    existing = await getUser(email);
  } catch (err) {
    console.error("User lookup failed:", err);
  }
  if (!existing && CONFIG.bootstrapAdminEmails.includes(email)) {
    try {
      await ensureUser(email, fbUser.displayName || email.split("@")[0], "admin");
    } catch (err) {
      // Security rules only allow this for emails in the isBootstrapAdmin()
      // allowlist (firestore.rules) — point the admin at that if it fails.
      console.error(
        "Bootstrap admin failed — make sure this email is also in the isBootstrapAdmin() list in firestore.rules and that the rules are deployed (firebase deploy --only firestore).",
        err
      );
    }
  }

  let user = null;
  try {
    user = await getUser(email);
  } catch (err) {
    console.error("User lookup failed:", err);
  }
  if (!user) return null; // not whitelisted — admin must add this email
  return { email, name: user.name, role: user.role };
}

export async function logout() {
  await signOut(auth);
}

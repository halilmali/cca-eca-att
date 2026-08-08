# CCA–ECA Attendance

A school attendance app for **CCAs and ECAs** (co-curricular & extra-curricular activities).

- **Teachers** sign in with Google, see only the roster for their CCA/ECA sessions *on that day*, and mark each student **Present / Late / Absent (with valid reason) / Absent (no reason)**. Quick **All present / All absent** buttons included.
- For absent/late students, teachers can **email the parent, the Classroom Teacher (CT), or both** — straight from the app, through the teacher's own Google account (Gmail API, `gmail.send` scope granted during sign-in). No email server needed.
- **Admins** manage activities (CCA/ECA, days, time, teacher(s)), teachers (the email whitelist), administrators, students (with parent & CT emails, enrollments), see which of today's activities still need attendance (**Attendance due**), and view **absence reports by activity with Excel (.xls) export**.

**Stack:** Plain HTML/CSS/JS (no build step) + Firebase (Auth + Firestore) + Gmail API + SheetJS.

```
index.html            single-page app (login + app shell + dialogs)
css/styles.css        design system
js/config.js          ★ your Firebase + Google settings live here
js/firebase.js        Firebase init + Gmail sending
js/data.js            Firestore data layer
js/auth.js            Google sign-in + access gate
js/app.js             bootstrap + navigation
js/teacher.js         today's attendance + history + notifications
js/admin.js           manage activities / teachers / students
js/import.js          bulk import from Excel (preview + batched writes)
js/import-parse.js    pure parsing/validation for import files
js/reports.js         absence reports + .xls export
firestore.rules       security rules
firebase.json         hosting + rules config
```

---

## 1. Setup checklist (one time)

### 1.1 Create a Firebase project
1. Go to <https://console.firebase.google.com> → **Add project** (e.g. `cca-eca-attendance`).
2. **Add a Web app** (the `</>` icon) → register it, copy the config object.

### 1.2 Paste the config
Open **`js/config.js`** and fill in:

| Field | Where to find it |
|---|---|
| `firebase.*` | Firebase console → ⚙️ Project settings → **Your apps** → your web app → **SDK setup and configuration** |
| `googleClientId` | Same page, under the app → **Web client ID** (also in Google Cloud → APIs & Services → Credentials, `Web client (auto created by Firebase)`) |
| `bootstrapAdminEmails` | Left **empty** by default — no personal email is committed to the repo. If you want first-sign-in bootstrap, list your email(s) here **and** in the `isBootstrapAdmin()` allowlist in `firestore.rules`; otherwise create the first admin in the console (see §1.9). |
| `schoolName` | Shown in the UI and in notification emails. |

### 1.3 Enable Google sign-in
Firebase console → **Build → Authentication → Get started → Sign-in method → Google** → **Enable**, set a support email, save.

### 1.4 Create the database + deploy rules
1. Firebase console → **Build → Firestore Database → Create database** (Production mode, default location).
2. Deploy the rules from this project:
   ```bash
   npm install -g firebase-tools
   firebase login
   firebase deploy --only firestore
   ```
   (or paste the contents of `firestore.rules` under Firestore → Rules in the console.)

### 1.5 Enable the Gmail API & consent screen (needed for emails)
1. Open <https://console.cloud.google.com/apis/library/gmail.googleapis.com> and **Enable** the Gmail API for your project.
2. **OAuth consent screen** (Cloud console → APIs & Services → OAuth consent screen):
   - User type **External** (a personal Gmail can't be Internal).
   - **Scopes**: add `https://www.googleapis.com/auth/gmail.send`.
   - **Test users**: add the email of every account that will sign in (until you complete Google's verification — fine for school use; everyone sees the "unverified app" screen once and clicks *Advanced → Continue*).
3. **Authorized JavaScript origins** (Cloud console → APIs & Services → Credentials → your Web client → Edit):
   - `http://localhost:8000` (and any other origin you'll run the app on, e.g. `https://your-app.web.app`).

> The consent screen and authorized origins only need to be set **once** — the Gmail permission itself is then requested inside the app's sign-in popup.

### 1.6 Run locally
```bash
python -m http.server 8000
```
Open **http://localhost:8000** and sign in with your admin account. The first sign-in creates your admin record; you'll also be asked to allow "send email as you" — accept it.

> Sign-in is a browser popup, so the page must be served over **http(s)** — opening `index.html` directly from disk won't work.

### 1.7 Get the school going
As admin:
1. **Teachers** tab → add teachers by name + email. *Only these emails can sign in.*
2. **Admins** tab → add other administrators by name + email (existing teachers are promoted). Administrators are stored as user records in Firestore, just like teachers.
3. **Students** tab → add students with grade/class, **parent email** and **CT email**, and tick the CCAs/ECAs they're enrolled in.
4. **Activities** tab → add CCAs/ECAs (type, days, time, teacher(s) in charge — tick as many as you like; all of them can take attendance) and manage rosters via **👥 Roster**.

Teachers then sign in and see that day's roster with the attendance stamps.

### 1.8 Bulk import from Excel (.xls / .xlsx)

Each admin tab (**Activities / Teachers / Students**) has an **⬆ Import (.xls)** button: pick a file, review the validated preview, then import. Invalid rows are skipped and reported — nothing is written until you confirm.

Use the **⬇ Download template** button in the dialog to get a ready-made file with example rows.

| Import | Accepted columns | Notes |
|---|---|---|
| **Activities** | `Name`, `Type` (CCA/ECA), `Days`, `Time`, `Teacher email(s)` | Days accept `Mon,Wed,Fri`, `Mon-Fri`, or `1,3,5`. Time accepts `3:30 PM` or `15:30`. Teacher email(s): separate multiple teachers with commas — each must already be whitelisted (import teachers first); unknown teachers are skipped with a warning. |
| **Teachers** | `Name`, `Email` | Only imported emails can sign in. Duplicates are skipped. |
| **Students** | `Name`, `Grade`, `Class`, `Parent email`, `CT email`, `Activities` | Activities are matched by name (comma-separated) and linked to rosters automatically. Unknown activity names are ignored with a warning. Duplicates (name + class) are skipped. |

Column names are flexible (e.g. `student name`, `parentemail`, `teacher` all work). Rows are considered duplicates against data already in the database, so re-importing the same file is safe.

### 1.9 Add the first admin (Firestore console — no code needed)
Since `bootstrapAdminEmails` ships empty (see §1.2), this is the **default** way to create the first admin. Add your admin record directly:

1. Firebase console → **Build → Firestore Database → Data**.
2. **+ Start collection** → collection ID: `users`.
3. **Add document**:
   - **Document ID**: your full sign-in email, exactly as-is (e.g. `anita@school.edu`).
   - Field `name` (type **string**) → your display name, e.g. `Anita Rao`.
   - Field `role` (type **string**) → `admin`.
   - Field `createdAt` (type **timestamp**) → today *(optional)*.
4. Sign in to the app with that Google account — you'll have full admin access.

> This works for teachers too: create a `users/{email}` doc with `role: "teacher"` instead of adding them through the UI.

---

## 2. How email sending works

- The Google sign-in provider requests the **`gmail.send`** scope, so the OAuth access token from login can call the Gmail API **directly from the browser** (`gmail.googleapis.com/gmail/v1/users/me/messages/send`). No backend, no server keys.
- Emails are sent **as the signed-in teacher** (their "from" address) to the parent and/or CT addresses stored on the student record.
- Access tokens expire after ~1 hour; the app silently refreshes them via **Google Identity Services** (no popup once consent was granted). If permission was ever revoked, the dialog offers a **"Grant email permission"** button.
- **Quota:** the Gmail API allows ~250 messages/day for free Google accounts (higher for Workspace).

## 3. Data model

| Collection | Document | Contents |
|---|---|---|
| `users` | `{email}` | `name`, `role` (`admin`/`teacher`) — **this is the sign-in whitelist**. Admin records are managed under **Admin → Admins**; teacher records under **Admin → Teachers**. |
| `activities` | `{id}` | `name`, `type` (CCA/ECA), `days` [1=Mon…7=Sun], `time`, `teacherIds[]`, `teacherNames[]`, `studentIds[]` |
| `students` | `{id}` | `name`, `grade`, `className`, `parentEmail`, `ctEmail`, `activityIds[]` |
| `attendance` | `{activityId}__{date}__{studentId}` | `status` (`present`/`late`/`absent_valid`/`absent_invalid`), `reason`, `note`, `recordedBy*`, `notifiedTo[]`, timestamps |

Attendance doc ids are deterministic, so the daily view uses point reads and **no composite indexes need to be created**.

## 4. Deploying to Firebase Hosting

```bash
firebase login
firebase deploy --only hosting
```
Then add `https://your-app.web.app` to the OAuth client's **Authorized JavaScript origins** (step 1.5.3) — Firebase Auth allows its own domains automatically, but GIS token refresh needs the origin listed.

## 5. Deploying on GitHub Pages (free static hosting)

This is a plain static site, so GitHub Pages works out of the box:

1. Push this folder to a GitHub repository (the included `.gitignore` keeps logs and any secrets out).
2. Repo → **Settings → Pages** → Source: **Deploy from a branch** → branch `main`, folder `/ (root)` → **Save**.
3. Once published, your app is at `https://<your-username>.github.io/<repo-name>/`.
4. Allow that origin:
   - Firebase console → Authentication → Settings → **Authorized domains** → add `<your-username>.github.io`.
   - Google Cloud console → APIs & Services → Credentials → your Web client → **Authorized JavaScript origins** → add `https://<your-username>.github.io` (GIS token refresh needs it — step 1.5.3).

> What's safe to commit: `js/config.js` contains only public client settings (apiKey, projectId, appId are meant to be visible; they're identifiers, not secrets). Access is still protected by Google sign-in + the Firestore rules. Just never commit service-account JSON keys or `.env` files — the `.gitignore` already blocks those. See **§6 Security** for the full checklist.

## 6. Security (do this before pushing to GitHub)

The Firebase config in `js/config.js` is **public by design** — browsers must receive it, and anyone can read a public repo. What actually protects your data is the Firestore rules, which are locked down as follows:

- **First-admin bootstrap ships disabled.** The `isBootstrapAdmin()` allowlist in `firestore.rules` is empty and `bootstrapAdminEmails` in `js/config.js` is empty — deliberately, so no personal email ends up in the public repo. The very first administrator is created in the Firestore console (§1.9); every other admin is added in-app (Admin → **Admins**) by an existing admin. Nobody can self-register or self-promote — a stranger who signs in with their own Google account gets "Access not granted". To re-enable first-sign-in bootstrap, add the email(s) to **both** files and redeploy: `firebase deploy --only firestore`.
- **Teachers can't read the staff list.** The `users` collection is readable only by the account itself and by admins (Admin → Teachers needs it).
- **Attendance writes are gated.** Only an admin or one of the activity's assigned teachers can record attendance, and records must carry the recorder's own email (`isTeacherOfActivity` in the rules).
- **Known tradeoff:** any whitelisted teacher can read the `students` and `attendance` collections via Firestore (the app UI only ever shows them their own rosters). This keeps the teacher daily view simple; if you ever need tighter isolation, roster data would need to be mirrored onto activity documents (a larger refactor).

Recommended hardening in the Google Cloud console:

1. **Restrict your API key** — APIs & Services → **Credentials** → API Keys → edit the browser key:
   - *Application restrictions* → **HTTP referrers** → allow only your origins (e.g. `http://localhost:8000/*`, `https://<your-username>.github.io/*`, `https://your-app.web.app/*`).
   - *API restrictions* → **Restrict key** → Firebase Auth API and Cloud Firestore API (the Gmail API is called with the user's OAuth token, not the API key).
   - ⚠️ If you later add a domain, add it here too or the app will stop working there.
2. **OAuth consent screen** — keep it in **Testing** mode and add every teacher's email as a **test user** (max 100). Non-test-users can't get past the "unverified app" screen, and tokens in testing mode expire after ~7 days (users re-grant the email permission occasionally).
3. **Never commit** Firebase service-account JSON keys, `.env` files or other secrets — `.gitignore` already blocks these.

## 7. Troubleshooting

| Symptom | Fix |
|---|---|
| "Sign-in failed: auth/unauthorized-domain" | Add your localhost/production origin to Authentication → Settings → **Authorized domains**. |
| "Origin is not allowed" when granting email permission | Add the exact origin to the OAuth client's **Authorized JavaScript origins** (1.5.3). |
| "Email permission is missing" / 403 | Consent screen missing the `gmail.send` scope, or the account hasn't been added as a **test user** yet. |
| User can't sign in | They're not in the whitelist yet: add them under **Admin → Teachers**. |
| Firebase permission-denied on writes | Rules not deployed — run `firebase deploy --only firestore`. |
| No sessions shown to a teacher | The activity's day doesn't include today, or no teacher is assigned, or the roster is empty. |

---

**Note for admins:** administrators are stored in the `users` collection and can be managed in-app under **Admin → Admins** (add, edit, demote back to teacher — you can't demote yourself or the last admin; note this guard is enforced in the UI, and anyone with direct Firestore access can still change roles). The very first admin is created in the Firestore console (see 1.9) — or, if you prefer, by adding your email to `bootstrapAdminEmails` in `js/config.js` **and** the `isBootstrapAdmin()` allowlist in `firestore.rules`, then being the first to sign in. After that, add more admins from the app — no rules edits needed.

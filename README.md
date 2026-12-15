# Kayakalp Yogkaksha

Kayakalp Yogkaksha manages registrations, daily yoga classes, attendance, and member resources. The frontend uses HTML, CSS, browser JavaScript modules, and the Firebase 12.1.0 SDK. Trusted operations live in `functions/`. Keep pages, styles, and behavior in their respective directories.

## Local preview

Run from the project folder in PowerShell:

```powershell
node .\dev\server.mjs
```

Open the printed LAN address from a device on the same network. Use **Dev** to switch test accounts and open pages. Attendance saved in the preview stays in the same browser tab while you switch roles. The preview uses sample data without connecting to Firebase. Port 8081 is the default. Pass a port as the first argument to change it.

Restart the preview server after changes to `dev/server.mjs` or `dev/panel.html`. Refresh the browser to pick up ordinary page, script, and style changes.

## Development and deployment

1. Run the pure tests with `node --test tests/*.test.mjs`.
2. Use Node.js 22 for Cloud Functions, Java 21 for the Firestore emulator, and install pinned dependencies with `npm ci --prefix functions`.
3. Run the authorization, transaction, and statistics tests in an isolated Firebase demo project:

   ```powershell
   npx firebase-tools emulators:exec --project demo-kayakalp-rules --only firestore,storage "npm --prefix functions test"
   ```

4. Have an authorized Firebase project owner review `firestore.rules`, `storage.rules`, the indexes, and the Cloud Functions before deployment. Verify the `kayakalp-yogkaksha` project, availability of Functions, and billing requirements first. Functions, rules, indexes, and the corresponding frontend must be rolled out together.
5. Use the Firebase Admin SDK or Firebase console to bootstrap the primary administrator on an existing authenticated account with an approved profile. The ordinary role editor never assigns Admin. Ensure email/password authentication is enabled and the GitHub Pages origin is in the authorized domains.
6. Back up existing data and run the roster backfill in dry-run mode. It prepares the scoped attendance roster for already-approved accounts. Apply the backfill only after checking the proposed entries and receiving authorization.

   ```powershell
   node functions/backfill-roster.js --project kayakalp-yogkaksha
   ```

   If the project already has manual attendance records, also preview the class dates that need summaries. The same command with `--apply` makes those dates available to Progress and the dashboard without changing individual records.

   ```powershell
   node functions/backfill-manual-attendance.js --project kayakalp-yogkaksha
   ```

7. Publish only `index.html`, `loader.html`, `pages/`, `css/`, `js/`, and `assets/` to GitHub Pages. Keep the server source, tests, and development preview out of the deployed site. Verify sign-up, approval, login, password reset, and attendance with test accounts on the deployed origin.

## How attendance works

- Open **Class attendance** from Home and choose the date and location below the summary. Select **Mark attendance** to prefill Absent for members matching the current filters, including matches on later pages. **Bulk attendance**, beside Date and Location, applies to the whole selected location. Use each member’s toggle to switch between red Absent and green Present, then select **Save**.
- Hosts and admins can record and correct attendance across locations and dates. Moderators can record only today's attendance at their assigned location. Class dates use Asia/Kolkata. Corrections keep an editor, timestamp, and revision.
- The dashboard shows the share of manually recorded results marked Present. Unmarked rows stay outside that calculation and leave personal streaks unchanged. Absent results end a streak. Older partial-attendance results count as Present.

## Publishing announcement media

The Storage rules used by this frontend are maintained in `.firebase-config/storage.rules`.
After reviewing changes, deploy them explicitly to the Kayakalp project.

```powershell
firebase deploy --config .firebase-config/firebase.json --only storage --project kayakalp-yogkaksha
```

The example CORS policy in `.firebase-config/cors.json` permits browser downloads
from the GitHub Pages origin. When updating the bucket, merge any other required
origins into the policy before applying it.

Deploy the updated Firestore and Storage rules alongside the announcement frontend. The Storage rules use Firestore to check account approval and roles. Grant the Storage rules service access to Firestore if Firebase prompts for it during deployment.

The browser reads protected audio and photos via the Firebase SDK. Add a GET rule for `https://forgewithansh.github.io` to the existing CORS configuration of the `kayakalp-yogkaksha.firebasestorage.app` bucket. Keep any CORS entries already needed by other clients. Enable microphone access on the published HTTPS site or use localhost for recording tests. The mobile LAN preview over plain HTTP can display announcements but may block microphone access. [Firebase browser downloads](https://firebase.google.com/docs/storage/web/download-files#cors_configuration) · [Configure bucket CORS](https://cloud.google.com/storage/docs/using-cors)

Confirm real host profiles and YouTube video IDs with the organization before publishing those resources.

# Rubaroo Timesheet

A Google Workspace timesheet for Rubaroo. Cloud Firestore stores timesheet entries, leave balances, policy, staff access and audit history. Apps Script serves the web app. The legacy importer reads Google Sheets, and nightly backups go to Drive. Home opens on today in India and shows a dated editor and monthly totals. Staff can edit several dates in place or open a larger day editor. On a phone, tapping a date expands it in the calendar. Timesheet edits save automatically.

Staff can bookmark [Rubaroo Timesheet](https://rubaroo-timesheet.web.app) or open the [illustrated field guide](https://rubaroo-timesheet.web.app/instructions). Appearance settings next to the Google account menu save the display mode and colour theme for each Workspace account in that browser.

The shortcut uses classic Firebase Hosting on Spark. Its redirect destinations live in firebase.json. To republish just the shortcut from the repository, run `firebase deploy --only hosting --project fifth-dynamics-516719-d7`.

## Run the development version

Use Node.js 22 or later. The development server runs the same app service and client as the Workspace deployment with an in-memory database and sample accounts.

```sh
npm run build
npm test
npm run dev
```

Open http://127.0.0.1:4173 on your development machine. Open `/?as=staff-one` for staff Home, `/?as=staff-one&view=sheet` for My timesheet or `/?as=hr-team&view=admin` for HR. Development accounts exist only in the loopback development server. To run the isolated browser suite, use npm ci, install Playwright Chromium, then run npm run test:browser.

## Set up the Workspace deployment

Use a Rubaroo-managed owner account. The deployment runs as that account and accepts only signed-in accounts in its Workspace domain. The server checks the active roster and permissions on every request, including autosave.

1. Create or select an organisation-owned Google Cloud project. Create its first Firestore **Standard** database in Native mode with ID (default), on the Firebase **Spark** plan. For Rubaroo, select Mumbai (asia-south1) and keep billing disabled. Enable the Firestore API, the Google Drive API for backups and the Google Sheets API for migration. Apply the deny-by-default client rules from firestore.rules. The server uses the Workspace owner's IAM identity. That identity needs permission to read and write Firestore documents, such as the Datastore User role.
2. Create a dedicated standalone Apps Script project under the Workspace owner. Use the Apps Script project settings to link it to the standard Cloud project by project number. Configure internal Google Auth Platform consent for the Workspace organisation if required. The Apps Script manifest lists the scopes for Firestore, Workspace identity, Drive backups, email, clock triggers and read-only spreadsheet import.
3. Build with npm run build, or download the release package. For an editor installation, paste **RubarooTimesheet.gs** from the release into the script editor and replace appsscript.json with the release manifest. The ZIP contains the same release separated into Apps Script source and HTML files for clasp or API deployment.
4. In Apps Script **Project settings → Script properties**, set PROJECT_ID, WORKSPACE_DOMAIN, OWNER_EMAIL and HR_EMAIL. WELCOME_CC is an optional comma-separated list. BACKUP_FOLDER_ID can identify an existing folder restricted to Rubaroo's owner and permitted maintainers. If omitted, setup creates a private folder in the owner's Drive. Give the second maintainer appropriate access.
5. Select **initialiseTimesheet** in the editor's function menu, click **Run** as the owner, and authorise the Google scopes. Deploy a versioned web app, executing as the deploying user and accessible within the Workspace domain. Open its /exec URL as the owner. Setup creates the owner roster entry, rules and scheduled jobs. Set APP_URL to the stable deployment link for staff emails. Additional staff get access through HR and operations. Verify same-domain identity with an ordinary Workspace account before inviting staff.
6. Check staff and HR permissions, interrupted autosaves, month-end balances and a restore into a separate test project. Confirm HR's starting allowances and historical balances before importing live records.

The command-line deployment accepts owner-authorized Google OAuth credentials through GOOGLE_ACCESS_TOKEN, or GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REFRESH_TOKEN. The token needs userinfo.email, script.projects and script.deployments scopes. Enable the Apps Script API for the OAuth project and the owner's Apps Script API setting. Set RUBAROO_PROJECT_ID, RUBAROO_WORKSPACE_DOMAIN, RUBAROO_OWNER_EMAIL and RUBAROO_HR_EMAIL. Supply RUBAROO_SCRIPT_ID for the dedicated script and RUBAROO_DEPLOYMENT_ID for an existing web app. Run npm run deploy. The command records the script, deployment and URL in the ignored .runtime/deployment.json file. Keep that journal for future updates. A new version updates the existing deployment URL.

## Google Calendar

Enable the Google Calendar API on the existing unbilled project. Under Google Auth Platform, create an internal web application client. Register the exact deployed APP_URL ending in /exec as its authorised redirect URI. Save the client ID and secret in the Apps Script properties CALENDAR_CLIENT_ID and CALENDAR_CLIENT_SECRET. Each person connects their primary calendar from the Day Editor and can add individual meeting titles to their own activities. The account-bound refresh grants are stored in script properties.

In **HR → HR Leave calendar**, set the shared Google Calendar ID. Its owner must grant the deploying People Team account permission to make changes to events. Staff can add, update or remove a saved leave entry. To check the connection, run `verifyTimesheetCalendar` as the owner. It reports the shared calendar access role. Shared events show the staff name and whether it is a half day. Calendar reminders and email invitations are separate from timesheet emails.

## Timesheets and access

Open the account menu at the top of the timesheet to see the signed-in Workspace address. **Switch Google account** opens Google's account chooser in a new tab and returns to this deployment. The original tab can finish its autosaves. The access screen also offers the Google chooser. Workspace handles sign-in, and the app checks the active staff roster.

The app preserves dated check-in and check-out, calculated hours, multiline activities, leave, separate comp-off earned and used, and reflections. A checkout must follow the check-in to calculate hours on that day. The financial year runs from 1 April through 31 March. Staff can browse earlier months and years.

Staff can read active colleagues’ entries and leave balances. A supervisor or mentor has ordinary staff permissions. HR can correct entries with a reason, maintain staff and effective-dated policies, and review corrections and deliveries. Only an owner assigns administrative roles. The shared People Team owner account opens on Dashboard. If an owner enables a personal timesheet for it in Staff and access, it opens on Home. An archived employee loses access and their previous records remain available to HR.

In **HR → Staff and access**, HR or an owner can set **Access role** to Intern, Volunteer or Consultant. These roles can browse the Team directory and open or export only their own timesheet. Interns see one personal Dashboard row, accrue Care Leave and can earn and use comp-off. Casual Leave stays unavailable throughout the internship. Volunteers and consultants record time, activities and reflections without a Dashboard, leave, comp-off or leave summary emails.

Open **Dashboard** to compare Casual Leave, Care Leave and comp-off for any date. The team bars show total days used divided by total days earned in the Indian financial year. Expand **Expired comp-off** for unused amounts and open a person's details for earning and expiry dates. Staff balances include valid carry-forward credits and corrections. On phones, choose a leave type above the staff table. Add `?view=dashboard` to the deployment URL to link straight to this view.

**Team** shows joining dates, birthdays and anniversaries. HR can expand **Inactive** at the bottom to open former staff records. **Instructions** explains daily entries, leave and comp-off using the current rules. Check-in and check-out accept compact or punctuated times such as `1930`, `19:30` or `7.30 pm`. The editor displays all three as `7:30 pm` in India time.

From 1 March, HR and owners see a banner for the financial year beginning on 1 April. Open **HR → Financial year** to review or amend the dated holidays. The nightly job and the first signed-in visit can each open a year automatically. The operation is idempotent and retains the effective leave rules, balances, and holidays entered for that year. HR can add dates after 1 April.

Autosave groups nearby keystrokes for each date. Pending edits survive date changes and, when browser storage is available, a reload in the same browser. The app distinguishes pending edits, confirmed saves and conflicts. Different fields edited by two people can merge. For a conflicting field, the editor shows both versions and lets the writer choose. The service stores a receipt for each committed change and checks database versions during concurrent updates.

## Leave, comp-off and email

Care Leave accrues monthly from joining. Casual Leave accrues after probation. HR maintains annual allowances, joining dates, hard thresholds, holidays and effective dates. Saved historical earnings retain the rule applied to them. Staff can enter full or half days of leave. The shared Dashboard is HR's month-end report.

A booking uses the oldest eligible comp-off credits on the leave date. Credits retain their original 60-day window across 1 April. New earnings settle earlier shortfalls before becoming available. A correction to a full day restores the exact unused part of the original credits. HR can adjust balances and correct credit or settlement allocations. The ledger, entries, audit records and notification request are committed together.

Welcome emails include the new employee's link and copy the configured supervisors and recipients. A booking beyond available credit queues a notice to the employee and HR with the before and after balances. The scheduled mail worker processes notices every five minutes. By default, monthly balances are queued for active staff from 9 am IST on the first of each month. HR can change or disable the schedule in Automation. Replies go to HR. In HR, open **Email delivery** to send welcome, summary or annual opening emails to selected staff or everyone. Automation sets the joining delay, monthly day, April day and India time. Under Email bodies, HR can personalise the welcome and summary messages. History shows each delivery and its status. If an email provider call is interrupted after a message might have left, HR checks Sent mail before retrying it.

## Export a timesheet

In a person's calendar, choose the financial year beside the account menu. Open **Export** and choose New Google Sheet, Excel (.xlsx) or PDF (.pdf). The sheet opens in a new tab. An **Open Google Sheet** link also appears in the calendar. The People Team owns each new Google Sheet and the colleague who exports it gets edit access. Changes to the exported copy stay in that copy. Anyone with access to the timesheet can export that financial year. The export includes daily hours, activities, leave, comp-off, reflections and holidays.

## View or restore a backup

In **HR → Backup and restore**, choose **View backups** to download a complete ZIP, or **Open backup folder in Drive** to browse the underlying files with your Drive account. Keep each ZIP intact.

To recover the live timesheet, HR uploads the ZIP under **Restore backup**. Older ZIPs downloaded directly from a Drive backup folder can also be verified against their original manifest. If an upload stops, select the same ZIP to resume. Review the date, entry count and annual leave ledgers, then select **Restore live timesheets**. Closing the review leaves the live data in place.

The restore reads the staged records back and publishes them together. It restores timesheets, balances, policies, historical staff details and source records. Current account permissions and email delivery history are preserved. Reopen the timesheet after restoration. The previous dataset remains available to the maintainer.

## Import the previous workbook

To transfer a workbook as supplied, set LEGACY_SHEET_IDS and run **reviewTimesheetHistory** as the owner. This stages a private snapshot in Drive and sets LEGACY_STAGED_FILE_ID. Run **transferTimesheetHistory** until it completes, then run **verifyTimesheetTransfer**. The verification reads back each archived page and each imported daily entry from Firestore. It records the counts, roster status and holiday checks.

The transfer copies every source tab, including hidden tabs, with typed values, original display text, formulas and notes. Dated timesheet rows also populate staff calendars and ledgers. For a blank date in the reserved carry-forward rows, an unambiguous date in the notes can identify the workday. A day and month without a year refer to the preceding financial year. Historic Sick Leave is Care Leave. Rows that still lack a date retain their recorded hours and credits in the private source archive for reconciliation. The transfer suppresses historical welcome and shortfall emails.

To add a completed financial year, configure `HISTORY_SOURCE_ID` and `HISTORY_FINANCIAL_YEAR` in Script Properties. Run `stageHistoricalFinancialYear`, then run `importHistoricalFinancialYear` until complete and `verifyHistoricalFinancialYear` to reconcile the archived workbook, daily entries, leave ledger and existing carry-forward records. The annual import preserves current roster access and existing corrections. Previously unlisted staff receive inactive profiles. In workbooks with a comp-off status column, dated leave bookings determine use. The original status stays in the private archive.

Set LEGACY_SHEET_IDS to the source workbook IDs, oldest first. In the editor, select **reviewTimesheetHistory** and click **Run** as the owner. The execution log gives the ID of the private JSON review file in the backup folder. The importer matches staff by Workspace email and actual dates. It retains source row references and lists conflicting copies, missing earning dates and unrecognised leave entries for HR. An identical historical credit repeated in two years counts once.

HR reviews the dated entries, opening credits, remaining amounts, shortfalls, original reference rows and Dashboard figures. Unresolved rows stay in the review file. In that file, confirm records to import and set approved to true. Set LEGACY_REVIEW_FILE_ID to the reviewed file ID and run **importReviewedTimesheetHistory**. Rerun it until the import reports completion. It resumes from the last committed group and suppresses historical email. HR can record verified opening adjustments and correct reconstructed allocations. The source workbooks and review file remain the evidence for historic links that were never recorded.

## Backup and recovery

An Apps Script job starts a dated Drive backup nightly. It pages through a consistent Firestore snapshot, compresses document batches, records SHA-256 checksums and writes the manifest last. The HR screen shows the last completed copy. The owner can select **backUpTimesheet** in the editor to start a backup or resume one in progress.

To verify recovery, create an empty Firestore Standard database in a separate test Google Cloud project. Grant the owner access and set RESTORE_PROJECT_ID. Run **verifyTimesheetRestore** until all parts are verified. The routine checks every restored document against its source, verifies the roster and policy, and calculates balances from the restored records. A restore fence disables outgoing mail in the test database. Retain the verified Drive copy independently of deployment ownership.

Workspace covers the web app, email and Drive. Firestore's free quota covers one database per project, 1 GiB of storage, 50,000 reads per day and 20,000 writes per day. Backup and restore reads, historical records and audit growth count toward those limits. A restore recovers through the last completed copy. [Firestore quotas](https://firebase.google.com/docs/firestore/quotas) · [Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas)

## Release

The GitHub checks run ledger and autosave tests, a browser suite at laptop and phone sizes, and production REST requests against the isolated Firestore emulator. A version tag publishes the Apps Script ZIP, single-file edition and manifest to GitHub Releases. Update the existing Workspace deployment with the new version to retain staff links.

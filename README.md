# AmbagUp

A 16-bit retro pixel-art group expense, contribution ("ambagan") pot, and Messenger-style group chat app for barkadas, classes, and trips.

## Project Structure

```text
AmbagUp/
├── frontend/   # Next.js (App Router) + TypeScript + Tailwind CSS + Retro Pixel UI
├── backend/    # Express + TypeScript API (Realtime & Gemini AI-ready)
└── .gitignore
```

## Getting Started

### 1. Frontend
```bash
cd frontend
npm install
npm run dev
```

### 2. Backend
```bash
cd backend
npm install
npm run dev
```

## Repayment verification

Use Node 26 and run `npm ci` in each app directory. For local development, configure server credentials in `backend/.env` only. The Next.js server uses `API_URL` for the local proxy. Restart Next.js after changing it. Open `/dashboard?demo=1` to preview sample groups without a database.

From `backend`, run `npm test` to build TypeScript and run both API contract tests plus the account, ledger, group and AI suites. From the repository root, `npm run build:cloudflare` builds the Worker and static frontend.

### Disposable database test

Use a dedicated local PostgreSQL 17 cluster with the default READ COMMITTED isolation. As the local administrator, create these NOLOGIN fixture roles once in the disposable cluster.

```sql
create role service_role;
create role anon;
create role authenticated;
```

Set `PGHOST=127.0.0.1`, `PGPORT` and `PGUSER` for that cluster and use a local password file or session-only `PGPASSWORD`. Run `npm run test:postgres` in `backend`. The administrator needs to create a temporary database and assume the fixture roles. The test drops its own database and leaves the cluster roles intact. It checks client denial, reviewer permissions, a departed member, overlapping approvals and the dashboard balance after reconnecting.

### Deployment order

1. Confirm the target project, back up its grants and compare the existing tables with [the fixture](backend/integration/repayment-postgres.cjs). Check the ID types, numeric amounts, member roles, JSON splits and the server role's row lock privileges. The app uses server-side payment writes. Check for other direct client writers before revoking their access.
2. Apply [the migration](supabase/migrations/20261230000100_review_repayment.sql) in staging. It restricts the review function to the service role and revokes direct payment writes from anon and authenticated. Verify both API routes against staging before production. A missing function returns a review error without a direct update fallback.
3. Release both backends together. Verify a pending payment, one approval, a replay and a second device reload. If review fails, pause writes, reload the payment status and check the migration and grants. Keep reviews paused during rollback to avoid the old concurrent update path. Restore previous grants only from the verified backup.

## Local group journey

Use a **disposable** PostgreSQL 17 cluster with the three roles described above. Create an empty database named `ambag_mvp`. Connect to it as the local administrator and run [local-schema.sql](backend/integration/local-schema.sql), then all SQL files under `supabase/migrations` in filename order. Never run the fixture against a hosted project.

The preview uses a test-only adapter loaded before the Express server. It translates the subset of REST queries used by this journey to parameterized PostgreSQL queries as `service_role`. It disables external fetches. It does not test PostgREST, live Gemini, OAuth, email or hosted RLS. Keep local credentials out of Git.

With the local PostgreSQL `PGPORT`, `PGUSER` and password file configured, run the following from `backend` in PowerShell.

```powershell
$env:PGHOST = '127.0.0.1'
$env:PGDATABASE = 'ambag_mvp'
$env:LOCAL_FIXTURE = '1'
$env:BIND_HOST = '127.0.0.1'
$env:PORT = '4012'
$env:FRONTEND_URL = 'http://127.0.0.1:3012'
$env:DOTENV_CONFIG_PATH = 'NUL'
$env:SUPABASE_URL = 'http://127.0.0.1:55486'
$env:SUPABASE_SECRET_KEY = 'fixture-only'
$env:AUTH_SECRET = [guid]::NewGuid().ToString()
npm run build
node -r ./integration/fixture.cjs dist/index.js
```

In a second terminal from `frontend`, set `$env:API_URL='http://127.0.0.1:4012'` and run `npm run dev -- -H 127.0.0.1 -p 3012`. Open the [local dashboard](http://127.0.0.1:3012/dashboard) after signing in. Invite links use the current origin. A phone cannot reach another computer's loopback address.

From `backend` run `node --test integration/group-journey.cjs` for Express and socket checks. To run the same HTTP journey against the Worker in Node, set the local PG variables and `CHECK_WORKER=1`. For browser checks run `node integration/browser.cjs` with Chrome installed and Playwright on the Node module path. Use `CHECK_PRODUCTION=1` to target a Next.js production build on 3013. The tests create disposable accounts only. Stop local processes after use. Restarting with a new session secret requires signing in again.

### Synthetic scan checks

Build the backend and start the disposable preview described above. From the backend directory, use the same local fixture variables and session secret as the preview, with Chrome and Playwright available as for the browser checks. The test uses the frontend installation of Sharp to render synthetic PNGs. Leave the preview's external fetch restriction enabled.

- Run `node integration/ai-journey.cjs` and `node integration/ai-journey.cjs --worker` for deterministic scans. No external provider or real credentials are required. Set `CHECK_PRODUCTION=1` for the local production build on port 3013.
- For a live check only, put `GEMINI_API_KEY` in the ignored backend `.env` file and append `--live` to either command. This sends two generated images to Gemini and can consume quota. Use `--live-proof` instead to test only the payment image live. The receipt then uses a fixture response.
- The browser uses the local preview for sign-in, group membership, expense saving, review and export. Only the two scan routes are intercepted. By default a temporary loopback Express server handles scans. With `--worker`, the local Worker handles them. Responses are replayed in memory through the other adapter. The harness rejects unexpected images and query-string keys. The ordinary preview stays offline.
- Check that an unconfirmed scan writes nothing. The shared bill should save at PHP 600, with PHP 300 owed until approval. The approved image must be unavailable and the CSV must omit its reference. A provider may reject the simulated transfer. Keep that rejection intact, use manual entry when needed and report live and fixture results separately.

### Staging prerequisites

Check existing role and split-mode constraints, invite defaults, any membership triggers, duplicate room memberships and direct client grants. Back up the schema and grants. Compare the hosted migration history with 001–013 and apply pending migrations in order before deploying the corresponding backends. Confirm the room mode and role values, unique invitations, private client permissions, and a full invite-to-settlement test on a separate staging origin. If verification fails, pause writes and restore the previously tested schema, grants and matching application revision together.

[011](supabase/migrations/20261230001100_report_dates.sql) supports text and date expense columns in both reports. [012](supabase/migrations/20261230001200_server_access.sql) enables row-level security on existing app tables and removes direct browser grants. Check for legacy clients, including polls and password resets, before rollout. Review inherited and existing service grants separately. The migration preserves existing server permissions.

[013](supabase/migrations/20261230001300_chat_metadata.sql) supplies metadata for chat inserts even when the database has no default. After applying pending migrations, run [verify-staging.sql](supabase/verify-staging.sql) in the staging SQL editor. Expect zero findings for this project's tables, RPC signatures and payment trigger. Investigate any missing tables, including legacy polls and password resets. This read-only check cannot confirm function bodies, migration history or effective application behavior. Send a synthetic chat message twice with one request ID and confirm a single message. Test proof removal on both approval and rejection.

Run `npm --prefix backend run test:postgres` against an isolated loopback PostgreSQL cluster with the test roles. The staging regression creates a disposable database, loads synthetic UUIDs and text dates, and checks browser denials and server access. Repeat those checks on staging with a valid publishable key and test identities. An invalid key alone cannot demonstrate table protection. Verify both report dates around Manila midnight and confirm non-reviewers cannot export.

Run `npm run build:cloudflare` and `wrangler deploy --dry-run` before release. Confirm the Worker account, staging origin, backend secrets and database project match. Check that the deployed dashboard and health route return 200 and unauthenticated requests to `/api/dashboard` return 401. A healthy public route alone does not verify backend configuration.

The room shows the latest 60 messages and expense cards combined. The expense CSV contains historical shares and excludes repayment proofs. It is limited to 2,000 bills per export. Use Print expenses to save a PDF. These are pre-repayment reports. For the reconciled ledger, use the liquidation controls described below.

## Room tools

Apply migration 006 after the membership and activity migrations. Check the existing rooms table for current_amount and target_amount. This migration adds room_events and room_votes and a server-only room_update function. It does not move funds. Back up grants and data before deployment. If a rollback is necessary, stop contribution recording, preserve the event ledger and revert both APIs together. Do not reset current_amount.

Set a positive goal to track receipts. Owners and treasurers record money already received on behalf of a member. A contribution never reduces a bill. The latest five entries and five yes/no polls appear in the room. The room rejects contributions above the goal. Retry an interrupted entry in the original tab without changing the contributor or amount. Check history before resubmitting from another session.

Users may change a vote. Only group totals and the viewer's own choice are shown. Reminders appear in chat once per hour at most. No external messages are sent. The browser test uses synthetic accounts, forces a lost contribution response, reloads and retries, then exercises the invite, payment and export flows.

### Chat and settlement

Apply [migration 007](supabase/migrations/20261230000700_room_stream.sql) after 006. It adds member-checked room functions, persistent reactions and temporary typing status. Only the service role may call the functions. Check that anon and authenticated cannot access the tables or RPCs directly. Restore matching API and frontend revisions together if reverting. Preserve reaction data before restoring the previous schema.

Typing sends only an active flag and expires after six seconds. Members can toggle like, heart or laugh once each per message. Expense cards open the original bill for repayment. Privacy mode hides cards and settlement details.

**Who pays whom** compares net balances in centavos. It minimizes transfers for up to 14 members with nonzero balances and shows an estimate for larger groups. Offsetting bills can change the payee. Always submit against the original bill. Only verified repayments count. Invalid ledgers or rooms above 2,000 expenses or 5,000 verified repayments suppress the plan, cards and badges to avoid partial results.

Room badges use the following rules.

- **Early Bird Payer** requires a full share submitted within 24 hours of bill creation and subsequently verified.
- **Treasurer MVP** requires approving repayments on three distinct bills.
- **100% Settled** requires at least one positive debt and no outstanding personal shares.

### Saved accounts and liquidation

Apply [migration 008](supabase/migrations/20261230000800_liquidation.sql) after 007. Verify the unique room membership index and test service-role RPC access before enabling either backend. To roll back, revert the clients and both APIs together, revoke the two new RPC grants and preserve saved data under restricted access.

In **Repayments → Payment details**, each member can share one GCash, Maya and bank account per room. Use an 11-digit mobile number beginning with 09 or a 5–24 digit bank number. All current group members can read shared details. Removing membership deletes the corresponding accounts. Numbers and QR images are private to the room but stored in the database. Avoid logging request bodies. Use a cropped PNG or JPEG up to 4 MiB. The browser produces a 400 px monochrome preview. Check the recipient in the payment app before sending. Changing account information clears the QR. No transfer is initiated or verified by sharing details.

In **Expenses**, owners and treasurers can choose **Liquidation · CSV** or **Liquidation · PDF** and then Print or Save as PDF. Both use the same report format. Each export takes a fresh snapshot. Expenses include the payer’s own share. Assigned to others minus verified repayments equals outstanding. Pending and rejected submissions remain visible. Contributions are reported separately. Filter CSV by Record before summing Amount to avoid counting totals, expenses and shares together. Reports omit payment details, proof images and references. The export stops above 2,000 bills, 5,000 repayments or 5,000 fund entries. Reconcile inconsistent rows before retrying.

For the optional QR round-trip check, make jsqr 1.4.0 and pngjs 7.0.0 available on the local test NODE_PATH and set CHECK_QR=1 when running backend/integration/browser.cjs against the disposable fixture.

### Corrections and private payment proof

From **Expenses → Correct bill**, the original payer who created the bill can change the title, date, total or split. Existing shares open as exact PHP amounts because the ledger retains allocations, not the original receipt lines. Review the split after membership changes. Pending or verified payments lock corrections. If the only submissions were rejected, the bill can be corrected again. A stale edit returns 409. Reopen the group to load the current version.

**Repayments → Upload Proof Screenshot** accepts a screenshot with manual entry or optional Gemini extraction. The app creates a smaller JPEG for review. Crop to the transaction and remove unrelated details before uploading. The file limit is 8 MiB and the review copy must fit 90,000 characters as a JPEG data URL. Only the submitter and current owners or treasurers can request an image. Each read rechecks membership and returns a private, non-cacheable response. The viewer closes when the tab is hidden or after one minute. The review transaction deletes the image from the active database on approval and rejection. Unreviewed images remain pending. Payment history, submitted transaction fields and a fingerprint remain. Deletion does not retract previously viewed copies or purge backups or an external processor’s records.

Apply [009](supabase/migrations/20261230000900_corrections_and_proofs.sql) and [010](supabase/migrations/20261230001000_proof_retries.sql) after 008 and before either backend. Verify the service role, client grants and trigger on a staging copy. Schedule the index build during a quiet period. Keep request bodies out of logs. Check that an ordinary member cannot read someone else’s proof, then reject a synthetic submission and verify its pending image row is gone. Check backup retention separately. For rollback pause submissions and edits, restore matching application versions together and retain the restricted proof table and deletion trigger until all pending reviews are resolved. Never restore previously removed images to the active database.

# AmbagUp — Feature Roadmap & Team Task Checklist

> AmbagUp helps friends and classmates track shared expenses, see who paid what and settle group balances.
> **Stack**: Next.js 15 + TypeScript + Tailwind CSS (`frontend/`) • Express + TypeScript + Socket.io (`backend/`) • Gemini Free Model (Phase 2).

---

## Website completion plan

The dashboard reads Supabase memberships, expenses and verified payments. Use `/dashboard?demo=1` for sample data and `/dashboard` for signed-in testing. The checklist below is the current assignment list. The detailed feature inventory follows the historical notes.

### Group Room handoff

- [ ] **Project lead** — Own the responsive room layout, motion and shared visual components. Proposed direction is concept 03, the receipt ledger with an always-visible balance and mobile actions. Use a fixture until Clark connects the data. Keep chat and settlement accessible as separate views.
- [x] **Clark · local** — Show members, expenses, balances and persisted chat. Authenticate socket subscriptions. Check reconnect and message retries across isolated browser sessions.
- [ ] **Clark · device check** — Repeat on separate physical devices with throttled networking, sign-out and revoked membership.
- [x] **Marnol** — Own receipt scanning and identity services. Supply the editable scan result to Clark’s form. A failed scan must leave manual entry usable.

### Marnol · AI integration and account services

- [x] **First priority with the project owner** — Enable Google in Supabase Auth with the Google web client ID and secret. Register Supabase’s callback in Google Cloud. Allow the exact `FRONTEND_URL` followed by `/?login=1` in Supabase, including `http://127.0.0.1:3012/?login=1` for this preview. Set the server’s `SUPABASE_PUBLISHABLE_KEY`. Keep secrets out of Git. The app already starts PKCE and exchanges the code at `POST /api/auth/google`. Verify first login, returning users, cancellation and email collisions. Never auto-link a password account.
- [x] Verify email registration, duplicate email handling, sign-out and sign-in with a dedicated staging account and confirm the dashboard opens after reload. Set the frontend build’s `API_URL` to the Express origin for the same-origin `/api` proxy.

- [x] Replace the sample response at `POST /api/ai/scan-receipt` with server-side Gemini integration. Require authentication and room membership, restrict file types and sizes, rate-limit uploads and keep credentials and receipt contents out of client bundles and logs.
- [x] Build the receipt capture, upload and review UI. Extract merchant, date, items, quantities, fees, discounts and PHP total. Flag mismatches and uncertain fields. Allow edits, cancellation, retry and manual entry when offline or over quota. Pass only a confirmed draft to Clark’s expense form.
- [x] Connect the chat parser, proof extraction and group summary in section 8. Require human confirmation for expenses and treasurer approval for repayments. Test blurred receipts, duplicate submissions, incorrect totals and unavailable AI.
- [x] Complete section 7 with real provider callbacks and emailed reset codes. Enforce expiry, single use and attempt limits. Remove development shortcuts from the deployed flow. Test login, logout, recovery and expired links.
- [x] Document server configuration and Supabase access policies. Verify browser keys cannot read password hashes, reset codes, private receipts or unrelated groups. Deploy the API with production origins and secrets and verify health checks.
- [x] Shipped persisted per-group chat + dedicated Dashboard Chat tab, inline expense edit/delete, conversational `@AmbagAI` ledger assistant, redesigned Profile Settings modal (photo upload, privacy controls & account security), `/privacy` page, Cloudflare Worker deployment (`ambagup.devbased.workers.dev`), and security hardening (Socket.io auth, auth rate limits, `AUTH_SECRET` guard, Facebook OAuth removal) *(PRs #9–#15)*.

### Clark · Groups, expenses and settlement

- [x] **Clark · local staging rehearsal, 2026-12-30** — Applied 001–012 to a disposable PostgreSQL database with UUID expense and payment IDs and text expense dates. Fixed both report date fallbacks in 011. Checked server access, browser role denials and non-reviewer export denial after 012. All 61 backend checks, three PostgreSQL tests, Express and Worker settlement journeys and both offline scan journeys passed.
- [x] **Clark · local release checks** — Backend and Cloudflare static builds, frontend type check, Wrangler dry run and seven auth/dashboard tests passed. Local Wrangler served the dashboard and health endpoint (200) and denied anonymous dashboard data and profile requests (401) with synthetic settings.
- [x] **Clark · browser regression** — Both local development and production previews passed at 1366×900 and 390×844. Waited for the saved shares and verified three ₱201 amounts before correction. Checked exports, QR download, rejection and proof removal, replacement and settlement after reload.
- [x] **Clark · staging rehearsal follow-up, 2026-12-30** — Replayed 001–013 locally. Checked chat with required metadata and no default, duplicate retries and outsider denial. [Permission audit](supabase/verify-staging.sql) returned zero findings on the fixture and caught an email grant, missing server execute permission, a disabled proof trigger and one missing status updates. Reran 61 backend checks, three PostgreSQL tests, both API and offline scan journeys, both browser previews, frontend type checking, Cloudflare build and dry run successfully.
- [x] **Clark · packaged Worker, 2026-12-30** — Built the workspace at `b6402ab` plus local changes. Wrangler dry run passed. In Wrangler local mode, a temporary loopback adapter connected the bundle to synthetic PostgreSQL data. Three accounts joined, split, settled and reloaded. A stranger was denied. Public pages and health returned 200. Anonymous dashboard data and profile requests returned 401. Reran both browser previews, both API and offline scan journeys, 61 backend checks, three database tests and frontend type checking successfully.
- [ ] **Clark · hosted release gate** — Project `vpbhypymupgqxvpkvtao` confirmed. REST metadata showed the legacy schema without the required RPCs. Rechecked at 21:25 local on 2026-12-30. The connector denied project lookup, migration history and read-only SQL and configured client keys returned 401. Recheck project access, back up schema and grants, reconcile migration history, then apply pending changes through 013, run the permission audit and verify real role permissions and chat retries. Follow [staging prerequisites](README.md#staging-prerequisites).
- [ ] **Clark · deployed site** — Confirm the Cloudflare account and staging URL. On the 2026-12-30 recheck, the configured host failed DNS and the connected account could not find Worker `app` (10007). Pages discovery also failed authentication (10000). Verify the deployed revision, health, auth, settlement, proof deletion and exports before release.

- [x] Add dashboard group creation through `POST /api/groups` and keep landing-page invitations sample-only.
- [x] Create rooms and owner membership in one transaction. Join by code or invite link without duplicating membership. Generate QR invitations locally. Prepare a development room with an owner, treasurer and member.
- [ ] Verify group creation and roles against staging. Scan a QR from a second device on a reachable origin. The loopback preview is local only.
- [x] Persist chat and refresh active rooms. Express signals new activity through Socket.IO. The Worker uses polling. Reload balances and repayment status after review.
- [x] **Local** — Track money received against a fund goal. Limit recording to owners and treasurers. Store yes/no polls, votes and in-chat reminders.
- [x] **Local** — Expand an expense in chat and open its repayment form. Show typing status and toggle reactions.
- [x] **Local** — Compare simplified net transfers with the original unpaid bills. Show reliability badges from verified repayments.
- [x] **Local verification, 2026-12-30** — 59 backend tests, two isolated PostgreSQL tests and both API journeys passed. Three Chrome accounts exercised chat, expense cards, approvals and badges at desktop and mobile sizes.
- [ ] Check migration 007 grants and live room updates in staging before releasing the new clients.
- [x] Use one confirmed expense editor with equal, exact, percentage and one-member-per-item splits. Validate sums in centavos. Assign or remove treasurers as owner. Restrict expense CSV to owners and treasurers.
- [x] **Local** — Correct a saved bill’s title, date, total and split as its original payer and creator. Preserve earlier amounts and shares. Reject stale edits, unauthorized edits and changes while a repayment is pending or approved.
- [x] **Local** — Limit payment screenshots to the submitter and current owners or treasurers. Hide transaction details from other members. Delete the pending image on approval or rejection and prevent duplicate pending uploads for the same bill and submitter.
- [x] **Local verification, 2026-12-30 evening** — 61 backend checks, two PostgreSQL tests and both API journeys passed. Tested concurrent edits, revoked reviewer access, malformed images and deletion on both decisions. Three browser accounts corrected a ₱603 bill to ₱600, rejected a screenshot, submitted a replacement, settled and exported without live AI.
- [x] **Clark · local with live Gemini, 2026-12-30** — Express scanned a synthetic ₱600 receipt and ₱300 transfer. The Worker read ₱620 and the user-confirmed shared amount saved as ₱600 after excluding a ₱20 personal item. The Worker initially rejected the synthetic proof as unreadable. Retried the proof alone successfully after sharing the Express prompt. No real payment was sent.
- [x] **Clark · scan regression** — Both local APIs deny nonmembers and unauthenticated scans. Checked draft correction, confirmation, private image review, deletion, settlement and CSV redaction. Fixed payment fields carrying into the next draft, prevented non-PHP amounts from autofilling, bounded Worker uploads and moved the Gemini key out of URLs. See [synthetic scan checks](README.md#synthetic-scan-checks).
- [ ] Check migrations 009 and 010 with staging roles, confirm proof deletion and retention settings and repeat the scan journey against the deployed APIs.
- [x] **Local** — Save, change and remove GCash, Maya and bank details per room. Copy a member’s number and download an optional QR from Repayments.
- [x] **Local** — Owners and treasurers can print liquidation reports to PDF or download CSV. Include shares, verified credit, outstanding amounts, review history and separate fund receipts.
- [x] **Local verification, 2026-12-30** — 61 backend checks, two isolated PostgreSQL tests, Express and Worker journeys, and the three-account production browser flow passed. The downloaded QR decoded to the test payload. CSV and PDF matched after approval, including separate contributions.
- [ ] Before release, verify migration 008 on staging, scan a test QR with a second device and check exports after membership changes.
- [x] **Local verification, 2026-12-30** — Express and Worker use one repayment review function. Isolated PostgreSQL checks cover membership, reviewer roles, outstanding shares, conflicting approvals and replay. Run `npm run test:postgres` from the backend using the [local setup](README.md#repayment-verification).
- [ ] Apply the reviewed migrations in order on staging before releasing either API. Verify the hosted schema, grants and two-account flow. Refresh the group and dashboard after changes. Provide loading, empty, error and retry states.
- [ ] Deploy the frontend against Marnol’s API. Verify links, mobile navigation, keyboard access, privacy mode and all visible actions using the production build.

### Shared contract and release checks

- [ ] Agree on the editable receipt draft before building the two flows. Use a test fixture with merchant, date, line items, fees, discount and total. Clark’s save endpoint owns validation and persistence. Store `paid_by` and `splits` keyed by member ID in PHP, comparing totals in integer centavos. Link payments to `expense_id` and count only verified amounts.
- [x] **Clark · local journey** — Registered and signed in with synthetic accounts, created and joined a room, corrected a receipt, split the bill, submitted proof, approved it and exported the ledger. Verified the manual path separately. Desktop and mobile Chrome viewports used an isolated PostgreSQL fixture.
- [ ] **Marnol and Clark** — Test a new account through sign-in, group creation, invite acceptance, receipt correction, split, repayment, confirmation and export on desktop and phone. Repeat with AI disabled using manual entry.
- [x] **Clark · local regression** — A ₱600 equal split gives the payer ₱400 credit. Pending payments leave it unchanged. Concurrent reviews credit one ₱200 payment exactly once. The last repayment settles the balance on a fresh database read. Both APIs deny payment reads to a nonmember.
- [ ] **Clark · staging** — Repeat that settlement in two browsers. Confirm the last payment settles the group, survives reload and stays invisible to a nonmember.
- [ ] **Marnol and Clark** — Run both production builds and `node --test test/auth.test.cjs test/dashboard.test.cjs` from the built backend. Record the staging URL, test results and setup instructions in the release PR. Verify the deployed site with test accounts before marking the website complete.

### Local evidence · 2026-12-30

See [local testing](README.md#local-group-journey). The manual journey passed with three participants on Express and the Worker handler against a PostgreSQL fixture. A fourth account was denied. No hosted schema changes, external invites, deployment or release PR. Keep the staging and live-provider checks open.

## Historical milestones

### 1. Project & Workspace Setup
- [x] Separate `frontend/` (Next.js App Router) and `backend/` (Express + Socket.io) structure
- [x] Root `.gitignore` (excludes `node_modules/`, `.next/`, `dist/`, `.env*`, `*.tsbuildinfo`) & `README.md`
- [x] Installed pixel-art UI libraries (`pixelarticons`, `nes.css`, `framer-motion`, `canvas-confetti`)
- [x] Initialized Git repository and pushed to GitHub (`VanquishVoid/AmbagUp`)

### 2. 16-Bit Rotating Pixel World Landing Page
- [x] Custom 60fps HTML5 `<canvas>` pixel world (`PixelWorldCanvas.tsx`) with twinkling starfield & shooting stars
- [x] **8 animated 16-bit trip biomes** spaced every 45° around the rotating planet:
  - [x] Mountain Camp (*Tagaytay Pine Camp* — glowing tent, crackling campfire & sparks)
  - [x] Beach Outing (*La Union Barkada Beach* — animated waves, swaying palms, tiki hut)
  - [x] Night Foodtrip (*Samgyup & Night Market* — twinkling city skyline, neon stall, lanterns)
  - [x] Class Fund (*CS 4A Thesis & Grad Fund* — campus hall, clocktower, waving pennants)
  - [x] Theme Park (*Enchanted Barkada Night* — spinning neon Ferris wheel, carnival tent, balloons)
  - [x] Karaoke & Gig (*Barkada Videoke Night* — bouncing equalizer bars, sweeping spotlights, music notes)
  - [x] Mountain Hike (*Mt. Pulag Sea of Clouds* — layered summit peak, drifting clouds, summit flag)
  - [x] Island Hop (*El Nido Island Hopping* — limestone cliffs, turquoise lagoon, bobbing bangka boat)
- [x] Animated **pixel Barkada Bus** (with headlight beam & exhaust puffs) driving around the planet
- [x] Animated **pixel Airplane** orbiting above the planet with dotted contrail & blinking wing lights
- [x] Boxy, zero-radius pixel UI (`Concept 1` Sky-Top + unobstructed center planet + compact bottom Money Pot strip)
- [x] Minimized white chromatic `AMBAGUP` logo in top-left navbar & `AUTO-ORBIT` toggle
- [x] 25 authentic `pixelarticons` SVG icons extracted into reusable `PixelIcon.tsx`
- [x] Interactive landing page demo: live **Animated Money Pot** (`+₱200` coin burst + confetti) and live **Barkada Chat** preview + Singil Bot nudge

### 3. Authentication & DB-Ready Backend
- [x] **Concept 2: Barkada Boarding Pass** boxy 2-column pop-up auth modal (`AuthModal.tsx`)
  - [x] Interactive pixel avatar badge color picker & live traveler preview
  - [x] `SIGN IN` and `REGISTER` tabs
  - [x] **Continue with Google, Discord, and Facebook** buttons (instant dev OAuth mode, ready for real credentials)
  - [x] Full 2-step **Forgot Password -> 6-Digit Reset Code -> Set New Password** flow
- [x] Backend crypto utilities (`backend/src/utils/authCrypto.ts`): salted `scrypt` password hashing, timing-safe checks, HMAC-SHA256 signed session tokens, 6-digit reset codes
- [x] Backend Auth REST routes (`backend/src/routes/auth.ts`): `/register`, `/login`, `/oauth`, `/forgot-password`, `/reset-password`, `/me`
- [x] Isolated DB handoff repository (`backend/src/repositories/userRepository.ts`) ready for DB teammate
- [x] User session persisted in frontend navbar (pixel avatar badge + Sign Out) and synced to demo chat

---

## Feature inventory

### 4. Database Integration (Marnol and Clark)
- [x] Connect Supabase in `backend/src/repositories/userRepository.ts`
- [x] Design & migrate schemas for `users`, `password_resets`, `rooms`, `room_members`, `messages`, `expenses`, `payments`, `polls`
- [x] Store trip rooms, chat and fund totals in PostgreSQL. Verify persistence on a new connection.

### 5. Real-Time Messenger-Style Trip Room (`/room/[id]`)
- [ ] Dedicated Trip Room page with pinned animated **Money Pot** HUD at the top
- [x] Persist group chat and emoji reactions. Express signals updates via Socket.IO and the Worker polls. Typing status expires after six seconds.
- [x] Create Room & Join via Invite Code / QR Link wired to backend *(`/api/rooms`, `/api/groups`, `/api/rooms/join`)*
- [x] Interactive **Expense Cards** posted directly inside the chat stream
- [x] **Resibo (Payment Proof)** image upload & treasurer **Verify** button
- [x] Built-in yes/no polls inside chat with one changeable vote per member.
- [x] Owner or treasurer can post a friendly group reminder in chat once per hour.

### 6. Core Expense, Splitting & Treasurer Tools
- [x] A positive goal enables the contribution pot. Rooms without a goal use the bill splitter. Contributions stay separate from repayments.
- [x] Split equally, by exact amount, percentage or assigned receipt item. Item subtotals must match the final total. Use exact amounts for shared fees.
- [x] **Smart Debt Simplification** — Minimum transfers for up to 14 nonzero balances, estimated beyond that. Repayments stay tied to bills.
- [x] Saved **GCash / Maya / Bank QR** payment details for 1-tap copying
- [x] Print or save an expense report as PDF and export per-member shares as CSV. Owner and treasurer only.
- [x] Transparent liquidation ledger with **PDF / CSV export** for class treasurers
- [x] Barkada reliability badges (*Early Bird Payer*, *Treasurer MVP*, *100% Settled*)

### 7. Production Auth & Email
- [x] Connect real Google & Discord OAuth *(Google live; Discord PKCE/profile sync implemented; Facebook OAuth removed and auth hardened in PR #15)*
- [x] Wire SMTP / Resend / Brevo email delivery for Forgot Password 6-digit codes (and disable `devResetCode`)

### 8. Gemini (`gemini-3-flash-preview`) AI Features
- [x] Plug `@google/genai` into `backend/src/index.ts` (`/api/ai/scan-receipt`) using `GEMINI_API_KEY`
- [x] **Receipt Photo Scanner (Vision)**: Extract store, line items, service charge, and suggest splits
- [x] **`@AmbagAI` Taglish Chat Parser**: Create expense cards from natural chat messages
- [x] **GCash / Maya Proof Auto-Check**: Read amount & reference number from uploaded screenshots
- [x] **AI Trip / Class Liquidation Summary**: One-click clean financial recap


### 9. High-Demand User Features
- [x] Installable PWA (`frontend/public/manifest.json` + mobile web-app metadata in `layout.tsx`)
- [x] Shareable deep-link routes (`/join?code=XXXXXX` and `/dashboard?room=ID`) + 1-click Copy Join Link
- [x] Shareable PNG "Resibo" Summary Card export (`frontend/src/lib/summaryCardPng.ts`)
- [x] Expense Categories (`Food & Drinks`, `Stay & Lodging`, `Transpo & Gas`, `Activities`, `Class & Printing`, `Other`) + visual Category Breakdown & 80%/100% Budget Burn Alerts
- [x] Optional Payment Due Dates & overdue status helpers (`frontend/src/lib/expenseMeta.ts`)
- [x] Multi-Currency Travel Converter (`USD`, `JPY`, `KRW`, `THB`, `SGD`, `TWD`, `HKD`, `EUR` -> auto-converted to PHP)
- [x] Ghost / Unregistered Guest Members manager + chronological Room Activity & Audit Log (`RoomExtrasPanel.tsx` + `supabase/migrations/20261231000100_demand_features.sql`)

# AmbagUp — Technical Project Audit & Prioritized Roadmap

**Audit Date:** December 23, 2026  
**Live Deployment:** https://ambagup.devbased.workers.dev  
**Supabase Project:** `vpbhypymupgqxvpkvtao`  
**Audit Basis:** Direct inspection of source code, Supabase PostgreSQL catalog/RLS/indexes/advisors, and automated test suites (`6/6` release tests + `45/45` backend unit tests passing prior to audit).

---

## 1. Project Overview

AmbagUp is a full-stack group expense management web application built for friends, barkadas, and classmates to track shared expenses, split costs, verify repayments with Treasurer approval, communicate in per-group chat, and leverage Google Gemini AI for receipt scanning, payment proof extraction, Taglish/English expense parsing, and verified ledger summaries.

---

## 2. Existing Architecture

### Frontend (`frontend/`)
- **Framework:** Next.js 15 (`App Router`, static export via `STATIC_EXPORT=1` for Cloudflare Workers; `/api/*` rewrite proxy to `localhost:4000` in local dev).
- **Routes:** `/` (`LandingPage` + `AuthModal`), `/dashboard` (`Dashboard` with Overview, Groups, Chat, Activity tabs + Group Room modal + `ProfileSettingsModal` + `ReceiptScanModal`), `/privacy` (Privacy Policy & User Data Deletion).
- **Styling:** Tailwind CSS + modular feature CSS (`landing.css`, `auth.css`, `dashboard.css`, `receipt-scan.css`, `group-ai.css`, `profile-settings.css`) with light and `.night` dark themes.
- **State & Auth:** Client-side `useState`/`useMemo`, JWT stored in `localStorage` (`ambagup_token`, `ambagup_user`), isolated demo mode via `/dashboard?demo=1`.

### Backend (`backend/` + `wrangler.jsonc`)
- **Local Development:** Node.js + Express (`backend/src/index.ts`) + Socket.io on port `4000`.
- **Production:** Cloudflare Worker (`backend/src/worker.ts` bundled to `backend/dist/worker.mjs` at `74.4 KB` via `scripts/build-cloudflare.cjs`) serving both `/api/*` and static frontend `ASSETS` (`frontend/out`) from `https://ambagup.devbased.workers.dev`.
- **Auth & Email:** Custom HMAC-SHA256 JWT (`authCrypto.ts`), `scrypt` password hashing, Supabase PKCE OAuth (`Google`, `Discord`), Brevo/Resend transactional recovery emails (`passwordRecoveryService.ts`, `emailService.ts`).
- **AI Services:** Google Gemini (`gemini-3-flash-preview` with `gemini-3.6-flash` fallback) via `geminiReceiptService.ts`, `receiptValidation.ts`, and `geminiGroupAiService.ts`.

### Database (`Supabase PostgreSQL`)
8 tables in `public`:
- `users` (with `avatar_url`, `privacy_settings` JSONB)
- `password_resets` (hashed OTP + hashed one-time link token + attempt count + expiry)
- `rooms` (with unique `invite_code`, `biome`, `mode`, `target_amount`)
- `room_members` (unique `(room_id, user_id)`, `role`: `owner` | `treasurer` | `member`)
- `expenses` (`total_amount`, `split_mode`, `splits` JSONB, `paid_by`, `created_by`, `confirmed_by`, `confirmed_at`, `expense_date`, `category`)
- `payments` (`room_id`, `expense_id`, `user_id`, `amount`, `status`: `pending` | `verified` | `rejected`, `reference_number`, `proof_hash`, `verified_by`, `verified_at`, `rejection_reason`)
- `messages` (`room_id`, `sender_id`, `sender_name`, `text`, `type`, `metadata`)
- `polls` (schema exists; unused in app code)

**RLS Posture:** `rls_enabled = true` with `0` policies on all 8 tables (strict default-deny for anon/publishable browser keys; all reads/writes go through the authenticated server using `SUPABASE_SECRET_KEY`).

---

## 3. Completed Features (Verified in Code & Tests)

| Area | Status | Evidence / Verification |
|---|---|---|
| Email/Password registration, login, logout | Complete | `routes/auth.ts`, `worker.ts`, `test/auth.test.cjs` |
| Google & Discord PKCE OAuth | Complete | `routes/google.ts`, `worker.ts`, `AuthModal.tsx`, `socialOAuth.test.ts` (8/8) |
| Password Recovery (6-digit OTP + one-time link, Brevo/Resend) | Complete | `passwordRecoveryService.ts`, `emailService.ts`, `passwordRecovery.test.ts` (10/10) |
| AI Receipt Scanner (upload, Gemini extraction, review UI, manual fallback) | Complete (equal split) | `ReceiptScanModal.tsx`, `geminiReceiptService.ts`, `receiptValidation.ts`, `scanReceipt.test.ts` (14/14) |
| Group Creation & Invite Code Joining | Complete | `routes/rooms.ts`, `worker.ts`, `dashboard/page.tsx` |
| Group Chat + Conversational `@AmbagAI` (English & Taglish) | Complete (missing pagination) | `routes/messages.ts`, `routes/ai.ts`, `GroupAiChatPanel.tsx` |
| Payment Proof Extraction + Treasurer Approval/Rejection | Complete (see financial bugs below) | `routes/payments.ts`, `RepaymentsPanel.tsx`, `groupAiAndTreasurer.test.ts` (13/13) |
| Verified Group Financial Summary + Gemini Narrative | Complete (see balance parity bug below) | `computeGroupFinancialSummary()`, `GroupSummaryPanel.tsx` |
| Profile Settings Modal (photo upload/preview/remove, privacy toggles, password change, Sign Out & unsaved guards) | Complete | `ProfileSettingsModal.tsx`, `routes/auth.ts`, `worker.ts` |
| Privacy Policy & Data Deletion page | Complete | `frontend/src/app/privacy/page.tsx` (`200 OK` live) |
| Light / Dark Theme + Demo Mode Isolation | Complete | `dashboard.css`, `profile-settings.css`, `/dashboard?demo=1` |

---

## 4. Partially Completed Features

1. **Expense Splitting (`expenses.ts`, `worker.ts`, `ReceiptScanModal.tsx`):**
   - Equal splitting across *all* room members works with cent-accurate remainder distribution (`buildEqualSplits`).
   - **Missing:** Participant selection (choosing a subset of members), custom exact-amount splits, and percentage-based splits.
2. **Repayment Linking to Expenses (`RepaymentsPanel.tsx`, `payments.ts`):**
   - Backend accepts optional `expenseId`, but `RepaymentsPanel.tsx` never lets the user select which expense (or creditor) a repayment settles, always submitting `expenseId: null`.
3. **Group Chat Pagination & Real-Time Delivery (`messages.ts`, `worker.ts`, `GroupAiChatPanel.tsx`):**
   - Chat works via 5-second polling on Cloudflare Workers and Socket.io locally, but lacks cursor pagination and hits a 100-message cutoff bug.
4. **Group Member Roles & Management (`rooms.ts`):**
   - Creators are assigned `owner` and joiners are assigned `member`, but there is no UI/API to list group members with roles, promote/demote a `treasurer`, or generate shareable invite links/QR codes inside the dashboard.
5. **Privacy Settings Enforcement (`userRepository.ts`):**
   - Persisted and editable per user, but no member-list endpoint currently reads `privacy_settings` to filter avatar/stats visibility for other members (emails are already never exposed in group routes).

---

## 5. Missing Features (Planned in Master Prompt)

- **Expense Analytics:** Weekly/monthly spending trends, category-based breakdown charts, and visual contribution summaries.
- **Smart Settlement Suggestions:** Minimum-transaction debt simplification algorithm (greedy creditor/debtor matching) and settlement progress tracker.
- **Notification Center:** Centralized feed/badge for new expenses, group invites, repayment submissions, Treasurer approvals/rejections, and `@` chat mentions.
- **Improved Expense Splitting UI:** Equal (selected participants), custom amounts, and percentage modes with real-time centavo validation and rounding display.
- **UX Polish:** Skeleton loading states across dashboard/summary/repayments/chat, standardized toast notifications, and empty-state guidance.
- **QA Documentation Suite:** `TEST_PLAN.md`, `TEST_CASES.md`, and `BUG_REPORT.md`.

---

## 6. Identified Bugs (Source-Verified)

| ID | Severity | Location | Description |
|---|---|---|---|
| **BUG-01** | **Critical** | `RepaymentsPanel.tsx`, `routes/payments.ts:368`, `routes/dashboard.ts:37`, `geminiGroupAiService.ts:846-853` | **Unlinked Repayment Balance Corruption & Divergence:** `RepaymentsPanel.tsx` submits repayments with `expenseId: null`. When approved, `dashboard.ts` `balance()` requires a valid `expense_id` and immediately returns `null` (**"Needs review"**) for the entire group, while `computeGroupFinancialSummary()` credits the payer without debiting any creditor (breaking zero-sum conservation). |
| **BUG-02** | **High** | `routes/expenses.ts:212-304`, `worker.ts` | **`PATCH /api/expenses/:id` Ignores Verified Repayments:** Unlike `DELETE /api/expenses/:id` (which blocks with `409`), `PATCH /api/expenses/:id` permits editing `totalAmount` even when verified repayments exist. Reducing the amount below an already-verified payment breaks `amount <= due` and turns the whole group balance into `null` ("Needs review"). |
| **BUG-03** | **High** | `routes/messages.ts:62-65`, `worker.ts:1358` | **Chat Cuts Off After 100 Messages:** `GET /api/messages` sorts `created_at` **ascending** with `limit(100)`. Once a group exceeds 100 messages, new messages disappear and only the oldest 100 are returned. |
| **BUG-04** | **High** | `routes/payments.ts:207-237`, `worker.ts` | **Cumulative Repayment Over-Approval:** `PATCH /api/payments/:id/review` guards single-row double approval (`.eq("status", "pending")`), but does not check whether approving a second pending repayment causes total verified repayments for an expense/member to exceed the member's due share. |
| **BUG-05** | **Medium** | `routes/rooms.ts:47-70`, `worker.ts` | **Non-Atomic Room Creation:** Creating a room and inserting the `owner` membership happen in two separate PostgREST calls with manual cleanup instead of a single PostgreSQL transaction/RPC. |
| **BUG-06** | **Low** | `utils/authCrypto.ts:91` | ~~**OTP Range Off-By-One**~~ — **FIXED (2026-12-23):** Updated `generateResetCode()` upper bound to `1000000` (inclusive `100000..999999`). |
| **BUG-07** | **Low** | `backend/src/index.ts:42-92` | **Legacy Sample Stubs Left in Server:** In-memory `sampleTrips`, `GET /api/trips`, and `contribute_pot` socket handler remain in Express entrypoint. |

---

## 7. Security Vulnerabilities (Source-Verified)

| ID | Severity | Location | Finding & Impact |
|---|---|---|---|
| **SEC-01** | **Critical** | `backend/src/index.ts`, `backend/src/lib/socketAuth.ts` | ~~**Unauthenticated Socket.io Access & Room Spoofing**~~ — **FIXED (2026-12-23):** Added JWT handshake middleware (`io.use`), room-membership verification on `join_room` & `send_message`, and server-derived sender identity (`securityHardening.test.ts` verified). |
| **SEC-02** | **High** | `routes/auth.ts`, `worker.ts` | ~~**Missing Rate Limiting on Login, Register & Password Change**~~ — **FIXED (2026-12-23):** Added 15-minute brute-force rate limiters (`429` + `Retry-After`) to `/api/auth/login` (20), `/api/auth/register` (10), and `/api/auth/change-password` (10) across Express and Cloudflare Worker (`securityHardening.test.ts` verified). |
| **SEC-03** | **High** | `utils/authCrypto.ts`, `worker.ts` | ~~**Hardcoded Fallback JWT Secret**~~ — **FIXED (2026-12-23):** `resolveAuthSecret()` and `resolveWorkerAuthSecret()` fail closed in production if `AUTH_SECRET` is missing, `< 16` chars, or set to the dev fallback string (`securityHardening.test.ts` verified). |
| **SEC-04** | **Medium** | Supabase Auth (`get_advisors`) | **Leaked Password Protection Disabled:** Supabase Security Advisor warns HaveIBeenPwned leaked-password screening is disabled in Supabase Auth settings. |
| **SEC-05** | **Medium** | `worker.ts:48` | **Per-Isolate Rate Limit Memory in Cloudflare Workers:** In-memory `Map` rate limits in Workers reset on isolate recycling (fine as a first line, but should be supplemented by Cloudflare WAF rate-limit rules or KV/DO for strict production limits). |
| **SEC-06** | **Low (Info)** | Supabase DB (`get_advisors`) | **RLS Enabled With 0 Policies (All 8 Tables):** Verified safe against browser publishable key reads (default-deny). No browser code queries PostgREST directly; server uses `SUPABASE_SECRET_KEY`. Documented and verified. |

---

## 8. Performance & Architecture Issues

1. **Dual Backend Maintenance Risk (`backend/src/worker.ts` = ~1,820 lines):** Express route handlers (`routes/*.ts`) and Cloudflare Worker handlers (`worker.ts`) duplicate business logic manually. Shared pure modules (balance math, split calculators, validation, settlement solver) should be extracted and imported by both Express and Worker to eliminate drift.
2. **Chat Polling on Inactive Tabs (`GroupAiChatPanel.tsx:174`):** Polls `/api/messages` every 5 seconds continuously even when `document.hidden` is true, multiplying Cloudflare Worker and Supabase requests unnecessarily.
3. **Unbounded Queries in Group Summary (`routes/ai.ts:62-70`, `worker.ts:1726-1731`):** Loads all expenses and payments for a room without pagination caps or summary caching.
4. **Unused Database Indexes (`get_advisors` performance):** 4 indexes on `payments`/`password_resets` currently show 0 scans due to low traffic volume — **keep** `idx_password_resets_token_hash`, `idx_payments_expense_id`, `idx_payments_room_ref`, and `idx_payments_room_hash` because they directly back active lookup paths as usage grows.
5. **Large Monolithic Dashboard Page (`frontend/src/app/dashboard/page.tsx` = ~940 lines):** Extracting room modals, analytics, and split editors into dedicated components will reduce re-renders and improve maintainability.

---

## 9. Recommended Improvements

1. **Unify Financial Ledger Math into One Shared Pure Module (`backend/src/services/ledgerMath.ts`):**
   - Imported by `dashboard.ts`, `expenses.ts`, `payments.ts`, `geminiGroupAiService.ts`, and `worker.ts`.
   - Exact integer centavo arithmetic everywhere (`totalCents`, `shareCents`, `remainingDueCents`).
   - Consistent handling of both expense-linked and room-level/general repayments (or mandatory expense/creditor selection + automatic FIFO allocation) so Dashboard balance and Group Summary **never disagree**.
   - Built-in **Smart Settlement Solver** (minimizes number of transfers to settle all balances to ₱0.00).
2. **Harden Socket.io, Auth Rate Limits, and Atomic DB Operations:**
   - Authenticate Socket.io handshake via `verifySessionToken` + `verifyRoomAccess` on `join_room` and disable client-spoofed `send_message`.
   - Add rate limiting to `/api/auth/login`, `/api/auth/register`, and `/api/auth/change-password`.
   - Fail closed if `AUTH_SECRET` is missing in production.
   - Add PostgreSQL RPC functions for atomic room creation (`create_room_with_owner`) and atomic repayment approval (`review_payment_atomic`) with overpayment checks.
3. **Fix Chat Pagination & Smart Polling:**
   - Order `GET /api/messages` by `created_at DESC` with `before` cursor pagination + `hasMore`, reversing in memory for display.
   - Pause polling when `document.hidden` is true.
4. **Upgrade Expense Splitting (Equal / Custom / Percentage + Participant Picker):**
   - Add `GET /api/rooms/:roomId/members` (respecting `privacy_settings`) so expense forms and repayment forms know real group members.
   - Support participant selection, custom exact amounts, and percentage splits with exact centavo validation in `POST /api/expenses`, `PATCH /api/expenses/:id`, `ReceiptScanModal`, and `worker.ts`.
5. **Add High-Value Phase 4 Modules:**
   - **Smart Settlement Suggestions** inside Group Summary (minimum transfer plan + one-click "Settle this" into Repayments).
   - **Expense Analytics** (category breakdown, spending trends, member contribution bars — pure SVG/CSS with zero heavy chart libraries).
   - **Notification Center** (bell drawer in dashboard header aggregating recent expenses, pending/approved/rejected repayments, and `@` mentions from existing DB tables).
   - **Skeleton Loaders & UX Polish** across dashboard, chat, repayments, and summary.

---

## 10. Prioritized Development Roadmap

### Priority 1 — Critical (Security, Financial Accuracy & Integrity)
1. **[DONE] SEC-01 + SEC-02 + SEC-03 + BUG-06:** Secured Socket.io with JWT & room membership auth (`backend/src/lib/socketAuth.ts`), added login/register/change-password rate limits in Express & Worker, enforced production `AUTH_SECRET` fail-closed checks, and fixed `generateResetCode()` upper bound. Verified via `securityHardening.test.ts`, `passwordRecovery.test.ts`, `socialOAuth.test.ts`, `test/auth.test.cjs`, `test/dashboard.test.cjs`, `tsc --noEmit`, and `npm run build:worker`.
2. **[NEXT] BUG-01 + BUG-02 + BUG-04:** Extract shared centavo `ledgerMath.ts` used by both Express and Worker; allow selecting target expense/creditor in `RepaymentsPanel.tsx` (with safe validation); guard `PATCH /api/expenses/:id` against violating verified repayments; enforce atomic overpayment checks on Treasurer approval.
3. **BUG-05:** Add atomic `create_room_with_owner` Supabase SQL RPC function (and expose `GET /api/rooms/:roomId/members` enforcing `privacy_settings` + Treasurer role management).

### Priority 2 — High (Core Feature Completion & Scalability)
4. **BUG-03 + Chat Performance:** Fix 100-message chat cutoff with descending cursor pagination (`Load older messages`) in Express + Worker + `GroupAiChatPanel.tsx`, and pause polling on hidden tabs.
5. **Improved Expense Splitting:** Add participant selection, equal/custom/percentage split modes with exact centavo rounding in backend (`expenses.ts` + `worker.ts`) and frontend (`ReceiptScanModal.tsx` + inline editor).

### Priority 3 — Medium (Valuable Product Enhancements)
6. **Smart Settlement Suggestions:** Add minimum-transfer settlement optimizer to `ledgerMath.ts` and render a Settlement Plan card inside `GroupSummaryPanel.tsx` with quick-pay links into `RepaymentsPanel.tsx`.
7. **Expense Analytics:** Add category breakdown, monthly/weekly spending trend bars, and member contribution charts inside `GroupSummaryPanel.tsx` / Dashboard Overview.
8. **Notification Center:** Add dashboard header notification bell showing unread expenses, pending Treasurer approvals, repayment outcomes, and chat mentions.

### Priority 4 — Finalization (QA, UX Polish & Production Release)
9. **UX Polish:** Skeleton loading screens, empty states, accessibility audit, mobile responsiveness check.
10. **Comprehensive Testing & QA Docs:** Expand automated tests (financial rounding, concurrent/over-approval, split modes, Socket.io auth, pagination) and produce `TEST_PLAN.md`, `TEST_CASES.md`, and `BUG_REPORT.md`.
11. **Production Verification & Deploy:** Verify Supabase advisors (enable Leaked Password Protection), build (`npm run build:cloudflare`), deploy to `https://ambagup.devbased.workers.dev`, and run live smoke checks.

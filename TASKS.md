# AmbagUp — Feature Roadmap & Team Task Checklist

> AmbagUp helps friends and classmates track shared expenses, see who paid what and settle group balances.
> **Stack**: Next.js 15 + TypeScript + Tailwind CSS (`frontend/`) • Express + TypeScript + Socket.io (`backend/`) • Gemini Free Model (Phase 2).

---

## Website completion plan

The dashboard reads Supabase memberships, expenses and verified payments. Use `/dashboard?demo=1` for sample data and `/dashboard` for signed-in testing. The checklist below is the current assignment list. The detailed feature inventory follows the historical notes.

### Group Room handoff

- [ ] **Project lead** — Own the responsive room layout, motion and shared visual components. Proposed direction is concept 03, the receipt ledger with an always-visible balance and mobile actions. Use a fixture until Clark connects the data. Keep chat and settlement accessible as separate views.
- [ ] **Clark** — Own room data, permissions, sockets and action handlers. Expose membership, expenses, balances and chat to the room UI. Test joining from another device and reconnecting without duplicate events.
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

- [x] Add dashboard group creation through `POST /api/groups` and keep landing-page invitations sample-only.
- [ ] Verify group creation against staging. Move the room and creator membership writes into a single database transaction. Add invite links, QR codes and idempotent joining. Enforce roles on every HTTP and socket action. Supply a development room with three test accounts for Marnol.
- [ ] Connect the project lead’s group workspace to the services in section 5. Persist the money pot, chat, polls, reminders and expense cards. Reconnect without duplicates and sync activity and balances across devices.
- [ ] Build a shared manual and AI-assisted expense editor. Implement the split modes and ledger in section 6, including rounding, corrections, proof uploads, treasury approval, payment details, exports and badges. Keep payment proofs private.
- [ ] Validate membership, shares and outstanding amounts on the server. Make verification atomic and idempotent. Refresh the group and dashboard after changes. Provide loading, empty, error and retry states.
- [ ] Deploy the frontend against Marnol’s API. Verify links, mobile navigation, keyboard access, privacy mode and all visible actions using the production build.

### Shared contract and release checks

- [ ] Agree on the editable receipt draft before building the two flows. Use a test fixture with merchant, date, line items, fees, discount and total. Clark’s save endpoint owns validation and persistence. Store `paid_by` and `splits` keyed by member ID in PHP, comparing totals in integer centavos. Link payments to `expense_id` and count only verified amounts.
- [ ] **Marnol and Clark** — Test a new account through sign-in, group creation, invite acceptance, receipt correction, split, repayment, confirmation and export on desktop and phone. Repeat with AI disabled using manual entry.
- [ ] **Clark** — A ₱600 equal split between three members gives the payer ₱400 credit. A pending ₱200 changes nothing. Verification reduces credit to ₱200 exactly once. Confirm the last payment settles the group, survives reload and stays invisible to a nonmember.
- [ ] **Marnol and Clark** — Run both production builds and `node --test test/auth.test.cjs test/dashboard.test.cjs` from the built backend. Record the staging URL, test results and setup instructions in the release PR. Verify the deployed site with test accounts before marking the website complete.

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
- [x] Persist trip rooms, chat history, and Money Pot balances across restarts *(persisted Supabase rooms, expenses & per-group chat merged in PR #9–#15)*

### 5. Real-Time Messenger-Style Trip Room (`/room/[id]`)
- [ ] Dedicated Trip Room page with pinned animated **Money Pot** HUD at the top
- [ ] Real-time group chat wired to `backend` Socket.io (`join_room`, `send_message`, typing indicators, emoji reactions)
- [x] Create Room & Join via Invite Code / QR Link wired to backend *(`/api/rooms`, `/api/groups`, `/api/rooms/join`)*
- [ ] Interactive **Expense Cards** posted directly inside the chat stream
- [x] **Resibo (Payment Proof)** image upload & treasurer **Verify** button
- [ ] Built-in **Quick Group Polls** inside chat
- [ ] Automated / one-tap **Singil Bot** friendly reminders

### 6. Core Expense, Splitting & Treasurer Tools
- [ ] Two room modes: **Ambagan Pool** (shared target pot) and **Bill Splitter** (who paid upfront)
- [ ] Flexible split modes: Equal, Exact Amounts, Percentage, and Itemized ("tap what you ordered")
- [ ] **Smart Debt Simplification** ("Who Pays Whom" minimum transfers)
- [ ] Saved **GCash / Maya / Bank QR** payment details for 1-tap copying
- [ ] Transparent liquidation ledger with **PDF / CSV export** for class treasurers
- [ ] Barkada reliability badges (*Early Bird Payer*, *Treasurer MVP*, *100% Settled*)

### 7. Production Auth & Email
- [x] Connect real Google & Discord OAuth *(Google live; Discord PKCE/profile sync implemented; Facebook OAuth removed and auth hardened in PR #15)*
- [x] Wire SMTP / Resend / Brevo email delivery for Forgot Password 6-digit codes (and disable `devResetCode`)

### 8. Gemini (`gemini-3-flash-preview`) AI Features
- [x] Plug `@google/genai` into `backend/src/index.ts` (`/api/ai/scan-receipt`) using `GEMINI_API_KEY`
- [x] **Receipt Photo Scanner (Vision)**: Extract store, line items, service charge, and suggest splits
- [x] **`@AmbagAI` Taglish Chat Parser**: Create expense cards from natural chat messages
- [x] **GCash / Maya Proof Auto-Check**: Read amount & reference number from uploaded screenshots
- [x] **AI Trip / Class Liquidation Summary**: One-click clean financial recap

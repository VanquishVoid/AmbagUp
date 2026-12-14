# AmbagUp — Feature Roadmap & Team Task Checklist

> **Project**: 16-bit retro pixel-art Messenger-style group chat, animated Money Pot, and expense tracker for barkadas, classes, and trips.
> **Stack**: Next.js 15 + TypeScript + Tailwind CSS (`frontend/`) • Express + TypeScript + Socket.io (`backend/`) • Gemini Free Model (Phase 2).

---

## Completed So Far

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

## Next Up (Team Tasks)

### 4. Database Integration *(DB Teammate)*
- [ ] Connect database (PostgreSQL / Supabase / MongoDB) in `backend/src/repositories/userRepository.ts`
- [ ] Design & migrate schemas for `users`, `password_resets`, `rooms`, `room_members`, `messages`, `expenses`, `payments`, `polls`
- [ ] Persist trip rooms, chat history, and Money Pot balances across restarts

### 5. Real-Time Messenger-Style Trip Room (`/room/[id]`)
- [ ] Dedicated Trip Room page with pinned animated **Money Pot** HUD at the top
- [ ] Real-time group chat wired to `backend` Socket.io (`join_room`, `send_message`, typing indicators, emoji reactions)
- [ ] Create Room & Join via Invite Code / QR Link wired to backend
- [ ] Interactive **Expense Cards** posted directly inside the chat stream
- [ ] **Resibo (Payment Proof)** image upload & treasurer **Verify** button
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
- [ ] Connect real Google, Discord, and Facebook OAuth Client IDs
- [ ] Wire SMTP / Resend email delivery for Forgot Password 6-digit codes (and disable `devResetCode`)

### 8. Phase 2 — Gemini Free Model (`gemini-2.5-flash`) AI Features
- [ ] Plug `@google/genai` into `backend/src/index.ts` (`/api/ai/scan-receipt`) using `GEMINI_API_KEY`
- [ ] **Receipt Photo Scanner (Vision)**: Extract store, line items, service charge, and suggest splits
- [ ] **`@AmbagAI` Taglish Chat Parser**: Create expense cards from natural chat messages
- [ ] **GCash / Maya Proof Auto-Check**: Read amount & reference number from uploaded screenshots
- [ ] **AI Trip / Class Liquidation Summary**: One-click clean financial recap

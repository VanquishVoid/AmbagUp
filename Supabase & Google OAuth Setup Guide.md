AmbagUp — Supabase & Google OAuth Setup Guide

1. Pull the latest code & install packages
Run these in the project root folder:
  git pull origin main
  cd backend && npm install
  cd ../frontend && npm install
  cd ..
(On Windows PowerShell, use ; instead of &&)

2. Create backend/.env
Copy backend/.env.example to backend/.env and paste this (DO NOT commit .env files):

PORT=4000
FRONTEND_URL=http://localhost:3000
AUTH_SECRET=ambagup-dev-secret-change-in-production
SUPABASE_URL=https://vpbhypymupgqxvpkvtao.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_fEieONsezoWlHygfMni2Kw_qEfK0CO9
SUPABASE_SECRET_KEY=<get from Supabase Dashboard -> Settings -> API Keys, or ask me via DM>
GEMINI_API_KEY=

3. Create frontend/.env.local
Copy frontend/.env.example to frontend/.env.local (NEVER put SUPABASE_SECRET_KEY in frontend):

NEXT_PUBLIC_API_URL=http://localhost:4000
NEXT_PUBLIC_SUPABASE_URL=https://vpbhypymupgqxvpkvtao.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_fEieONsezoWlHygfMni2Kw_qEfK0CO9

4. Run BOTH servers (in 2 separate terminals)
Terminal 1 (Backend):
  cd backend
  npm run dev
(Should say: "AmbagUp backend listening on http://localhost:4000" and "Supabase client configured")

Terminal 2 (Frontend):
  cd frontend
  npm run dev

5. Verify before logging in
- Open http://localhost:4000/api/health -> should show "supabaseConfigured": true
- Open http://localhost:4000/api/auth/providers -> should show {"google": true}
- Open http://localhost:3000 (must be localhost:3000, NOT 127.0.0.1:3000 or port 3001) and click "Continue with Google"

Why Google OAuth might fail:
- Error 403 / access_denied ("app is currently being tested"): Send me your Gmail so I can add you under Test Users in Google Cloud Console!
- "Google is unavailable": Check backend/.env has all 3 Supabase values (no placeholders) and restart the backend.
- "Google sign-in was interrupted": Make sure you opened http://localhost:3000 (not 127.0.0.1) and FRONTEND_URL=http://localhost:3000.
- "This email already has an account": That Gmail was already registered with email/password—sign in with email/password or use another Gmail.
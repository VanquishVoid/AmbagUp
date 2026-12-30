# AmbagUp

Group expense tracker, contribution ("ambagan") pot, real-time group chat, P2P GCash QR / PayMongo repayments, and AI receipt scanner for barkadas, classes, and trips.

## Project Structure

```text
AmbagUp/
├── frontend/                  # Next.js 15 (App Router) + TypeScript + Tailwind CSS
│   └── src/
│       ├── app/               # Routes (/, /dashboard, /privacy)
│       ├── lib/               # Shared frontend utilities & motion presets
│       └── components/
│           ├── auth/          # Authentication modal & styles
│           ├── brand/         # Shared brand wordmark
│           ├── landing/       # Landing page, hero & invite preview
│           ├── profile/       # Profile settings, GCash QR & privacy modal
│           ├── room/          # Group chat, AI scanner, P2P repayments & summary
│           └── ui/            # Theme provider, notifications, toasts & interactions
├── backend/                   # Express + Socket.io + Cloudflare Worker API
│   ├── src/
│   │   ├── lib/               # Supabase & Socket.io auth helpers
│   │   ├── middleware/        # Auth & receipt upload middleware
│   │   ├── repositories/      # Data access layer
│   │   ├── routes/            # REST API endpoints
│   │   ├── services/          # Splits, settlement, PayMongo, Gemini AI & email
│   │   ├── utils/             # Password hashing & token crypto
│   │   └── tests/             # TypeScript unit tests
│   ├── test/                  # Built API & worker tests
│   └── integration/           # PostgreSQL & end-to-end integration tests
├── supabase/                  # SQL migrations & staging verification scripts
├── scripts/                   # Cloudflare Workers build pipeline
├── docs/                      # Setup guides, audits & test evidence
├── TASKS.md                   # Team roadmap & progress checklist
└── wrangler.jsonc             # Cloudflare Workers configuration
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

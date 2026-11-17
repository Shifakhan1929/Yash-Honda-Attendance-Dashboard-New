# Yash Honda Enterprise Attendance Suite

An enterprise-grade attendance intelligence, biometric audit, and payroll compliance system for Yash Honda, Hairport, and Investment Ventures.

## Repository Architecture

This repository is structured as an npm monorepo with clean separation between the React frontend client and the Node.js backend.

```
├── frontend/                     # React + Vite application
│   ├── src/                      # React components, pages, context, layouts, utils
│   ├── public/                   # Public assets, icons, CEO bento, demo datasets
│   │   ├── ceo-bento-glance.html # Canonical CEO bento view
│   │   ├── data/                 # Anonymized synthetic demo data (zero real PII)
│   │   └── dist/                 # Tailwind CSS distribution
│   ├── package.json              # Frontend workspace dependencies and scripts
│   └── vite.config.mjs           # Vite configuration with API proxy (port 3001)
│
├── backend/                      # Backend API server & Supabase PostgreSQL logic
│   ├── api/                      # Serverless route handlers (CommonJS)
│   │   ├── _lib/                 # Supabase client, lock engine, attendance sync
│   │   ├── cron/lock-periods.js  # Automated 14-day period lock cron job
│   │   ├── users/reset-password.js
│   │   ├── health.js             # API health check
│   │   ├── state.js              # Persistence and sync endpoint
│   │   └── ingest.js             # Biometric upload ingestion endpoint
│   ├── supabase/                 # Supabase schema definitions (schema.sql)
│   ├── dev-server.js             # Standalone local HTTP API server (port 3001)
│   └── package.json              # Backend package configuration
│
├── docs/                         # Technical documentation and specifications
│   ├── DYNAMIC_QR_ATTENDANCE_SPEC.md
│   └── CLEANUP_REPORT.md
│
├── scripts/                      # Build and development orchestration scripts
│   ├── build.js                  # Frontend Vite build runner
│   ├── dev-full.js               # Concurrently runs frontend (3000) & backend (3001)
│   └── anonymize-demo-data.js    # Demo data sanitization utility
│
├── tests/                        # Automated regression and parity test suites
│   └── comprehensive_parity_test.mjs  # 33/33 comprehensive test suite
│
├── package.json                  # Root npm monorepo workspaces definition
├── .env.example                  # Environment variables template
└── .gitignore                    # Git ignore definitions
```

---

## Local Development Workflow

- **Install dependencies:**
  ```bash
  npm install
  ```

- **Frontend Only (Vite Dev Server on port 3000):**
  ```bash
  npm run dev
  ```

- **Backend Only (API Server on port 3001):**
  ```bash
  npm run dev:backend
  ```

- **Full Stack Development (Concurrently starts Backend on 3001 + Frontend on 3000):**
  ```bash
  npm run dev:full
  ```

---

## Production Build & Verification

- **Production Build:**
  ```bash
  npm run build
  ```
  Compiles React via Vite to `frontend/build/`.

- **Comprehensive Parity Tests (33 tests):**
  ```bash
  npm run test
  ```

- **Clean State & Regression Verification:**
  ```bash
  npm run verify
  ```

---

## Security & Privacy Guardrails

1. **Synthetic Fallback Data**: No real employee names, phone numbers, or email addresses are exposed in `frontend/public` or `frontend/build`. Public fallback utilizes synthetic demo profiles preserving 100% of attendance metrics, headcount, and calculations.
2. **14-Day Hardware Auto-Lock**: Attendance cells older than 14 days cannot be modified by any role (including Admin and Owner).
3. **CommonJS Isolation**: Backend handlers operate with standard Node.js CommonJS and built-in fetch without polluting the frontend bundle.

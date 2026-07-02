# MTI – Merchant Trust-Link

> **Bank-grade Trade Credit platform for the Kenyan market (all 47 counties)**

MTI connects Retailers and Wholesalers through a transparent, score-based Trade Credit system powered by M-PESA settlement via Daraja API.

---

## ⚠️ Terminology (Strictly Enforced)

| ❌ Never Use | ✅ Always Use |
|---|---|
| Loan / Lending | Trade Credit / Stock Advance |
| Lender | Wholesaler |
| Borrower | Retailer |
| Repayment | Settlement |

Violations are caught by ESLint rules (`no-restricted-syntax`) and will **block CI**.

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────┐
│                        CLIENTS                          │
│         Browser (Retailer / Wholesaler / Admin)         │
└───────────────────────┬─────────────────────────────────┘
                        │ HTTPS
┌───────────────────────▼─────────────────────────────────┐
│                  Nginx (Reverse Proxy)                  │
│         SSL termination · Rate limiting · CORS          │
└──────────┬────────────────────────────┬─────────────────┘
           │                            │
┌──────────▼──────────┐   ┌─────────────▼───────────────┐
│   Backend API       │   │   Frontend (Next.js)         │
│   Express + TS      │   │   React · Mobile-first UI    │
│   Port 4000         │   │   Port 3000                  │
└──────────┬──────────┘   └─────────────────────────────┘
           │
     ┌─────┼──────────────────┬────────────────────┐
     │     │                  │                    │
┌────▼───┐ ┌▼──────────┐ ┌───▼──────┐ ┌──────────▼────┐
│Postgres│ │  MongoDB  │ │  Redis   │ │Elasticsearch  │
│+PostGIS│ │ Profiles  │ │Cache+    │ │Global Search  │
│Financial│ │ Activity  │ │Sessions  │ │               │
└────────┘ └───────────┘ └──────────┘ └───────────────┘
                                │
                    ┌───────────▼───────────┐
                    │   Daraja (M-PESA)     │
                    │  STK Push · C2B · B2C │
                    └───────────────────────┘
```

---

## Phase Progress

| Phase | Description | Status |
|---|---|---|
| **1** | Project Bootstrapping & CI/CD | ✅ **Complete** |
| 2 | Database Schema (PostgreSQL + PostGIS + MongoDB) | ⏳ Pending |
| 3 | Authentication, 2FA & Session Management | ⏳ Pending |
| 4 | Virtual Wallets & Double-Entry Ledger | ⏳ Pending |
| 5 | Trade Credit Engine (Scoring, Capacity, Fees) | ⏳ Pending |
| 6 | Daraja API Integration & Webhooks | ⏳ Pending |
| 7 | Location-Based Discovery & Geospatial APIs | ⏳ Pending |
| 8 | Admin Portal & Dynamic Configuration | ⏳ Pending |
| 9 | Frontend UI – Dashboards & Trade Credit Flows | ⏳ Pending |
| 10 | Observability, Security Audit & Production Hardening | ⏳ Pending |

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js** ≥ 18
- **npm** ≥ 9
- **Docker** + **Docker Compose**
- **Git**

### 1. Clone and configure

```bash
git clone https://github.com/your-org/mti.git
cd mti

# Copy environment template and fill in your values
cp .env.example .env
nano .env   # or use your preferred editor
```

> **Required env vars for local dev** – at minimum, set passwords for Postgres, Redis, MongoDB, and the JWT secrets. Daraja keys are needed for Phase 6.

### 2. Start all services

```bash
# Start the full stack (Postgres, MongoDB, Redis, Elasticsearch, Backend, Frontend)
docker-compose up -d

# View logs
docker-compose logs -f backend
docker-compose logs -f frontend

# Check health
curl http://localhost:4000/api/health
curl http://localhost:4000/api/health/ready
```

### 3. Run database migrations (Phase 2 onwards)

```bash
npm --workspace=backend run db:migrate
npm --workspace=backend run db:generate
```

### 4. Run tests

```bash
# All tests
npm test

# Backend only
npm run test:backend

# With coverage
npm --workspace=backend run test:coverage
```

---

## Project Structure

```
mti/
├── .github/
│   └── workflows/
│       ├── ci.yml          # CI pipeline (lint, test, docker build)
│       └── deploy.yml      # Blue-Green deployment
├── backend/
│   ├── src/
│   │   ├── config/         # env, logger, redis
│   │   ├── controllers/    # Route handlers (Phase 3+)
│   │   ├── database/
│   │   │   ├── prisma/     # Prisma client + schema (Phase 2)
│   │   │   └── mongo/      # Mongoose connection + schemas (Phase 2)
│   │   ├── middleware/     # rateLimiter, errorHandler, sanitiseInputs
│   │   ├── routes/         # health + future routes
│   │   ├── services/       # Business logic (Phase 3+)
│   │   ├── types/          # Backend-specific types
│   │   ├── __tests__/      # Unit + integration tests
│   │   ├── app.ts          # Express app (middleware, routes)
│   │   └── server.ts       # HTTP server + bootstrap
│   ├── Dockerfile
│   ├── package.json
│   └── tsconfig.json
├── frontend/
│   ├── src/                # Next.js pages + components (Phase 9)
│   ├── Dockerfile
│   └── package.json
├── shared/
│   └── src/
│       └── types/
│           └── index.ts    # Shared constants and types
├── infrastructure/
│   ├── nginx/
│   │   ├── nginx.conf      # Reverse proxy config
│   │   ├── Dockerfile
│   │   └── certs/          # SSL certs (not committed)
│   └── postgres/
│       └── init.sql        # PostGIS + extensions init
├── docker-compose.yml
├── .env.example
├── .eslintrc.json          # Includes terminology enforcement
├── .prettierrc
├── tsconfig.base.json
└── README.md
```

---

## Key Design Decisions

### Security
- **JWT in HttpOnly cookies** – prevents XSS token theft
- **Redis token blacklist** – instant revocation on logout
- **2FA mandatory for admins** – TOTP via speakeasy
- **Input sanitisation** – middleware strips `<>`, null bytes, JS event handlers
- **Prisma prepared statements** – prevents SQL injection natively

### Data Architecture
| Store | Purpose | Why |
|---|---|---|
| PostgreSQL + PostGIS | Financial transactions, ledger, MTI scores | ACID, geospatial |
| MongoDB | User profiles, activity logs | Flexible schema, fast writes |
| Redis | Cache (balances, scores, geo), token blacklist | Sub-millisecond reads |
| Elasticsearch | Global search across users/transactions | Full-text, relevance ranking |

### MTI Score Logic
- Base score: **50**
- On-time settlement: **+5**
- Late (>18 days): **–10**
- Range: **0 – 100**

### Trade Credit Capacity
| Score Range | Max Active Credits |
|---|---|
| 0–40 | 1 |
| 41–70 | 3 |
| 71–90 | 6 |
| 91–100 | 10 |

### Facilitation Fees
| Goods Value | Fee (KES) |
|---|---|
| ≤ 10,000 | 59 |
| 10,001 – 50,000 | 150 |
| > 50,000 | 500 |

### Interest Split (on Settlement)
- **Wholesaler**: Principal + 70% of interest
- **Platform**: Facilitation Fee + 30% of interest

---

## Environment Variables

See [`.env.example`](.env.example) for the full list with descriptions.

Never commit a real `.env` file. In production, inject secrets via your orchestration platform (Kubernetes Secrets, AWS Secrets Manager, etc.).

---

## CI/CD

### CI Pipeline (`ci.yml`)
Triggers on every push to `main` and all PRs:
1. ESLint (including MTI terminology rules)
2. TypeScript type check
3. Backend unit + integration tests (with real Postgres + Redis)
4. Frontend tests
5. Docker build verification

**Merge is blocked if any step fails.**

### Blue-Green Deployment (`deploy.yml`)
- Triggered manually or after successful CI on `main`
- Deploys to GREEN → smoke tests → switches Nginx upstream
- Rollback: re-run with `target=blue`

---

## Coding Guidelines

1. **TypeScript strict mode** – no `any`, no `!` non-null assertions
2. **Async/await everywhere** – no raw Promises
3. **Never expose stack traces** – use `AppError` and the global error handler
4. **Log in JSON** – use the `logger` from `config/logger.ts`
5. **Cache invalidation** – always invalidate relevant Redis keys on writes
6. **Terminology** – the ESLint rule will catch violations; treat them as build errors

---

## Contributing

1. Create a feature branch from `develop`
2. Write tests before implementation (TDD preferred)
3. Ensure `npm test` and `npm run lint` pass locally
4. Open a PR to `develop` – CI must be green before review

---

## License

Proprietary – MTI Platform © 2024. All rights reserved.

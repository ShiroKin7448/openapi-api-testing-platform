# Automated API Testing Platform

An API test management and contract-verification platform that imports OpenAPI 3.0.x/3.1.x documents, generates dependency-aware and boundary/negative test suites, executes runs asynchronously via BullMQ workers, validates responses against contracts and custom assertions, tracks specification drift and regressions, schedules recurring runs, and integrates with CI/CD and chat webhooks.

## Architecture

```text
React UI (Nginx / Vite) ── REST / SSE ── Express API + Middleware ── Controllers
                                                │                         │
                                                ▼                         ▼
                                         Prisma / PostgreSQL       Service Layer
                                                                          │
                                                            Redis / BullMQ Queue & Events
                                                                          │
                                                                          ▼
                                                              Execution & Schedule Workers
                                                                          │
                                                                          ▼
                                                                     Target API
```

The browser uses Axios and TanStack Query for server state and Zustand for authentication, workspace selection, and theme preferences. Controllers validate request bodies, params, and query strings with Zod `.strict()` schemas, enforce workspace RBAC (`OWNER`, `ADMIN`, `TESTER`, `DEVELOPER`, `VIEWER`), call service modules, and return uniform `{ success: true, data }` or `{ success: false, error: { code, message } }` payloads. Workers decrypt environment secrets only inside execution memory, validate outbound URLs/DNS via SSRF guards, evaluate custom assertions using a non-`eval` recursive-descent parser, and persist results and SSE progress events for reconnect recovery.

## Core capabilities

- **OpenAPI 3.0.x / 3.1.x Import & Spec Versioning:** JSON/YAML upload (5 MiB limit) and raw body import with local `$ref` dereferencing (`http: false`, `external: false`), endpoint risk scoring, DAG dependency graph inspection, and color-coded version diffing (`SpecVersion`).
- **Auto-Generation & Data-Driven Testing:** Generates `VALID`, `BOUNDARY`, and `NEGATIVE` test cases, supports case cloning/bulk status (`DRAFT`, `READY`, `DISABLED`, `ARCHIVED`), CSV/JSON `TestDataset` variable interpolation (`{{column}}`), and custom expression assertions.
- **Distributed Execution & Real-Time Streaming:** Dependency-leveled BullMQ execution with SSE progress streaming (`Last-Event-ID` replay), cancellation, queue status monitoring, and AJV response contract validation.
- **Comparison, Analytics & Multi-Format Reporting:** Run comparison with regression classification (`Pass -> Fail`, `Fail -> Pass`) and median/P95 latency degradation flags, interactive analytics charts, and export to HTML (print-to-PDF), JUnit XML, Postman Collection v2.1, and JSON.
- **Automation, Security & Team Operations:** Scheduled runs (once, daily, weekly, cron via `ScheduleRunnerService`), automated retention cleanup (`MaintenanceService`), Discord/Slack/Telegram webhooks, hashed Project API Tokens (`SHA-256`) for CI/CD, `express-rate-limit` brute-force protection, AES-256-GCM secret encryption, and workspace `AuditLog`.

## Technology stack

- **Frontend:** React 18, TypeScript (`strict: true`), Vite, React Router, TanStack Query, Zustand, Axios, Tailwind CSS, Recharts, `@xyflow/react`, Vitest, React Testing Library.
- **Backend:** Node.js 20 LTS (18+ compatible), TypeScript (`strict: true`), Express, Zod, Prisma ORM, PostgreSQL 15, Redis 7, BullMQ, AJV, `express-rate-limit`, `cron-parser`, Jest.
- **Code Quality & Security Tooling:** ESLint (`--max-warnings 0` on Frontend, Backend, Shared), TypeScript compiler checks, Gitleaks secret scanning (`.gitleaks.toml`), GitHub Actions CI/CD, Docker Compose.

## Project structure

```text
backend/src/routes        Express route groups (Auth, Workspace, Project, Spec, Case, Run, Schedule, Dataset, CI, Maintenance, Notifications, Tokens, Analytics)
backend/src/controllers   HTTP request adapters, RBAC checks, export & SSE stream handlers
backend/src/services      Core domain logic, OpenAPI normalization, DAG planning, worker execution, diffing, reports, SSRF guard
backend/src/middlewares   JWT auth, Project API Token auth, Zod validation, rate limiting, upload guard, correlation ID, error handler
backend/prisma            Prisma schema & PostgreSQL migrations
backend/src/tests         Unit, mocked API integration, deterministic sample fixture API, and opt-in full-system E2E tests
frontend/src/api          Axios REST/SSE clients and error mapping
frontend/src/components   Shared UI components, editors, graphs, and export menus
frontend/src/pages        Application views (Overview, Test Builder, Run Execution, Run Compare, Schedules, Datasets, Spec Versions, Analytics, Audit Log, Settings)
frontend/src/tests        Vitest + Testing Library unit and component tests
shared/types              Shared TypeScript domain enums and DTO interfaces (`@shared/types`)
docker/                   Nginx reverse proxy & backend container entrypoint
```

## Quick start (Local Development)

Prerequisites: Node.js 18+ (20 LTS recommended), npm, Docker Desktop / Docker Compose.

```powershell
git clone https://github.com/ShiroKin7448/openapi-api-testing-platform.git
cd openapi-api-testing-platform
npm ci
docker compose up -d postgres redis
Copy-Item backend/.env.example backend/.env
```

Generate cryptographic secrets for `backend/.env`:

```powershell
node -e "console.log('JWT_SECRET=' + require('crypto').randomBytes(48).toString('base64'))"
node -e "console.log('ENCRYPTION_KEY=' + require('crypto').randomBytes(32).toString('base64'))"
```

Apply database migrations and start the services (each in a separate terminal):

```powershell
# Terminal 1 - Backend API (includes embedded worker & sample API on port 8080 by default)
cd backend
npm run prisma:generate
npx prisma migrate deploy
npm run dev

# Terminal 2 - Dedicated Worker process (optional alongside/instead of embedded worker)
cd backend
npm run dev:worker

# Terminal 3 - Frontend Vite UI (http://localhost:3001, proxies /api -> localhost:3000)
cd frontend
npm run dev
```

## Full-Stack Docker Deployment (Staging / Production)

Copy the root environment template and generate strong secrets before booting the full containerized stack (`postgres`, `redis`, `backend`, `frontend` via Nginx):

```powershell
Copy-Item .env.example .env
# Edit .env and set unique JWT_SECRET (>= 32 chars), ENCRYPTION_KEY (32 random bytes base64),
# strong POSTGRES_PASSWORD, APP_BASE_URL, and optional CORS_ORIGIN / SMTP_* variables.
docker compose --profile app up -d --build
```

Default endpoints when running with `--profile app`:
- Frontend & Reverse Proxy: `http://localhost:8080` (configurable via `FRONTEND_PORT`)
- Backend API: `http://localhost:3000/api`
- Health Check: `http://localhost:3000/health` (also proxied at `http://localhost:8080/health`)

The backend container automatically executes `npx prisma migrate deploy` via [backend-entrypoint.sh](docker/backend-entrypoint.sh) unless `SKIP_MIGRATIONS=true`.

## Environment variables

| Variable | Purpose | Default / Notes |
| --- | --- | --- |
| `DATABASE_URL` | PostgreSQL connection used by Prisma | Required |
| `REDIS_URL` | Redis connection used by BullMQ, events and context state | Required |
| `JWT_SECRET` | HS256 JWT signing secret | Required, min 32 chars |
| `ENCRYPTION_KEY` | Base64-encoded 32-byte AES-256-GCM key | Required |
| `PORT` | Express API port | `3000` |
| `FRONTEND_PORT` | Host HTTP port exposed by Nginx container | `8080` |
| `APP_BASE_URL` | Frontend URL used in webhook report links | `http://localhost:3001` (dev) / `http://localhost:8080` (Docker) |
| `TRUST_PROXY` | Express `trust proxy` depth behind Nginx/load balancer | `1` in Docker Compose |
| `CORS_ORIGIN` | Optional comma-separated CORS origin allowlist | Unset = allow all origins (dev convenience) |
| `ENABLE_SAMPLE_API` | Auto-start deterministic fixture target API | `true` (`false` disables in strict prod) |
| `ALLOW_LOOPBACK_TARGETS` | Allow worker requests to `localhost`/`127.0.0.1`/`::1` (via `ssrfLoopbackAgent` still blocking LAN/metadata CIDRs) | Defaults `true` in `development`/`test`, fail-closed `false` in `production` unless set `'true'` |
| `SAMPLE_API_PORT` | Port for deterministic fixture target API (`127.0.0.1`) | `8080` inside backend (set e.g. `8091` if running local dev backend alongside host Docker proxy on `:8080`) |
| `WORKER_CONCURRENCY` | Maximum concurrent BullMQ jobs per worker | `5` |
| `WORKER_REQUEST_TIMEOUT_MS` | Target HTTP request timeout (ms) | `5000` |
| `QUEUE_OPERATION_TIMEOUT_MS` | Redis/BullMQ queue operation timeout (ms) | `5000` |
| `SCHEDULE_TIMEZONE` | Default timezone for `cron-parser` schedules | `Asia/Ho_Chi_Minh` |
| `RETENTION_RUN_DAYS` / `KEEP_RUNS_PER_PROJECT` / `EVENT_DAYS` / `AUDIT_DAYS` | Retention policy for `MaintenanceService` | `30` / `20` / `7` / `180` |
| `RATE_LIMIT_DISABLED` | Disable `express-rate-limit` during automated demos | `false` (`NODE_ENV=test` auto-skips) |
| `RATE_LIMIT_LOGIN_MAX` / `OTP_MAX` / `API_MAX` | Per-window limits for login, OTP, and `/api` | `10` / `5` / `600` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | SMTP credentials (Gmail App Password on port 465) for OTP emails | Optional |

Opt-in E2E runs require isolated `E2E_DATABASE_URL`, `E2E_REDIS_URL`, and `RUN_SYSTEM_E2E=1` (never point them at development or production databases).

## Build, lint, test, and security commands

See [CODING_CONVENTION.md](CODING_CONVENTION.md) for team conventions. Run checks from the repository root:

```powershell
# Static analysis (0 errors, 0 warnings enforced)
npm run lint --workspace frontend
npm run lint --workspace backend

# TypeScript compilation & production bundle
npm run build --workspace backend
npm run build --workspace frontend

# Automated tests
npm test --workspace frontend                        # Vitest UI/component/store unit tests
npm test --workspace backend -- --coverage           # Jest backend unit & API integration tests
npm run benchmark --workspace backend                # Contract & dependency performance benchmark

# Secret scanning (requires gitleaks CLI installed)
gitleaks detect --source . --config .gitleaks.toml --redact -v
```

To execute the opt-in full-system E2E suite against dedicated PostgreSQL & Redis instances, see [SYSTEM_E2E.md](backend/src/tests/SYSTEM_E2E.md) and [DEMO.md](backend/DEMO.md).

## Documentation index

- [backend/API.md](backend/API.md) — Complete REST API reference, RBAC matrix, rate limits, and error codes
- [CODING_CONVENTION.md](CODING_CONVENTION.md) — Layered architecture, naming rules, strict TypeScript/ESLint, security & Git rules
- [SECURITY.md](SECURITY.md) — Implemented security controls, SSRF/encryption architecture, and operational considerations
- [backend/src/tests/SYSTEM_E2E.md](backend/src/tests/SYSTEM_E2E.md) — Full-system PostgreSQL + Redis + BullMQ E2E matrix
- [backend/src/benchmark/PROTOCOL.md](backend/src/benchmark/PROTOCOL.md) — Benchmark methodology & latest recorded results ([benchmark-latest.md](backend/benchmark-results/benchmark-latest.md))

## Known limitations and engineering notes

- **Browser JWT Storage:** The frontend persists the bearer JWT in `localStorage` via Zustand; migrating to `HttpOnly`, `Secure`, `SameSite` cookies is planned for stricter XSS resilience.
- **CORS & Security Headers Policy:** `CORS_ORIGIN` must be explicitly populated in public production environments, and browser headers (`CSP`, `HSTS`, `X-Content-Type-Options`) should be enforced at the TLS reverse proxy / edge.
- **Opt-In E2E Jest Teardown:** The dedicated PostgreSQL/Redis `system.e2e.test.ts` suite passes assertions but still requires `--forceExit` due to a residual BullMQ/Redis open handle during test teardown.
- **Environment Variable Migration:** Encryption (`AES-256-GCM`) and response masking protect all new non-`BASE_URL` secrets; legacy unencrypted rows written prior to that policy require re-saving or a data migration.

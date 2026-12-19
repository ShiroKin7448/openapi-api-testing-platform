# REST API reference

Base URL: `http://localhost:3000/api` (Nginx proxy serves `/api` on `:8080`). JSON routes use `Content-Type: application/json`. Most protected routes require `Authorization: Bearer <JWT>`; CI automation endpoints use `Authorization: Bearer <ProjectApiToken>`.

All JSON success responses use `{ "success": true, "data": ... }` (except `DELETE /datasets/:datasetId`, `DELETE /schedules/:scheduleId`, and `PATCH /test-cases/bulk/status`, which return `{ "success": true }`, and `204 No Content` deletes). Errors return `{ "success": false, "error": { "code": "...", "message": "..." } }` without stack traces (`429` rate-limit errors also include `retryAfterSeconds`).

Path IDs are UUIDs. Unknown body/query keys are rejected by `.strict()` Zod validation. Common error statuses: `400` `VALIDATION_ERROR`, `401` `UNAUTHENTICATED` / `UNAUTHORIZED`, `403` `FORBIDDEN`, `404` resource not found, `422` domain validation error, `429` rate limit exceeded, `500` `INTERNAL_ERROR`.

System health endpoint (outside `/api`):
- `GET /health` -> `200 { "status": "OK" }`

---

## Authentication & Rate Limits

Rate limits (`express-rate-limit`) protect `/api/auth/*`, `/api/ci/projects/:projectId/runs`, and global `/api` requests unless `RATE_LIMIT_DISABLED=true` (or `NODE_ENV=test`):

| Method / URL | Auth | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| `POST /auth/register` | No | `{ "email": "...", "password": "...", "name": "..." }` | `201`; `{ id, email, message }`; creates account & attempts sending 6-digit OTP | `400`; `409` `EMAIL_ALREADY_EXISTS`; `429` `TOO_MANY_REGISTRATIONS` |
| `POST /auth/verification/request` | No | `{ "email": "..." }` | `202`; `{ email, message }`; sends/resends 6-digit verification OTP | `400`; `409` `EMAIL_ALREADY_VERIFIED`; `429` `TOO_MANY_OTP_REQUESTS`; `503` email delivery |
| `POST /auth/verification/verify` | No | `{ "email": "...", "code": "123456" }` | `200`; verifies email so account can sign in | `400` `INVALID_OTP`; `429` `TOO_MANY_OTP_ATTEMPTS` |
| `POST /auth/login` | No | `{ "email": "...", "password": "..." }` | `200`; `{ token, user }` | `400`; `401` `INVALID_CREDENTIALS`; `403` `EMAIL_NOT_VERIFIED`; `429` `TOO_MANY_LOGIN_ATTEMPTS` |
| `POST /auth/password-reset/request` | No | `{ "email": "..." }` | `202`; generic confirmation message | `400`; `429` `TOO_MANY_OTP_REQUESTS`; `503` email delivery |
| `POST /auth/password-reset/verify-code` | No | `{ "email": "...", "code": "123456" }` | `200`; `{ resetToken, expiresInSeconds }` | `400` `INVALID_OTP`; `429` `TOO_MANY_OTP_ATTEMPTS` |
| `POST /auth/password-reset/complete` | No | `{ "resetToken": "<43-char-token>", "newPassword": "..." }` | `200`; password updated | `400` `INVALID_RESET_TOKEN`; `429` `TOO_MANY_OTP_ATTEMPTS` |
| `GET /auth/me` | Bearer JWT | — | `200`; user DTO without `passwordHash` | `401`; `404` `USER_NOT_FOUND` |

Passwords are 8–128 characters (max 72 UTF-8 bytes for bcrypt). Email addresses are normalized and limited to 254 characters. OTPs expire after 10 minutes, allow 5 attempts, and enforce a 60-second resend cooldown.

---

## Workspaces, Members & Audit Log

Workspace roles: `OWNER`, `ADMIN`, `TESTER`, `DEVELOPER`, `VIEWER` (`Workspace member` / `Project member` = any of the 5 roles; `Project writer` = `OWNER` / `ADMIN` / `TESTER`). Environment variables also support `{{VAR}}` interpolation in requests and optional `LOGIN_EMAIL` / `LOGIN_PASSWORD` for `VALID` login endpoints. Note: `SAMPLE_API_PORT` defaults to `8080` inside the backend (set a custom port e.g. `8091` if running alongside Docker host proxy on `:8080`).

| Method / URL | Auth / Role | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| `POST /workspaces` | Bearer JWT | `{ "name": "Team" }` | `201`; workspace + `OWNER` membership | `400`; `500` |
| `GET /workspaces` | Bearer JWT | — | `200`; current user's workspaces with role | `401` |
| `GET /workspaces/:workspaceId` | Workspace member | — | `200`; workspace details | `403`; `404` `WORKSPACE_NOT_FOUND` |
| `PATCH /workspaces/:workspaceId` | `OWNER` | `{ "name": "Renamed" }` | `200`; workspace | `400`; `403`; `404` |
| `DELETE /workspaces/:workspaceId` | `OWNER` | — | `204` | `403`; `404` |
| `GET /workspaces/:workspaceId/members` | Workspace member | — | `200`; member list | `403`; `404` |
| `POST /workspaces/:workspaceId/members` | `OWNER` / `ADMIN` | `{ "email": "..." }` or `{ "userId": "<uuid>" }`, `"role": "TESTER"` | `201`; member record | `400`; `403`; `404`; `409` |
| `PATCH /workspaces/:workspaceId/members/:memberId` | `OWNER` / `ADMIN` | `{ "role": "ADMIN" \| "TESTER" \| "DEVELOPER" \| "VIEWER" \| "OWNER" }` | `200`; updated member | `400`; `403`; `404` |
| `DELETE /workspaces/:workspaceId/members/:memberId` | `OWNER` / `ADMIN` | — | `204` | `403`; `404` |
| `POST /workspaces/:workspaceId/transfer-ownership` | `OWNER` | `{ "userId": "<uuid>" }` | `200`; updated member | `400`; `403`; `404` |
| `GET /workspaces/:workspaceId/audit-log` | `OWNER` / `ADMIN` | Query: `page` (default 1), `pageSize` (default 25, max 100) | `200`; `{ entries, total, page, pageSize }` | `403`; `404` |

---

## Projects

| Method / URL | Auth / Role | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| `POST /workspaces/:workspaceId/projects` | `OWNER` / `ADMIN` | `{ "name": "Orders", "description": "Optional" }` | `201`; project | `400`; `403`; `404` `WORKSPACE_NOT_FOUND` |
| `GET /workspaces/:workspaceId/projects` | Workspace member | — | `200`; project list | `403`; `404` |
| `GET /projects/:projectId` | Project member | — | `200`; project | `403`; `404` `PROJECT_NOT_FOUND` |
| `GET /projects/:projectId/readiness` | Project member | — | `200`; `{ hasOpenApi, hasEnvironment, hasTestCases, canRunTests }` | `403`; `404` |
| `PATCH /projects/:projectId` | `OWNER` / `ADMIN` | `{ "name"?, "description"? }` (at least 1 field) | `200`; updated project | `400`; `403`; `404` |
| `DELETE /projects/:projectId` | `OWNER` | — | `204` | `403`; `404` |

---

## Environments

`variables` is a `Record<string, string>`. Non-`BASE_URL` values are encrypted with AES-256-GCM at rest and returned masked (`********`).

| Method / URL | Auth / Role | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| `POST /projects/:projectId/environments` | Project writer | `{ "name": "staging", "variables": { "BASE_URL": "https://...", "API_TOKEN": "..." } }` | `201`; masked environment | `400`; `403`; `404` |
| `GET /projects/:projectId/environments` | Project member | — | `200`; masked environment list | `403`; `404` |
| `PATCH /environments/:environmentId` | Project writer | `{ "name"?, "variables"? }` | `200`; masked environment | `400`; `403`; `404` `ENVIRONMENT_NOT_FOUND` |
| `DELETE /environments/:environmentId` | Project writer | — | `204` | `403`; `404` |

---

## OpenAPI Specs, Endpoint Catalog & Spec Versions

Accepts multipart `file` (`.json`, `.yaml`, `.yml`, max 5 MiB) or raw JSON/YAML body for OpenAPI 3.0.x and 3.1.x (`resolve: { http: false, external: false }`). Each import records a `SpecVersion` snapshot.

| Method / URL | Auth / Role | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| `POST /projects/:projectId/specs/import` | `OWNER` / `ADMIN` | Multipart `file` or raw JSON/YAML body | `201` new / `200` duplicate; `{ specId, version, endpointCount, endpoints }` | `400` `UNSUPPORTED_FILE_TYPE`, `FILE_TOO_LARGE`, `INVALID_JSON`, `INVALID_YAML`, `UNSUPPORTED_OPENAPI_VERSION`, `INVALID_OPENAPI_DOCUMENT`, `NORMALIZATION_FAILED`; `403`; `404`; `500` `PERSISTENCE_FAILED` |
| `GET /projects/:projectId/specs` | Project member | — | `200`; spec summaries | `403`; `404` |
| `GET /specs/:specId` | Project member | — | `200`; spec metadata (raw doc omitted) | `403`; `404` `SPEC_NOT_FOUND` |
| `GET /specs/:specId/endpoints` | Project member | Query: `method`, `tag`, `minRiskScore`, `maxRiskScore`, `search` | `200`; endpoint catalog with risk scores | `400`; `403`; `404` |
| `GET /specs/:specId/flow` | Project member | — | `200`; dependency graph & topological execution plan | `403`; `404` |
| `DELETE /projects/:projectId/specs/:specId` | `OWNER` | — | `204` | `403`; `404` |
| `GET /projects/:projectId/spec-versions` | Project member | — | `200`; version history summaries | `403`; `404` |
| `GET /projects/:projectId/spec-versions/diff` | Project member | Query: `base=<uuid>`, `head=<uuid>` | `200`; color-coded breaking/compatible schema diff | `400`; `403`; `404` |

---

## Test Cases & Custom Assertions

| Method / URL | Auth / Role | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| `GET /endpoints/:endpointId/test-cases` | Project member | — | `200`; endpoint test cases | `403`; `404` `ENDPOINT_NOT_FOUND` |
| `POST /endpoints/:endpointId/test-cases/generate` | `OWNER` / `ADMIN` / `TESTER` | Optional `{}` | `200`; persisted `VALID`, `BOUNDARY`, `NEGATIVE` cases | `403`; `404`; `422` `NORMALIZED_ENDPOINT_NOT_FOUND`, `UNSUPPORTED_REQUEST_BODY` |
| `GET /projects/:projectId/test-cases` | Project member | — | `200`; project test cases | `403`; `404` |
| `GET /test-cases/:testCaseId` | Project member | — | `200`; test case DTO | `403`; `404` `TEST_CASE_NOT_FOUND` |
| `PATCH /test-cases/:testCaseId` | `OWNER` / `ADMIN` / `TESTER` | `{ name?, description?, requestBody?, queryParams?, pathParams?, headers?, expectedResponse?, payload?, expectedStatus?, enabled?, status?, assertions?, datasetId? }` | `200`; updated test case DTO | `400` `INVALID_DATASET`; `403`; `404` |
| `PATCH /test-cases/bulk/status` | `OWNER` / `ADMIN` / `TESTER` | `{ "ids": ["<uuid>"], "status": "DRAFT" \| "READY" \| "DISABLED" \| "ARCHIVED" }` | `200`; `{ success: true }` | `400`; `403`; `404` |
| `POST /test-cases/:testCaseId/clone` | `OWNER` / `ADMIN` / `TESTER` | Empty / optional `{}` | `201`; cloned test case DTO | `403`; `404` |
| `DELETE /test-cases/:testCaseId` | `OWNER` / `ADMIN` / `TESTER` | — | `204` | `403`; `404` |
| `POST /assertions/preview` | Bearer JWT | `{ "expressions": ["status == 200"], "sample"?: { status?, headers?, body?, responseTime? } }` | `200`; syntax validity & optional evaluation results | `400` |

---

## Test Runs, SSE Streaming, Compare & Export

| Method / URL | Auth / Role | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| `POST /projects/:projectId/test-runs` | `OWNER` / `ADMIN` / `TESTER` / `DEVELOPER` | `{ "environmentId"?: "<uuid>", "testCaseIds"?: ["<uuid>"] }` | `201`; `{ runId, status: "RUNNING", totalTests }` | `400`; `403`; `404`; `422` `MISSING_ENVIRONMENT`, `NO_ENABLED_TEST_CASES`, `EXECUTION_PLAN_CYCLE`; `503` queue error |
| `GET /projects/:projectId/test-runs` | Project member | — | `200`; run list | `403`; `404` |
| `GET /projects/:projectId/queue-status` | `OWNER` / `ADMIN` / `TESTER` | — | `200`; BullMQ active/waiting/completed/failed counts | `403`; `404` |
| `GET /test-runs/:testRunId` | Project member | — | `200`; run summary, counts, progress & timings | `403`; `404` `TEST_RUN_NOT_FOUND` |
| `GET /test-runs/:testRunId/results` | Project member | Query: `page`, `pageSize` (max 100), `status`, `endpointId`, `type` | `200`; `{ results, page, pageSize }` | `400`; `403`; `404` |
| `GET /test-runs/:testRunId/graph` | Project member | — | `200`; live per-node pass/fail counts, levels & edges | `403`; `404` |
| `GET /test-runs/:testRunId/progress` | Project member | — | `200`; `{ runId, status, total, completed, passed, failed, percentage, currentLevel, updatedAt }` | `403`; `404` |
| `GET /test-runs/:testRunId/events` | Project member | Optional `Last-Event-ID` header | `200` `text/event-stream`; replayed & live run/job SSE events | `403`; `404` |
| `POST /test-runs/:testRunId/cancel` | Project member | Empty body | `200`; run with `status: "CANCELLED"` (or terminal state) | `403`; `404` |
| `GET /test-runs/:testRunId/export` | Project member | Query: `format=junit\|html\|postman\|json`, optional `inline=true\|false` | `200`; XML, HTML (print-ready), Postman v2.1 JSON, or report JSON | `400`; `403`; `404` |
| `GET /projects/:projectId/test-runs/compare` | Project member | Query: `base=<uuid>`, `head=<uuid>`, optional `threshold` (1–500, default 20%) | `200`; regression (`Pass->Fail`), fixes (`Fail->Pass`), median/P95 perf diff | `400` `SAME_RUN`; `403`; `404` |

---

## Analytics

| Method / URL | Auth / Role | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| `GET /projects/:projectId/analytics` | Project member | Query: `lastRuns=10\|30`, optional `from` & `to` ISO datetimes | `200`; pass trend, coverage, median/P95 latency & regressions | `400`; `403`; `404` |
| `GET /test-runs/:testRunId/analytics` | Project member | — | `200`; run pass/fail, contract violations, response distribution & failures | `403`; `404` |

---

## Datasets (Data-Driven Testing)

Maximum CSV/JSON payload size: 4 MiB, max 1,000 rows (`MAX_DATASET_ROWS`). Test cases reference columns via `{{column}}`.

| Method / URL | Auth / Role | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| `GET /projects/:projectId/datasets` | Project member | — | `200`; dataset summaries | `403`; `404` |
| `POST /projects/:projectId/datasets` | Project writer | `{ "name": "...", "format": "csv" \| "json", "content": "..." }` | `201`; created dataset metadata | `400`; `403`; `404` |
| `GET /datasets/:datasetId` | Project member | — | `200`; dataset including parsed columns/rows | `403`; `404` |
| `PATCH /datasets/:datasetId` | Project writer | `{ name?, format?, content? }` (at least 1 field) | `200`; updated dataset | `400`; `403`; `404` |
| `DELETE /datasets/:datasetId` | Project writer | — | `200`; `{ success: true }` | `403`; `404` |

---

## Automated Test Schedules

Cron validation enforces minimum 5-minute interval between consecutive runs (`SCHEDULE_TIMEZONE`, default `Asia/Ho_Chi_Minh`).

| Method / URL | Auth / Role | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| `POST /projects/:projectId/schedules` | Project writer | `{ name?, environmentId, testCaseIds?, interval?: "ONCE"\|"DAILY"\|"WEEKLY"\|"CUSTOM", cron?, time?: "HH:mm", weekdays?: [0..6], runAt?, enabled? }` | `201`; created schedule with `nextRunAt` | `400`; `403`; `404` |
| `GET /projects/:projectId/schedules` | Project member | — | `200`; project schedule list | `403`; `404` |
| `PATCH /schedules/:scheduleId` | Project writer | Schedule fields (at least 1 field) | `200`; updated schedule | `400`; `403`; `404` |
| `POST /schedules/:scheduleId/run` | Project writer | — | `201`; `{ runId }` (triggers immediately) | `403`; `404`; `422` `SCHEDULE_RUN_FAILED` |
| `DELETE /schedules/:scheduleId` | Project writer | — | `200`; `{ success: true }` | `403`; `404` |

---

## Notification Channels & Project API Tokens

Notification webhook destinations/bot tokens are encrypted with AES-256-GCM; reads return only masked `targetHint`. Project API Tokens are stored as SHA-256 hashes; the raw bearer token is returned once on creation.

| Method / URL | Auth / Role | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| `GET /projects/:projectId/notification-channels` | `OWNER` / `ADMIN` | — | `200`; masked notification channel DTOs | `403`; `404` |
| `POST /projects/:projectId/notification-channels` | `OWNER` / `ADMIN` | `{ type: "DISCORD"\|"SLACK"\|"TELEGRAM", name, events: [...], webhookUrl? \| botToken?+chatId? }` | `201`; masked channel DTO | `400`; `403`; `404` |
| `PATCH /projects/:projectId/notification-channels/:channelId` | `OWNER` / `ADMIN` | `{ name?, events?, enabled? }` | `200`; masked channel DTO | `400`; `403`; `404` `CHANNEL_NOT_FOUND` |
| `DELETE /projects/:projectId/notification-channels/:channelId` | `OWNER` / `ADMIN` | — | `204` | `403`; `404` |
| `POST /projects/:projectId/notification-channels/:channelId/test` | `OWNER` / `ADMIN` | — | `200`; test delivery status | `403`; `404` |
| `POST /projects/:projectId/api-tokens` | `OWNER` / `ADMIN` | `{ "name": "GitHub Actions" }` | `201`; token record + one-time plaintext `token` | `400`; `403`; `404` |
| `GET /projects/:projectId/api-tokens` | `OWNER` / `ADMIN` | — | `200`; token metadata list (no secret) | `403`; `404` |
| `DELETE /projects/:projectId/api-tokens/:tokenId` | `OWNER` / `ADMIN` | — | `204` | `403`; `404` |

---

## CI/CD Token APIs & Maintenance

| Method / URL | Auth / Role | Request | Success | Errors |
| --- | --- | --- | --- | --- |
| `POST /ci/projects/:projectId/runs` | Bearer `ProjectApiToken` | `{ "environmentId"?: "<uuid>", "testCaseIds"?: ["<uuid>"] }` | `201`; `{ runId, status: "RUNNING", totalTests }` | `401` `MISSING_API_TOKEN` / `INVALID_API_TOKEN`; `403` `TOKEN_PROJECT_MISMATCH`; `422`; `429` `TOO_MANY_CI_RUNS` |
| `GET /ci/test-runs/:testRunId` | Bearer `ProjectApiToken` | — | `200`; `{ runId, status, finished, passed, summary, failureReason }` | `401`; `404` `TEST_RUN_NOT_FOUND` |
| `GET /ci/test-runs/:testRunId/export` | Bearer `ProjectApiToken` | Query: `format=junit\|html\|postman\|json` | `200`; exported report file | `400`; `401`; `404` |
| `GET /projects/:projectId/maintenance` | Project member | — | `200`; `{ policy, usage }` | `403`; `404` |
| `POST /projects/:projectId/maintenance/cleanup` | `OWNER` / `ADMIN` | — | `200`; deleted counts summary | `403`; `404` |

---

## Example error

```json
{
  "success": false,
  "error": { "code": "UNAUTHENTICATED", "message": "Invalid or expired token" }
}
```

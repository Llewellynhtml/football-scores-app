# Agent Handover — Football Scores App

> Current checkpoint: G5.6.2 preflight corrections are complete on top of G5.6.1 hardening (56 intended files, 103/103 automated tests). It adds strict mode-specific fixture expectations, isolated `--internal` Docker network metadata emulation for migrations (no host port 80), distinct `statusRequests`/`adminRequests`/`inFlightRequests` counters, strict `reconcile=true` verification, full container-level negative migration coverage, continuous-provider restart/outage/recovery, and genuine 1.5s delayed in-flight `SIGTERM` verification. Do not deploy the CI harness image.

> Concise operational handover for OpenAI Codex or Google Antigravity (Gemini) to resume immediately without repeating completed work.

## 1. Repository & Branch State

- **Repo**: `https://github.com/Llewellynhtml/football-scores-app`
- **Local workspace**: `C:\Users\User015\Desktop\football-scores-app`
- **Branch**: `feat/phase1b-persistent-football-cache` (PR #2 open and draft)
- **Last remote commit**: `2e6431a36cf228aa28ed0f8468cd25f7477c3edd`
- **Working tree**: Contains uncommitted G4 docs + complete G5 local implementation (ready for human review and staged commits).

## 2. Completed & Frozen Baselines (Do Not Redo)

- **M0–M6**: MariaDB 11.8 architecture, leases, quotas, persistent cache, Hostinger safeguards.
- **G1–G3**: Dual-engine MariaDB 11.8 + MySQL 8.4.7 compatibility proven across three passing CI runs (`47329524990`, `47329524959`, `47329533046`). Retain CI artifacts outside GitHub before **2026-12-18**.
- **G4**: Google Cloud architecture, cost envelope, IAM/WIF matrix, lifecycle runbook, hosted acceptance plan, and Firebase RTDB projection design.
- **G5 (local implementation complete, pending CI container run)**:
  - `Dockerfile` (`application`, `migration`, `synthetic-provider` targets, Node 22.17.1, `USER 1001:1001`, OCI labels, safe synthetic build with `mkdir -p /app/public`) + `.dockerignore`.
  - Next.js `output: "standalone"`, `/api/health` (shallow liveness), `/api/ready` (bounded 3s DB check, `no-store`, fails closed during outage/missing config/shutdown), `src/proxy.ts` (`x-request-id`), `src/lib/node-lifecycle.ts` + `src/instrumentation*.ts` (8s SIGTERM pool shutdown), `src/lib/structured-log.ts` (key + value redaction).
  - Private Cloud SQL migration job (`scripts/cloud-sql-migrate.mjs`, `scripts/lib/cloud-sql-hosted-guard.mjs`) with MySQL 8.4 verification, session verification, connection-scoped `GET_LOCK`, post-DDL table/history revalidation after every migration, hashed logs, and `finally` cleanup.
  - Google dev synthetic policy (`src/lib/football-synthetic-provider.ts`, `src/lib/google-synthetic-identity.ts`) + protected synthetic-provider HTTP service (`scripts/lib/synthetic-provider-server.mjs`, `scripts/synthetic-provider-service.mjs`) with shared cross-instance counters and mocked OIDC verifier tests.
  - Placeholder-only templates in `deploy/google-cloud/`: `application.template.yaml`, `migration-job.template.yaml`, `synthetic-provider.template.yaml`, `infrastructure-placeholders.template.yaml`, `iam-and-wif.template.md`.
  - Manual-only, non-deploying CI workflow `.github/workflows/container-integration.yml` covering all G5.5 runtime container checks.

## 3. Immutable Guardrails (Never Violate)

- **Do NOT modify the four migration SQL files** (SHA-256 verified):
  - `mariadb/migrations/001_schema_migrations.sql`: `b1d4dd0a3f19abc76b153eb15322b09b763432ba2cd3e487b171ce4c3dbb9151`
  - `mariadb/migrations/002_cache_and_quota.sql`: `14ebf7f03af20d198af541c8e21d0dd2c0d916cf39780c9bb57206e1ae5b55a4`
  - `mariadb/migrations/003_maintenance.sql`: `9e2dbeb0d3d71b6ef76a8c069285b03d1a15e008c6285cc85b2d06ba8ca1218b`
  - `mysql/migrations/001_schema_migrations.mysql.sql`: `cb2bbc2a2624866fe07329045f9ae7f9569f565b66c1171e7eb810c922233f7f`
- **Do NOT modify or stage**: `docs/phase-m3-checkpoint-review.md`, `docs/phase-m6-hosted-staging-validation.md`.
- **Do NOT commit/push/merge**, modify `main`, provision Google Cloud/Firebase resources, touch hosted databases/Supabase/Hostinger, consume real API-Football quota, or install system software without explicit user approval.
- Keep MariaDB and Supabase compatibility intact; never run migrations on application startup or expose HTTP migration endpoints.

## 4. Verified Local Baseline (2026-12-04)

- `npm ci`, `npm run lint`, `npm run typecheck`, `npm audit`, `npm audit --omit=dev`, `npm audit --audit-level=high`: **all exit 0, 0 vulnerabilities**.
- `npm test`: **103/103 passed** across **5 independent environment-isolation configurations**.
- Local standalone Next.js build (`npm run build` with loopback synthetic env) + standalone `server.js` probe (`/api/health` 200, `/api/ready` 503 `not-configured`): **passed**.
- **Pending (cannot run locally without elevated Docker daemon)**: Linux container build/runtime execution in `.github/workflows/container-integration.yml`.

## 5. Immediate Next Steps

1. Human review + staged commits on `feat/phase1b-persistent-football-cache` (excluding the two restricted `docs/phase-m*.md` files).
2. Trigger `.github/workflows/container-integration.yml` via `workflow_dispatch` on GitHub Actions and confirm green runs alongside `mariadb-integration.yml` and `mysql84-integration.yml`.
3. Only after CI container acceptance passes and explicit written infrastructure approval is recorded (billing/credits, project ID, deletion date, IAM principals, backup policy), proceed to **G6 (seven-day `europe-west1` development proof)**—and verify actual `db-f1-micro` `max_connections` against the 43-connection planning envelope with >=30% headroom.
4. Independent of cloud hosting, product/domain work can proceed locally using synthetic fixtures per `docs/api-football-product-implementation-register.md`.

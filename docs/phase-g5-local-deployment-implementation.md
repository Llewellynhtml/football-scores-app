# Phase G5 — Local Google Cloud Deployment Implementation

> G5.7.4 dependency remediation: `npm update minimatch --package-lock-only` changed only three lockfile metadata values for the development-only `@typescript-eslint/typescript-estree@8.73.0 > minimatch` node—version `11.0.9` to `11.0.10`, official registry tarball URL, and verified integrity `sha512-L3/cjhQ5E6lft0VCp/2mO3Ic74RnutKy3rz7iGwp/6w1hKcO262g2rbfacFyw6eBig5OdI0nu5PpuA0/WQs9Tw==`. No package.json override or direct dependency change was required; root `minimatch@3.1.5` remains separate.

> Hostinger hPanel safeguard was freshly reconfirmed on 2026-12-05 for `palegoldenrod-clam-775783.hostingersite.com`: “Auto-deployment is off. Changes from Git are not deployed automatically.”

> G5.7.3 changes only the container workflow, its executable regression coverage, and documentation. JSON-producing npm scripts use `--silent`; `jq -e -s` requires exactly one object and validates protected/loopback load, persistence, outage, recovery, provider identity, failure, and upstream-count contracts. Run `47488695019` established the protected 240-request workload and failed only when the npm banner contaminated `protected-load.json`.

> G5.7.2 aligns `scripts/ci-protected-provider-harness.mjs` with production `createGoogleIdTokenVerifier()` after run `47412830788` passed Steps 1–9 and the complete isolated Unix-socket migration suite (all 9 negative + 3 positive migration tests) and exposed that direct `verifySignedJwtWithCertsAsync` bypassed strict `exp <= now` within Google's 300s clock-skew window. Both `expired-recent` (`-10s`) and `expired-long` (`-600s`) plus `unverified-email`, byte-mutated signatures, and zero-increment rejected-request assertions are now enforced and recorded in `auth-rejection-matrix.txt`.

## 1. Baseline and Scope

- Repository: `https://github.com/Llewellynhtml/football-scores-app`
- Branch: `feat/phase1b-persistent-football-cache`
- Last approved remote checkpoint: `2e6431a36cf228aa28ed0f8468cd25f7477c3edd`
- PR #2: remains open and draft; no commits, pushes, or cloud resources created.
- Handover context: OpenAI Codex completed G4 documentation and an initial G5 scaffold. Google Antigravity audited Codex's working tree, fixed identified defects/security gaps, completed missing G5.1–G5.5 deliverables, verified local checks, and prepared handover documentation.

## 2. Completed Components

### G5.1 — Cloud Run Container, Health/Readiness, Shutdown, and Structured Logging
- Next.js `output: "standalone"` enabled in `next.config.ts` while preserving local and Hostinger compatibility.
- Multi-stage pinned Node.js 22 (`node:22.17.1-bookworm-slim`) `Dockerfile` with reproducible `npm ci`, `builder` stage configured for loopback-only synthetic build (`FOOTBALL_PERSISTENCE_ENABLED=false`) plus `mkdir -p /app/public` (fixing a build failure when `public/` is absent), and three numeric non-root (`1001:1001`) targets (`application`, `migration`, `synthetic-provider`) with OCI metadata labels.
- Hardened `.dockerignore` excluding `.git`, `.github`, `.next`, `node_modules`, `artifacts`, `coverage`, `.env`, `.env.*` (except reviewed `.env.cloudsql.example`), key/certificate/credential files (`*.pem`, `*.key`, `*.p12`, `*credentials*.json`, `*service-account*.json`), backups, logs, and restricted checkpoint docs (`docs/phase-m3-checkpoint-review.md`, `docs/phase-m6-hosted-staging-validation.md`).
- Separated dependency-free liveness (`GET /api/health`) from bounded 3-second readiness (`GET /api/ready`), returning `Cache-Control: no-store` on every response, destroying failed readiness connections, and failing closed with sanitized `503` during missing/invalid configuration, database outage, or shutdown.
- Request correlation header (`x-request-id`) in `src/proxy.ts`.
- Bounded 8-second graceful `SIGTERM`/`SIGINT` pool shutdown via `src/instrumentation.ts`, `src/instrumentation-node.ts`, `src/lib/node-lifecycle.ts`, and `closeMysqlPool()` in `src/lib/database/mysql-pool.ts`, with duplicate-registration protection and readiness flip to `503` on shutdown start.
- Sanitized JSON structured logging in `src/lib/structured-log.ts`, stripping forbidden keys (`password`, `secret`, `credential`, `authorization`, `api_key`, `token`, `cookie`, `private_key`, `database_url`, `dsn`, etc.) and redacting embedded DB URLs, Bearer tokens, and synthetic keys in string values.

### G5.2 — Private Cloud SQL Migration Job
- Preserved existing loopback-only `scripts/mariadb-migrate.mjs` and `scripts/lib/mariadb-local-guard.mjs` unchanged.
- Hardened `scripts/lib/cloud-sql-hosted-guard.mjs` requiring `CLOUD_SQL_HOSTED_DEVELOPMENT_AUTHORISED=true`, exact matching project, Cloud SQL instance (`<= 85` chars, `project:region:instance`), `/cloudsql/<instance>` Unix socket, `football_scores_dev_*` database, `CLOUD_RUN_JOB`, `CLOUD_RUN_TASK_COUNT=1` / `CLOUD_RUN_TASK_INDEX=0`, exact non-superuser migration user (`MYSQL_USER === CLOUD_SQL_EXPECTED_MIGRATION_USER`, forbidding `root`/`admin`/`mysql`/`cloudsqlsuperuser`), optional approved service account email, explicit `mysql` provider/engine, bounded timeout (`10_000`–`900_000` ms), and rejecting conflicting local/Hostinger flags, TCP `MYSQL_HOST`/`MYSQL_PORT`, and Supabase variables.
- Refactored `scripts/cloud-sql-migrate.mjs` into an exportable, testable runner with MySQL 8.4 + `CURRENT_USER()` identity verification, session setting verification (UTC, `READ COMMITTED`, `STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION`, 5-second lock wait), connection-scoped `GET_LOCK`, deterministic `mysql` migration plan, immutable SHA-256 checksum checks, **post-DDL table/history revalidation after every applied migration** (partial-DDL divergence detection), sanitized SHA-256 project/instance hashed JSON logs with timings, and failure-safe `finally` lock release and connection cleanup.
- Separate minimal non-root `migration` target in `Dockerfile`.

### G5.3 — Google Cloud Synthetic-Provider Isolation & Protected Service
- Preserved existing CI (`MARIADB_ISOLATED_DATABASE`) and Hostinger (`MARIADB_HOSTED_STAGING_AUTHORISED`) policies in `src/lib/football-synthetic-provider.ts`.
- Fixed a security gap in `syntheticProviderPolicy()` where omitted (`undefined`) `GOOGLE_CLOUD_PROJECT`/`GOOGLE_CLOUD_APPROVED_PROJECT` or `K_SERVICE`/`GOOGLE_CLOUD_APPROVED_SERVICE` previously evaluated `undefined === undefined` as `true`. Now requires non-empty trimmed exact matches, `mode === "synthetic-https"`, non-empty credential/scope suffixes, and environment-matched credentials in `verifySyntheticDispatch()`.
- Preserved `src/lib/google-synthetic-identity.ts` (`verifySyntheticInvokerClaims`) for audience + verified service-account claim validation.
- Implemented protected synthetic-provider HTTP service (`scripts/lib/synthetic-provider-server.mjs`, `scripts/synthetic-provider-service.mjs`, `npm run synthetic:provider`, and `Dockerfile` `synthetic-provider` target) capable of recording shared deterministic request counts (`totalRequests`, per-query `requests`, and per-instance `byInstance`) across independent application instances, authenticating callers via injectable/mocked Google OIDC bearer token claims (never fetching live Google tokens), restricting `/__ready`, `/__stats`, and `POST /__reset` to the test/operator service account, always emitting `x-football-synthetic: true`, and rejecting real API-Football origins and redirects.
- Extended `scripts/lib/unit-test-environment.mjs` to strip `GOOGLE_CLOUD_*`, `CLOUD_SQL_*`, `CLOUD_RUN_*`, `K_SERVICE`, and `SYNTHETIC_PROVIDER_*` variables during unit tests.

### G5.4 — Placeholder-Only Google Cloud Configuration Templates
- `deploy/google-cloud/application.template.yaml`: Cloud Run Service (`1` vCPU, `512Mi`, `minScale: 0`, `maxScale: 3`, `containerConcurrency: 20`, `timeoutSeconds: 30`, `MYSQL_CONNECTION_LIMIT: 5`, `gen2`, Cloud SQL attachment, `/api/health` startup/liveness probes, Secret Manager refs, lifecycle labels).
- `deploy/google-cloud/migration-job.template.yaml`: Cloud Run Job (`taskCount: 1` and `parallelism: 1` correctly placed at `spec.template.spec`, `maxRetries: 0`, `timeoutSeconds: "900"`, full placeholder env vars, Secret Manager ref).
- `deploy/google-cloud/synthetic-provider.template.yaml`: Private Cloud Run Service (`run.googleapis.com/ingress: internal`, `minScale: 0`, `maxScale: 1` for single authoritative shared counter store, dedicated SA, Secret Manager ref).
- `deploy/google-cloud/infrastructure-placeholders.template.yaml`: Placeholder spec for `europe-west1` Cloud SQL MySQL 8.4 Enterprise zonal `db-f1-micro` (10 GiB SSD, public IP with zero authorized networks for managed Cloud Run attachment), Secret Manager individual secrets, Artifact Registry, service accounts, deployment approval gate, and lifecycle/budget controls.
- `deploy/google-cloud/iam-and-wif.template.md`: Placeholder GitHub Actions WIF attribute conditions, least-privilege IAM role matrix, explicit GitHub Environment approval gate, and teardown sequence.
- **43-Connection Planning Envelope Review**: Stable app ceiling (`3 × 5 = 15`), rollout revision overlap (`2 × 15 = 30`), four 2-connection background jobs (`8`), and administrative overhead (`5`) total **43 connections** before transient overshoot. This is explicitly documented as a planning estimate—not a guaranteed `db-f1-micro` maximum. Actual `max_connections` must be measured empirically in G6 while maintaining at least 30% unused headroom (reducing `maxScale` or job concurrency if needed).

### G5.5 — Container Integration Verification Workflow
- Completed `.github/workflows/container-integration.yml` (`workflow_dispatch` only, non-deploying, zero provisioning) testing all three Docker targets, non-root `1001:1001`, OCI metadata, file exclusions, non-default `PORT`, missing-config `/api/ready` `503`, static asset serving, `SIGTERM` exit `0`, synthetic-provider fail-closed auth, Cloud SQL `/cloudsql/...` Unix-socket migration (negative + positive + idempotent rerun + runtime DDL denial), and two-instance container load (200 cold / 40 warm, concurrency 10), restart persistence, controlled outage `503` with zero upstream calls, and recovery.
- Preserved `.github/workflows/mariadb-integration.yml` and `.github/workflows/mysql84-integration.yml` untouched.

## 3. Exact Changed-File Manifest (Relative to `2e6431a36cf228aa28ed0f8468cd25f7477c3edd`)

### Tracked Modified Files
- `docs/cloud-infrastructure-cost-analysis.md` (Codex G4)
- `docs/cloud-run-deployment-plan.md` (Codex G4)
- `docs/cloud-sql-connection-runbook.md` (Codex G4)
- `docs/google-cloud-target-architecture.md` (Codex G4)
- `docs/phase-g2-mysql-compatibility-implementation.md` (Codex G4)
- `docs/phase-g3-migration-compatibility.md` (Codex G4)
- `docs/revised-implementation-roadmap.md` (Codex G4/G5)
- `next-env.d.ts` (Next.js generated types update from Codex)
- `next.config.ts` (`output: "standalone"`)
- `package.json` (`db:cloudsql:migrate`, `synthetic:provider`)
- `scripts/lib/unit-test-environment.mjs` (added Google Cloud/Cloud SQL/Cloud Run/Synthetic env stripping)
- `src/app/api/health/route.ts` (shallow dependency-free liveness)
- `src/lib/database/mysql-pool.ts` (`closeMysqlPool()`)
- `src/lib/football-synthetic-provider.ts` (`google-development` policy + hardened identity/dispatch checks)

### New Untracked Files (G4/G5 Scope)
- `.dockerignore`
- `.github/workflows/container-integration.yml`
- `Dockerfile`
- `deploy/google-cloud/application.template.yaml`
- `deploy/google-cloud/iam-and-wif.template.md`
- `deploy/google-cloud/infrastructure-placeholders.template.yaml`
- `deploy/google-cloud/migration-job.template.yaml`
- `deploy/google-cloud/synthetic-provider.template.yaml`
- `docs/agent-handover.md`
- `docs/api-football-product-implementation-register.md`
- `docs/cloud-run-container-runbook.md`
- `docs/cloud-sql-private-migration-design.md`
- `docs/cloud-sql-private-migration-runbook.md`
- `docs/container-integration-test-plan.md`
- `docs/google-cloud-hosted-acceptance-plan.md`
- `docs/google-cloud-iam-permission-matrix.md`
- `docs/google-cloud-resource-lifecycle-runbook.md`
- `docs/google-cloud-synthetic-staging-plan.md`
- `docs/phase-g3-final-acceptance.md`
- `docs/phase-g4-infrastructure-selection.md`
- `docs/phase-g5-local-deployment-implementation.md`
- `scripts/cloud-sql-migrate.mjs`
- `scripts/lib/cloud-sql-hosted-guard.mjs`
- `scripts/lib/synthetic-provider-server.mjs`
- `scripts/synthetic-provider-service.mjs`
- `src/app/api/ready/route.ts`
- `src/instrumentation-node.ts`
- `src/instrumentation.ts`
- `src/lib/google-cloud-deployment.test.mjs`
- `src/lib/google-synthetic-identity.ts`
- `src/lib/node-lifecycle.ts`
- `src/lib/structured-log.ts`
- `src/proxy.ts`

### Phase G5.6.1 Manifest Delta

The authoritative intended checkpoint now contains **56 files**: the 47 files above plus these nine hardening additions/updates:

- `package-lock.json`
- `scripts/load-test-mariadb.mjs`
- `scripts/run-unit-tests.mjs`
- `src/lib/football-provider-status.ts`
- `src/lib/football-request.ts`
- `docs/phase-g5-authentication-hardening.md`
- `scripts/ci-protected-provider-harness.mjs`
- `scripts/lib/google-id-token-verifier.mjs`
- `src/lib/google-cloud-auth.ts`

### Pre-Existing Untracked Files Left Strictly Untouched
- `docs/phase-m3-checkpoint-review.md` (untouched; do not stage)
- `docs/phase-m6-hosted-staging-validation.md` (untouched; do not stage)

## 4. Architectural Decisions

1. **Separated pure lifecycle helper (`src/lib/node-lifecycle.ts`)**: Kept shutdown orchestration free of `server-only` so unit tests can execute real shutdown timeout/error/idempotency tests directly while `src/instrumentation-node.ts` binds `closeMysqlPool`.
2. **Three production Docker images plus a CI-only derivative in one multi-stage `Dockerfile`**: `application` (Next.js standalone), `migration` (`npm ci --omit=dev` + migration scripts/SQL only), `synthetic-provider` (production dependencies including `google-auth-library`), and the non-deployable `synthetic-provider-ci` test derivative. All are pinned to `node:22.17.1-bookworm-slim` and run as numeric UID/GID `1001:1001`.
3. **Real `/cloudsql/...` Unix-socket testing in CI**: `.github/workflows/container-integration.yml` runs `mysql:8.4.7` with `--socket=/cloudsql/football-scores-dev:europe-west1:football-sql-dev` on a shared runner temp volume so both the `migration` and `application` containers exercise the exact `cloudsql-unix` path without relaxing guards.
4. **Authoritative single-instance synthetic provider (`maxScale: 1`)**: Ensures deterministic request counters remain shared across independent Cloud Run application instances without adding a separate datastore.
5. **Immutable migration SQL**: All four migration SQL files remain byte-for-byte identical to the approved G3 hashes.

## 5. Verification Results and Commands Executed

### Actually Executed Locally (Passed)
| Command / Check | Result |
|---|---|
| `npm ci` | Passed (`added 390 packages`, exit 0) |
| `npm run lint` | Passed (exit 0) |
| `npm run typecheck` | Passed (exit 0) |
| `npm test` | **107/107 passed** (exit 0) |
| Five independent environment-isolation test runs (`1-clean`, `2-mariadb-tcp-ci`, `3-cloudsql-mysql-unix`, `4-hostinger-staging`, `5-supabase-plus-gcp-synthetic`) | **All 5 passed 107/107** (exit 0) |
| `npm audit` | Passed (`found 0 vulnerabilities`) |
| `npm audit --omit=dev` | Passed (`found 0 vulnerabilities`) |
| `npm audit --audit-level=high` | Passed (`found 0 vulnerabilities`) |
| `node --check` on all new/modified `.mjs` scripts | Passed (6/6 exit 0) |
| YAML syntax + structure verification (`js-yaml`) on all `deploy/google-cloud/*.yaml` and `.github/workflows/*.yml` | Passed (executed in `npm test`) |
| Local standalone Next.js build (`npm run build` with loopback synthetic env, `FOOTBALL_PERSISTENCE_ENABLED=false`) | Passed (`.next/standalone/server.js` and `.next/static` generated; `.env.local` absent from `.next/standalone`) |
| Local standalone server probe (`node .next/standalone/server.js` on `PORT=4102`, clean env) | Passed (`/api/health` -> `200` + `x-request-id` + `no-store`; `/api/ready` -> `503` `not-configured` + `x-request-id` + `no-store`) |
| Live local HTTP test of `createSyntheticProviderServer` with mocked Google OIDC verifier | Passed (executed in `npm test`: 401/403 fail-closed checks + shared counts across 2 instance IDs + reset) |
| Migration SHA-256 verification (`Get-FileHash`) | All 4 exact byte-for-byte matches |
| `git diff --check` | Passed (zero whitespace/conflict errors) |

### Mocked / Static Local Tests (Not Real Cloud or Docker Execution)
- `runCloudSqlMigration` tests use a mocked MySQL connection object (covering fresh run, idempotent rerun, lock contention, partial-DDL mismatch, session checks, and sanitized logging).
- `createSyntheticProviderServer` uses a mocked Google OIDC ID-token verifier (zero live Google tokens obtained).
- `Dockerfile`, `.dockerignore`, and `deploy/google-cloud/*.yaml` safeguards are statically verified locally.

### Pending CI Assertions (Not Yet Executed Locally — Docker Daemon Unavailable Without Elevation)
Local Windows environment lacks elevated Docker daemon access (`open //./pipe/docker_engine: The system cannot find the file specified`). The following remain **pending CI execution** of `.github/workflows/container-integration.yml`:
- Real Linux Docker build of `application`, `migration`, and `synthetic-provider` targets.
- Real container non-root `1001:1001` inspection, OCI labels, and excluded-file checks.
- Real container startup on non-default `PORT=4101`, static asset HTTP serving, missing-config `/api/ready` `503`, and real Linux `SIGTERM` shutdown within 9 seconds.
- Real `migration` container execution against `mysql:8.4.7` over `/cloudsql/...` Unix socket (unauthorized rejection, fresh apply, idempotent rerun, runtime DDL denial).
- Real two-container load test (`200` cold + `40` warm, concurrency `10`, zero failures, `1` cold / `0` warm upstream calls), restart persistence, controlled MySQL outage `503` with zero upstream calls, and recovery.

## 6. Known Failures / Blockers

- **Local Docker execution unavailable**: Windows developer machine cannot access the Docker daemon without elevated privileges; no system software was installed. Resolved via `.github/workflows/container-integration.yml` for GitHub Actions execution after review/commit/push.
- **Managed Cloud SQL untested**: G5 validates local code/unit/static/CI readiness only; managed Cloud SQL MySQL 8.4 minor version, actual `max_connections`, CA mode, and hosted latency remain G6 work after explicit provisioning approval.

## 7. Security Safeguards Verified

- Zero credentials in tracked/untracked templates, workflows, Dockerfiles, or logs.
- No live Google Cloud calls, tokens, provisioning, deployments, or real API-Football quota usage.
- Strict fail-closed identity guards on Cloud SQL migration (`cloud-sql-hosted-guard.mjs`), Google development synthetic mode (`football-synthetic-provider.ts`), and protected synthetic provider service (`synthetic-provider-server.mjs`).
- All four immutable migration SQL files preserved byte-for-byte.
- Existing `mariadb-integration.yml` and `mysql84-integration.yml` workflows untouched.

## 8. Next Recommended Action

1. User reviews the G4/G5 working tree and commits in clean logical commits on `feat/phase1b-persistent-football-cache` (excluding `docs/phase-m3-checkpoint-review.md` and `docs/phase-m6-hosted-staging-validation.md`).
2. Push to `feat/phase1b-persistent-football-cache` (keeping PR #2 open and draft) and trigger `.github/workflows/container-integration.yml` manually via `workflow_dispatch`, alongside confirming `mariadb-integration.yml` and `mysql84-integration.yml` stay green.
3. Capture container-integration artifacts and G3 evidence artifacts (before 2026-12-18 expiry), then seek explicit infrastructure approval before starting G6.

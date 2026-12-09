# Phase P1.4.1 — Database Isolation, Profile Integrity and Quota Acceptance Remediation

- Remediation date: 2026-12-09
- Branch: `feat/phase1b-persistent-football-cache`
- Accepted G5 HEAD: `8e10fd6ed56edb17fa7de752296be26f58ed032c`
- Preceding independent Codex P1.4 review decision: **NO-GO** for checkpoint commit and isolated GitHub Actions execution
- Closed prior findings (untouched): **P1-A** (match detail timezone continuity), **P3** (catalogue input validation)

## 1. Correction of Earlier Overstated Claims

Earlier P1/P1.1/P1.3 reports stated that all five environment-isolation profiles had been independently verified. OpenAI Codex's P1.4 review proved that claim invalid: `scripts/run-profile-tests.mjs` invoked `scripts/run-unit-tests.mjs`, which called `sanitizedUnitTestEnvironment()` and stripped all profile-specific variables before launching `tsx --test`. Consequently, prior runs executed five copies of the `clean` environment.

Phase P1.4.1 corrects that defect completely, introduces an in-process sentinel running inside `tsx --test` to prove profile variables actually reach the test process, and explicitly records every test boundary below.

## 2. Root Causes and Remediations Applied

### Remediation A — Genuine Database-Level Isolation & Explicit Canonical Cache-Key Ownership
- **Root cause**: `scripts/lib/catalogue-persistence-cleanup.mjs` previously deleted every `football_provider_cache` and `football_cache_leases` key absent from its initial global snapshot, risking deletion of concurrent unrelated records and allowing silent mutation of pre-existing expired rows.
- **Chosen database isolation architecture**: Dedicated guarded catalogue-verification database (`football_scores_test_catalogue_ci`) inside the existing isolated MariaDB `11.8.9` and MySQL `8.4.7` CI containers (zero new containers, zero cloud resources, zero schema or immutable-migration changes):
  - `football_scores_test_ci` remains exclusively reserved for all existing G5 workloads (load, restart, outage/recovery, capacity, backup & isolated restore).
  - `football_scores_test_catalogue_ci` is migrated via the exact existing `npm run db:mariadb:migrate` runner with least-privilege `football_migrator` / `football_runtime` grants.
  - `assertSafeCatalogueCleanupEnvironment()` enforces `MYSQL_DATABASE` matching `/^football_scores_test_catalogue_[a-z0-9_]+$/i` and distinct from `PRIMARY_INTEGRATION_DATABASE=football_scores_test_ci`.
  - `scripts/verify-catalogue-persistence.mjs` snapshots `PRIMARY_INTEGRATION_DATABASE` before and after both `--mode=verify` and `--mode=inject-failure` and asserts via `assertPrimaryDatabaseUnchanged()` that `football_scores_test_ci` is 100% untouched. Neither workflow ever uses `DROP DATABASE` as a cleanup shortcut.
- **Explicit canonical cache-key ownership**:
  - `deriveOwnedCatalogueCacheKeys(env, mode)` computes exact canonical SHA-256 keys matching `src/lib/football-cache.ts` (`cacheKey()`) and `src/lib/football-config.ts` (`footballCacheNamespace()`) BEFORE dispatching any HTTP request (`8` keys in `verify` mode; `4` keys in `inject-failure` mode). Bit-for-bit parity with production `cacheKey()` is verified in `P1.4.1-A1`.
  - `assertNoOwnedKeyCollisions()` rejects fresh cache, expired cache, and active lease collisions via `CatalogueOwnershipCollisionError` BEFORE dispatching requests.
  - `cleanupIsolatedCatalogueArtifacts()` deletes ONLY explicitly owned SHA-256 keys and validated `quota_scope` rows inside a `BEGIN`/`COMMIT` transaction (`ROLLBACK` on error). Unrelated concurrent cache/lease/quota rows are NEVER deleted and are detected via `CatalogueIsolationViolationError`.

### Remediation B — Fail-Closed Attempt Settling & Quiescence
- **Root cause**: `waitForIsolatedAttemptsSettled()` previously returned silently when its deadline expired even if `RESERVED` or `DISPATCHED` attempts remained.
- **Remediation**: `waitForIsolatedAttemptsSettled()` now queries `SELECT state, COUNT(*) AS amount FROM football_api_attempts WHERE quota_scope = ? AND state IN ('RESERVED', 'DISPATCHED') GROUP BY state`, returns `{ settled: true, pendingCount: 0, ... }` only when pending count reaches zero, and throws sanitized `CatalogueQuiescenceTimeoutError` (recording `quotaScope`, `pendingCount`, `stateCounts`, `elapsedMs`, `timeoutMs`) on timeout. In `scripts/verify-catalogue-persistence.mjs`, timeout or DB polling failure skips destructive cleanup completely and propagates failure so subsequent capacity and backup/restore steps never run.

### Remediation C — Real Five-Profile Execution & Mandatory In-Process Sentinel
- **Root cause**: Nested `run-unit-tests.mjs` re-stripped profile variables before launching `tsx`.
- **Remediation**:
  - Established one safe environment-construction boundary in `scripts/lib/test-profiles.mjs` (`buildProfileEnvironment()`): retains only allowlisted OS keys, strips all hostile inherited app/provider/DB/cloud/secret variables, sets `FOOTBALL_TEST_PROFILE`, overlays only the checked-in allowlisted profile definition, and attaches `--conditions=react-server`.
  - `scripts/run-profile-tests.mjs` (`npm run test:profiles`) launches `tsx/cli --test src/lib/*.test.mjs` directly for all five approved profiles (`clean`, `mariadb-tcp-ci`, `cloudsql-mysql-unix`, `hostinger-staging`, `supabase-google-synthetic`). Ordinary `npm test` (`scripts/run-unit-tests.mjs`) launches directly with the `"clean"` profile.
  - Added mandatory in-process sentinel `src/lib/environment-profile-sentinel.test.mjs` verifying every profile-specific variable actually reached `tsx`, hostile variables were stripped, and profile-specific `syntheticProviderPolicy(process.env)` branches execute live.
  - Added optional dependency-injected `env?: NodeJS.ProcessEnv` (defaulting strictly to `process.env` in production) on `createFootballRequester()` so pure requester state-machine stubs (`football-request.test.mjs`, `phase1c.test.mjs`, `phase-p1-catalogue-and-fixtures.test.mjs`, `phase-p1-persistence-and-quota.test.mjs`) run cleanly under synthetic profiles while `src/lib/football.ts` remains strictly bound to `process.env`.
  - Verified negative sentinel tests (`P1.4.1-C`): stripping `DATABASE_PROVIDER` from `mariadb-tcp-ci` or passing an unapproved `FOOTBALL_TEST_PROFILE` fails the sentinel with nonzero exit code.

### Remediation D — Reproducible Browser Metadata Synchronization
- **Root cause**: After client-side `<Link>` navigation in `scripts/verify-p1-browser-timezone.mjs`, Next.js updated `<link rel="canonical">` and `<meta name="robots">` slightly after `.matchFacts` mounted, causing intermittent `actual canonical: null`.
- **Remediation**: Added bounded condition-based `waitForMatchNavigationReady()` and `waitForLeagueNavigationReady()` polling pathname, match facts, active timezone, exact non-null canonical URL, and matching robots metadata together, reporting full sanitized diagnostics on timeout. Clearly labeled the suite as `lane: "rendering-and-timezone-navigation", persistenceEnabled: false, quotaGuardEnabled: false`. Executed **twice consecutively** (`BROWSER_RUN_1_EXIT=0`, `BROWSER_RUN_2_EXIT=0`) with fresh isolated disposable Chrome profiles and clean synthetic state.

### Remediation E — Quota-Enabled Background-Prefetch Acceptance & Positive Quota Control
- Created `scripts/verify-p1-quota-browser.mjs` (`npm run test:p1:quota-browser`, persistence-disabled local synthetic standalone lane with `FOOTBALL_QUOTA_GUARD_ENABLED=true`, mock `10 req/min`, clean Next.js cache):
  - **Normal navigation**:
    - Baseline: `{}` (`0` dispatches)
    - Cold homepage load (`1440px`, `/?date=2026-12-08&tz=UTC`): `{ "/fixtures?date=2026-12-08&timezone=UTC": 1, "/leagues?": 1 }` (exact `2`; app observed `providerMinuteLimit: 10`)
    - After `2500ms` idle window: unchanged (`2`; `0` background prefetches)
    - After `768px` → `390px` → `360px` resize, mobile drawer open/close, and full link scroll: unchanged (`2`; `0` unintended prefetches)
    - After intentional match-centre click (`910001`) + `1500ms` settle: `{ "/fixtures?date=2026-12-08&timezone=UTC": 1, "/leagues?": 1, "/fixtures?id=910001": 1 }` (exact `3`; `0` `/teams*` or `/leagues/*` prefetches; `0` HTTP `429`; `0` console/page errors)
  - **Positive quota control (separate clean instance, `minuteLimit: 4, minuteReserve: 1`)**:
    - Essential slots 1–3 (`2026-12-06`..`08`) → `200`, `200`, `200` (upstream = `3`)
    - Non-essential `/api/catalogue` at reserve boundary (`3/4`) → `503` (`0` upstream dispatches)
    - Essential slot 4 (`2026-12-09`) → `200` (upstream = `4`)
    - Over-limit essential slot 5 (`2026-12-10`) → `503` (`0` upstream dispatches; upstream strictly capped at `4`)

## 3. Explicit Verification Boundary Matrix

| Verification Category | Execution Status | Evidence |
|---|---|---|
| A. Local unit tests (`npm test`) | **Executed locally** | `131/131` passed (`0` failed); `npm ci`, `lint`, `typecheck`, `9` script syntax checks, `git diff --check` all exit `0` |
| B. Five-profile in-process verification (`npm run test:profiles`) | **Executed locally** | All `5/5` profiles (`clean`, `mariadb-tcp-ci`, `cloudsql-mysql-unix`, `hostinger-staging`, `supabase-google-synthetic`) passed `131/131` directly under `tsx` with live in-process sentinel |
| C. Browser rendering & timezone repeatability (`npm run test:p1:browser` × 2) | **Executed locally** | Run #1 & Run #2 both passed `8/8` UTC timezone scenarios + `5/5` viewports + drawer + keyboard traversal (`0px` overflow, `0` console/hydration errors; persistence-disabled, quota-disabled lane) |
| D. Quota-enabled synthetic browser acceptance (`npm run test:p1:quota-browser`) | **Executed locally** | Normal navigation (`3` exact dispatches, `0` prefetch leaks, `0` HTTP `429`) + positive quota control (`503` at reserve & hard limit, upstream capped at `4`; persistence-disabled local lane) |
| E. SQL-contract model tests (`P1.1-01`, `P1.3-B`, `P1.4.1-A1`, `P1.4.1-A2`, `P1.4.1-B`) | **Executed locally** | Transactional SQL connection double proving collisions, concurrent unrelated preservation, rollback, quiescence timeout, and primary DB immutability |
| F. Real MariaDB 11.8 & MySQL 8.4 container integration | **Prepared, unexecuted locally** | `.github/workflows/mariadb-integration.yml` & `.github/workflows/mysql84-integration.yml` wired with `football_scores_test_catalogue_ci` + `--mode=verify` & `--mode=inject-failure`; pending authorized GitHub Actions CI run |

## 4. Exact Product-Only Checkpoint Manifest (`60` Product Files; `11` Unstaged; `71` Total)

### Recommended Product-Only Checkpoint Staging Manifest (`60` Unique Files — Not Staged)
- **Category C — P1 files (`34`)**:
  - `Dockerfile`, `scripts/mock-api-football.mjs`, `scripts/lib/synthetic-provider-server.mjs`, `scripts/lib/synthetic-football-dataset.mjs`, `src/lib/dates.ts`, `src/lib/football-cache.ts`, `src/lib/football-catalogue.ts`, `src/lib/football-provider-contract.ts`, `src/lib/football-status.ts`, `src/lib/football-timezone.ts`, `src/lib/football.ts`, `src/lib/seo.ts`, `src/app/api/catalogue/route.ts`, `src/app/api/fixtures/route.ts`, `src/app/globals.css`, `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/leagues/page.tsx`, `src/app/leagues/[league]/page.tsx`, `src/app/matches/[slug]/page.tsx`, `src/app/robots.ts`, `src/app/sitemap.ts`, `src/components/CompetitionFilter.tsx`, `src/components/DateNavigator.tsx`, `src/components/FootballSidebar.tsx`, `src/components/LeagueCatalog.tsx`, `src/components/LocalDateTime.tsx`, `src/components/MatchList.tsx`, `src/components/ScoreboardSkeleton.tsx`, `src/components/SiteHeader.tsx`, `src/components/StatusFilter.tsx`, `src/lib/phase-p1-catalogue-and-fixtures.test.mjs`, `docs/phase-p1-football-catalogue-and-fixtures.md`, `docs/api-football-product-implementation-register.md`
- **Category D — P1.1 files (`11`)**:
  - `package.json`, `src/lib/football-config.ts`, `src/lib/football-quota.ts`, `src/lib/slug.ts`, `src/components/TimezoneSelector.tsx`, `src/lib/phase-p1-persistence-and-quota.test.mjs`, `scripts/verify-catalogue-persistence.mjs`, `scripts/verify-p1-runtime.mjs`, `.github/workflows/mariadb-integration.yml`, `.github/workflows/mysql84-integration.yml`, `.github/workflows/container-integration.yml`
- **Category E — P1.3 files (`7`)**:
  - `scripts/lib/unit-test-environment.mjs`, `scripts/lib/catalogue-persistence-cleanup.mjs`, `scripts/lib/test-profiles.mjs`, `scripts/run-profile-tests.mjs`, `scripts/verify-p1-browser-timezone.mjs`, `src/lib/phase-p13-remediation.test.mjs`, `docs/phase-p1.3-independent-review-remediation.md`
- **Category G — New P1.4.1 remediation files (`8`)**:
  - `scripts/run-unit-tests.mjs`, `src/lib/football-request.ts`, `src/lib/football-request.test.mjs`, `src/lib/phase1c.test.mjs`, `scripts/verify-p1-quota-browser.mjs`, `src/lib/environment-profile-sentinel.test.mjs`, `src/lib/phase-p141-remediation.test.mjs`, `docs/phase-p1.4.1-remediation.md`

### Explicitly Excluded / Unstaged Files (`11` Paths)
- **Parked G6-only documents (`7`)**: `docs/cloud-infrastructure-cost-analysis.md`, `docs/google-cloud-hosted-acceptance-plan.md`, `docs/google-cloud-iam-permission-matrix.md`, `docs/google-cloud-resource-lifecycle-runbook.md`, `docs/phase-g5-final-acceptance.md`, `docs/phase-g6-execution-runbook.md`, `docs/phase-g6-provisioning-approval.md`.
- **Shared G6/P1 documentation (`2` — updated locally for handover only; exclude from product-only checkpoint)**: `docs/agent-handover.md`, `docs/revised-implementation-roadmap.md`.
- **Protected untracked documents (`2` — untouched, never stage/modify/commit)**: `docs/phase-m3-checkpoint-review.md`, `docs/phase-m6-hosted-staging-validation.md`.

## 5. Phase P1.6.1 — Catalogue Quota-Scope Compatibility & JSON Report Hardening

- **Failed Phase P1.6 CI runs on commit `7f89e9c5d0d71dcfc4f5a78b74999db19f2d31ab`**: MariaDB push (`48283551301`), MySQL 8.4 push (`48283551088`), and MySQL 8.4 PR (`48283562683`) failed at `scripts/verify-catalogue-persistence.mjs:109` (`AssertionError: 503 !== 200`; `app-catalogue-3215.log`: `Error: Synthetic provider mode requires an isolated quota scope`). Linux Container integration (`48283551189`) succeeded completely.
- **Root cause**: `src/lib/football-synthetic-provider.ts` (`syntheticProviderPolicy()`, preserved untouched) requires isolated CI scopes to start with `mariadb-m3-`, while `scripts/lib/catalogue-persistence-cleanup.mjs` previously enforced `^catalogue-persistence-(?:test|ci)-...`.
- **Targeted remediation**:
  - Updated `scripts/lib/catalogue-persistence-cleanup.mjs` to enforce `MAX_QUOTA_SCOPE_LENGTH = 100` (matching `VARCHAR(100)` across all three quota tables in `mariadb/migrations/002_cache_and_quota.sql` and `footballQuotaScope()` in `src/lib/football-persistence.ts`) and `ISOLATED_CATALOGUE_SCOPE_PATTERN = /^mariadb-m3-catalogue-persistence-(?:test|ci)-[A-Za-z0-9_.:-]{1,62}$/` (max `100` chars for `-test-`, `98` chars for `-ci-`), keeping ordinary `mariadb-m3-*` G5 scopes rejected by the cleanup guard.
  - Updated `.github/workflows/mariadb-integration.yml` to `mariadb-m3-catalogue-persistence-ci-mariadb-${GITHUB_RUN_ID}` and `.github/workflows/mysql84-integration.yml` to `mariadb-m3-catalogue-persistence-ci-mysql84-${GITHUB_RUN_ID}`.
  - Hardened CI report output in both workflows: invoke `npm run test:catalogue:persistence --silent` with stdout redirected cleanly to `catalogue-persistence.json` / `catalogue-persistence-failure-cleanup.json`, stderr captured separately to `.stderr.log` (echoed to job logs and uploaded as separate diagnostics), strict JSON schema/digest verification via `node scripts/verify-catalogue-persistence.mjs --validate-report=<mode>`, and removal of empty/broken `.json` files on non-zero verifier exit.
  - Added executable regression tests `P1.6.1-A` (workflow-derived cross-policy validation of all 11 scope cases against `syntheticProviderPolicy()`, `assertSafeCatalogueCleanupEnvironment()`, `footballQuotaScope()`, `VARCHAR(100)` schema, and `createFootballRequester()`) and `P1.6.1-B` (strict JSON report validator + workflow stdout/stderr separation) in `src/lib/phase-p141-remediation.test.mjs`, bringing automated tests to `133/133` across all `5/5` profiles.
  - Reproduced old-scope `503` rejection (`0` upstream calls) and corrected MariaDB/MySQL CI scope `200` acceptance (`1` synthetic call per endpoint) live against the standalone Next.js build (`FOOTBALL_PERSISTENCE_ENABLED=false`). Actual MariaDB `11.8.9` and MySQL `8.4.7` persistent catalogue verification remains pending authorized remediation commit, push, and isolated CI execution.

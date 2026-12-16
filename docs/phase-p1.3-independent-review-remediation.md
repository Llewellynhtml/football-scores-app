# Phase P1.3 — Independent Codex Review Remediation

- Remediation date: 2026-12-09
- Branch: `feat/phase1b-persistent-football-cache`
- Baseline accepted HEAD: `8e10fd6ed56edb17fa7de752296be26f58ed032c`
- Original independent Codex P1.2 decision: **NO-GO** (pending remediation of findings P1-A, P1-B, P2, and P3)
- Final database CI acceptance status: **Pending authorized remote GitHub Actions execution (MariaDB 11.8 & MySQL 8.4)**

## 1. Summary of Verified Findings & Remediation

| Finding | Severity | Acceptance Blocker | Root Cause Identified by Codex | Remediation Applied |
|---|---|---|---|---|
| **P1-A** | Major | Yes | Match detail (`/matches/[slug]`) omitted `explicitTimeZone` on `LocalDateTime` and `LocalTimezoneLabel`, and competition detail (`/leagues/[league]`) omitted `timeZone`/`explicitTz` propagation on `MatchList` and `extractAvailableFixtureDates`. In a UTC browser with `football_tz=Africa/Johannesburg` or `?tz=Africa/Johannesburg`, match detail fell back to UTC. | Reused `resolveViewerTimeZone()` (`?tz=` > valid `football_tz` cookie > deterministic `UTC` fallback) via `decodeTimezoneCookie()` and `appendTimezoneQuery()` across `/`, `/matches/[slug]`, `/leagues/[league]`, `MatchList`, `SiteHeader`, `FootballSidebar`, and `TimezoneSelector` (`variant="light"`). Passed `explicitTimeZone={activeTimeZone}` to all 5 match-detail date/kickoff/period/timezone displays, preserved clean canonical URLs without `?tz=`, enforced `noindex` on `?tz=` query variants, and added `prefetch={false}` on dynamic navigation links so opening match/league pages cannot burn API-Football quota via background prefetching. |
| **P1-B** | Major | Yes | `scripts/verify-catalogue-persistence.mjs` deleted newly created `football_provider_cache` rows only, leaving durable `football_api_attempts`, `football_api_usage_daily`, and `football_quota_locks` rows behind and contaminating downstream capacity and backup/restore evidence. | Added `scripts/lib/catalogue-persistence-cleanup.mjs` with fail-closed `assertSafeCatalogueCleanupEnvironment()`, live DB identity verification, full 6-table pre/post snapshots (row counts, sorted PKs, scope counts, payload validity, daily aggregates, SHA-256 digests), transactional FK-safe scoped `try/finally` cleanup (`football_cache_leases` -> `football_provider_cache` -> `football_api_attempts` -> `football_api_usage_daily` -> `football_quota_locks`) using only added keys and validated isolated `FOOTBALL_QUOTA_SCOPE`. Wired dedicated port-`3215` isolated app instances and BOTH `--mode=verify` and `--mode=inject-failure` into `.github/workflows/mariadb-integration.yml` and `.github/workflows/mysql84-integration.yml`. |
| **P2** | Moderate | No | Five-profile environment-isolation verification relied on ad hoc shell loops rather than a checked-in, cross-platform, non-secret runner. | Added `scripts/lib/test-profiles.mjs` + `scripts/run-profile-tests.mjs` + `npm run test:profiles` encoding the exact 5 approved non-secret profiles (`clean`, `mariadb-tcp-ci`, `cloudsql-mysql-unix`, `hostinger-staging`, `supabase-google-synthetic`), strictly retaining only safe OS env keys, stripping all inherited app/provider/DB/cloud/secret env vars (`scripts/lib/unit-test-environment.mjs`), printing variable names only (never values), and failing nonzero on any profile failure. |
| **P3** | Minor | No | `/api/catalogue` accepted unbounded `country` and `search` text query parameters. | Added `parseCatalogueQueryParams()` (`CATALOGUE_COUNTRY_MAX_LENGTH = 100`, `CATALOGUE_SEARCH_MAX_LENGTH = 128`) in `src/lib/football-catalogue.ts` and enforced it in `src/app/api/catalogue/route.ts` BEFORE any cache/provider/catalogue call. Preserves international Unicode names (`NFC`), trims whitespace, treats empty values as omitted, rejects duplicate parameters and oversized inputs with HTTP `400` (`Cache-Control: no-store`) and `0` upstream dispatches. |

## 2. Verification & Regression Evidence

### Local Automated & Static Verification (Post-Final-Edit)
- `npm ci`: exit `0`
- `npm run lint`: exit `0`
- `npm run typecheck`: exit `0`
- `npm test`: **126/126 passed** (`122` preserved + `4` new suites in `src/lib/phase-p13-remediation.test.mjs`: `P1.3-A`, `P1.3-B`, `P1.3-P2`, `P1.3-P3`)
- `npm run test:profiles`: **All 5 approved profiles passed 126/126 (`0` failures)**:
  - `clean`: `126/126` passed
  - `mariadb-tcp-ci`: `126/126` passed
  - `cloudsql-mysql-unix`: `126/126` passed
  - `hostinger-staging`: `126/126` passed
  - `supabase-google-synthetic`: `126/126` passed
- `npm audit`, `npm audit --omit=dev`, `npm audit --audit-level=high`: **0 vulnerabilities** (all exit `0`)
- Standalone synthetic production build (`npm run build`): exit `0`, `.next/standalone/server.js` verified
- `npm run test:p1:runtime` (`scripts/verify-p1-runtime.mjs`): **22/22 live HTTP checks passed** (persistence-disabled standalone mode)
- `git diff --check`: exit `0`, `0` staged files, `0` credential scan hits across `61` intended files
- Four immutable SQL migration SHA-256 checksums: **4/4 byte-for-byte unchanged**

### Isolated Headless Chrome UTC Browser Verification (`npm run test:p1:browser`)
Executed via `scripts/verify-p1-browser-timezone.mjs` against `.next/standalone/server.js` + `scripts/mock-api-football.mjs` using a disposable temporary `--user-data-dir` (zero access to personal Chrome data) with browser timezone explicitly overridden to **UTC** (`Emulation.setTimezoneOverride("UTC")`):
- **8/8 timezone & navigation scenarios passed**:
  1. UTC browser + `football_tz=Africa/Johannesburg` cookie → direct `/matches/...-910012` renders `Wed, 9 Dec 2026`, `00:45`, `Your timezone: Africa/Johannesburg` with exact `1` provider dispatch.
  2. UTC browser + explicit `?tz=Africa/Johannesburg` (no cookie) → homepage (`2026-12-09`) shows fixture `910012` at `00:45`, click navigates to `/matches/...-910012?tz=Africa%2FJohannesburg` showing `Wed, 9 Dec 2026`, `00:45`, clean canonical without `?tz=`, `noindex`, and breadcrumb back link restores `/?tz=Africa%2FJohannesburg` with `data-active-timezone="Africa/Johannesburg"`.
  3. Explicit valid `?tz=Asia/Tokyo` overrides valid `football_tz=Europe/London` cookie → `Wed, 9 Dec 2026`, `07:45`, `Asia/Tokyo`.
  4. Invalid `?tz=Mars/Olympus` with valid `football_tz=Africa/Johannesburg` cookie → preserves `Africa/Johannesburg`, `Wed, 9 Dec 2026`, `00:45`, displays controlled `Unrecognized timezone` notice.
  5. Invalid cookie `Invalid/Zone` with no valid query → deterministic `UTC` fallback (`Tue, 8 Dec 2026`, `22:45`).
  6. Additional international zones: `America/New_York` (`Tue, 8 Dec 2026`, `17:45`) and `Pacific/Auckland` (`Wed, 9 Dec 2026`, `11:45`) with `0` extra provider dispatches.
  7. Period timestamps on fixture `910003` (`14:00Z`/`15:00Z`) in `Africa/Johannesburg` → Kick-off `16:00`, First period `16:00`, Second period `17:00`, Your timezone `Africa/Johannesburg`.
  8. Competition detail `/leagues/synthetic-continental-champions-cup-9001?tz=Africa/Johannesburg` → `data-active-timezone="Africa/Johannesburg"`, propagates `?tz=` to match-centre links, clean canonical without `?tz=`, `noindex`.
- **Responsive, drawer, keyboard, and error verification**:
  - `0px` horizontal overflow across `1440px`, `1280px`, `768px`, `390px`, `360px`, open mobile drawer, and `360px` match detail.
  - Keyboard `Tab` traversal verified across header, primary navigation, and sidebar links.
  - `0` browser console errors, `0` uncaught exceptions, `0` React hydration mismatches.

## 3. Database Persistence Cleanup Proof Boundary

- **Locally executed**: `P1.3-B` (`src/lib/phase-p13-remediation.test.mjs`) executes every safety guard, live identity check, 6-table snapshot digest, transactional FK-safe deletion order, injected-failure `finally` cleanup, and pre-existing mutation detection against a deterministic SQL connection double.
- **Prepared but pending remote CI execution**: Real MariaDB `11.8.9` and MySQL `8.4.7` container execution of `scripts/verify-catalogue-persistence.mjs --mode=verify` and `--mode=inject-failure` via `.github/workflows/mariadb-integration.yml` and `.github/workflows/mysql84-integration.yml` awaits focused independent review and authorized checkpoint push/CI run.

## 4. Reconciled Working-Tree Manifest (61 Intended + 2 Protected = 63 Total)

- **A. Parked G6-only documentation (7)**: `docs/cloud-infrastructure-cost-analysis.md`, `docs/google-cloud-hosted-acceptance-plan.md`, `docs/google-cloud-iam-permission-matrix.md`, `docs/google-cloud-resource-lifecycle-runbook.md`, `docs/phase-g5-final-acceptance.md`, `docs/phase-g6-execution-runbook.md`, `docs/phase-g6-provisioning-approval.md`.
- **B. Shared G6/P1/P1.3 documentation (2)**: `docs/agent-handover.md`, `docs/revised-implementation-roadmap.md`.
- **C. P1 application, dataset, tests & docs (34 unique)**: 8 new (`src/lib/football-catalogue.ts`, `src/lib/seo.ts`, `src/app/api/catalogue/route.ts`, `src/components/DateNavigator.tsx`, `src/components/ScoreboardSkeleton.tsx`, `scripts/lib/synthetic-football-dataset.mjs`, `src/lib/phase-p1-catalogue-and-fixtures.test.mjs`, `docs/phase-p1-football-catalogue-and-fixtures.md`) + 26 modified (`Dockerfile`, `scripts/mock-api-football.mjs`, `scripts/lib/synthetic-provider-server.mjs`, `src/lib/dates.ts`, `src/lib/football-cache.ts`, `src/lib/football-provider-contract.ts`, `src/lib/football-status.ts`, `src/lib/football-timezone.ts`, `src/lib/football.ts`, `src/app/api/fixtures/route.ts`, `src/app/globals.css`, `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/leagues/page.tsx`, `src/app/leagues/[league]/page.tsx`, `src/app/matches/[slug]/page.tsx`, `src/app/robots.ts`, `src/app/sitemap.ts`, `src/components/CompetitionFilter.tsx`, `src/components/FootballSidebar.tsx`, `src/components/LeagueCatalog.tsx`, `src/components/LocalDateTime.tsx`, `src/components/MatchList.tsx`, `src/components/SiteHeader.tsx`, `src/components/StatusFilter.tsx`, `docs/api-football-product-implementation-register.md`). *(Subsets of Category C were further refined in P1.1 and P1.3; counted once here to preserve exact reconciliation.)*
- **D. P1.1 hardening additions & modifications (11 unique)**: 4 new (`src/components/TimezoneSelector.tsx`, `src/lib/phase-p1-persistence-and-quota.test.mjs`, `scripts/verify-catalogue-persistence.mjs`, `scripts/verify-p1-runtime.mjs`) + 7 modified (`package.json`, `src/lib/football-config.ts`, `src/lib/football-quota.ts`, `src/lib/slug.ts`, `.github/workflows/mariadb-integration.yml`, `.github/workflows/mysql84-integration.yml`, `.github/workflows/container-integration.yml`). *(Of these, `TimezoneSelector.tsx`, `verify-catalogue-persistence.mjs`, `verify-p1-runtime.mjs`, `package.json`, `mariadb-integration.yml`, and `mysql84-integration.yml` also received targeted P1.3 updates.)*
- **E. New P1.3 remediation files (7 unique)**: 1 modified (`scripts/lib/unit-test-environment.mjs`) + 6 new (`scripts/lib/catalogue-persistence-cleanup.mjs`, `scripts/lib/test-profiles.mjs`, `scripts/run-profile-tests.mjs`, `scripts/verify-p1-browser-timezone.mjs`, `src/lib/phase-p13-remediation.test.mjs`, `docs/phase-p1.3-independent-review-remediation.md`).
- **F. Protected untracked documents (2 — untouched, never stage/commit)**: `docs/phase-m3-checkpoint-review.md`, `docs/phase-m6-hosted-staging-validation.md`.

### Recommended Future Staging Boundary (Not Executed)
When checkpoint staging is separately authorized, prefer either:
1. **Product-only commit (`54` files)**: Categories `B` + `C` + `D` + `E` (keeping Category `A` parked G6-only docs unstaged until G6 resumes, or committing Category `A` in its own dedicated docs commit), **strictly excluding** Category `F` (`docs/phase-m3-checkpoint-review.md`, `docs/phase-m6-hosted-staging-validation.md`).
2. **Combined reviewed checkpoint (`61` files)**: Categories `A` + `B` + `C` + `D` + `E`, **strictly excluding** Category `F`.

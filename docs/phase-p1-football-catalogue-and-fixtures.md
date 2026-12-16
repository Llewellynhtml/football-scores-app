# Phase P1 — Global Football Catalogue and Daily Fixtures

- Implementation date: 2026-12-08 (hardened P1.1, remediated P1.3 & P1.4.1 on 2026-12-09 following independent Codex P1.2 & P1.4 NO-GO reviews)
- Branch: `feat/phase1b-persistent-football-cache`
- Baseline accepted HEAD: `8e10fd6ed56edb17fa7de752296be26f58ed032c`
- Google Cloud provisioning status: **Temporarily parked (NO-GO pending owner sign-off)**

## 1. Existing Functionality Reused

- **Centralized server-side provider pipeline**: `src/lib/football-request.ts`, `src/lib/football-persistence.ts`, `src/lib/football-quota.ts`, `src/lib/football-synthetic-provider.ts`, `src/lib/google-cloud-auth.ts`, `src/lib/api-usage.ts`, `src/lib/usage-queue.ts`, and `src/lib/database/*` (MariaDB 11.8, MySQL 8.4, and Supabase compatibility preserved with zero new database migrations and all 4 immutable migration SQL files byte-for-byte unchanged).
- **Date, timezone & media foundations**: `src/lib/dates.ts`, `src/lib/football-timezone.ts`, `src/lib/data-validation.ts`, `src/lib/slug.ts`, `src/components/SafeLogo.tsx`, `src/components/LocalDateTime.tsx`, and existing CSS design tokens in `src/app/globals.css`.
- **Synthetic provider infrastructure**: `scripts/mock-api-football.mjs` and `scripts/lib/synthetic-provider-server.mjs` (both extended with the shared P1 global synthetic dataset while strictly preserving the existing CI `2026-11-25` single-fixture load-test contracts).

## 2. Newly Implemented Functionality

- **Global Football Reference Catalogue**: Full dynamic normalization and browsing for countries (including `"World"` international entries and countries without ISO codes/flags), domestic leagues, domestic cups, international competitions, all seasons with current-season indicators, non-fabricated provider coverage flags, competition rounds, available fixture dates, and supported IANA timezones.
- **Strongly Typed Domain & Normalization Layer** (`src/lib/football-catalogue.ts`): Clear separation between API-Football v3 wire contracts (`ApiFootball*Response`), internal domain models (`Country`, `Competition`, `CompetitionSeason`, `CompetitionCoverage`, `CompetitionRound`, `TeamSummary`, `MatchScore`, `CompetitionFixtureGroup`, `CountryNavigationGroup`), and future-ingestion boundary contracts (`DatasetIngestionPolicy`, `CatalogSnapshotEnvelope`).
- **Complete Match Status Lifecycle** (`src/lib/football-status.ts`): User-facing labels, short badges, categories (`live`, `upcoming`, `finished`, `disrupted`, `unknown`), and live-clock formatting (`0'`, `24'`, `90+4'`, `ET 108+1'`) for all 19 documented API-Football status codes (`NS`, `TBD`, `1H`, `HT`, `2H`, `ET`, `BT`, `P`, `LIVE`, `FT`, `AET`, `PEN`, `PST`, `SUSP`, `INT`, `ABD`, `CANC`, `AWD`, `WO`) plus safe neutral fallback for unknown future provider codes.
- **Strict Calendar Validation & International Timezone Engine** (`src/lib/dates.ts`, `src/lib/football-timezone.ts`, `src/components/LocalDateTime.tsx`): Rejects impossible calendar dates (`2026-02-30`, `2026-13-01`), performs deterministic IANA timezone conversion without hardcoded offsets (verified for `Africa/Johannesburg`, `UTC`, `Europe/London`, `America/New_York`, `Asia/Tokyo`, `Pacific/Auckland`), handles midnight crossings (`+1d`/`-1d` local shift indicator), DST transitions, and hydration-safe UTC-to-local rendering.
- **Daily Fixtures Homepage & Global Catalogue UI**:
  - Previous-day, Today, Next-day navigation and accessible date picker (`DateNavigator`).
  - Status tabs (`All`, `Live`, `Upcoming`, `Finished`) with live counts preserving active date/country/league filters.
  - Dynamic desktop Country & Competition sidebar + compact collapsible mobile drawer (`FootballSidebar`), populated entirely from returned provider data.
  - Expandable competition sections (`<details open>`), canonical `league.id` grouping, duplicate fixture elimination, score `0–0` vs `–` handling, HT/FT/ET/PEN pills, controlled stale-data and synthetic-development notices, empty-date/filtered-empty/invalid-date/provider-unavailable states, and `<Suspense>` loading skeletons (`ScoreboardSkeleton`, `CatalogSkeleton`).
  - Enhanced `/leagues` global catalogue (search, country, category, season, coverage filters, summary metrics) and `/leagues/[league]` competition detail (season selector, `/fixtures/rounds`, available fixture dates, explicit coverage matrix, zero-fixture empty state).
- **Initial Technical SEO Foundation** (`src/lib/seo.ts`, `src/app/layout.tsx`, `src/app/robots.ts`, `src/app/sitemap.ts`): Blocks search-engine indexing automatically in synthetic, free-plan, and localhost environments (`noindex, nofollow`, `Disallow: /`, empty sitemap), sets unique titles/descriptions/canonicals, marks filtered/date-parameterized/invalid views `noindex`, and returns `notFound()` for invalid competition/match identifiers.

## 3. API-Football v3 Endpoint Mapping & Cache Policies

All requests pass through `apiGet` -> `createFootballRequester` (persistent cache, distributed lease, atomic quota, deduplication, stale fallback, synthetic verification):

| Endpoint | Parameters Used | Response Validator | Cache Policy (Fresh / Stale) | Essential Quota Priority |
|---|---|---|---|---|
| `/countries` | `name`, `code`, `search` | `isObjectArray` | `604800s` (7d) / `2592000s` (30d) | Non-essential |
| `/leagues` | `id`, `country`, `code`, `type`, `current`, `season`, `search` | `isObjectArray` | `86400s` (24h) / `604800s` (7d) | Non-essential |
| `/leagues/seasons` | none | `isNumberArray` | `604800s` (7d) / `2592000s` (30d) | Non-essential |
| `/timezone` | none | `isStringArray` | `604800s` (7d) / `2592000s` (30d) | Non-essential |
| `/fixtures/rounds` | `league`, `season`, `current`, `dates` | `isRoundArray` | `21600s` (6h) / `86400s` (24h) | Non-essential |
| `/fixtures` | `date`, `timezone`, `id`, `ids`, `league`, `season`, `from`, `to`, `live`, `status` | `isObjectArray` | Live `20s`/`60s`; Today/Active (within 6h post-UTC-midnight buffer) `60s`/`120s` (current) or `900s`/`3600s` (free); Past (>6h after UTC midnight) `21600s`/`604800s` | Essential (`date` within `[-2, +2]` days, valid bounded `id`, `live`) |

## 4. Routes and Components Inventory

- **Page routes**:
  - `/` (`src/app/page.tsx`) — Daily fixtures homepage with date navigation, status/country/competition filters, expandable competition groups, dynamic sidebar, and `<Suspense>` loading skeleton.
  - `/leagues` (`src/app/leagues/page.tsx`) — Dynamic global countries, leagues, cups, seasons, and coverage directory.
  - `/leagues/[league]` (`src/app/leagues/[league]/page.tsx`) — Competition detail page with season switcher, rounds, available fixture dates, coverage grid, and schedule/results.
  - `/matches/[slug]` (`src/app/matches/[slug]/page.tsx`) — Match detail page aligned with `describeFixtureStatus`, `normalizeMatchScore`, breadcrumbs, and SEO metadata.
  - `/robots.txt` (`src/app/robots.ts`) and `/sitemap.xml` (`src/app/sitemap.ts`) — Dynamic environment-aware crawl guardrails.
- **API routes**:
  - `GET /api/fixtures` (`src/app/api/fixtures/route.ts`) — Supports optional `date`, `timezone`, `status`, `league`, `country`; strict `400` validation for invalid date/timezone; preserves exact CI `2026-11-25` response contract.
  - `GET /api/catalogue` (`src/app/api/catalogue/route.ts`) — Server-side normalized countries, competitions, seasons, and optional timezones through centralized cache.
- **Components**:
  - `DateNavigator.tsx` (new), `ScoreboardSkeleton.tsx` (new), `LocalDateTime.tsx`, `StatusFilter.tsx`, `CompetitionFilter.tsx`, `FootballSidebar.tsx`, `MatchList.tsx`, `LeagueCatalog.tsx`, `SiteHeader.tsx`, `SafeLogo.tsx` (reused).

## 5. Deterministic Synthetic Dataset (`scripts/lib/synthetic-football-dataset.mjs`)

- **16 countries** across Africa, Europe, South America, Asia, North America, Oceania, plus `"World"` (`code: null`, `flag: null`) and `"Kosovo"` (`code: null`, `flag: null`).
- **14 competitions** (`9001`–`9014`): domestic leagues, domestic cups, international competitions, multiple seasons (`2024`–`2026`), varied coverage tiers (full, standard, cup-no-standings, minimal fixtures-only), missing logos, and `Synthetic Empty Cup` (`9013`) with zero fixtures.
- **22 daily fixtures** per date (IDs `910001`–`910022` on `2026-12-08`, with deterministic non-colliding date offsets for adjacent UTC dates so multi-day timezone merging works without ID collisions), covering all 19 documented status codes plus unknown code `VARX`, `0–0` and `null` scores, HT/FT/ET/PEN breakdowns, missing logos/venues, and UTC midnight crossings (`00:30Z`, `01:45Z`, `22:45Z`, `23:30Z`).
- **Edge-case dates**: `2026-12-01` (empty slate), `2026-12-02` (provider error envelope), and `2026-11-25` (preserved 1-fixture CI contract: `id: 990001`, `CI Home`/`CI Away` in loopback mode and `Synthetic Home`/`Synthetic Away` in protected Google CI mode).
- `Dockerfile` updated to copy `scripts/lib/synthetic-football-dataset.mjs` into the `synthetic-provider` target image.

## 6. Test Coverage & Verification

- **Automated unit & integration tests**: `131/131` passing (`107` existing preserved + `10` Phase P1 suites + `5` Phase P1.1 suites + `4` Phase P1.3 suites + `1` in-process environment profile sentinel in `src/lib/environment-profile-sentinel.test.mjs` + `4` Phase P1.4.1 suites in `src/lib/phase-p141-remediation.test.mjs`).
- **Real five-profile in-process verification (`npm run test:profiles`)**: Earlier P1/P1.1/P1.3 five-profile claims were invalidated during Codex P1.4 review because nested `run-unit-tests.mjs` stripped profile vars before `tsx`. Fixed in P1.4.1: `scripts/run-profile-tests.mjs` now launches `tsx --test` directly with `buildProfileEnvironment()` and an in-process sentinel verifying every profile variable arrived intact; all `5/5` profiles (`clean`, `mariadb-tcp-ci`, `cloudsql-mysql-unix`, `hostinger-staging`, `supabase-google-synthetic`) passed `131/131`.
- **Static checks & audits**: `npm ci`, `npm run typecheck`, `npm run lint`, `9` script syntax checks, `npm audit`, `npm audit --omit=dev`, `npm audit --audit-level=high`, credential scan (`0` hits across `69` intended files), and `git diff --check` all exited `0` with `0` vulnerabilities.
- **Standalone synthetic-mode build & reproducible runtime verification (`scripts/verify-p1-runtime.mjs`)**: `npm run build` produced `.next/standalone/server.js`, and `npm run test:p1:runtime` passed **`22/22` live HTTP checks** (persistence-disabled standalone mode).
- **Repeated isolated UTC headless Chrome rendering/timezone verification (`npm run test:p1:browser` × 2)**: Passed twice consecutively with fresh disposable Chrome profiles and condition-based metadata synchronization (`8/8` UTC timezone scenarios, `5/5` viewports, drawer, keyboard traversal; `0px` overflow, `0` console/hydration errors; persistence-disabled, quota-disabled lane).
- **Quota-enabled synthetic browser acceptance & positive quota control (`npm run test:p1:quota-browser`)**: Passed with `FOOTBALL_QUOTA_GUARD_ENABLED=true` and mock `10 req/min` (exact `2` cold homepage dispatches, `0` dispatches across `2500ms` idle + viewport/drawer/scroll, exact `+1` dispatch on match click = `3` total, `0` HTTP `429`), plus separate positive quota control (`minuteLimit=4, minuteReserve=1`) rejecting non-essential at reserve (`3/4`) and over-limit essential (`5/4`) with HTTP `503` and upstream strictly capped at `4`.
- **Dedicated catalogue database isolation & fail-closed quiescence (`scripts/verify-catalogue-persistence.mjs`, `scripts/lib/catalogue-persistence-cleanup.mjs`)**: Wired into `.github/workflows/mariadb-integration.yml` and `.github/workflows/mysql84-integration.yml` against dedicated `football_scores_test_catalogue_ci` (preserving `football_scores_test_ci` untouched), explicit pre-dispatch canonical SHA-256 owned cache keys, pre-dispatch collision rejection, fail-closed `waitForIsolatedAttemptsSettled()`, and transactional FK-safe cleanup. Locally verified via SQL connection double (`P1.4.1-A1`, `P1.4.1-A2`, `P1.4.1-B`); real MariaDB `11.8.9` and MySQL `8.4.7` container execution remains pending authorized GitHub Actions CI run. See `docs/phase-p1.4.1-remediation.md`.

## 7. Phase P1.1 Corrections Applied

1. **Homepage IANA timezone integration**: Server resolves `?tz=` > `football_tz` cookie > deterministic `UTC` fallback via `resolveViewerTimeZone()`, defines Today in the viewer's selected timezone via `resolveTodayInTimeZone()`, fetches shared cached UTC datasets via `getFixturesForLocalDay()` (max 2 UTC dates merged & deduplicated by canonical `fixture.id`), passes `explicitTimeZone` into `LocalDateTime` / `LocalTimezoneLabel` for zero hydration mismatch, and persists preference via `TimezoneSelector` (`SameSite=Lax`, conditional `; Secure` on HTTPS via `buildTimezoneCookieString`, blocked-cookie guard before `router.refresh()`).
2. **Genuine HTTP `404` on invalid league & match URLs**: Removed the nested `loading.tsx` files that had opted `/leagues/[league]` into pre-response streaming, kept explicit `<Suspense>` skeletons (`ScoreboardSkeleton`, `CatalogSkeleton`) scoped inside `/` and `/leagues`, wrapped `getCompetitionByIdOrRoute` and `getFixtureById` with React `cache()`, bounded `fixtureIdFromSlug()` to positive 32-bit integers (`1..2_147_483_647`), and verified genuine HTTP `404` for both invalid league slugs and invalid/nonexistent match IDs while preserving controlled error pages on upstream outages.
3. **Catalogue persistence, quota, TTL & historical-season hardening**:
   - Bounded operational fixture date window (`fixtureDateWindowBounds`, default `-365`..`+180` days) enforced on `/` and `/api/fixtures`, and restricted `isEssentialRequest("/fixtures", { date })` to near-today (`-2..+2` days) so arbitrary far-past/future dates cannot exhaust reserved quota.
   - Added 6-hour post-UTC-midnight buffer in `cachePolicy()` so live fixtures crossing UTC midnight are never prematurely cached for 6 hours.
   - Added `buildSeasonFixtureQueryParams()` so historical non-current seasons query `[seasonStart, seasonEnd]` instead of today's rolling `-14..+30` window, and honored `season` filtering in `scripts/lib/synthetic-football-dataset.mjs`.
   - Hardened `mapFixture()` for nullable `TBD` kickoff dates and numeric string goal coercion (`toNullableGoalNumber`).
   - Updated `src/app/api/catalogue/route.ts` to always read canonical parameterless cached datasets (`getCompetitionCatalog()`) and filter in-memory; aligned SQL-contract `stale_until` with `football-persistence.ts` and added cleanup + TTL verification to `scripts/verify-catalogue-persistence.mjs`; added PR trigger paths in `.github/workflows/mariadb-integration.yml` and synthetic-dataset presence check in `.github/workflows/container-integration.yml`.
4. **Runtime SEO evaluation**: Switched `src/app/layout.tsx` to dynamic `generateMetadata()` and updated `isIndexableEnvironment(env)` to evaluate `env.API_FOOTBALL_DATA_MODE` and `env.SITE_URL` at runtime rather than frozen build-time module constants.
5. **Reproducible runtime verification promoted into repo**: Promoted scratch script to `scripts/verify-p1-runtime.mjs` (`npm run test:p1:runtime`) with `21/21` live assertions.
6. **Responsive & visual polish**: Centered mobile `.scoreboardShell` under `720px`, restored `Leagues & cups` navigation link on mobile, fixed desktop sidebar overflow clipping so match counts stay fully visible, populated `/leagues` `Country / Scope` dropdown from `/countries` (`16` countries), and refined `14px` fallback badge typography.

## 8. Current Limitations & Remaining Tasks

- **Live MariaDB 11.8 / MySQL 8.4 execution of `scripts/verify-catalogue-persistence.mjs`**: Prepared and validated against the SQL-contract test suite and workflow syntax checks; actual database container execution awaits the next authorized GitHub Actions CI run.
- **Out of scope (preserved for P2–P7 / G6–G8)**: Match centre events/lineups/stats expansion (P2), standings/rankings (P3), teams/players (P4), transfers/injuries (P5), predictions (P6), odds (P7), Cloud Scheduler ingestion & Firebase RTDB projections (G7–G8), and Google Cloud provisioning (G6, parked).

## 9. Exact Changed-File Manifest (`60` Product-Only Checkpoint + `11` Unstaged = `71` Total)

See `docs/phase-p1.4.1-remediation.md` Section 4 for the complete path-by-path product-only checkpoint manifest (`60` unique files: Categories `C` + `D` + `E` + `G`) and explicitly excluded files (`7` parked G6-only docs + `2` shared G6/P1 docs + `2` protected untracked docs = `11` unstaged).

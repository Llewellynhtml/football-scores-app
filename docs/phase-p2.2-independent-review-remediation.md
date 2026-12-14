# Phase P2.2 — Independent Review Remediation & Live Match Centre Hardening

- **Date**: 2026-12-10
- **Repository**: `Llewellynhtml/football-scores-app`
- **Branch**: `feat/phase1b-persistent-football-cache`
- **Accepted P1 Baseline HEAD**: `6c931865e83fa856402fd47999c487561fb5eb57`
- **PR #2**: Open, draft, unmerged
- **Status**: All seven verified Codex P2.1 findings (`P1-A`, `P1-B`, `P1-C`, `P1-D`, `P2-A`, `P2-B`, `P2-C`), the Phase P2.3.1/P2.3.3 strict timezone-aware kickoff validation closures for `P1-C`, the Phase P2.3.5 incomplete-kickoff rendering and non-UTC browser hydration closure, and all mandatory executable verification suites (`test:p2:browser`, `test:p2:polling`, and `test:p2:quota-browser`) are implemented and verified locally. Ready for narrow independent confirmation. No staging, commits, pushes, cloud provisioning, or real API-Football calls performed.

---

## 1. Finding-by-Finding Remediation Matrix

| Finding | Severity | Blocker | Root Cause | Implemented Correction | Verification Evidence |
| --- | --- | --- | --- | --- | --- |
| **P1-A** | Major | Yes | `/api/matches/[id]` generated `fetchedAt: new Date().toISOString()` on every request and `page.tsx` substituted `new Date()` when freshness was missing, making cached data appear freshly fetched. | Introduced explicit `MatchDataFreshness` contract (`providerSourceUpdatedAt`, `dataFetchedAt`, `apiRespondedAt`, `state`, `source`, `staleUntil`) in `src/lib/football-match-centre.ts`. Removed `new Date()` substitution in `page.tsx`, `route.ts`, and `football-request.ts` (`persistence=false` parses HTTP `Date` header or returns `null`). Separated `Data fetched`, `Cached data`/`Data may be outdated`, and browser `Last checked` UI labels; tracked independent H2H/section freshness; added `pollCycleToken` so unchanged cache timestamps never stall polling. | `P2.2-P1A`, `test:p2:runtime`, `test:p2:polling` (Clock #2/#18 + Live Chrome B1), `verify-catalogue-persistence.mjs` (`matchDetailCacheReuse.preservedDataFetchedAt`, `h2hCacheReuse.preservedDataFetchedAt`) |
| **P1-B** | Major | Yes | `MatchCentreDetails.tsx` lacked fixture-generation IDs, per-slot request sequence numbers, and `AbortController` management for manual/section/H2H fetches, risking cross-fixture contamination on delayed responses. | Extracted deterministic `MatchCentreLifecycleController` (`src/lib/match-centre-lifecycle.ts`) integrated directly into `MatchCentreDetails.tsx`. Tracks monotonic `generation`, per-slot `seq`, `AbortController` map across all slots (`overview`, `events`, `statistics`, `lineups`, `players`, `h2h`), aborts all active controllers and clears timers on `resetForFixture()` and `dispose()`, discards late-resolving responses even if a mock ignores `AbortSignal`, prevents aborted requests from incrementing `consecutiveFailures`, and guards `finally` cleanup by `(generation, seq)`. | `P2.2-P1B`, `test:p2:polling` (Clock #8/#13/#17 + Live Chrome B2 delayed `910003 -> 910008` race) |
| **P1-C** | Major | Yes | `isEssentialRequest("/fixtures", { id })` granted essential priority to any positive numeric ID, allowing arbitrary/unknown fixture IDs to drain the essential quota reserve. | Separated ID validation from essential priority in `src/lib/football-quota.ts`: `/fixtures?id=` is essential ONLY when `fixtureProvenance === "known_active"`. Added `classifyFixtureProvenanceFromRecord()` and trusted server-side provenance tracking + bounded negative cache (`500` entries, `5m` TTL, populated ONLY on genuine `200 response: []`) + bounded unknown-discovery throttling (`15/min` default) + read-only persistent-cache provenance probes in `src/lib/football.ts`, shared across Turbopack route chunks via `globalThis`. Fixed `football-request.ts` to throw `FootballQuotaUnavailableError` on quota denial and added bounded `persistence=false` local cache so warm Next.js cache hits do not falsely consume local minute quota. | `P2.2-P1C`, `test:p2:runtime`, `test:p2:quota-browser` (Scenarios A, G, I, J, K, L), `test:p1:quota-browser` |
| **P1-D** | Major | Yes | `validateCataloguePersistenceReportJson()` only checked `ownedKeysVerified >= 8`, allowing 8-key or 9-key reports without P2 match-detail or H2H cache-reuse proofs to pass. | Defined single shared `CATALOGUE_VERIFICATION_CONTRACTS` in `scripts/lib/catalogue-persistence-cleanup.mjs` enforced by `verify-catalogue-persistence.mjs` and `validateCataloguePersistenceReportJson()`. `verify` mode requires exact `10` unique owned labels/SHA-256 keys, exact `10` provider endpoints at count `1`, `matchDetailCacheReuse` & `h2hCacheReuse` (`preservedDataFetchedAt: true`, `warmSource: "persistent-cache"`), exact cleanup deletion count `10`, quiescence, and unchanged primary DB. `inject-failure` preserves exact `4`-key contract. | `P2.2-P1D` (positive + 13 negative malformed/partial cases), `P1.6.1-B`, `P2-10` |
| **P2-A** | Moderate | No | Empty bundled arrays (`[]`) were indistinguishable from omitted/malformed fields, causing redundant granular calls on valid empty arrays and coercing malformed payloads into empty arrays. | Added `BundledFieldState` (`"present_populated" | "present_empty" | "absent" | "malformed"`) and `classifyBundledFixtureData()` in `src/lib/football.ts`. Updated `/api/matches/[id]` and `MatchCentreDetails.tsx` so `present_populated` and `present_empty` issue `0` granular endpoint calls; only `absent` or `malformed` (when not explicitly `not_covered`) trigger bounded granular fallback. Added deterministic fixture `919004` (`statistics` omitted). | `P2.2-P2A`, `test:p2:runtime` (`910002` `bundled-empty` 0 calls, `919004` `absent` -> 1 `/fixtures/statistics` call), `test:p2:quota-browser` (Scenarios D, E, F) |
| **P2-B** | Moderate | No | `getCompetitionCoverageForLeague()` fell back to `current` or `seasons[0]` when the fixture's exact season was missing from `/leagues`, misreporting coverage. | Added `resolveExactSeasonCoverage()` in `src/lib/football-match-centre.ts` matching ONLY `s.year === seasonYear` with complete boolean fixture coverage checks, returning explicit `{ status: "unknown", coverage: null, reason }` on missing season/competition/catalogue/incomplete coverage. Added deterministic fixture `919005` (League `9003`, season `2022`). | `P2.2-P2B`, `test:p2:runtime` (`919005` returns `coverageStatus: "unknown"`, `reason: "season_missing"`) |
| **P2-C** | Moderate | No | `normalizeFixtureEvents()` destructively collapsed identical same-minute event objects and classified `elapsed > 120` alone as penalty shootout. | Changed `normalizeFixtureEvents()` to preserve all event occurrences non-destructively using `${fingerprint}#${occurrenceIndex}`, upgraded `reconcileFixtureEvents()` to multiset count diffs, required explicit shootout markers or `PEN`/`P` + Penalty context at `>= 120'` for shootout classification (routing anomalous `elapsed > 120` non-shootout events to `UNKNOWN`), and updated period headings to honest derived labels (`First Half (0–45')`, etc.). | `P2.2-P2C`, `P2-01` |

---

## 2. Updated Pre-Existing Test Assertions (Transparent Disclosure)

Three pre-P2.2 test assertions were legitimately updated because they asserted the pre-remediation defects flagged by Codex:
1. `src/lib/phase-p141-remediation.test.mjs` (`P1.6.1-B`): Updated mock valid report fixture from the old `ownedKeysVerified: 8` shape to the exact 10-key `verify` / 4-key `inject-failure` contract required by Finding P1-D.
2. `src/lib/phase-p2-match-centre.test.mjs` (`P2-01`): Updated duplicate-event assertion from destructive collapse (`12`) to non-destructive preservation (`13`) with unique occurrence keys required by Finding P2-C.
3. `src/lib/phase-p2-match-centre.test.mjs` (`P2-07`): Updated `isEssentialRequest("/fixtures", { id: 910001 })` assertion to verify `false` without provenance and `true` only with `{ fixtureProvenance: "known_active" }` required by Finding P1-C.

---

## 3. Verification Summary (All Executed After Final Source Edit)

| Check | Result | Scope |
| --- | --- | --- |
| `npm run lint` | **PASS** (`0` errors, `0` warnings) | Local |
| `npm run typecheck` | **PASS** (`0` errors) | Local |
| `npm test` | **PASS** (`156/156`, `0` failures; includes `P2.3.1-P1C`, `P2.3.3-P1C`, `P2.3.3-TZ`, `P2.3.5-DISPLAY`, `P2.3.5-DISPLAY-TZ`) | Local |
| `npm run test:profiles` | **PASS** (`5/5` genuine profiles × `156/156` = `780/780`) | Local |
| `npm audit` / `--omit=dev` / `--audit-level=high` | **PASS** (`0` vulnerabilities across all 3) | Local |
| Standalone synthetic production build (`npm run build`) | **PASS** | Local |
| `npm run test:p1:runtime` | **PASS** (`22/22` checks) | Local (`FOOTBALL_PERSISTENCE_ENABLED=false`) |
| `npm run test:p2:runtime` | **PASS** (`10/10` checks including P2.2 runtime contracts) | Local (`FOOTBALL_PERSISTENCE_ENABLED=false`) |
| `npm run test:p1:browser` | **PASS** (`8/8` timezone checks, `5/5` viewports `0px` overflow, `0` console/hydration errors) | Local isolated Chrome |
| `npm run test:p1:quota-browser` | **PASS** (`3` dispatches normal nav, `4` cap positive control, `0` HTTP 429) | Local isolated Chrome (`QUOTA_GUARD=true`) |
| `npm run test:p2:browser` | **PASS** (`5/5` checks, `25/25` viewport×tab `0px` overflow, non-UTC `America/New_York` & `Pacific/Auckland` browser hydration against `TZ=UTC` server passed with `0` console/hydration errors, `0` fabricated times, live interactive hydration verified) | Local isolated Chrome |
| `npm run test:p2:polling` | **PASS** (`21/21`: `18/18` controlled-clock real controller + `3/3` live Chrome freshness/race/recovery) | Local controller + isolated Chrome |
| `npm run test:p2:quota-browser` | **PASS** (Scenarios A–L + P2.3.3 missing `910014`, date-only `910015`, & tz-less `910019` reserve rejection + `910003`/`910012` positive controls + `10/10` hard-limit control; `0` HTTP 429; `0` console errors) | Local isolated Chrome (`QUOTA_GUARD=true`) |
| 4 Immutable SQL Migration SHA-256 Checksums | **PASS** (all 4 exact matches) | Local |
| `src/lib/football-synthetic-provider.ts` | **UNCHANGED** (`0` diff vs `6c931865`) | Local |
| Credential scan & `git diff --check` | **PASS** (`0` hits, `0` whitespace errors, `STAGED=0`) | Local |
| Remote MariaDB 11.8 / MySQL 8.4 / Linux Container CI | **Not yet executed** | Awaits focused P2.3 review & owner push authorization |

---

## 4. Exact Reconciled P2 + P2.2–P2.3.5 Product-Only Checkpoint Manifest (`32` Files; `11` Excluded Preserved; `0` Staged)

### Modified Tracked Product Files (`20`)
1. `docs/api-football-product-implementation-register.md`
2. `package.json`
3. `scripts/lib/catalogue-persistence-cleanup.mjs`
4. `scripts/lib/synthetic-football-dataset.mjs`
5. `scripts/lib/synthetic-provider-server.mjs`
6. `scripts/mock-api-football.mjs`
7. `scripts/verify-catalogue-persistence.mjs`
8. `src/app/globals.css`
9. `src/app/matches/[slug]/page.tsx`
10. `src/components/LocalDateTime.tsx` *(added in P2.3.5)*
11. `src/components/MatchCentreDetails.tsx`
12. `src/components/MatchList.tsx` *(added in P2.3.5)*
13. `src/lib/dates.ts` *(added in P2.3.5)*
14. `src/lib/football-cache.ts`
15. `src/lib/football-quota.ts`
16. `src/lib/football-request.ts`
17. `src/lib/football-timezone.ts` *(added in P2.3.5)*
18. `src/lib/football.ts`
19. `src/lib/phase-p13-remediation.test.mjs`
20. `src/lib/phase-p141-remediation.test.mjs`

### New Untracked Product Files (`12`)
1. `docs/phase-p1-final-acceptance.md`
2. `docs/phase-p2-live-match-centre.md`
3. `docs/phase-p2.2-independent-review-remediation.md`
4. `scripts/verify-p2-browser.mjs`
5. `scripts/verify-p2-polling.mjs`
6. `scripts/verify-p2-quota-browser.mjs`
7. `scripts/verify-p2-runtime.mjs`
8. `src/app/api/matches/[id]/route.ts`
9. `src/lib/football-match-centre.ts`
10. `src/lib/match-centre-lifecycle.ts`
11. `src/lib/phase-p2-match-centre.test.mjs`
12. `src/lib/phase-p22-remediation.test.mjs`

### Preserved Excluded Local Documents (`11` — Untouched & Unstaged)
- **Modified (`6`)**: `docs/agent-handover.md`, `docs/cloud-infrastructure-cost-analysis.md`, `docs/google-cloud-hosted-acceptance-plan.md`, `docs/google-cloud-iam-permission-matrix.md`, `docs/google-cloud-resource-lifecycle-runbook.md`, `docs/revised-implementation-roadmap.md`
- **Untracked G5/G6 (`3`)**: `docs/phase-g5-final-acceptance.md`, `docs/phase-g6-execution-runbook.md`, `docs/phase-g6-provisioning-approval.md`
- **Protected Untracked M3/M6 (`2`)**: `docs/phase-m3-checkpoint-review.md`, `docs/phase-m6-hosted-staging-validation.md`

---

## 5. Phase P2.3.1 Addendum — Invalid-Kickoff Fail-Closed Correction (Final `P1-C` Closure)

- **Verified Defect (`src/lib/football-quota.ts`)**: `classifyFixtureProvenanceFromRecord()` previously returned `"known_active"` when `status` was `"NS"` or `"TBD"` and `!Number.isFinite(kickoffMs)`, allowing fixtures without trustworthy kickoff evidence to consume essential quota reserve.
- **Exact Correction**:
  - Replaced `if (!Number.isFinite(kickoffMs)) return "known_active";` with `if (!Number.isFinite(kickoffMs)) return "known_historical";` (reusing the existing non-essential eligibility classification).
  - Added strict `parseKickoffMs()` enforcing `typeof === "string"`, strict ISO-8601 format, and calendar-valid `isISODate()` checks so `null`, `undefined`, `""`, whitespace, impossible dates (`2026-02-30`), bare numeric strings (`"1"`), and JS non-string coercions (`0`, `{}`) all fail closed to `Number.NaN` -> `"known_historical"`.
  - Aligned `src/lib/football.ts` local provenance lookup to use `isTrustedProvenanceObservation()` (rejecting missing/NaN, future, and expired `> 6h` local observations) while preserving operational `FOOTBALL_FIXED_DATE_UTC` windows in synthetic testing and real `Date.now()` in production.
- **Focused Regression Evidence**:
  - **Unit (`P2.3.1-P1C` in `src/lib/phase-p22-remediation.test.mjs`)**: Verified all 10 required scenarios across both `classifyFixtureProvenanceFromRecord()` and `isEssentialRequest()` + `quotaAllowsRequest()` reserve boundaries (`152/152` tests passing across all `5` profiles = `760/760`).
  - **Reserve-Boundary Runtime/Browser (`scripts/verify-p2-quota-browser.mjs`)**: Established trusted server-side provenance for `TBD` fixture `910014` with missing kickoff (`date: null`, cold uncached), exhausted the non-essential allowance (`4/10`, reserve `6`), requested `/api/matches/910014?section=overview` -> **HTTP 503 `quota_unavailable`** with **0 additional upstream dispatches** (`providerCountersBefore === providerCountersAfter`, `0` reserve consumed). Valid active `910003` (`2H`) and valid imminent `910012` (`NS`) succeeded cold via essential reserve (`HTTP 200`, `1` dispatch each), non-essential H2H was blocked (`HTTP 503`), and hard-limit rejection held at `10/10` (`910013` -> `HTTP 503`, `0` extra dispatches).
- **Files Touched in P2.3.1 (`6` files — all inside the existing `28`-file product manifest)**:
  1. `src/lib/football-quota.ts`
  2. `src/lib/football.ts`
  3. `src/lib/phase-p22-remediation.test.mjs`
  4. `scripts/mock-api-football.mjs`
  5. `scripts/verify-p2-quota-browser.mjs`
  6. `docs/phase-p2.2-independent-review-remediation.md`

---

## 6. Phase P2.3.3 Addendum — Strict Timezone-Aware Kickoff Validation (Final `P1-C` Closure)

- **Confirmed Defect (`src/lib/football-quota.ts`)**: The prior `ISO_KICKOFF_PATTERN` accepted date-only (`2026-12-08`) and timezone-less (`2026-12-08T13:00:00`) timestamps, producing host-`TZ`-dependent essential eligibility decisions under `America/New_York` vs. `Pacific/Auckland`.
- **Strict Timestamp Contract**:
  - Updated `ISO_KICKOFF_PATTERN` to `/^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/` (case-sensitive: requires literal `T`, valid `00`–`23` hours, `00`–`59` minutes/seconds, optional fractional seconds, and mandatory uppercase `Z` or explicit `±HH:MM` offset with colon and valid numeric components).
  - Preserved explicit calendar validation via `isISODate(match[1])` (rejecting impossible dates like `2026-02-30` and non-leap `2025-02-29` while accepting leap `2028-02-29`) and finite `Date.parse(trimmed)` validation in exported `parseKickoffMs()`.
  - Confirmed `mapFixture()` in `src/lib/football.ts` passes `item.fixture.date` verbatim without appending a timezone or normalizing incomplete timestamps into full timestamps.
- **Focused Regression Evidence**:
  - **Negative & Equivalent-Instant Matrix (`P2.3.3-P1C`)**: Tested 31 invalid/incomplete input shapes (covering all 19 required negative classes across `NS` & `TBD`, verifying `parseKickoffMs`, `classifyFixtureProvenanceFromRecord`, `isEssentialRequest`, and `quotaAllowsRequest` at daily & minute reserves) plus equivalent instants (`2026-12-08T13:00:00Z`, `2026-12-08T15:00:00+02:00`, `2026-12-08T08:00:00-05:00`), fractional seconds, and leap-year handling.
  - **Cross-Timezone Subprocess Regression (`P2.3.3-TZ`)**: Executed the actual production `src/lib/football-quota.ts` classifier in 4 isolated subprocesses (`TZ=UTC`, `Africa/Johannesburg`, `America/New_York`, `Pacific/Auckland`) against an identical fixed reference time — all 4 produced byte-for-byte identical outputs (`154/154` tests × `5` profiles = `770/770`).
  - **Actual Reserve-Boundary Acceptance (`npm run test:p2:quota-browser`)**: Rejected all 3 cold trusted incomplete-kickoff fixtures at the reserve boundary — missing (`910014`, `TBD`), date-only (`910015`, `NS`), and timezone-less (`910019`, `NS`) — with `HTTP 503 quota_unavailable` and **0** additional upstream dispatches (`providerCountersBefore === providerCountersAfter`), while valid active `910003` and valid imminent `910012` succeeded cold via essential reserve, non-essential H2H was blocked, hard-limit rejection held at `10/10` (`910013`), and ordinary navigation stayed at `8` requests with `0` HTTP 429s.
- **Files Touched in P2.3.3 (`4` files — all inside the existing `28`-file product manifest)**:
  1. `src/lib/football-quota.ts`
  2. `src/lib/phase-p22-remediation.test.mjs`
  3. `scripts/verify-p2-quota-browser.mjs`
  4. `docs/phase-p2.2-independent-review-remediation.md`

---

## 7. Phase P2.3.5 Addendum — Incomplete Kickoff Rendering and Non-UTC Hydration Correction

- **Confirmed Defect (`src/lib/football-timezone.ts`, `src/components/LocalDateTime.tsx`, `src/components/MatchList.tsx`, `src/components/MatchCentreDetails.tsx`)**: While `src/lib/football-quota.ts` rejected date-only (`2026-12-08`) and timezone-less (`2026-12-08T14:00:00`) kickoff strings, `parseKickoffInstant()` in `src/lib/football-timezone.ts` still called `new Date(trimmed)`, producing fabricated kickoff times and host-`TZ`-dependent SSR/client hydration mismatches (`UTC` -> `16:00`, `America/New_York` -> `21:00`, `Pacific/Auckland` -> `03:00` in `Africa/Johannesburg`).
- **Single Authoritative Strict Timestamp Contract**:
  - Moved the accepted strict ISO-8601 timestamp regex and validator into pure, browser-safe `src/lib/dates.ts` as `STRICT_ISO_TIMESTAMP_PATTERN` and `parseStrictIsoTimestampMs(value: unknown): number` (reusing `isISODate()` for calendar validation, rejecting date-only, timezone-less, missing seconds, invalid calendar/leap dates, invalid time/offset components, and non-string values).
  - Updated `src/lib/football-quota.ts` to import and re-export `parseStrictIsoTimestampMs` as `parseKickoffMs` (zero duplicated rules; preserves P1-C contract verbatim).
  - Updated `src/lib/football-timezone.ts` so `parseKickoffInstant()` delegates string parsing exclusively to `parseStrictIsoTimestampMs()` (preserving `Date` and finite numeric Unix epoch seconds/ms for `fixture.periods.*` and rugby fixtures) and added pure helper `formatLocalDateTimeDisplay()` returning `{ text, dateTimeAttr, isConfirmedInstant }`.
  - Preserved legitimate `YYYY-MM-DD` calendar-date handling strictly in `mode === "date"` (`formatLocalDateTimeDisplay`, `formatCalendarDate`, `utcDatesForLocalDay`, `resolveDailyDateNavigation`) while failing closed to honest fallback labels with `dateTimeAttr: undefined` for incomplete/invalid inputs in `mode="time"` and `mode="datetime"`.
- **Rendering & Hydration Corrections**:
  - `src/components/LocalDateTime.tsx`: Delegates formatting to `formatLocalDateTimeDisplay()`, supports `fallback`, emits `<time dateTime={display.dateTimeAttr}>` without misleading `dateTime` attributes on unconfirmed values, and suppresses `dayShiftRelativeToDate` when `!display.isConfirmedInstant` (no `suppressHydrationWarning` used).
  - `src/components/MatchList.tsx`: For `NS` fixtures with `parseKickoffInstant(match.date) === null`, displays primary `"TBD"` and subtitle `"Time not confirmed"` with no `<LocalDateTime>` element.
  - `src/components/MatchCentreDetails.tsx`: Passes `fallback="TBD"` for `Date` and `fallback="Time not confirmed"` for `Kick-off` (keeping `explicitTimeZone={activeTimeZone}`).
  - `src/lib/football.ts`: Preserves incomplete-kickoff fixtures returned in the provider's exact `localDate` bucket inside `getFixturesForLocalDay()` so missing, date-only, and timezone-less fixtures appear honestly on the homepage without fabricating a kickoff instant.
- **Focused Regression Evidence**:
  - **Unit & Cross-TZ Subprocesses (`P2.3.5-DISPLAY` & `P2.3.5-DISPLAY-TZ`)**: Verified all 15 incomplete input shapes, calendar-date compatibility, valid UTC/offset/fractional/leap instants, single-source import from `@/lib/dates`, and byte-for-byte identical outputs from `formatLocalDateTimeDisplay`/`formatKickoffInTimeZone`/`parseKickoffInstant` across 4 isolated `tsx` subprocesses (`UTC`, `Africa/Johannesburg`, `America/New_York`, `Pacific/Auckland`). `156/156` tests × `5` profiles = `780/780`.
  - **Actual Non-UTC Browser Hydration Regression (`npm run test:p2:browser`, Phase 5)**: Standalone server pinned to `TZ=UTC` (port `3228`) tested against isolated Chrome explicitly overridden to `America/New_York` AND `Pacific/Auckland` (verified via `Intl.DateTimeFormat().resolvedOptions().timeZone`), selected display timezone `Africa/Johannesburg`, covering `910014` (missing kickoff), `910015` (`NS`, date-only `2026-12-08`), `910019` (`NS`, timezone-less `2026-12-08T14:00:00`), and valid explicit-timezone positive controls (`950012` homepage `00:45`, `910012` detail `Wed, 9 Dec 2026` / `00:45`). Raw SSR HTML matched hydrated DOM, live interactive client hydration verified via Statistics tab click (`aria-selected="true"`), `0` console errors, `0` page exceptions, `0` hydration mismatches, `0` fabricated kickoff times, and `0` unintended provider dispatches.
- **Files Touched in P2.3.5 (`10` files; `4` newly added to product manifest -> `32` product files total)**:
  1. `src/lib/dates.ts` *(new in manifest)*
  2. `src/lib/football-quota.ts`
  3. `src/lib/football-timezone.ts` *(new in manifest)*
  4. `src/lib/football.ts`
  5. `src/components/LocalDateTime.tsx` *(new in manifest)*
  6. `src/components/MatchList.tsx` *(new in manifest)*
  7. `src/components/MatchCentreDetails.tsx`
  8. `src/lib/phase-p22-remediation.test.mjs`
  9. `scripts/verify-p2-browser.mjs`
  10. `docs/phase-p2.2-independent-review-remediation.md`

---

## 8. Phase P2.5.1 Addendum — Synthetic Fixture Identity Resolution & CI Compatibility Correction

- **P2.5 CI Failure Evidence (Commit `960bde0da276270988197010f8d3dddcceb66922`)**:
  - **Passed**: Linux container integration (`48606504549`, job `149366798203`, `14/14` steps); all `4` workflows passed `156/156` unit tests; all `5` workload lanes (`200` cold / `40` warm) and restart/outage/recovery checks passed.
  - **Failed Identically**: MariaDB push (`48606504149`, job `149366797789`, step 16), MySQL 8.4 push (`48606504463`, job `149366797671`, step 12), MySQL 8.4 PR (`48606514273`, job `149366830123`, step 12) with `AssertionError: 404 !== 200` at `scripts/verify-catalogue-persistence.mjs:208` on `GET /api/matches/910001?section=overview`.
  - **Preserved CI Evidence**: `C:\Users\User015\football-scores-ci-evidence\p2.5-960bde0da276270988197010f8d3dddcceb66922` (untouched).
- **Confirmed Root Cause**:
  - Both database workflows set `FOOTBALL_FIXED_DATE_UTC=2026-11-25`. When `/fixtures?id=910001` was requested without a `date` parameter, `querySyntheticFixtures()` and `resolveSyntheticFixtureDetailById()` in `scripts/lib/synthetic-football-dataset.mjs` derived `referenceDate = dateParam ?? env.FOOTBALL_FIXED_DATE_UTC ?? "2026-12-08"` (`"2026-11-25"`).
  - `dateIdOffset("2026-11-25")` returned `+38800`, shifting daily fixture IDs to `948801..948822`, so canonical fixture `910001` was not found (`response: []` -> `HTTP 404`).
- **Implemented Deterministic Identity Contract (`scripts/lib/synthetic-football-dataset.mjs`)**:
  - Exported `SYNTHETIC_CANONICAL_DATE = "2026-12-08"` and added bounded, collision-free `findSyntheticDailyFixtureById(targetId, referenceDate)` + shared `resolveSyntheticFixtureById()`.
  - Canonical daily IDs (`910001..910022`, offset `0`) are strictly disjoint from date-shifted IDs (`offset >= 100` -> `>= 910101` for every other ISO date), so lookup resolves canonical fixtures identically regardless of `FOOTBALL_FIXED_DATE_UTC` while still resolving date-shifted IDs (e.g., `948801` under `2026-11-25`) and returning empty for all unknown IDs.
  - Shared by `querySyntheticFixtures` (`id=` and `ids=`) and `resolveSyntheticFixtureDetailById` (`/fixtures/events`, `/fixtures/statistics`, `/fixtures/lineups`, `/fixtures/players`) across BOTH `scripts/mock-api-football.mjs` and `scripts/lib/synthetic-provider-server.mjs`.
  - Strict 10-key `verify` and 4-key `inject-failure` contracts in `scripts/lib/catalogue-persistence-cleanup.mjs` and `scripts/verify-catalogue-persistence.mjs` remain completely unchanged.
- **Verification Evidence (Local)**:
  - `npm run lint` (`0` errors/warnings), `npm run typecheck` (`0` errors), `git diff --check` (`0`).
  - `npm test`: **`158/158`** (added `P2.5.1-SYNTHETIC-ID` covering `2026-12-08`, `2026-11-25`, and unset `FOOTBALL_FIXED_DATE_UTC` across all ID endpoints, and `P2.5.1-PROVIDER-PARITY` testing live HTTP `createSyntheticProviderServer` parity under `2026-11-25`).
  - `npm run test:profiles`: **`5/5` genuine profiles × `158/158` = `790/790`**.
  - Fresh standalone synthetic production build (`npm run build`): **PASS**.
  - `npm run test:p1:runtime`: **`22/22` PASS**.
  - `npm run test:p2:runtime`: **`11/11` PASS** (Check 11 runs standalone app + `mock-api-football.mjs` under `FOOTBALL_FIXED_DATE_UTC=2026-11-25`: `GET /api/matches/910001?section=overview` -> `200`, `GET /api/matches/910001?section=h2h` -> `200` `2W-1D-1L`, `GET /api/matches/999999?section=overview` -> `404`, canonical identity matches Dec 8 identically, exact provider counters `{ "/fixtures?id=910001": 1, "/leagues?": 1, "/fixtures/headtohead?h2h=9201-9202&last=10": 1, "/fixtures?id=999999": 1 }`).
  - `npm run test:p1:quota-browser` (`3` dispatches, `4` cap), `npm run test:p2:quota-browser` (`8` dispatches, reserve rejections + positive controls + `10/10` cap), `npm run test:p2:browser` (`5/5` checks, non-UTC NY & Auckland hydration), `npm audit --omit=dev` & `--audit-level=high` (`0` vulnerabilities): all **PASS**.
- **Exact P2.5.1 Corrective File Manifest (`4` files only; zero staged)**:
  1. `scripts/lib/synthetic-football-dataset.mjs`
  2. `src/lib/phase-p22-remediation.test.mjs`
  3. `scripts/verify-p2-runtime.mjs`
  4. `docs/phase-p2.2-independent-review-remediation.md`

---

## 9. Phase P2.5.4.1 Addendum — Authoritative Persistent Cache Timestamp Contract

- **Observed integration defect**: MariaDB/MySQL cold responses reported a Node.js retrieval timestamp created before persistence, while warm responses reported the database-generated `football_provider_cache.updated_at`. Strict equality therefore failed for the same persisted cache version.
- **MariaDB/MySQL correction**: `writeCachedIfLeaseOwner()` now retains lease verification and the cache upsert in the existing transaction, reads the exact row's `updated_at` with `SELECT ... FOR UPDATE` on the same connection, canonicalizes it to ISO milliseconds, and returns it only after `withMysqlTransaction()` commits. This adds one indexed row read per successful cache write and no read on cache hits or rejected writes.
- **Shared result contract**: cache writes distinguish `{ written: true, updatedAt: string }`, legacy success with unavailable metadata `{ written: true, updatedAt: null }`, and lease rejection `{ written: false, updatedAt: null }`. The requester uses an authoritative timestamp only in the first case. Failed, rejected, and legacy writes retain provider-retrieval freshness without fabricating persisted metadata.
- **Supabase compatibility decision**: the runtime adapter continues calling the deployed boolean `write_football_cache_if_lease_owner` RPC. A proposed `write_football_cache_if_lease_owner_v2` returning `timestamptz` is preserved separately at `supabase/migrations/20261211_authoritative_cache_timestamp.sql`, but remains an unapproved migration draft and is excluded from the recommended corrective checkpoint. It requires owner authorization and isolated PostgreSQL verification before runtime adoption. No automatic v2-to-legacy retry is permitted after an ambiguous failure.
- **Deterministic evidence**: production requester tests cover database clocks both earlier and later than the application, delayed writes, exact cold/multiple-warm equality, genuine refresh replacement, lease rejection, legacy Supabase success without metadata, stale fallback, write failure, and persistence-disabled behavior. SQL/transaction contract tests verify row-lock readback, commit-before-return, rollback, release, and legacy RPC selection. Actual engine commit failure and concurrent row-version behavior remain mandatory MariaDB/MySQL CI acceptance work.
- **Executed local acceptance**: `166/166` unit tests passed; all five genuine profiles passed `166/166` each (`830/830` aggregate); lint, TypeScript, standalone production build, and `git diff --check` passed. P1 runtime passed `22/22`; P2 runtime passed `11/11`, including the Nov 25 `910001` overview/H2H and unknown `999999` contracts. P1 browser/timezone, P1 quota browser (`3` normal dispatches), P2 browser/non-UTC hydration (`5/5`), P2 polling (`21/21`), and P2 quota browser (`8` normal dispatches, reserve/hard-limit controls) passed. All three npm audit forms reported zero vulnerabilities. Exact catalogue timestamp equality and canonical report contracts remain unchanged. Actual isolated MariaDB, MySQL 8.4, and Linux container CI remain mandatory.

---

## 10. Phase P2.5.7 Addendum — Sequential Catalogue Verification Isolation

- **Confirmed P2.5.6 failure**: MariaDB run `48767818890` and MySQL runs `48767818853` / `48767828572` each completed the exact ten-key verification, quiescence, cleanup, primary-database unchanged proof, and strict cold/warm overview and H2H timestamp equality. Their next same-process `inject-failure` request returned HTTP `503`; every `app-catalogue-3215.log` recorded `FootballQuotaUnavailableError` before the intended four-key failure was reached.
- **Root cause**: the synthetic provider reports minute limit `10`. Production quota selection takes `min(configured 100, provider 10)`, while `recordProviderAttempt()` retains ten attempt timestamps for 60 seconds in the application process. Database baseline restoration and the guarded mock-counter reset do not—and must not—erase that process-local safety history. Running both modes against the same process therefore rejected the next non-essential request before provider dispatch.
- **Correction**: both database workflows now delegate the catalogue stage to `scripts/run-catalogue-verification-lifecycle.mjs`. It starts a dedicated process for `verify`, checks health, resets the mock, executes and strictly validates the report, gracefully terminates the whole process group, proves port 3215 is no longer served, then repeats with a fresh process for `inject-failure`. It keeps separate mode logs and JSON/stderr artifacts, removes invalid JSON, preserves the first failure, blocks mode two after any mode-one failure, and leaves capacity/backup steps gated by successful completion.
- **Safeguards preserved**: production local/distributed quota checks, provider-advertised limits, immutable migrations, canonical ten-key/four-key reports, exact timestamp equality, collision protection, quiescence, cleanup, and primary unchanged-state assertions are unchanged. This is CI scenario isolation, not a production quota-reset mechanism.
- **Deterministic coverage**: `P2.5.7` tests invoke production `recordProviderAttempt`, `recordProviderOutcome`, `getApiUsage`, and `quotaAllowsRequest` to prove that configured `100` becomes effective `10`, ten attempts survive durable/mock cleanup, and the next request is rejected with zero extra dispatches. Lifecycle controls prove termination-before-restart, fresh local history, four-request inject mode, invalid-verify short-circuiting, and rejection of an unexpected/non-deliberate failure.
- **Remaining acceptance**: local tests cannot establish MariaDB/MySQL transaction behavior. One MariaDB execution and two independent MySQL 8.4 executions against the eventual corrective commit remain mandatory, including four-key injected failure, post-load capacity, and seven-table backup/restoration.

---

## 11. Phase P2.5.10 Addendum — CI Process Execution & Synchronous File-Descriptor Correction

- **Confirmed P2.5.9 CI failure (Commit `50e52bcf89c9f701e33866066fcf7833d46e1168`)**:
  - **Passed**: Linux container integration (`49100215262`, job `151036376227`, `14/14` steps); all `4` workflows passed `171/171` automated tests and all `5` workload lanes (`200` cold / `40` warm).
  - **Failed identically before catalogue mode 1 started**: MariaDB push (`49100215323`, job `151036376134`, step `16`), MySQL 8.4 push (`49100215294`, job `151036376461`, step `12`), and MySQL 8.4 PR (`49100219741`, job `151036390389`, step `12`) threw `TypeError [ERR_INVALID_ARG_VALUE]: The argument 'stdio' is invalid. Received WriteStream { fd: null }` at `scripts/run-catalogue-verification-lifecycle.mjs:167`.
  - **Preserved CI evidence**: `C:\Users\User015\football-scores-ci-evidence\p2.5.9-50e52bcf89c9f701e33866066fcf7833d46e1168` (plus prior `p2.5`, `p2.5.3`, and `p2.5.6` directories).
- **Root cause & local reproduction**:
  - `scripts/run-catalogue-verification-lifecycle.mjs` passed synchronously created `createWriteStream(...)` handles (whose underlying `fd` opens asynchronously and starts as `null`) directly into `child_process.spawn(..., { stdio })` at **both** process execution sites: application startup (`start`, lines `165–176`) and verification command execution (`runMode`, lines `194–206`).
  - Reproduced locally on Node.js `v22.17.1` (`Microsoft Windows NT 10.0.26300.0`) before editing: `ERR_INVALID_ARG_VALUE` with `Received WriteStream { fd: null }`.
- **Selected synchronous file-descriptor architecture (`scripts/run-catalogue-verification-lifecycle.mjs`)**:
  - Replaced both `createWriteStream` sites with shared `spawnWithFileStdio()` and `runCommandWithFileStdio()` helpers using `openSync(path, "w")`, numeric descriptors `stdio: ["ignore", outFd, errFd]`, and deterministic `closeSync(fd)` in `finally` immediately after `spawn()` inherits them (and on any second-open or synchronous `spawn()` throw). Obsolete stream-finishing helpers were removed.
  - Hardened the complete process lifecycle: immediate `child.once("error", ...)` listener with early startup-failure abort in `waitForHealth()`, `hasProcessExited(child)` (`exitCode !== null || signalCode !== null`) across `waitForExit()` and `stopProcessGroup()`, TCP-level `isTcpPortOccupied()` + `waitForPortRelease()` detecting unrelated listeners (including HTTP `404`/`503`) without terminating them, invalid/partial JSON artifact deletion with diagnostic stderr preservation, and bounded outer-`finally` cleanup that preserves the primary error without masking or retrying unboundedly.
- **Executable local regression & smoke-test evidence (Windows `win32`, Node.js `v22.17.1`)**:
  - Preserved all `5` mocked `P2.5.7` lifecycle control tests and added `3` real OS child-process suites (`P2.5.10-FD`, `P2.5.10-PROC`, `P2.5.10-E2E`) in `src/lib/phase-p257-lifecycle.test.mjs` covering all `15` mandatory scenarios plus a full real two-process E2E lifecycle smoke test (distinct OS PIDs, distinct `APP_INSTANCE_ID`s, separate logs, separate JSON/stderr files, zero inherited local quota state `10` -> `4`, graceful termination, port release, invalid JSON removal with stderr preservation, unexpected inject-failure rejection, `ENOENT` startup failure, second-open FD leak proof via Windows `unlinkSync`, and unrelated TCP listener non-interference).
  - `npm run lint`: PASS (`0` errors/warnings); `npm run typecheck`: PASS (`0` errors); `git diff --check`: PASS (`0`).
  - `npm test`: **`174/174` PASS** (`+3` real child-process suites over `171`).
  - Standalone lifecycle suite (`node --import tsx --test src/lib/phase-p257-lifecycle.test.mjs`): **`8/8` PASS** (`8.91s`).
  - `npm run test:profiles`: **`5/5` genuine profiles × `174/174` = `870/870` PASS** (`clean`, `mariadb-tcp-ci`, `cloudsql-mysql-unix`, `hostinger-staging`, `supabase-google-synthetic`).
  - `npm audit --omit=dev` & `npm audit --audit-level=high`: **`0` vulnerabilities**.
- **Remaining platform & CI limitations**:
  - Local execution occurred on Windows (`win32`, Node.js `v22.17.1`, WSL not installed). POSIX-specific detached process-group signaling (`detached: true`, `process.kill(-groupPid, "SIGTERM"/"SIGKILL")`, `process.kill(-groupPid, 0)` `ESRCH` liveness checks) and real Ubuntu Linux `npm run start` process-tree teardown remain pending actual GitHub Actions (`ubuntu-latest`, Node.js 22) runs.
  - Actual MariaDB 11.8 and MySQL 8.4 persistent cache verification, four-key injected failure, post-load capacity, and seven-table backup/restoration remain pending isolated CI execution against the separately authorized corrective commit.
- **Exact P2.5.10 Remediation Manifest (`3` modified files only; zero workflow, migration, lockfile, or production source changes; zero staged)**:
  1. `scripts/run-catalogue-verification-lifecycle.mjs`
  2. `src/lib/phase-p257-lifecycle.test.mjs`
  3. `docs/phase-p2.2-independent-review-remediation.md`

---

## 12. Phase P2.5.11.1 Addendum — Canonical Lifecycle Validator Closure

- **Confirmed test-only bypass**: the P2.5.10 real-process smoke supplied `runtimeOverrides.validateEnvironment` and `runtimeOverrides.validateReport`, allowing `runCli()` to replace both production safety validators with a simplified test validator. The process and file-descriptor evidence remained valid, but that smoke did not prove the canonical lifecycle environment and persistence-report contracts.
- **Closed architecture**: `runCli()` now always invokes `validateCatalogueLifecycleEnvironment(env)` before creating an application child and always invokes `validateCataloguePersistenceReportJson(raw, mode, env)` for each emitted report. Runtime seams remain only for isolated ports, loopback mock reset location, bounded health timing, and harmless child command selection; validation cannot be replaced by HTTP, CLI, environment, or function overrides.
- **Canonical real-process fixtures**: the child verifier now emits complete synthetic reports built from `deriveOwnedCatalogueCacheKeys(env, mode)`: exactly ten canonical verify keys and four canonical inject-failure keys, matching database/primary/scope identity, unchanged before/after table digests, quiescence and cleanup proofs, exact provider request counts, exact match-detail and H2H cold/warm timestamps, and the required injected-failure result. These are deterministic contract fixtures and are not claims of actual database execution.
- **Production-validator negative controls**: the actual lifecycle rejects malformed JSON, a missing quiescence field, a valid-shape but incorrect cache-key hash, a nine-key verify report, and `injectedFailureObserved=false`. Invalid non-loopback provider configuration is rejected before `buildAppCommand` can be called. Invalid report files are removed while separate stderr diagnostics remain available, and mode-two startup remains blocked after mode-one failure.
- **Process isolation retained**: positive execution still uses two separate child application PIDs, separate instance identities, logs, JSON reports and stderr files, terminates verify before inject-failure starts, and proves the second process begins with fresh local quota state. All P2.5.10 descriptor-open/close, startup error, non-zero exit, listener protection and bounded cleanup regressions remain intact.
- **Local verification (14 December 2026)**: lint, TypeScript and `git diff --check` passed; the complete suite passed `175/175`; all five isolated profiles passed `175/175` each (`875/875` total); the standalone lifecycle suite passed `9/9` in three consecutive executions. On Windows, the POSIX test emits an explicit non-execution diagnostic while remaining a discovered passing test; Ubuntu must execute its process-group branch. Both production-only and high-severity dependency audits reported zero vulnerabilities. The three approved MariaDB migration checksums remain `b1d4dd0a...`, `14ebf7f0...`, and `9e2dbeb0...`; the engine-specific MySQL migration remains `cb2bbc2a...`.
- **POSIX descendant regression readiness**: `P2.5.11.2-POSIX` creates a detached leader that starts a distinct descendant in the same owned process group, waits for the descendant's real TCP readiness signal, observes the leader exit, verifies the descendant PID/PGID/live non-zombie state and active listener, and then invokes the production `stopProcessGroup()` helper with bounded termination. It requires target-port release, no remaining live descendant (allowing only a transient zombie while the OS reaps it), and survival of a separately owned listener. The test is automatically discovered by `npm test`; Windows emits an explicit diagnostic and returns successfully without POSIX execution, while Ubuntu cannot take that branch and must execute the full assertions during P2.5.12 CI.
- **Local platform limit**: Windows validates parsing/discovery plus the existing child termination, port release and descriptor cleanup coverage, but cannot execute POSIX process groups. Actual execution of the new detached leader/descendant regression remains an Ubuntu CI acceptance item; no local MariaDB/MySQL behavior is inferred from these synthetic fixtures.
- **Exact P2.5.11.1 manifest**: only `scripts/run-catalogue-verification-lifecycle.mjs`, `src/lib/phase-p257-lifecycle.test.mjs`, and this document are changed. Production source, workflows, dependencies, immutable migrations and protected excluded documents are untouched.

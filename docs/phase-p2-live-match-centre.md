# Phase P2 — Comprehensive Live Match Centre

- **Implementation date**: 2026-12-10
- **Repository**: `Llewellynhtml/football-scores-app`
- **Branch**: `feat/phase1b-persistent-football-cache`
- **Accepted P1 baseline HEAD**: `6c931865e83fa856402fd47999c487561fb5eb57` (see `docs/phase-p1-final-acceptance.md`)
- **Database migrations added**: `0` (reuses existing immutable schema; all 4 migration SHA-256 checksums unchanged)
- **Status**: Phase P2 + P2.2 independent-review remediation implemented and verified locally; ready for focused Phase P2.3 closure review (no staging, commits, pushes, deployments, or real API-Football calls)

---

## 1. Existing vs. New Functionality Audit

| Area | Pre-P2 Baseline | Phase P2 Implementation |
| --- | --- | --- |
| Route `/matches/[slug]` | Static SSR header + `matchFacts` + un-tabbed vertical dump | Unified dynamic SSR + hydrated Match Centre with `?tab=` deep-linking, `noindex` on `?tz=`/`?tab=`, clean canonical URL, freshness & auto-refresh bar |
| `MatchCentreDetails.tsx` | 4 static sections without tabs, bars, pitch, or H2H | Accessible 5-tab Match Centre (`Summary`, `Statistics`, `Lineups`, `Player Stats`, `Head-to-Head`) with roving tabindex, `ArrowLeft`/`ArrowRight`/`Home`/`End`, comparative stat bars, responsive formation pitch + accessible list fallback, lazy H2H loader, visibility-aware bounded-backoff live refresh |
| Domain & Normalization (`src/lib/football-match-centre.ts`) | Basic raw passthrough in `football.ts` | Strongly typed event classifier/chronological sorter/deduplicator/correction reconciler, stat parser (`null` vs `0` fidelity), formation-agnostic `"row:col"` pitch parser + fallback, player stat sorter, H2H canonical pair & reversed-home/unplayed-exclusion sample engine, refresh policy & quota economic model |
| Server API (`/api/matches/[id]`) | None | Controlled allowlisted endpoint (`section=overview|events|statistics|lineups|players|h2h`), bounded positive ID validation, coverage gating (`0` upstream calls when uncovered), server-derived H2H team IDs (eliminates arbitrary `teamA-teamB` cache abuse), `Cache-Control: no-store` |
| Synthetic Providers | Lightweight 22 daily fixtures without detail sub-arrays or sub-endpoints | Deterministic rich detail bundles on `/fixtures?id=` + `/fixtures/events`, `/fixtures/statistics`, `/fixtures/lineups`, `/fixtures/players`, `/fixtures/headtohead` across BOTH `scripts/mock-api-football.mjs` and `scripts/lib/synthetic-provider-server.mjs` |

---

## 2. Official API-Football v3 Endpoint Coverage & Data-Dependency Matrix

Reference: https://www.api-football.com/documentation-v3

| Data Domain | Primary Source | On-Demand Sub-Endpoint | Bundled in `/fixtures?id=`? | Server Cache TTL / Stale | Quota Priority | Coverage Gate |
| --- | --- | --- | --- | --- | --- | --- |
| Match header, score breakdown, clock, venue, referee | `GET /fixtures?id={id}` | — | Yes (primary) | `60s` / `120s` (`current` active); `900s` / `3600s` (`free`); `21600s` / `604800s` (`known_historical`) | **Essential ONLY for server-verified `known_active` fixtures**; **Non-essential** for `unknown`, `known_historical`, and `known_nonexistent` | Always (server provenance + bounded negative cache) |
| Match events & timeline | Bundled `events[]` (`present_populated` / `present_empty` reused without sub-call) | `GET /fixtures/events?fixture={id}` (ONLY when bundled field is `absent` or `malformed`) | Yes (reused first) | `30s` / `120s` | Non-essential | Exact-season `coverage.fixtures.events` (`known` vs `unknown`) |
| Team match statistics | Bundled `statistics[]` (`present_populated` / `present_empty` reused without sub-call) | `GET /fixtures/statistics?fixture={id}` (ONLY when bundled field is `absent` or `malformed`) | Yes (reused first) | `60s` / `300s` | Non-essential | Exact-season `coverage.fixtures.statistics_fixtures` (`known` vs `unknown`) |
| Lineups & formations | Bundled `lineups[]` (`present_populated` / `present_empty` reused without sub-call) | `GET /fixtures/lineups?fixture={id}` (ONLY when bundled field is `absent` or `malformed`) | Yes (reused first) | `120s` / `600s` | Non-essential | Exact-season `coverage.fixtures.lineups` (`known` vs `unknown`) |
| Player match statistics | Bundled `players[]` (`present_populated` / `present_empty` reused without sub-call) | `GET /fixtures/players?fixture={id}` (ONLY when bundled field is `absent` or `malformed`) | Yes (reused first) | `60s` / `300s` | Non-essential | Exact-season `coverage.fixtures.statistics_players` (`known` vs `unknown`) |
| Head-to-Head recent meetings | Lazy on tab click | `GET /fixtures/headtohead?h2h={min}-{max}&last=10` | No (lazy on demand) | `21600s` (6h) / `86400s` (24h) | Non-essential | Server-derived team IDs |
| Competition coverage metadata | Shared cached `GET /leagues` | — | Reused from shared `/leagues` cache (exact `seasonYear` match ONLY; never falls back to current/first season) | `86400s` / `604800s` | Non-essential (returns `coverageStatus: "unknown"` on missing season/catalogue) | Global catalogue |

Opening `/matches/[slug]` issues **at most 1 `/fixtures?id={id}` call** (plus cached `/leagues` reuse). It never eagerly dispatches `/fixtures/events`, `/fixtures/statistics`, `/fixtures/lineups`, `/fixtures/players`, or `/fixtures/headtohead`.

---

## 3. Live Update & Refresh Policy Matrix

Implemented via `computeMatchRefreshPolicy()` in `src/lib/football-match-centre.ts` (client polling is mathematically bounded to `>= serverCacheTtlSeconds * 1000` so browsers can never bypass server cache TTLs):

| Match Phase | Status Codes / Condition | `current` Plan Interval | `free` Plan Interval | Stop / Pause Rules |
| --- | --- | --- | --- | --- |
| `live_active` | `1H`, `2H`, `LIVE` | `60s` | `900s` | Paused when tab hidden; bounded exponential backoff (`current`: `60s -> 120s -> 240s -> 300s`; `free`: `900s -> 1800s -> 3600s -> 3600s`, never shorter than base floor); stops after `4` consecutive failures |
| `extra_time_penalties` | `ET`, `BT`, `P` | `60s` | `900s` | Same visibility & bounded failure guards |
| `halftime_break` | `HT`, `SUSP`, `INT` | `90s` | `900s` | Same visibility & bounded failure guards |
| `approaching_kickoff` | `NS` within `-30m..+75m` of kickoff | `120s` | `900s` | Transitions to `live_active` on kickoff |
| `upcoming` | `NS` (> 75m away), `TBD`, unknown | Disabled | Disabled | Manual refresh available; never polls unknown status |
| `recently_completed` | `FT`, `AET`, `PEN` within `180m` of kickoff | `180s` (max `3` checks) | `900s` (max `3` checks) | Stops automatically after `3` bounded post-match correction checks |
| `historical_terminal` | `FT`/`AET`/`PEN` past window, `AWD`, `WO` | Disabled | Disabled | Polling permanently stopped |
| `cancelled_or_postponed` | `PST`, `CANC`, `ABD` | Disabled | Disabled | Polling permanently stopped |

---

## 4. Revised API Quota & Request-Consumption Economic Model (Phase P2.2)

Computed by `estimateMatchCentreQuotaModel()` in `src/lib/football-match-centre.ts`. Unlike naive steady-state arithmetic, the revised model explicitly separates:
- **Initial cold fetch (`t = 0`)**: `1` `/fixtures?id=` call per cold fixture.
- **Observation-window refreshes**: `ceil((durationMin * 60) / detailTtl)` per live fixture (for `120m` at `60s` TTL: `120` refreshes + `1` initial cold fetch = `121` detail dispatches per fixture).
- **H2H cold misses**: `1` `/fixtures/headtohead` call per unique team pair when the H2H tab is opened (`21600s` TTL).
- **Granular fallback overhead**: `0` when bundled arrays are populated OR genuinely empty (`present_empty`); `>= 1` only when a bundled field is genuinely `absent`/`malformed` and permitted by coverage.
- **Unknown-discovery misses & transient retry overhead**: Non-essential budget (`dailyLimit - dailyReserve`, `minuteLimit - minuteReserve`), protected by trusted server-side fixture provenance, bounded process-local negative caching (`500` entries, `5m` TTL, **explicitly process-local** fast-path backed by distributed MariaDB/MySQL quota enforcement), and bounded per-minute unknown-discovery throttling (`15/min` default).
- **Optional shared `/fixtures?live=all` snapshot**: `1 + ceil((durationMin * 60) / 20s) = 361` calls per 2h window.

| Simultaneous Live Fixtures | Concurrent Visitors / Fixture | Incoming Browser Requests (2h, incl. t=0 & H2H) | Initial Cold Detail | Window Refreshes (60s TTL) | H2H Cold Misses | Total Ideal Upstream (0% retries/fallbacks) | Peak Upstream / Min | Fits Default Free Tier (`100/day`, `10/min`, reserve `10`/`2`)? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `1` (`free`, `900s` TTL) | `1` / `100` / `10,000` | `10` / `1,000` / `100,000` | `1` | `8` | `1` | **`10`** | `2` | **Yes** (`10 <= 100/day`, `2 <= 10/min`) |
| `1` (`current`, `60s` TTL) | `1` / `100` / `10,000` | `122` / `12,200` / `1,220,000` | `1` | `120` | `1` | **`122`** | `2` | No (`122 > 100/day`; requires paid tier) |
| `10` (`current`, `60s` TTL) | `1` / `100` / `10,000` | `1,220` / `122,000` / `12,200,000` | `10` | `1,200` | `10` | **`1,220`** | `20` | No (requires paid tier) |
| `50` (`current`, `60s` TTL) | `1` / `100` / `10,000` | `6,100` / `610,000` / `61,000,000` | `50` | `6,000` | `50` | **`6,100`** | `60` | No (requires paid tier) |
| `100` (`current`, `60s` TTL) | `1` / `100` / `10,000` | `12,200` / `1,220,000` / `122,000,000` | `100` | `12,000` | `100` | **`12,200`** | `110` | No (requires paid tier) |

**Explicit assumptions & distributed vs. process-local boundaries**:
1. Upstream cost scales strictly with **viewed simultaneous live fixtures** (`O(fixtures)`), independent of concurrent visitor count (`1` vs `10,000` visitors) under healthy persistent cache + distributed lease deduplication. Cache misses at expiry boundaries, lease degradation, granular fallbacks, and transient retries add bounded overhead above the ideal floor.
2. Process-local provenance maps (`2,000` max), negative cache (`500` max, `5m` TTL), and unknown-discovery counters (`15/min`) are explicitly **non-distributed** per-instance protections (shared across Turbopack route chunks via `globalThis`); multi-instance production quota safety is enforced durably by MariaDB/MySQL `reserveProviderQuota` and read-only persistent cache provenance probes.

---

## 5. Expanded Deterministic Synthetic Scenarios

All 16 required scenarios are served consistently by both `scripts/mock-api-football.mjs` and `scripts/lib/synthetic-provider-server.mjs` while preserving the 22 daily fixtures on `2026-12-08` and G5 `990001`:

- `910001` (`1H`, 24'): Live match with goal/assist, yellow card, substitution, confirmed `4-3-3` & `4-2-3-1` pitch grids, full stats (with xG), player stats with missing rating (`null`), and 5-match H2H (`4` completed including reversed away win + `1` unplayed excluded).
- `910002` (`HT`, 45', `0-0`): Half-time fixture with empty events, confirmed `3-5-2` & `4-4-2`, **partial statistics** (`null` xG & offsides vs genuine `0` yellow cards), players not covered.
- `910003` (`2H`, `90+4'`, `2-2`): Full event taxonomy (normal goal, own goal, penalty goal, missed penalty, yellow, second yellow, red, substitution, VAR Goal cancelled/disallowed, VAR Goal confirmed) + `4-3-3`/`3-4-2-1` + H2H with penalty shootout winner.
- `910004` (`ET`, `108+1'`): Extra-time fixture with `1H`/`2H`/`ET` goals.
- `910006` (`P`) & `910011` (`PEN`): Penalty shootout fixtures with shootout goals & misses.
- `910008` (`FT`, `3-1`): Completed fixture with full stats, lineups, player stats, and H2H.
- `910009` (`FT`, `0-0`): Incomplete/malformed away formation grid -> triggers accessible list fallback.
- `910012` (`NS`): Upcoming match with confirmed pre-match lineups (`4-3-3` vs `4-4-2`).
- `910013` (`NS`): Upcoming match without lineups (`not_announced`) and unsupported team statistics (`not_covered`).
- `910018` (`ABD`): Minimal coverage competition (`events`/`lineups`/`statistics`/`players` all `false`) -> `0` sub-endpoint calls.
- `919001`: Deterministic VAR score & event correction (revision 1: `1-0` Normal Goal -> revision 2: `0-0` VAR Goal cancelled).
- `919002`: Provider error envelope simulation (`200` with `errors` object -> HTTP `503`, never cached or negatively cached).
- `919003`: Temporary HTTP `503` provider unavailability (never cached or negatively cached).
- `919004`: Live `1H` match in League `9003` (`FULL_COVERAGE`) whose `/fixtures?id=919004` intentionally omits `statistics` (`absent`) while `/fixtures/statistics?fixture=919004` supplies valid statistics (verifies P2-A on-demand granular fallback).
- `919005`: Completed `FT` match in League `9003` for historical season `2022` (not present in `SYNTHETIC_LEAGUES`, verifying P2-B explicit `coverageStatus: "unknown"` with zero fallback to season `2026`).

---

## 6. Explicit Verification Boundary Matrix (Post-P2.2)

| Verification Category | Execution Status | Evidence |
| --- | --- | --- |
| A. Local unit tests (`npm test`) | **Executed locally** | `151/151` passed (`0` failed: all `133` P1 + `10` P2 + `8` P2.2 suites covering P1-A..P2-C); `lint`, `typecheck`, `git diff --check` exit `0` |
| B. Five-profile in-process verification (`npm run test:profiles`) | **Executed locally** | `5/5` profiles × `151/151` passed (`755/755` total) directly under `tsx` with live in-process sentinel |
| C. Runtime HTTP suites (`test:p1:runtime` & `test:p2:runtime`) | **Executed locally** | `22/22` P1 checks + `10/10` P2/P2.2 checks passed against standalone production build (`FOOTBALL_PERSISTENCE_ENABLED=false`) |
| D. Browser suites (`test:p1:browser`, `test:p1:quota-browser`, `test:p2:browser`, `test:p2:polling`, `test:p2:quota-browser`) | **Executed locally** | All 5 isolated Chrome suites passed (`0px` overflow across 25 viewport×tab combos; `21/21` polling & delayed cross-fixture race checks; Scenarios A–L across `10 req/min` nav and reserve exhaustion; `0` console/hydration errors; `0` HTTP 429) |
| E. SQL-contract & DB report validation (`P1.4.1-*`, `P1.6.1-*`, `P2-10`, `P2.2-P1D`) | **Executed locally** | Single shared `CATALOGUE_VERIFICATION_CONTRACTS` enforcing exact `10` unique keys/endpoints + `matchDetailCacheReuse`/`h2hCacheReuse` (`preservedDataFetchedAt: true`) in `verify` mode and exact `4` keys in `inject-failure` mode; all 13 negative malformed/partial variants rejected |
| F. Real MariaDB 11.8 & MySQL 8.4 + Linux Container CI for P2/P2.2 | **Prepared, unexecuted** | `scripts/verify-catalogue-persistence.mjs` extended and self-validated; actual execution awaits focused P2.3 closure review and authorized push/CI run |
| G. Hosted database / live API-Football / production indexing | **Not executed** | No hosted DB, Supabase, cloud deployment, or real API-Football quota accessed |

---

## 7. Exact Phase P2 + P2.2 Changed-File Manifest (`28` Product Files; `11` Excluded Preserved; `0` Staged)

See `docs/phase-p2.2-independent-review-remediation.md` for the full itemized 28-file manifest (`16` modified + `12` untracked) and complete remediation traceability. All `11` excluded local documents (`6` modified parked/shared docs, `3` untracked G5/G6 docs, and `2` protected untracked M3/M6 docs) remain untouched and unstaged.

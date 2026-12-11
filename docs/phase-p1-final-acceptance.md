# Phase P1 — Final Acceptance Record

- **Milestone**: Phase P1 — Global Football Catalogue and Daily Fixtures (including P1.1 hardening, P1.3 remediation, P1.4.1 database isolation/profile integrity/quota acceptance remediation, P1.5 local checkpoint, and P1.6.1/P1.6.2 CI quota-scope alignment)
- **Status**: **ACCEPTED**
- **Acceptance date**: 2026-12-09
- **Repository**: `Llewellynhtml/football-scores-app`
- **Branch**: `feat/phase1b-persistent-football-cache` (PR `#2` open, draft, unmerged)
- **Accepted local & remote checkpoint SHA**: `6c931865e83fa856402fd47999c487561fb5eb57`
- **Commit chain**:
  - Accepted G5 parent: `8e10fd6ed56edb17fa7de752296be26f58ed032c`
  - P1 product checkpoint (`60` files): `7f89e9c5d0d71dcfc4f5a78b74999db19f2d31ab` (`feat: implement global football catalogue and daily fixtures`)
  - P1.6.1/P1.6.2 CI quota-scope remediation (`7` files): `6c931865e83fa856402fd47999c487561fb5eb57` (`fix: align catalogue CI quota scopes with synthetic provider policy`)

---

## 1. Delivered Product Scope

- Normalized global football domain models and centralized server-side provider layer covering `/countries`, `/leagues`, `/leagues/seasons`, `/timezone`, `/fixtures/rounds`, and `/fixtures` with zero direct browser-to-provider calls and zero hardcoded competition whitelists.
- Timezone-consistent daily fixtures homepage (`/`), global competition catalogue (`/leagues`), competition detail (`/leagues/[league]`), and initial match detail (`/matches/[slug]`) with `query ?tz=` -> `football_tz` cookie -> UTC deterministic fallback, midnight-boundary fixture membership across six tested IANA timezones (`Africa/Johannesburg`, `UTC`, `Europe/London`, `America/New_York`, `Asia/Tokyo`, `Pacific/Auckland`), and full API-Football match status classification.
- Genuine HTTP `404` responses for unknown competitions and fixtures, controlled error states for upstream/database outages, synthetic `noindex` / empty sitemap / `Disallow: /` robots safeguards, and explicit production indexing opt-in.
- Dedicated `football_scores_test_catalogue_ci` database isolation with explicit canonical SHA-256 cache-key ownership, pre-dispatch collision rejection, fail-closed attempt quiescence, transactional FK-safe cleanup, strict JSON report verification, and unchanged-state proof for the primary integration database (`football_scores_test_ci`).

---

## 2. Local Automated, Profile & Browser Verification Evidence

| Verification Gate | Result | Scope / Notes |
| --- | --- | --- |
| `npm run lint` & `npm run typecheck` | Exit `0` | Clean ESLint and strict TypeScript verification |
| `npm test` | `133/133` passed (`0` failed) | Includes cross-policy workflow-derived validation (`P1.6.1-A`) and strict JSON report validation (`P1.6.1-B`) |
| `npm run test:profiles` | `5/5` profiles × `133/133` passed | Live in-process sentinel under `tsx` (`clean`, `mariadb-tcp-ci`, `cloudsql-mysql-unix`, `hostinger-staging`, `supabase-google-synthetic`) |
| `npm audit`, `--omit=dev`, `--audit-level=high` | `0` vulnerabilities | Verified across all three audit modes |
| `npm run test:p1:runtime` | `22/22` HTTP checks passed | Standalone synthetic production build (`FOOTBALL_PERSISTENCE_ENABLED=false`) |
| `npm run test:p1:browser` (repeated `×2`) | Passed (`8/8` UTC timezone checks + `5/5` viewports) | `1440px`, `1280px`, `768px`, `390px`, `360px`; `0px` horizontal overflow; `0` console/hydration errors; isolated Chrome profiles |
| `npm run test:p1:quota-browser` | Passed | Normal nav `2` cold / `0` idle-scroll / `+1` click (`0` HTTP `429`); positive quota control `503` at reserve & hard limit capped at `4` |
| Immutable SQL migration SHA-256 checksums | `4/4` exact match | `001_schema_migrations.sql`, `002_cache_and_quota.sql`, `003_maintenance.sql`, `001_schema_migrations.mysql.sql` untouched |

---

## 3. Isolated GitHub Actions CI Evidence (`6c931865e83fa856402fd47999c487561fb5eb57`)

All four required workflows executed against the exact accepted SHA and passed with `73/73` workflow steps succeeding (`0` failed, `0` skipped):

| Workflow | Event | Run ID | Job ID | Engine / Mode | Steps | Tests | Artifact Name & ID | Expires (UTC) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **MariaDB integration** | `push` | `48339345606` | `148429125112` | `11.8.9-MariaDB` | `23/23` | `133/133` | `mariadb-integration-48339345606` (`16302459604`) | `2026-12-23T15:42:22Z` |
| **MySQL 8.4 integration** | `push` | `48339345568` | `148429124926` | `MySQL 8.4.7` | `18/18` | `133/133` | `mysql84-integration-48339345568` (`16302951464`) | `2026-12-23T15:42:19Z` |
| **MySQL 8.4 integration** | `pull_request` | `48339357574` | `148429168854` | `MySQL 8.4.7` | `18/18` | `133/133` | `mysql84-integration-48339357574` (`16301273480`) | `2026-12-23T15:42:28Z` |
| **Container integration (manual validation)** | `push` | `48339345580` | `148429125203` | Linux Docker + MySQL `8.4.7` | `14/14` | `133/133` | `container-integration-48339345580` (`16303655671`) | `2026-12-23T15:44:17Z` |

### Verified Database, Load & Container Highlights

- **Catalogue persistence (`football_scores_test_catalogue_ci`)**: Passed both `--mode=verify` (`8/8` owned cache keys, `4` long-TTL reference rows, exact `0->8->0` cleanup) and `--mode=inject-failure` (`injectedFailureObserved: true`, exact `0->4->0` cleanup) on MariaDB `11.8.9` and both MySQL `8.4.7` runs, with clean strict JSON (`0 B` stderr), `quiescence.settled: true` (`pendingCount: 0`), exact table-digest restoration, and `primaryDatabaseVerifiedUnchanged: true` for `football_scores_test_ci`.
- **Two-instance load & resilience (5 lanes)**: `200` cold + `40` warm requests per lane across MariaDB (`239.34ms`/`21.93ms` p95), MySQL push (`663.32ms`/`33.66ms` p95), MySQL PR (`333.43ms`/`23.23ms` p95), Container protected-google-ci (`378.64ms`/`20.53ms` p95), and Container loopback (`336.42ms`/`37.46ms` p95) — `0` HTTP failures, `1` cold / `0` warm upstream dispatches, `0` DB errors, `0` pool acquisition timeouts, plus restart persistence, controlled `503` outage (`+0` dispatches), and clean recovery.
- **Post-load capacity & 7-table backup/restore**: `OK` (`0.234375 MB / 3072 MB`, `99.9924%` headroom) and `ok: true` 7-table restoration parity with exact migration checksums and cache digest `28685ca5a8cb0c82526a6e0c619700eb83d7370329198b94de0c4f454f1c2033` across MariaDB `11.8.9` and both MySQL `8.4.7` runs.
- **Linux containers (`48339345580`)**: All `4` Docker images built cleanly (`football-app:test`, `football-migration:test`, `football-synthetic:test`, `football-synthetic-auth-ci:test`), non-root & secret/test-asset exclusion passed, idle (`401ms`) and in-flight (`62ms`, `inFlightObserved: true`) `SIGTERM` exited `0`, `9/9` hosted migration negative tests passed, `13/13` protected auth rejection checks passed, and authenticated provider-status reconciliation succeeded (`plan: "Synthetic-Development"`).

---

## 4. Explicit Limitations & Preserved Boundaries

1. **Synthetic provider data only**: All P1 verification used deterministic synthetic provider datasets (`x-football-synthetic: true`); live API-Football subscription entitlement, real upstream latency, and real competition coverage remain unverified until approved provider credentials are exercised in an authorized environment.
2. **Isolated CI databases only**: No hosted staging database, production database, or Supabase instance was accessed during P1 verification.
3. **No deployment or public indexing**: No Hostinger deployment, Cloud Run deployment, or search-engine indexing (`ALLOW_SEARCH_INDEXING`) was enabled during P1.
4. **Prior failed P1.6 diagnostic evidence retained**: Failed runs on `7f89e9c5d0d71dcfc4f5a78b74999db19f2d31ab` (`48283551301`, `48283551088`, `48283562683`, superseded by `6c931865e83fa856402fd47999c487561fb5eb57`) remain documented in `docs/phase-p1.4.1-remediation.md` Section 5.

# Dual-engine integration test plan

## Matrix

Run identical GitHub Actions contract jobs against pinned `mariadb:11.8.9` and `mysql:8.4` service images. Use synthetic credentials, loopback-only mock API-Football, separate databases/users and no hosted endpoint. Fail fast per engine but upload sanitized reports with `if: always()`.

Implementation uses the preserved MariaDB workflow and a separate `mysql84-integration.yml` lane pinned to `mysql:8.4.7`. Separation keeps engine-specific service health, clients and artifacts explicit while reusing the same migrations, adapter contracts and application harnesses.

## Required sequence per engine

1. Start service and verify engine/version identity.
2. Create migration and restricted runtime users.
3. Initialize and read back UTC, READ COMMITTED, strict mode and 5-second lock timeout through that engine’s profile.
4. Apply fresh migrations, re-run them, verify checksums and seven existing tables.
5. Prove runtime user cannot execute DDL or access unrelated schemas.
6. Run cache lease acquisition/takeover/fencing and guarded writes.
7. Independently test daily and rolling-minute quota, with limits that cannot mask one another.
8. Test duplicate dispatch, idempotent finalisation, timestamp identity, UNKNOWN_OUTCOME and UTC rollover.
9. Test rollback, pool release, idle recovery and bounded timeouts.
10. Build/start two Next.js instances against the loopback mock.
11. Assert cold cache exactly one provider request, warm cache zero additional requests and both instances receive traffic.
12. Restart the app, verify cache persistence, then test uncached outage fail-closed and recovery.
13. Run bounded load and record request count, errors, p50/p95/p99, DB operation and transaction latency, pool waits and cache ratio.
14. Back up, restore to an isolated database, compare schema/checksums/row counts and representative payloads, then delete the test database.

## Guardrails

- Reject non-loopback DB host and provider URL in CI scripts.
- Require names matching `football_scores_test_*` and a literal integration key.
- Disable redirects and set provider request timeouts.
- Bound test duration, child-process termination and all DB acquisition.
- Run MySQL deprecation-warning assertions for upsert syntax.
- A green build alone is not evidence that adapter contracts ran; every stage emits an assertion count.

## Promotion gate

Both lanes must pass twice from a clean database, dependency audit must have no unresolved high/critical issue, artifacts must be sanitized, and reported metrics must be within the thresholds in the roadmap before any hosted MySQL approval.

Current status: MariaDB baseline passed previously; the MySQL lane is prepared but unexecuted. Do not infer MySQL or Cloud SQL compatibility from local unit tests.

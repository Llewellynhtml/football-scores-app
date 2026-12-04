# Phase G3 engine-specific migration compatibility

## Confirmed failure

MySQL 8.4.7 rejected the unparenthesized expression default in the frozen MariaDB baseline:

```sql
applied_at DATETIME(6) NOT NULL DEFAULT UTC_TIMESTAMP(6)
```

MySQL documents parenthesized expression defaults in [Data Type Default Values](https://dev.mysql.com/doc/refman/8.4/en/data-type-defaults.html). The registered MySQL baseline therefore uses `DEFAULT (UTC_TIMESTAMP(6))`, preserving UTC semantics and `DATETIME(6)` precision. Successful execution remains a CI assertion until the new plan runs against MySQL 8.4.7.

## Registered migration manifests

| Engine | Order | Migration identity | Source | SHA-256 |
|---|---:|---|---|---|
| MariaDB | 1 | `001_schema_migrations.sql` | `mariadb/migrations/001_schema_migrations.sql` | `b1d4dd0a3f19abc76b153eb15322b09b763432ba2cd3e487b171ce4c3dbb9151` |
| MariaDB | 2 | `002_cache_and_quota.sql` | shared original | `14ebf7f03af20d198af541c8e21d0dd2c0d916cf39780c9bb57206e1ae5b55a4` |
| MariaDB | 3 | `003_maintenance.sql` | shared original | `9e2dbeb0d3d71b6ef76a8c069285b03d1a15e008c6285cc85b2d06ba8ca1218b` |
| MySQL | 1 | `001_schema_migrations.mysql.sql` | `mysql/migrations/001_schema_migrations.mysql.sql` | `cb2bbc2a2624866fe07329045f9ae7f9569f565b66c1171e7eb810c922233f7f` |
| MySQL | 2 | `002_cache_and_quota.sql` | shared original | `14ebf7f03af20d198af541c8e21d0dd2c0d916cf39780c9bb57206e1ae5b55a4` |
| MySQL | 3 | `003_maintenance.sql` | shared original | `9e2dbeb0d3d71b6ef76a8c069285b03d1a15e008c6285cc85b2d06ba8ca1218b` |

The original three files remain immutable. The resolver contains a closed registration list; no environment variable can select a directory or rewrite SQL. It verifies the configured engine against the actual server family/version before migration SQL executes.

## Integrity and lineage rules

The complete expected plan is resolved and checksummed before applying outstanding work. Existing history must be an ordered prefix of that plan, use the exact registered identities and checksums, and describe the tables actually present at that prefix. Unknown identities, malformed or changed checksums, mixed MariaDB/MySQL baselines, missing intermediate migrations, and non-empty untracked schemas are rejected. Historical records are never repaired automatically.

MariaDB remains the default when `SQL_DATABASE_ENGINE` is absent. MySQL requires explicit `SQL_DATABASE_ENGINE=mysql`. Both continue to require a loopback host, a dedicated `football_scores_test_*` database and the isolation flag.

## Migrations 002 and 003 audit

The shared migrations deliberately retain `LONGTEXT` plus enforced `JSON_VALID` checks. MySQL 8.4 supports `LONGTEXT`, `CHECK`, `ENUM`, `DATETIME(6)`, `BINARY(16)`, unsigned integers, explicit ASCII/UTF-8 collations, ordinary secondary indexes and InnoDB. No reserved identifier conflict was found. The arithmetic, lease-expiration and reservation-expiration checks are valid MySQL expressions and are not weakened.

Actual MySQL integration must still demonstrate valid JSON acceptance, invalid JSON rejection, lifecycle `CHECK` enforcement, UTC default behavior independent of session timezone and six-digit column precision. Those assertions are in the database integration runner but have not yet executed successfully in CI.

## Partial DDL failure recovery

MySQL and MariaDB DDL can auto-commit. A failure after schema mutation but before its history insert is intentionally detected as a schema/history mismatch on the next run. For disposable CI only, destroy and recreate the entire test database, recreate the synthetic migration/runtime users, and rerun the registered plan. Do not delete tables, edit migration history or retry a hosted database manually. Hosted recovery requires a reviewed backup/restore decision and separate authorization.

## CI acceptance

Both pinned lanes must start from independent disposable databases, execute their exact registered history twice, reject tampering and mixed lineage, and retain all existing adapter, quota, concurrency, cache, outage, capacity and backup/restore assertions. A restored database must match the engine-specific history, row counts and representative payload digest.

## G3.7 integration-session correction

The first corrected MySQL migration run proved the engine-specific baseline and both shared migrations, then exposed a harness-only session defect: a newly acquired direct-test connection asserted `READ-COMMITTED` without setting it and therefore observed MySQL's `REPEATABLE-READ` default. The production pool already initializes and verifies every physical connection; it was not changed.

The isolated integration harness now initializes every acquired connection independently. It verifies the actual engine/version and selected disposable database, then configures UTC, `READ COMMITTED`, the engine-specific strict SQL mode, MariaDB InnoDB strict mode where supported, and a five-second lock timeout before use. Failed initialization destroys the connection. Transactional fixtures roll back on failure and all acquired connections release in `finally` blocks.

CI now sets and verifies a bounded server `wait_timeout` below the harness pool's client-side idle eviction, records the original and replacement connection identifiers, and requires a usable newly initialized connection after the server terminates the idle connection. MySQL also clears disposable operational rows after the build, separates the build quota scope, and resets the ready loopback mock before cold load.

The MySQL timestamp assertion runs with a deliberately non-UTC session and uses database-side microsecond comparison plus `DATE_FORMAT(...%f)`. It verifies both the generated UTC default and an exact known six-digit timestamp round trip before restoring UTC and deleting temporary history rows.

## G3.10 reserved-alias correction

Both independent MySQL 8.4.7 executions reached the timestamp metadata query and rejected its unquoted `precision` alias with `ER_PARSE_ERROR` because `PRECISION` is reserved. The harness now uses the explicit non-reserved alias `datetime_precision`, requires exactly one metadata record, converts its value numerically and requires six fractional digits. A successful MySQL direct-harness report records the metadata row count and value, database-side UTC difference, exact microsecond round trip, temporary-row cleanup and restored session verification before adapter contracts begin.

The related integration, adapter, capacity, restore and session-helper SQL aliases were compared with the MySQL 8.4 reserved-word list. No other definite alias collision was found; descriptive underscore-delimited aliases remain unchanged. Actual MySQL execution is still required to validate the corrected query and downstream stages.

## G3.11 synthetic-provider workflow alignment

Both corrected MySQL runs passed migrations, direct timestamp verification, adapter contracts and the production build, then failed closed at cold load because their `mysql84-*` quota scopes did not satisfy the existing isolated-CI `mariadb-m3-` prefix policy. The workflow now uses distinct compatible scopes: `mariadb-m3-mysql84-ci` at runtime and `mariadb-m3-mysql84-build` during the build. The production policy is unchanged.

Executable tests parse the actual MariaDB and MySQL workflow YAML, merge job-level environment values with the relevant build-step override, and submit all four effective environments to `syntheticProviderPolicy()`. They also preserve rejection coverage for the obsolete MySQL scopes, production scopes, real provider origins, conflicting keys, non-synthetic credentials and missing isolation authorization.

# Private Cloud SQL migration design

The loopback-only `scripts/mariadb-migrate.mjs` guard remains unchanged. Hosted migration uses a new Cloud Run Job entry point that reuses the registered migration plan, checksum and history validation code.

## Required controls

1. Require an explicit `google-development` authorization mode and exact allowlisted project, instance connection name and database name.
2. Use a dedicated job service account and migration DB user; one task, parallelism one, bounded timeout, retries zero initially.
3. Attach the exact Cloud SQL instance; verify MySQL family, managed 8.4 major, database identity, empty/prefix-consistent history and all immutable checksums before DDL.
4. Acquire a database advisory lock scoped to migrations. Abort if unavailable.
5. Apply only the closed registered plan. Revalidate tables/history after every migration and detect partial-DDL divergence.
6. Emit sanitized project/instance hashes, engine/version, migration identities/checksums, timings and outcome; never SQL credentials.
7. Make the job IAM-invoked only. Never expose HTTP migration endpoints or run migrations at app startup.

Restore is a separate job/runbook and never a recovery side effect. Production migrations require a distinct policy and approval.

Tests must cover rejected project/instance/database, missing authorization, wrong engine, mixed history, changed checksum, concurrent invocation, timeout, partial-DDL mismatch, log sanitization and successful disposable MySQL execution in CI.

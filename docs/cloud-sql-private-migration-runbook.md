# Cloud SQL private migration runbook

> Before connecting, the migration job reads the default service-account email from `metadata.google.internal` with `Metadata-Flavor: Google` and matches the exact approved migration service account. A mismatch, redirect, timeout, malformed response, or unavailable metadata service stops execution before database access.

The local `db:mariadb:migrate` command remains loopback-only. Hosted development uses `db:cloudsql:migrate` inside the private `migration` Cloud Run Job image only.

Required matching values include `CLOUD_SQL_HOSTED_DEVELOPMENT_AUTHORISED=true`, exact project, instance, `/cloudsql/<project>:<region>:<instance>` Unix socket, `football_scores_dev_*` database, `CLOUD_RUN_JOB`, expected non-superuser migration user (`MYSQL_USER === CLOUD_SQL_EXPECTED_MIGRATION_USER`), optional/approved service account identity, `CLOUD_RUN_TASK_COUNT=1` / `CLOUD_RUN_TASK_INDEX=0`, explicit `mysql` provider/engine, and dedicated secret. Conflicting local/Hostinger authorization flags, TCP `MYSQL_HOST`/`MYSQL_PORT`, and Supabase variables are rejected.

The runner verifies MySQL 8.4, selected database, and `CURRENT_USER()`, configures and verifies UTC, `READ COMMITTED`, `STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION`, and five-second lock wait, then acquires `GET_LOCK` on the single connection retained through preflight and execution. It validates initial history and checksums, applies only the closed `mysql` migration plan, and revalidates `information_schema.TABLES` and `schema_migrations` after every applied migration to detect partial-DDL divergence immediately. Logs emit SHA-256 project/instance hashes, server version, migration identities/checksums, and timings—never credentials. Lock release and connection close always execute in `finally`.

Cloud Run Job template (`deploy/google-cloud/migration-job.template.yaml`): `taskCount: 1`, `parallelism: 1`, `maxRetries: 0`, `timeoutSeconds: "900"`, dedicated service account, exact instance attachment, and Secret Manager reference. Execute only after an approved operator compares the rendered template to the approval record. Recovery uses an isolated restore, never history repair.

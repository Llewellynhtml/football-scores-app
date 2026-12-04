# Cloud SQL connection runbook (preparation only)

No resource or connection is authorized by this runbook.

Official references: [Cloud Run connection path](https://cloud.google.com/sql/docs/mysql/connect-run), [connection pooling and retry guidance](https://cloud.google.com/sql/docs/mysql/manage-connections), and [MySQL 8.4 row-alias upserts](https://dev.mysql.com/doc/refman/8.4/en/insert-on-duplicate.html).

1. Copy values from `.env.cloudsql.example` into the future Cloud Run service configuration; use Secret Manager for the password.
2. Attach exactly one approved Cloud SQL instance to the service. Do not expose its public address merely to support Cloud Run.
3. Grant the runtime service account only Cloud SQL Client and secret access required for this service.
4. Create separate migration and runtime database users. The runtime user receives only required `SELECT`, `INSERT`, `UPDATE`, and `DELETE` privileges.
5. Run the migration container as a one-task, zero-retry private job with the migration user.
6. At startup, require MySQL 8.4 identity and verify UTC, READ COMMITTED, strict SQL mode and lock timeout.
7. Keep Cloud Run max instances at three initially, giving a planned upper pool budget of 15 connections.
8. Validate readiness, cache fencing, quota, restart, outage and recovery with synthetic provider traffic only.

For local/CI TCP, use loopback and `SQL_DATABASE_ENGINE=mysql`; never reuse hosted credentials. For external TCP, supply a trusted CA through a secret and retain `rejectUnauthorized=true`. Managed Unix sockets and external TLS TCP are deliberately separate modes.

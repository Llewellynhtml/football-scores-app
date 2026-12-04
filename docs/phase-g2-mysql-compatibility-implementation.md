# Phase G2 — MySQL 8.4 compatibility implementation

## Baseline

Implementation began on `feat/phase1b-persistent-football-cache` at `fe958521e35cd75f481ec3d00c59a929a69523fa`. Migration SHA-256 values before implementation:

- `001`: `B1D4DD0A3F19ABC76B153EB15322B09B763432BA2CD3E487B171CE4C3DBB9151`
- `002`: `14EBF7F03AF20D198AF541C8E21D0DD2C0D916CF39780C9BB57206E1AE5B55A4`
- `003`: `9E2DBEB0D3D71B6EF76A8C069285B03D1A15E008C6285CC85B2D06BA8CA1218B`

## Implemented

- Explicit, fail-closed MariaDB 11.8/MySQL 8.4 identity profiles.
- Engine-specific strict session modes without MySQL’s removed `NO_AUTO_CREATE_USER`.
- TCP and Cloud SQL Unix socket validation, including TLS verification for non-loopback TCP.
- MySQL row-alias upserts for leases, cache and usage aggregation; MariaDB retains its validated `VALUES()` SQL.
- Executable regression assertions for engine, session, connection and SQL selection.
- Separate pinned `mysql:8.4.7` workflow with synthetic identities, full adapter/application load path and isolated restore.
- Generalized existing local scripts without relaxing loopback, database-name or mock-provider guards.

## Evidence boundary

Local unit/static verification is database-independent. The MySQL workflow is prepared but has not run remotely, so MySQL migrations, row-alias execution, constraints, concurrency, backup and restoration remain unverified against an actual server. Cloud SQL managed-service compatibility remains a later, separately approved stage even after containerized MySQL passes.

## Local verification

- `npm ci`: passed; 370 packages audited, zero vulnerabilities.
- ESLint and TypeScript: passed.
- Automated tests: 73/73 passed, including five new executable compatibility tests.
- Contaminated-environment test run: 73/73 passed after the runner removed inherited database/provider configuration.
- Full, production-only and high-severity npm audits: zero vulnerabilities.
- Workflow YAML lint: passed for both MariaDB and MySQL workflows.
- Modified JavaScript syntax and `git diff --check`: passed.
- Migration SHA-256 values after implementation exactly match the baseline above.

The official MySQL 8.4 grammar confirms the `VALUES (...) AS incoming ON DUPLICATE KEY UPDATE` form, and Cloud SQL documents the `/cloudsql/INSTANCE_CONNECTION_NAME` socket path. These source-level checks do not replace executing the prepared workflow.

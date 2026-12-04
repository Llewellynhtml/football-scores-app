# Cloud SQL MySQL 8.4 compatibility audit

Target: Cloud SQL MySQL 8.4 LTS. Google currently documents MySQL 8.4 support; pin the exact available minor during provisioning. See [database versions](https://cloud.google.com/sql/docs/mysql/db-versions).

## Findings

| Area | Classification | Finding/action |
|---|---|---|
| InnoDB, explicit charsets/collations | Compatible | All three migrations use deterministic engines/collations |
| `DATETIME(6)`, `UTC_TIMESTAMP(6)`, `UTC_DATE`, `TIMESTAMPADD/DIFF` | Corrected; integration pending | MySQL baseline uses the required parenthesized `DEFAULT (UTC_TIMESTAMP(6))`; retain DB-clock identity and UTC session setting |
| `LONGTEXT CHECK(JSON_VALID(payload))` | Requires integration testing | Both engines support the pattern; test enforcement and invalid payload rejection |
| `BINARY(16)`, `ENUM`, unsigned integers, boolean alias | Compatible | Validate metadata and driver conversions on 8.4 |
| `CHECK` lifecycle/aggregate constraints | Requires integration testing | Never remove constraints; execute invalid-state tests on both engines |
| `SELECT ... FOR UPDATE`, transactions, READ COMMITTED | Compatible | Preserve stable quota-lock ordering and short transactions |
| `INSERT IGNORE` | Compatible | Test warnings/affected-row semantics |
| `ON DUPLICATE KEY UPDATE ... VALUES(col)` | Implemented; integration pending | MySQL profile uses row aliases for lease, cache and usage upserts; MariaDB retains validated `VALUES()` expressions |
| `UPDATE/DELETE ... ORDER BY ... LIMIT` | Requires integration testing | Verify bounded maintenance on MySQL 8.4 |
| `SET SESSION innodb_strict_mode` and readback | Implemented; integration pending | MariaDB sets/verifies it; MySQL uses its native strict transactional profile without relying on that MariaDB session variable |
| SQL mode containing `NO_AUTO_CREATE_USER` | Corrected | MySQL profile uses `STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION` |
| `@@session.transaction_isolation` | Requires integration testing | Verify Cloud SQL exposure; avoid version-specific aliases |
| Migration checksums | Implemented; integration pending | Original `001`–`003` remain frozen. MySQL has a distinct registered baseline identity/checksum while `002` and `003` remain shared |
| mysql2 password connection | Compatible | Initial Cloud SQL approach: DB password from Secret Manager plus attached Unix socket |
| Host-based pool config | Implemented; integration pending | Strict TCP or Cloud SQL Unix socket modes; external TCP requires verified CA |
| Backup scripts | Requires modification | Add MySQL client/Cloud SQL export and restore path; keep MariaDB scripts intact |

## Operation inventory

The adapter uses guarded lease upserts, owner verification under row lock, persistent cache upserts, attempt reservation/dispatch/finalisation, boolean aggregate counts, quota aggregate upserts and bounded cleanup. Each belongs in the shared adapter contract. MySQL-specific SQL must not be selected by server-version guessing; use an explicit `MYSQL_ENGINE=mariadb|mysql84` configuration validated at startup.

## Preservation strategy

1. Freeze migrations `001`–`003` and the validated MariaDB CI lane; use the registered MySQL-specific baseline for its expression-default syntax.
2. Add an engine/session profile behind the existing persistence interface.
3. Add socket-path configuration without changing existing TCP defaults.
4. Replace deprecated upserts only through tested dialect helpers (or a MySQL-specific adapter), preserving lease fencing and finalisation semantics.
5. Add new schema only as migration `004+`; never mutate applied SQL.
6. Require the complete dual-engine matrix before provisioning Cloud SQL.

## Authentication and recovery

For the proof, use a restricted MySQL user/password stored in Secret Manager and Cloud Run’s Cloud SQL attachment. IAM database authentication is a later hardening option requiring explicit connector/token lifecycle testing. Automated/on-demand backups and point-in-time recovery are platform features, but isolated restore must be rehearsed; see [Cloud SQL backups](https://cloud.google.com/sql/docs/mysql/backup-recovery/backups) and [backup options](https://cloud.google.com/sql/docs/mysql/backup-recovery/backup-options).

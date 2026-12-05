# Database engine configuration

`DATABASE_PROVIDER=mysql` continues to select the MySQL-compatible persistence interface. `SQL_DATABASE_ENGINE` selects its explicit dialect and server contract:

- omitted or `mariadb`: MariaDB 11.8.x, preserving existing deployments;
- `mysql`: MySQL 8.4.x only.

Every newly initialized pooled connection reads `VERSION()` and `@@version_comment`. A family/version mismatch is fatal; there is no automatic fallback or cross-database quota state.

## Session profiles

Both profiles set UTC, READ COMMITTED, a five-second default lock wait and strict transactional SQL. MariaDB also sets/verifies `innodb_strict_mode` and retains its validated `NO_AUTO_CREATE_USER` mode. MySQL omits the removed mode and uses `STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION`.

## Connection modes

`MYSQL_CONNECTION_MODE=tcp` is the backward-compatible default. It requires `MYSQL_HOST`; non-loopback TCP additionally requires `MYSQL_SSL_CA` and certificate verification. Cloud SQL uses `cloudsql-unix`, forbids host/port, and requires an exact pair:

```env
INSTANCE_CONNECTION_NAME=PROJECT_ID:REGION:INSTANCE_NAME
INSTANCE_UNIX_SOCKET=/cloudsql/PROJECT_ID:REGION:INSTANCE_NAME
```

The instance connection name is limited to 85 characters to stay inside Cloud Run's Linux Unix-socket path limit.

Pool defaults remain five connections, two idle, 10-second idle lifetime, queue 50, and five-second connect/acquisition bounds.

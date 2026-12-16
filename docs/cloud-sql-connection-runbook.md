# Cloud SQL connection runbook

## Implemented configuration contract

```env
DATABASE_PROVIDER=mysql
SQL_DATABASE_ENGINE=mysql
MYSQL_CONNECTION_MODE=cloudsql-unix
INSTANCE_CONNECTION_NAME=<PROJECT_ID>:europe-west1:<INSTANCE_ID>
INSTANCE_UNIX_SOCKET=/cloudsql/<PROJECT_ID>:europe-west1:<INSTANCE_ID>
MYSQL_DATABASE=<DATABASE>
MYSQL_USER=<RUNTIME_USER>
MYSQL_PASSWORD=<SECRET_REFERENCE>
```

Do not use obsolete `MYSQL_ENGINE` or `MYSQL_SOCKET_PATH` placeholders. The application rejects simultaneous TCP/socket configuration and requires exact socket identity. External non-loopback TCP requires verified TLS/CA configuration.

## Managed attachment development path

1. Create explicit Enterprise MySQL 8.4 zonal instance after approval; record actual minor and limits.
2. Enable public IP for the managed Cloud Run attachment but add no broad authorized network. Attach the exact instance to the service/job.
3. Grant its service account Cloud SQL Client and individual secret access.
4. Store runtime/migration users in separate secrets and grant least-privilege SQL permissions.
5. Deploy with second-generation Cloud Run execution environment where supported and the exact socket path.
6. On startup, verify database identity, engine/major, UTC, READ COMMITTED, strict SQL mode and five-second lock wait. Destroy a connection that fails initialization.

The Unix socket is an embedded Cloud SQL Auth Proxy path, not private IP. A private-only instance requires private services access and Cloud Run VPC reachability through Direct VPC egress or a connector. MySQL 8.4 proxy clients may require `allowPublicKeyRetrieval=true`; verify the Node driver/managed attachment behavior during hosted testing before changing configuration.

References: [Cloud Run connection](https://cloud.google.com/sql/docs/mysql/connect-run), [Auth Proxy](https://cloud.google.com/sql/docs/mysql/sql-proxy).

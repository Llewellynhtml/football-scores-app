# Cloud Run container runbook

## Local build (when Docker is available)

```powershell
docker build --target application --build-arg SOURCE_REVISION=<COMMIT> -t football-app:g5 .
docker build --target migration --build-arg SOURCE_REVISION=<COMMIT> -t football-migration:g5 .
docker build --target synthetic-provider --build-arg SOURCE_REVISION=<COMMIT> -t football-synthetic:g5 .
```

Do not pass credentials as build arguments. The `builder` stage uses loopback-only synthetic configuration (`FOOTBALL_PERSISTENCE_ENABLED=false`) and creates `/app/public` before copying standalone output, so builds succeed cleanly without external API-Football calls or pre-existing static files.

- `application`: runs `node server.js` as numeric non-root UID/GID `1001:1001`, honors `PORT`, binds `HOSTNAME=0.0.0.0`, packages standalone server, `.next/static`, and `public`.
- `migration`: runs `node scripts/cloud-sql-migrate.mjs` as numeric non-root UID/GID `1001:1001` with `npm ci --omit=dev` and only the registered migration library and immutable SQL directories.
- `synthetic-provider`: runs `node scripts/synthetic-provider-service.mjs` as numeric non-root UID/GID `1001:1001` with zero npm runtime dependencies.

`/api/health` is dependency-free liveness with `Cache-Control: no-store`. `/api/ready` performs a bounded 3-second database check, fails closed with sanitized `503` (`not-configured` or `unavailable`) during missing config, outage, or shutdown, and never leaks credentials or raw errors.

`SIGTERM`/`SIGINT` are handled via `src/instrumentation.ts` -> `src/instrumentation-node.ts` -> `src/lib/node-lifecycle.ts`, marking shutdown state (flipping `/api/ready` to `503`), closing the MySQL pool within an 8-second ceiling, and exiting nonzero on timeout or close failure.

Cloud Run should use `gen2` initially. Confirm the actual Cloud SQL CA option before deployment because execution-environment support differs. The manual `.github/workflows/container-integration.yml` workflow verifies non-root execution, OCI metadata, excluded files, non-default port binding, readiness failure/recovery, `SIGTERM` shutdown, private Unix-socket migration, synthetic-provider auth rejection, and the 200/40 dual-instance load/restart/outage/recovery workload before G6.

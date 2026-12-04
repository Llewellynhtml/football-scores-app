# Google Cloud target architecture

## Selected development topology

```text
Browser -> Cloud Run (Next.js) -> Cloud SQL MySQL 8.4 (authoritative)
             |       |                     ^
             |       +-> Secret Manager    |
             +-> Firebase RTDB (derived) <- Cloud Run publisher job
Cloud Scheduler -> private Cloud Run Jobs -> API-Football
GitHub Actions -> Artifact Registry -> approved deployment workflow
```

All compute and Cloud SQL resources should initially be co-located in `europe-west1`. This is a cost/maturity baseline, not a latency claim for South African users; measure `africa-south1` and European latency before production.

## Proposed configuration register

| Resource | Development value | Production decision |
|---|---|---|
| Cloud Run app | Node 22, 1 vCPU, 512 MiB, concurrency 20, min 0, max 3, timeout 30 s | Load-test memory, concurrency and max instances |
| Cloud SQL | MySQL 8.4, Enterprise, `db-f1-micro`, zonal, 10 GiB SSD | HA and dedicated-core sizing required |
| DB pool | 5 connections per instance, 5 s acquisition timeout | Keep `max instances × pool` inside DB headroom |
| Runtime identity | dedicated `<app-sa>` | least privilege only |
| Job identities | separate migration, maintenance and publisher SAs | no shared broad SA |
| Secrets | Secret Manager references, never image/env files | rotation runbook required |
| Firebase | derived `/live/v1` projection | App Check and authenticated private paths |

Placeholder environment names: `DATABASE_PROVIDER=mysql`, `MYSQL_ENGINE=mysql84`, `MYSQL_SOCKET_PATH=/cloudsql/<PROJECT>:<REGION>:<INSTANCE>`, `MYSQL_DATABASE=<DB>`, `MYSQL_USER=<RUNTIME_USER>`, `MYSQL_PASSWORD=<SECRET>`, `API_FOOTBALL_BASE_URL=<APPROVED_URL>`, `API_FOOTBALL_KEY=<SECRET>`, `FIREBASE_DATABASE_URL=<URL>`, `GOOGLE_CLOUD_PROJECT=<PROJECT>`.

## Security and reliability boundaries

- Cloud SQL is authoritative for cache leases, quota, attempts, outbox and relational state. Firebase never coordinates quota.
- Public Cloud Run ingress serves the site; migration, maintenance, publishing and diagnostics remain IAM-authenticated.
- GitHub Actions uses Workload Identity Federation, not service-account keys.
- Cloud Run attaches the Cloud SQL instance and uses its Unix socket; add `socketPath` support rather than exposing a public DB endpoint.
- Use separate migration and runtime DB users. Runtime receives DML only on required tables; migration receives bounded DDL.
- Set max instances so pool capacity is deterministic: proposed `3 × 5 = 15` connections.
- Cloud Run/Cloud SQL documentation notes a maximum of 100 Cloud SQL connections per container instance; the application limit is intentionally much lower. See [connect Cloud Run to Cloud SQL](https://cloud.google.com/sql/docs/mysql/connect-run).

## Data flow

1. Request checks persistent cache.
2. On miss, the DB lease and quota transaction authorizes one provider request.
3. Validated provider data is stored in Cloud SQL.
4. Live changes append an outbox event in the same transaction.
5. A private publisher job writes versioned compact projections to Firebase.
6. Clients listen to permitted projections and fall back to cached HTTP when stale.

Reference documentation: [Cloud Run](https://cloud.google.com/run/docs), [Cloud SQL for MySQL](https://cloud.google.com/sql/docs/mysql), [Secret Manager](https://cloud.google.com/secret-manager/docs), [Firebase Realtime Database](https://firebase.google.com/docs/database).

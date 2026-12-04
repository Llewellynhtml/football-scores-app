# Google Cloud target architecture

```text
Browser -> Cloud Run Next.js -> Cloud SQL MySQL 8.4 (authority)
                 |                         ^
                 +-> Firebase RTDB         | transactional outbox
Scheduler -> private Cloud Run Jobs -------+
GitHub Actions --WIF--> Artifact Registry / approved deployment
Secrets -> Secret Manager; telemetry -> Logging/Monitoring
```

Cloud SQL owns cache, distributed leases, quota, attempts, business records and outbox. Firebase contains versioned compact projections only and never coordinates provider quota. Migration, ingestion, maintenance and publishing are separate authenticated jobs with separate identities. No migration runs at application startup.

All development resources should begin in `europe-west1`. Compare end-user latency with `africa-south1` before production; none has yet been measured.

## Connection budget

Stable app ceiling is `3 instances × 5 = 15`. A rollout can temporarily create two revisions at that ceiling: 30. Reserve two connections each for migration, ingestion, maintenance and publisher jobs, plus five for administration: planned worst case 43. Jobs should not overlap and their pools are capped at two. Confirm actual `max_connections`; require 30% unused headroom and reduce max instances if necessary.

## Connectivity

Use `MYSQL_CONNECTION_MODE=cloudsql-unix`, `INSTANCE_CONNECTION_NAME`, and `INSTANCE_UNIX_SOCKET=/cloudsql/<project>:<region>:<instance>`. The managed attachment is authenticated and encrypted. A Unix socket does not imply private IP. For the proof, use the attachment over public IP without broad authorized networks. Private IP requires private services access plus Direct VPC egress or a Serverless VPC Access connector.

The runtime identity gets Cloud SQL Client and access only to its approved secrets. Runtime and migration database users remain separate.

References: [connect Cloud Run](https://cloud.google.com/sql/docs/mysql/connect-run), [connection options](https://cloud.google.com/sql/docs/mysql/connection-options), [security](https://cloud.google.com/sql/docs/security-best-practices).

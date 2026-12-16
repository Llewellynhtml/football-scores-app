# Phase G4 infrastructure selection

Assessment date: 2026-12-04. Documentation only; no Google Cloud resource was created.

## Decision

Adopt Cloud Run, Cloud SQL for MySQL 8.4, Cloud Run Jobs, Scheduler, Secret Manager, Artifact Registry and Google observability for the future development proof. Cloud SQL remains authoritative; Firebase Realtime Database is a derived live projection only. Preserve MariaDB compatibility and Supabase.

Use `europe-west1` for the first development proof because Cloud Run, Cloud SQL and Firebase RTDB can be colocated in Belgium. `africa-south1` supports Cloud Run and Cloud SQL, but Firebase RTDB does not list Johannesburg. This is a topology decision, not measured latency evidence.

## Evidence boundary

Phase G3 proved containerized MariaDB 11.8 and MySQL 8.4.7 compatibility, not managed Cloud SQL compatibility. All 86 tests and all three workflows passed; full and production npm audits reported zero vulnerabilities. Evidence artifacts expire 2026-12-18 and must be retained outside GitHub before then:

- MariaDB run `47329524990`, artifact `15838362295`
- MySQL push run `47329524959`, artifact `15839536124`
- independent MySQL PR run `47329533046`, artifact `15839096826`

## Development candidate

- project display name `Football Scores Dev`; project ID `football-scores-dev` only if available
- Cloud Run: Node 22, 1 vCPU, 512 MiB, request billing, min 0, max 3, concurrency 20, timeout 30 seconds
- Cloud SQL: explicit Enterprise, MySQL 8.4, zonal `db-f1-micro`, 10 GiB SSD, bounded growth, backups/PITR confirmed before creation
- application pool: five; bounded queue/acquisition; UTC, READ COMMITTED, strict SQL mode, five-second lock wait
- public Cloud SQL IP plus Cloud Run's managed Cloud SQL attachment is the simplest secure proof candidate; do not authorize arbitrary client networks. Private IP is a later option requiring VPC connectivity.

Shared-core is not covered by the Cloud SQL SLA and is not a production recommendation. MySQL 8.4's exact managed minor must be observed after creation; it cannot be pinned to the CI image patch.

## Decision gates

GO for G5 implementation work that creates container/job/policy code and tests locally. NO-GO for resource provisioning until billing/credit eligibility, project ID, region, deletion date, IAM principals, backup policy and explicit infrastructure approval are recorded.

Sources: [Cloud SQL versions](https://cloud.google.com/sql/docs/mysql/db-versions), [Cloud SQL regions](https://cloud.google.com/sql/docs/mysql/region-availability-overview), [Cloud Run regions](https://cloud.google.com/run/docs/locations), [Firebase RTDB locations](https://firebase.google.com/docs/database/locations), [Cloud SQL pricing](https://cloud.google.com/sql/pricing).

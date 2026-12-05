# IAM, Workload Identity Federation, Deployment Approval, and Lifecycle Placeholders

> Non-executed placeholder template for future G6 development proof. Never commit real project IDs, principal emails, pool IDs, or secret payloads.

## 1. Workload Identity Federation (GitHub Actions OIDC)

- Workload Identity Pool: `projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/<WIF_POOL>`
- OIDC Provider: `https://token.actions.githubusercontent.com`
- Attribute mapping:
  - `google.subject=assertion.sub`
  - `attribute.repository=assertion.repository`
  - `attribute.ref=assertion.ref`
  - `attribute.environment=assertion.environment`
- Attribute condition (all three required):
  - `assertion.repository == "Llewellynhtml/football-scores-app"`
  - `assertion.ref == "refs/heads/<APPROVED_BRANCH>"`
  - `assertion.environment == "<APPROVED_ENVIRONMENT>"`
- Principal binding on `<DEPLOY_SERVICE_ACCOUNT>`:
  - `roles/iam.workloadIdentityUser` bound only to the attribute-conditioned principalSet above.
- Long-lived JSON service account keys: **forbidden**.

## 2. Least-Privilege IAM Permission Matrix (Placeholders)

| Identity | Scope | Roles / Grants | Explicitly Excluded |
|---|---|---|---|
| `<DEPLOY_SERVICE_ACCOUNT>` | `<REPOSITORY>`, named Cloud Run services/jobs, approved runtime SAs | `roles/artifactregistry.writer`, `roles/run.developer` (named resources), `roles/iam.serviceAccountUser` (approved runtime SAs only) | `Owner`, `Editor`, project-wide secret access, Cloud SQL admin, IAM admin |
| `<APP_SERVICE_ACCOUNT>` | Project / `<RUNTIME_DB_SECRET>` / `<SYNTHETIC_PROVIDER_KEY_SECRET>` / `<SYNTHETIC_SERVICE>` | `roles/cloudsql.client`, `roles/logging.logWriter`, `roles/secretmanager.secretAccessor` (individual secrets only), `roles/run.invoker` (on `<SYNTHETIC_SERVICE>` only) | Migration DB secret, Cloud SQL admin, DDL grants |
| `<MIGRATION_SERVICE_ACCOUNT>` | Project / `<MIGRATION_DB_SECRET>` | `roles/cloudsql.client`, `roles/logging.logWriter`, `roles/secretmanager.secretAccessor` (on `<MIGRATION_DB_SECRET>` only) | Runtime DB secret, provider secrets, public invocation |
| `<SYNTHETIC_SERVICE_ACCOUNT>` | `<SYNTHETIC_PROVIDER_KEY_SECRET>` | `roles/logging.logWriter`, `roles/secretmanager.secretAccessor` (on `<SYNTHETIC_PROVIDER_KEY_SECRET>` only) | Cloud SQL access, real API-Football credentials |
| `<TEST_OPERATOR_SERVICE_ACCOUNT>` | `<SYNTHETIC_SERVICE>` | `roles/run.invoker` (on `<SYNTHETIC_SERVICE>` only) | Database access, secret payload access, deployment |

## 3. Explicit Deployment Approval Controls

- GitHub Actions deployment workflow (future G6) must run only via `workflow_dispatch` targeting `<APPROVED_ENVIRONMENT>` with required human reviewer approval.
- Deployments must reference immutable Artifact Registry image digests (`@sha256:...`), never mutable tags.
- Private migration job execution requires separate operator verification against the approval record; never trigger migrations from application startup or HTTP routes.
- No CI workflow may create projects, enable billing, provision Cloud SQL, or modify IAM bindings.

## 4. Resource Lifecycle Controls

- Every provisioned resource carries labels: `environment=development`, `lifecycle-owner=<OWNER>`, `delete-after=<YYYY-MM-DD>`.
- Billing alerts configured at `$5` (warning) and `$10` (action) before any resource is created (alerts are early warnings, not hard spend caps).
- Mandatory teardown order at proof end:
  1. Disable Cloud Scheduler jobs (if any).
  2. Remove unauthenticated / test access from Cloud Run services.
  3. Capture sanitized acceptance evidence outside GitHub before artifact expiry.
  4. Delete Cloud Run services, jobs, and non-retained Artifact Registry images.
  5. Delete Cloud SQL instance (stopping alone still incurs storage/backup charges).
  6. Delete unused secrets/versions and verify zero remaining billable resources.

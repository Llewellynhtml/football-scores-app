# Cloud infrastructure cost analysis

Estimate date: 2026-12-03; currency USD, before tax. Prices vary by region/usage and must be confirmed in the calculators before provisioning. Selected estimate region: Belgium (`europe-west1`).

## Budget development estimate

| Item | Assumption | Approx/month |
|---|---|---:|
| Cloud SQL compute | Enterprise shared-core `db-f1-micro`, $0.0105/hour × 730 | $7.67 |
| Cloud SQL SSD | 10 GiB × about $0.17/GiB-month | $1.70 |
| Cloud SQL backups | example 5 GiB × about $0.08/GiB-month | $0.40 |
| Cloud Run app/jobs | low traffic inside applicable free allocation | $0–$2 |
| Scheduler | up to three jobs under published free allowance; otherwise $0.10/job-month | $0–$1 |
| Artifact Registry | under 0.5 GiB free; then about $0.10/GiB-month | $0–$1 |
| Secret Manager | within six active versions/10k accesses, otherwise metered | $0–$1 |
| Firebase RTDB | within Blaze no-cost storage/download allowances | $0–$2 |
| Logging/network | controlled retention and low traffic | $0–$3 |
| **Planning total** | not a quote | **$9.77–$19.77** |

At the low estimate, confirmed $20 credit is approximately two months; at the high estimate, about one month. Taxes and unsupported promotional-credit exclusions can reduce coverage. Budget alerts are notifications, not hard limits.

Pricing sources: [Cloud SQL](https://cloud.google.com/sql/pricing), [Cloud Run](https://cloud.google.com/run/pricing), [Scheduler](https://cloud.google.com/scheduler/pricing), [Artifact Registry](https://cloud.google.com/artifact-registry/pricing), [Secret Manager](https://cloud.google.com/secret-manager/pricing), [Firebase usage/billing](https://firebase.google.com/docs/database/usage/billing).

## Production scenarios

- Economy/non-HA shared core: roughly $28–$40/month plus traffic/services; no strong SLA basis.
- Dedicated/HA production: commonly exceeds $100/month once dedicated compute, standby, backups and egress are included. Obtain a calculator quote after load testing.
- Aiven Developer is advertised from about $5/month but is a limited, separately billed external service; Hobbyist starts higher. Verify region/features at purchase time.

## Idle-cost and deletion controls

Cloud SQL compute bills while running and storage/backups remain billable while retained. Minimum-zero Cloud Run usually scales to zero; images, secrets, Firebase storage, logs and Scheduler jobs may still accrue charges (paused Scheduler jobs can remain billable). Before a proof: create budgets/alerts and labels. At completion: export only approved data, delete Cloud Run revisions/services/jobs, Scheduler jobs, images, secrets/versions, Firebase test data and finally the Cloud SQL instance/backups after explicit confirmation. Verify the billing report reaches expected residual cost.

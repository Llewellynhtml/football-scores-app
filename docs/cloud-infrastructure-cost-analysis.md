# Cloud infrastructure cost analysis

Estimate date: 2026-12-04, USD before tax, not a quote. Confirm values in the calculator and billing account before provisioning. A budget alert is not a cap.

| Scenario | Cloud SQL | Other low-volume services | Planning total |
|---|---:|---:|---:|
| seven-day proof | ~$2.20 compute + ~$0.40 prorated SSD/backup | $0–$2 | **$2.60–$4.60** |
| 30-day development | ~$7.67 compute + ~$1.70 SSD + $0–$1 backup/PITR | $0–$6 | **$9.37–$16.37** |

The seven-day $5 target depends on bounded traffic and immediate deletion after evidence capture. The $10 monthly alert will probably fire during a full month and is early warning. The reported $20 credit is not assumed eligible until Billing confirms balance, expiry and SKU eligibility.

| Production scenario | Concept | Monthly planning range |
|---|---|---:|
| economy | single-zone small instance after load testing | $35–$80 |
| dedicated | zonal dedicated-core plus backups | $70–$140 |
| HA | regional HA dedicated-core and replicated storage | $140–$300+ |

These are decision envelopes, not quotes. Shared-core `db-f1-micro` has no Cloud SQL SLA and is not a production recommendation.

Cloud SQL compute/storage charges while provisioned; when stopped, storage/backups remain. Cloud Run min-zero and jobs charge on execution, but network can charge. Stored images, secret versions/accesses, logs, Scheduler and Firebase storage/downloads can charge while the app is idle. A VPC connector can add idle cost; the proof's public-IP managed attachment avoids it. Taxes depend on billing-account treatment and are unknown.

Published references show `db-f1-micro` at $0.0105/hour and SSD around $0.17/GiB-month on the selected display. Firebase Blaze retains 1 GiB storage and 10 GiB/month RTDB downloads without charge. Sources: [Cloud SQL](https://cloud.google.com/sql/pricing), [Cloud Run](https://cloud.google.com/run/pricing), [Firebase](https://firebase.google.com/docs/database/usage/billing).

# Cloud Run Jobs and Scheduler plan

## Private execution register

| Work | Mechanism | Coordination and bounds |
|---|---|---|
| Migrations | Manual Cloud Run Job | task count 1, retries 0, migration SA/user, explicit approval |
| Validation/capacity | Manual or scheduled Job | read-only user, bounded queries |
| Cache cleanup | Scheduled Job | indexed batches, lease, hard row/time cap |
| Usage reconciliation | Scheduled Job | idempotent attempt state machine, quota-scope lock |
| Fixture/reference ingestion | Scheduled Job | cache-aware, quota reservation before request |
| Firebase publishing | Scheduled Job/service | transactional outbox, version guards, bounded retries |
| Backup verification | Manual/weekly Job | isolated restore target, compare, delete after approval |

Cloud Scheduler invokes private endpoints with OIDC and a dedicated invoker identity. It is minute-oriented, not a seconds scheduler. For 15-second live refresh, start one bounded execution each minute; it may perform at most four iterations with a deadline below 60 seconds, rechecking active fixtures, lease and quota before every request. A DB lease prevents overlap. Stop immediately when no live fixtures remain. Evaluate Pub/Sub/Cloud Tasks only if this model fails measured needs.

Every job must be idempotent, have a maximum runtime, acquisition timeout, retry limit, row/request budget, structured completion record and kill-safe lease expiry. No permanent background worker is proposed.

Reference: [Cloud Run Jobs](https://cloud.google.com/run/docs/create-jobs) and [Cloud Scheduler](https://cloud.google.com/scheduler/docs).

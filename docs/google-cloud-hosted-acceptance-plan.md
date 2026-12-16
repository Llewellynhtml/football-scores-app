# Google Cloud hosted acceptance plan

Record hosted results separately from CI. Do not infer a pass from container tests.

## Required tests and thresholds

- observe actual MySQL 8.4 minor, instance edition/tier, `max_connections`, storage and backup configuration
- exact migration history/checksums; restricted runtime user cannot DDL or read migration credentials
- UTC, READ COMMITTED, strict SQL mode, five-second lock wait on every physical connection
- 200 cold + 40 warm requests across at least two independent instances: <1% HTTP errors, exactly one cold synthetic provider request and zero additional warm requests
- cached p95 <750 ms; DB transaction p95 <100 ms; pool acquisition p95 <50 ms; zero acquisition timeouts; peak connections <60% of actual limit
- repeated-workload cache hit ratio ≥90%; both instances receive traffic
- restart retains cache/quota; uncached outage with available quota fails closed with controlled `503`, causes zero provider calls, and recovers without duplicate dispatch
- storage remains <60% warning and <70% action threshold, preserving ~30% headroom
- managed backup plus isolated restore reproduces migration history, table/row counts and representative payload digest
- record Cloud Run CPU/memory/instances, SQL CPU/memory/storage/connections, operation/transaction latency, egress, Firebase bandwidth and observed cost

Any real-provider origin, credential leak, schema drift, duplicate dispatch, uncontrolled 5xx, failed restore or exceeded connection envelope is an immediate fail.

# Revised implementation roadmap

## G2 — local and CI compatibility (recommended next)

- Add explicit MariaDB/MySQL 8.4 engine profiles, socket configuration and session verification.
- Preserve migrations `001`–`003`; add dual-engine service matrix and backup/restore tooling.
- Add standalone container build, health/readiness, graceful shutdown and structured logging.
- Add Firebase Emulator outbox/rules proof without creating cloud resources.
- Gate: both engines pass twice; no high/critical dependency findings; no real provider calls.

Implementation status: engine profiles, socket/TCP validation, dialect upserts and a checksum-safe engine-specific migration plan are prepared locally. The original migrations remain frozen; MySQL uses a distinct baseline identity and shares migrations 002/003. G2 remains incomplete until both actual workflows pass and their artifacts are reviewed.

The direct integration harness now mirrors production session initialization on every acquired test connection and includes server-side idle termination evidence, lossless microsecond checks, and equivalent MySQL cold-cache preparation. These corrections require the next dual-engine CI checkpoint before G2 can be considered complete.

The subsequent MySQL-only failure was isolated to the reserved test-query alias `precision`. The local correction uses `datetime_precision`, enforces exactly one six-digit metadata result and records sanitized timestamp/cleanup evidence; it remains pending dual-engine CI verification.

The corrected metadata and adapter stages subsequently passed twice on MySQL 8.4.7. Cold load then exposed a workflow-only quota-scope mismatch; the MySQL runtime/build scopes are now aligned with the unchanged isolated synthetic-provider policy and covered by tests derived from the effective workflow YAML.

## G3 — controlled Google development proof

Requires separate approval, billing budget, project/region, deletion date and WIF identities. Provision minimal Cloud SQL, Artifact Registry, secrets and one min-zero Cloud Run revision. Run migrations through a one-shot private job, synthetic provider only, then measure and delete or explicitly retain.

## G4 — ingestion and realtime proof

Add migration `004+` outbox, private bounded jobs, Scheduler, Firebase rules/App Check and emulator-tested listeners. Validate quota, version ordering, fan-out cost and stale fallback.

## G5 — staging acceptance

Proposed pass/fail thresholds (not measured results):

- HTTP error rate under 1% during bounded synthetic load; no uncontrolled 5xx on DB outage.
- p95 cached response under 750 ms and p95 DB transaction under 100 ms in-region.
- pool acquisition p95 under 50 ms, zero acquisition timeouts, peak DB connections below 60% of configured allowance.
- cold concurrent batch exactly one provider request; warm batch zero additional requests; both instances receive traffic.
- cache hit ratio at least 90% for repeated-fixture workload.
- restart retains cache/quota state; outage fails closed; recovery succeeds without duplicate dispatch.
- backup restore reproduces migrations, row counts and representative payload hashes.
- database/storage alert at 60%, operational action at 70%, target 30% headroom.
- Firebase projections converge to latest SQL version with no unauthorized writes.

## Blockers before provisioning

1. The MySQL 8.4 lane exposed the baseline default-expression incompatibility; the engine-specific correction has not yet passed remote integration.
2. MySQL UTC defaults, fractional precision, JSON validation and lifecycle `CHECK` enforcement remain remote integration assertions.
3. No approved Google project, billing budget, region latency result, IAM/WIF design or deletion date.
4. Cloud SQL exact minor, minimum storage, backup/PITR policy and restore cost need calculator/console confirmation.
5. Full API-Football endpoint contracts and plan quota for the expanded feature register need confirmation.
6. Production sizing, availability objective, RTO/RPO and Firebase security rules are undecided.

Decision: **GO for G2 local/CI work; NO-GO for G3 provisioning until its blockers and approval gate are cleared.**

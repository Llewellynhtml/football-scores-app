# Canonical implementation roadmap

## G5.6.1 / G5.6.2 authentication and container CI hardening

Preflight corrections and authentication hardening are locally verified (103/103 automated tests, 56 intended checkpoint files) and ready for the controlled G5.7 checkpoint push and Linux container CI acceptance. G6 must still validate Google-managed Cloud Run IAM/header behavior, exact service-account grants, Secret Manager access, private Cloud SQL connectivity, and hosted workload identity without weakening the local guards.

## Completed foundation

G1 feasibility, G2 dual-engine implementation and G3 acceptance are complete. Containerized MariaDB 11.8 and MySQL 8.4.7 are proven, including migrations, timestamp/constraint behavior, adapter contracts, concurrency, restart, outage/recovery and restore. Managed Cloud SQL remains unproven.

## G4–G10

- **G4 — infrastructure selection (this phase):** architecture, cost, IAM, lifecycle, hosted acceptance and feature sequencing. No resources.
- **G5 — local deployment implementation (implemented, pending CI):** standalone Next.js container, non-root Dockerfile, hosted migration entry point, Google environment-policy contracts, placeholder deployment templates and manual container workflow. Actual container execution is the acceptance gate.
- **G6 — seven-day development proof:** provision approved Belgium resources, private migration job and synthetic provider; gather hosted evidence; delete or explicitly retain by deadline.
- **G7 — outbox and Firebase emulator:** immutable migration `004+`, publisher, versioned projection, retries/reconciliation, rules and listener cleanup; Cloud SQL stays authoritative.
- **G8 — bounded ingestion:** Scheduler/Jobs, coverage registry, endpoint entitlements, freshness and quota-aware scheduling.
- **G9 — hosted staging acceptance:** repeat load/restart/outage/backup acceptance, security review, cost observation and operational drills.
- **G10 — production decision:** region/SLO/RTO/RPO, dedicated/HA sizing, privacy/licensing, disaster recovery and explicit go/no-go.

## MariaDB M8–M10

- **M8:** keep MariaDB adapter/workflows passing as a compatibility lane; no Supabase removal.
- **M9:** if Hostinger staging resumes, execute its independently authorized synthetic hosted acceptance and measure capacity/IOPS/restoration.
- **M10:** select or retire deployment alternatives only after Google staging evidence; migration/removal requires a separate rollback-approved phase.

## Local product delivery independent of hosting

1. reference catalogue: countries, seasons, leagues and coverage flags
2. fixtures/live scores, head-to-head, events, lineups and statistics
3. standings groups and player rankings
4. teams, squads, venues, player profiles/statistics
5. coaches, transfers, trophies, injuries and sidelined records
6. predictions with uncertainty presentation
7. pre-match/live odds, bookmakers and bet types after entitlement/licensing review
8. search, favourites and personalization, with Firebase Authentication only when user accounts are approved

Every step uses mock fixtures locally, checks endpoint entitlement/coverage, preserves pagination, central quota controls and dataset-specific freshness. No real quota is consumed by development tests.

## Current gates

G5 local implementation: **GO**. Google resource creation: **NO-GO pending approval**, verified credits/billing, IDs, IAM, deletion date and backup policy. Production: **NO-GO**.

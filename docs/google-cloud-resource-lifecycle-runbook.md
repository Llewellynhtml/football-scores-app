# Google Cloud resource lifecycle runbook

## Before creation

Record approval, billing/credit eligibility, project/region, owners, budget alerts ($5 and $10), deletion timestamp, labels, IAM principals and evidence destination. Export no credentials to Git.

## Creation order

Project/billing and APIs; IAM/WIF; Artifact Registry; secrets; Cloud SQL; DB users; job/service images; private migration job; synthetic provider; app; Scheduler only after acceptance; Firebase last.

## Daily controls

Review spend, Cloud SQL connections/storage/CPU, Cloud Run instances/errors, log volume, Scheduler executions and Firebase downloads. Stop tests on unexpected egress/provider traffic or >70% connection/storage use.

## Proof shutdown

Disable Scheduler; remove public app access; capture sanitized evidence; make and verify an approved logical/managed backup if retention is required; delete Cloud Run services/jobs and images not retained; delete Cloud SQL to end compute/storage spend; delete unused secrets/versions, Firebase instances and project only after an inventory check. A stopped Cloud SQL instance can still incur storage/backup charges.

Rollback deploys the previous immutable image and leaves schema intact. Database rollback uses isolated restore to a new instance/database; never edit migration history or destructively reverse DDL without a separate plan.

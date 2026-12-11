# Phase G1 — Google Cloud feasibility

Assessment date: 2026-12-03. This is a documentation-only decision record; no cloud resources were created.

## Verified checkpoint

- Branch: `feat/phase1b-persistent-football-cache`
- Commit: `fe958521e35cd75f481ec3d00c59a929a69523fa`
- MariaDB workflow: run `47091804735`, reported successful by the approved checkpoint
- Existing implementation: provider-neutral persistence interface, Supabase adapter, MariaDB adapter, three immutable MariaDB migrations, synthetic-provider protections and 66 reported tests
- Working tree at assessment start: only `docs/phase-m3-checkpoint-review.md` and `docs/phase-m6-hosted-staging-validation.md` were untracked; neither was modified

The workflow result and its historical artifacts were not re-executed. GitHub artifact retention may limit later inspection, so reported measurements remain those recorded by the successful run rather than invented values.

## Options

| Option | Cost and credit | Operational fit | Main risk | Decision |
|---|---|---|---|---|
| A. Hostinger app + Hostinger MariaDB | Existing subscription; no Google credit use | Lowest recurring incremental cost | Shared IOPS reached 512/512; one DB user per DB; migration runner, restore behaviour and individual DB limit remain unresolved | Viable economy fallback, not preferred for the next architecture phase |
| B. Hostinger app + Aiven MySQL + Firebase | Hostinger plus Aiven; Google credit helps Firebase only | Better DB controls, but cross-provider network and three control planes | Hostinger runtime/egress constraints and Aiven recurring cost | NO-GO |
| C. Cloud Run + Aiven MySQL + Firebase | Cloud Run may remain near free at low traffic; Aiven Developer is separately billed | Good app elasticity; external DB adds latency, TLS and vendor operations | Aiven free MySQL retirement and cross-cloud dependency | Conditional alternative |
| D. Cloud Run + Cloud SQL MySQL + Firebase | Most of the confirmed $20 credit is usable; Cloud SQL is the dominant idle cost | One identity, logging, scheduler, job and networking model | MySQL 8.4 compatibility work and a continuously billed DB | Recommended for G2 compatibility work |

Current Aiven material says the MySQL free tier is retired; it must not be treated as a durable zero-cost dependency. See [Aiven MySQL pricing](https://aiven.io/pricing/mysql) and [free MySQL retirement](https://aiven.io/free-mysql-database-retired).

## Recommendation

Select option D for an isolated development proof, with `europe-west1`, Cloud Run minimum instances zero and a Cloud SQL Enterprise `db-f1-micro` development instance. Explicitly choose Enterprise rather than Enterprise Plus. Retain Hostinger/MariaDB as the validated baseline until MySQL 8.4 passes the full dual-engine suite. This is not approval to provision resources or remove Supabase.

The $20 credit covers roughly two months of an always-running minimal Cloud SQL development instance under the assumptions in `cloud-infrastructure-cost-analysis.md`; it is not a hard spending cap. Delete the proof resources when testing ends.

## Feature compliance register

Exact contracts must be rechecked against [API-Football v3 documentation](https://www.api-football.com/documentation-v3) before implementation.

| Scope | Likely API route | Current state |
|---|---|---|
| Countries, seasons | `/countries`, league season data | Missing as dedicated features |
| Leagues/competitions | `/leagues` | Implemented |
| Fixtures/live scores | `/fixtures` | Implemented |
| Head-to-head | `/fixtures/headtohead` | Missing |
| Events, lineups, match/player statistics | fixture response and `/fixtures/*` routes | Present in match detail mapping; dedicated coverage incomplete |
| Standings | `/standings` | Implemented |
| Teams and venues | `/teams`, `/venues` | Team search/profile implemented; dedicated venue catalogue missing |
| Players, squads, career teams | `/players`, `/players/squads`, `/players/teams` | Missing |
| Rankings | `/players/topscorers`, `/players/topsassists`, card rankings | Missing |
| Transfers, coaches, trophies, sidelined | `/transfers`, `/coachs`, `/trophies`, `/sidelined` | Missing |
| Injuries, predictions | `/injuries`, `/predictions` | Coverage flags only; feature missing |
| Odds, bookmakers, bet types | `/odds`, `/odds/live`, `/odds/bookmakers`, `/odds/bets` | Coverage flag only; features missing |

## Phase G2 gate

**GO for a local/CI-only G2 implementation**, limited to MySQL 8.4 compatibility, containerization, emulators and deployment manifests. **NO-GO for cloud provisioning or deployment** until a billing budget, project/region, Cloud SQL deletion date, authentication plan and explicit infrastructure approval are recorded.

# API-Football product implementation register

All development can use deterministic synthetic fixtures until entitlement and coverage are confirmed. Cloud hosting is not a prerequisite for domain/UI work.

| Sequence | Product scope | Status | Synthetic/local work |
|---:|---|---|---|
| 1 | countries, seasons, leagues, competitions & daily fixtures (Phase P1 / P1.1 / P1.3 / P1.4.1) | Remediated locally after Codex P1.4 NO-GO (awaiting focused closure review) | normalized domain models, `/countries`, `/leagues`, `/leagues/seasons`, `/fixtures/rounds`, `/timezone`, `/fixtures`, coverage registry, timezone-consistent views, genuine HTTP 404, bounded date/text inputs, dedicated `football_scores_test_catalogue_ci` DB isolation + owned cache keys + fail-closed quiescence, real 5-profile `tsx` runner + sentinel (`131/131` × 5), `22/22` runtime, repeated UTC browser suite (`×2`), quota-enabled browser & positive quota control (`docs/phase-p1.4.1-remediation.md`) |
| 2 | fixtures, live scores, match centre, head-to-head | Pending | status lifecycle, clocks, events, lineups, match statistics |
| 3 | standings and player rankings | Pending | grouped tables, top scorer/assist/card fixtures |
| 4 | teams, venues, players and squads | Pending | profiles, roster and season relationships |
| 5 | transfers, coaches, trophies, injuries and sidelined | Pending | timelines and availability states |
| 6 | predictions | Pending | uncertainty, provenance and freshness UI |
| 7 | pre-match/live odds, bookmakers and bet types | Pending | only after plan, licensing and retention approval |
| 8 | search, favourites and personalization | Pending | local accounts/state first; Firebase Auth separately approved |

Every endpoint checks coverage flags and subscription entitlement, preserves pagination, applies dataset-specific freshness and uses centralized quota/cache coordination. No synthetic test may fall back to the live provider.

Parallel M8 starts with the existing endpoint compliance audit, normalized domain contracts and core fixture/match-centre UX. Firebase Emulator/outbox remain a separate phase.

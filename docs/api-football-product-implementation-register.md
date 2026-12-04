# API-Football product implementation register

All development can use deterministic synthetic fixtures until entitlement and coverage are confirmed. Cloud hosting is not a prerequisite for domain/UI work.

| Sequence | Product scope | Synthetic/local work |
|---:|---|---|
| 1 | countries, seasons, leagues, competitions | schemas, coverage registry, catalogue/search fixtures |
| 2 | fixtures, live scores, match centre, head-to-head | status lifecycle, clocks, events, lineups, match statistics |
| 3 | standings and player rankings | grouped tables, top scorer/assist/card fixtures |
| 4 | teams, venues, players and squads | profiles, roster and season relationships |
| 5 | transfers, coaches, trophies, injuries and sidelined | timelines and availability states |
| 6 | predictions | uncertainty, provenance and freshness UI |
| 7 | pre-match/live odds, bookmakers and bet types | only after plan, licensing and retention approval |
| 8 | search, favourites and personalization | local accounts/state first; Firebase Auth separately approved |

Every endpoint checks coverage flags and subscription entitlement, preserves pagination, applies dataset-specific freshness and uses centralized quota/cache coordination. No synthetic test may fall back to the live provider.

Parallel M8 starts with the existing endpoint compliance audit, normalized domain contracts and core fixture/match-centre UX. Firebase Emulator/outbox remain a separate phase.

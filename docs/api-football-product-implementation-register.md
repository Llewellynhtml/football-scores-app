# API-Football product implementation register

All development can use deterministic synthetic fixtures until entitlement and coverage are confirmed. Cloud hosting is not a prerequisite for domain/UI work.

| Sequence | Product scope | Status | Synthetic/local work |
|---:|---|---|---|
| 1 | countries, seasons, leagues, competitions & daily fixtures (Phase P1) | Accepted (`6c931865e83fa856402fd47999c487561fb5eb57`) | Global catalogue, daily fixtures, timezone continuity, genuine HTTP 404, dedicated `football_scores_test_catalogue_ci` DB isolation + owned cache keys + fail-closed quiescence; verified locally (`133/133` × 5 profiles, `22/22` runtime, browser & quota-browser) and in CI across MariaDB `11.8.9` (`48339345606`), MySQL `8.4.7` push (`48339345568`) & PR (`48339357574`), and Linux containers (`48339345580`) (`docs/phase-p1-final-acceptance.md`) |
| 2 | fixtures, live scores, match centre, head-to-head (Phase P2 + P2.2 hardening) | Implemented & hardened locally (awaiting focused P2.3 closure review & CI) | Comprehensive 5-tab `/matches/[slug]` Live Match Centre (`Summary`, `Statistics`, `Lineups`, `Player Stats`, `Head-to-Head`), `/api/matches/[id]`, truthful freshness (`dataFetchedAt` vs `apiRespondedAt` vs browser `Last checked` + independent section freshness), fixture-generation/seq/`AbortController` request isolation (`MatchCentreLifecycleController`), server-verified fixture provenance & essential-reserve protection + bounded negative cache, exact-season coverage (`known` vs `unknown`), `present_populated`/`present_empty`/`absent`/`malformed` bundled-data gating, non-destructive multiset events & cautious period inference, exact 10-key DB report contract, `151/151` × 5 profiles, `10/10` P2 runtime, `21/21` polling lifecycle, Scenarios A–L P2 quota-browser, `5`-viewport P2 browser (`0px` overflow) (`docs/phase-p2-live-match-centre.md`, `docs/phase-p2.2-independent-review-remediation.md`) |
| 3 | standings and player rankings | Pending | grouped tables, top scorer/assist/card fixtures |
| 4 | teams, venues, players and squads | Pending | profiles, roster and season relationships |
| 5 | transfers, coaches, trophies, injuries and sidelined | Pending | timelines and availability states |
| 6 | predictions | Pending | uncertainty, provenance and freshness UI |
| 7 | pre-match/live odds, bookmakers and bet types | Pending | only after plan, licensing and retention approval |
| 8 | search, favourites and personalization | Pending | local accounts/state first; Firebase Auth separately approved |

Every endpoint checks coverage flags and subscription entitlement, preserves pagination, applies dataset-specific freshness and uses centralized quota/cache coordination. No synthetic test may fall back to the live provider.

Parallel M8 starts with the existing endpoint compliance audit, normalized domain contracts and core fixture/match-centre UX. Firebase Emulator/outbox remain a separate phase.

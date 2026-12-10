import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  buildMatchDataFreshness,
  computeMatchRefreshPolicy,
  estimateMatchCentreQuotaModel,
  normalizeFixtureEvents,
  reconcileFixtureEvents,
  resolveExactSeasonCoverage,
  resolveSectionAvailability,
} from "./football-match-centre.ts";
import {
  classifyFixtureProvenanceFromRecord,
  isTrustedProvenanceObservation,
  isEssentialRequest,
  parseKickoffMs,
  quotaAllowsRequest,
} from "./football-quota.ts";
import {
  dateInTimeZone,
  formatCalendarDate,
  formatKickoffInTimeZone,
  formatLocalDateTimeDisplay,
  parseKickoffInstant,
  resolveDailyDateNavigation,
  utcDatesForLocalDay,
} from "./football-timezone.ts";
import { parseStrictIsoTimestampMs } from "./dates.ts";
import { resolveTsxCliPath } from "../../scripts/lib/test-profiles.mjs";
import { createFootballRequester } from "./football-request.ts";
import { classifyBundledFixtureData } from "./football.ts";
import { MatchCentreLifecycleController } from "./match-centre-lifecycle.ts";
import {
  CATALOGUE_VERIFICATION_CONTRACTS,
  deriveOwnedCatalogueCacheKeys,
  validateCataloguePersistenceReportJson,
} from "../../scripts/lib/catalogue-persistence-cleanup.mjs";
import {
  SYNTHETIC_CANONICAL_DATE,
  SYNTHETIC_CI_LOAD_DATE,
  SYNTHETIC_CORRECTION_FIXTURE_ID,
  SYNTHETIC_ERROR_ENVELOPE_FIXTURE_ID,
  SYNTHETIC_MISSING_STATS_FIXTURE_ID,
  SYNTHETIC_UNAVAILABLE_FIXTURE_ID,
  SYNTHETIC_UNKNOWN_SEASON_FIXTURE_ID,
  querySyntheticFixtureEvents,
  querySyntheticFixtureLineups,
  querySyntheticFixturePlayers,
  querySyntheticFixtureStatistics,
  querySyntheticFixtures,
  querySyntheticHeadToHead,
} from "../../scripts/lib/synthetic-football-dataset.mjs";
import { createSyntheticProviderServer } from "../../scripts/lib/synthetic-provider-server.mjs";

function makeFixture(overrides = {}) {
  return {
    id: 910001,
    date: "2026-12-08T15:00:00+00:00",
    status: "1H",
    statusLong: "First Half",
    elapsed: 24,
    extra: null,
    timezone: "UTC",
    timestamp: 1796742000,
    periods: { first: 1796742000, second: null },
    referee: "Synthetic Official",
    venue: { name: "Synthetic Park", city: "Johannesburg" },
    league: {
      id: 9003,
      name: "Synthetic Premier Division",
      country: "South Africa",
      logo: "",
      flag: null,
      season: 2026,
      round: "Round 14",
    },
    home: { id: 9201, name: "Home FC", logo: "", winner: null, goals: 1 },
    away: { id: 9202, name: "Away FC", logo: "", winner: null, goals: 0 },
    scoreBreakdown: {
      halftime: { home: 1, away: 0 },
      fulltime: { home: null, away: null },
      extratime: { home: null, away: null },
      penalty: { home: null, away: null },
    },
    events: [],
    lineups: [],
    statistics: [],
    players: [],
    bundledPresence: {
      events: "present_empty",
      statistics: "present_empty",
      lineups: "present_empty",
      players: "present_empty",
    },
    ...overrides,
  };
}

function makeVirtualClock(startMs = Date.parse("2026-12-08T15:24:00Z")) {
  let now = startMs;
  let nextId = 1;
  const timers = new Map();
  return {
    nowFn: () => now,
    setTimeoutFn: (cb, ms) => {
      const id = nextId++;
      timers.set(id, { cb, fireAt: now + ms, delayMs: ms });
      return id;
    },
    clearTimeoutFn: (id) => {
      timers.delete(id);
    },
    pendingTimers: () => [...timers.values()],
    pendingCount: () => timers.size,
    async advanceBy(ms) {
      const target = now + ms;
      while (true) {
        let earliestId = null;
        let earliest = null;
        for (const [id, entry] of timers.entries()) {
          if (entry.fireAt <= target && (!earliest || entry.fireAt < earliest.fireAt)) {
            earliest = entry;
            earliestId = id;
          }
        }
        if (!earliest || earliestId === null) break;
        timers.delete(earliestId);
        now = earliest.fireAt;
        earliest.cb();
        await new Promise((resolve) => setImmediate(resolve));
        await new Promise((resolve) => setImmediate(resolve));
      }
      now = target;
    },
  };
}

function makeFullValidVerifyReport(overrides = {}) {
  const labels = [...CATALOGUE_VERIFICATION_CONTRACTS.verify.requiredLabels];
  const canonicalKeys = new Map(
    deriveOwnedCatalogueCacheKeys(process.env, "verify").map((entry) => [entry.label, entry.cacheKey]),
  );
  return {
    ok: true,
    mode: "verify",
    engine: "mariadb",
    catalogueDatabase: "football_scores_test_catalogue_ci",
    primaryDatabaseVerifiedUnchanged: true,
    primaryDatabase: "football_scores_test_ci",
    quotaScope: "mariadb-m3-catalogue-persistence-ci-mariadb-99999",
    ownedCacheKeyLabels: labels,
    ownedCacheKeys: labels.map((label) => ({ label, cacheKey: canonicalKeys.get(label) })),
    ownedKeysVerified: 10,
    providerRequests: {
      "/countries?": 1,
      "/leagues?": 1,
      "/leagues/seasons?": 1,
      "/timezone?": 1,
      "/fixtures/rounds?dates=true&league=9001&season=2026": 1,
      "/fixtures?from=2026-11-24&league=9001&season=2026&timezone=UTC&to=2027-01-07": 1,
      "/fixtures?date=2026-12-07&timezone=UTC": 1,
      "/fixtures?date=2026-12-08&timezone=UTC": 1,
      "/fixtures?id=910001": 1,
      "/fixtures/headtohead?h2h=9201-9202&last=10": 1,
    },
    matchDetailCacheReuse: {
      fixtureId: 910001,
      coldProviderCount: 1,
      warmProviderCount: 1,
      coldDataFetchedAt: "2026-12-08T12:00:00.000Z",
      warmDataFetchedAt: "2026-12-08T12:00:00.000Z",
      preservedDataFetchedAt: true,
      warmSource: "persistent-cache",
    },
    h2hCacheReuse: {
      h2hPair: "9201-9202",
      coldProviderCount: 1,
      warmProviderCount: 1,
      coldDataFetchedAt: "2026-12-08T12:00:05.000Z",
      warmDataFetchedAt: "2026-12-08T12:00:05.000Z",
      preservedDataFetchedAt: true,
      warmSource: "persistent-cache",
    },
    cleanup: {
      ownedKeysTargeted: 10,
      deleted: { football_provider_cache: 10, football_cache_leases: 0, football_api_attempts: 10, football_api_usage_daily: 1, football_quota_locks: 1 },
    },
    injectedFailureObserved: false,
    quiescence: { settled: true, pendingCount: 0, stateCounts: { RESERVED: 0, DISPATCHED: 0 }, polls: 1, elapsedMs: 5 },
    cleanupExecuted: true,
    before: { tableDigests: { football_provider_cache: "aaa", football_api_attempts: "bbb" } },
    after: { tableDigests: { football_provider_cache: "aaa", football_api_attempts: "bbb" } },
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/* Finding P1-A — Truthful football-data freshness                            */
/* -------------------------------------------------------------------------- */
test("P2.2-P1A truthful freshness never fabricates timestamps, preserves cache updatedAt across hits, and keeps H2H freshness independent from overview", async () => {
  // 1. Initial server render with known cache timestamp
  const known = buildMatchDataFreshness(
    { state: "fresh", source: "persistent-cache", updatedAt: "2026-12-08T12:00:00.000Z", staleUntil: "2026-12-08T12:02:00.000Z" },
    null,
  );
  assert.equal(known.dataFetchedAt, "2026-12-08T12:00:00.000Z");
  assert.equal(known.providerSourceUpdatedAt, null, "Never fabricate provider source-update timestamp");
  assert.equal(known.source, "persistent-cache");
  assert.equal(known.state, "fresh");

  // 2. Initial server render without known timestamp -> MUST stay null, NEVER new Date()
  const unknown = buildMatchDataFreshness(undefined, null);
  assert.equal(unknown.dataFetchedAt, null);
  assert.equal(unknown.source, "unknown");
  const missingUpdatedAt = buildMatchDataFreshness({ state: "fresh", source: "provider", updatedAt: null }, "2026-12-08T12:05:00.000Z");
  assert.equal(missingUpdatedAt.dataFetchedAt, null);
  assert.equal(missingUpdatedAt.apiRespondedAt, "2026-12-08T12:05:00.000Z");

  // 3. Stale cache response
  const stale = buildMatchDataFreshness(
    { state: "stale", source: "persistent-cache", updatedAt: "2026-12-08T11:30:00.000Z", staleUntil: "2026-12-08T12:30:00.000Z" },
    "2026-12-08T12:10:00.000Z",
  );
  assert.equal(stale.state, "stale");
  assert.equal(stale.dataFetchedAt, "2026-12-08T11:30:00.000Z");

  // 4. Non-persistent fetch uses HTTP Date header when present and null when absent (never fabricates new Date())
  let observedWithDate = null;
  let observedWithoutDate = null;
  const requester = createFootballRequester({
    env: {},
    fetch: async (url) => {
      const hasDate = String(url).includes("id=1");
      return new Response(JSON.stringify({ errors: [], response: [{ ok: true }] }), {
        status: 200,
        headers: hasDate ? { date: "Tue, 08 Dec 2026 12:00:00 GMT" } : {},
      });
    },
    readCache: async () => null,
    writeCache: async () => true,
    acquireLease: async () => ({ status: "acquired", ownerToken: "tok" }),
    releaseLease: async () => {},
    reserveQuota: async () => "DEGRADED",
    markDispatched: async () => "DISPATCHED",
    recordAttempt: () => {},
    recordOutcome: async () => {},
    diagnostic: () => {},
  });
  await requester({
    url: new URL("http://127.0.0.1:4310/fixtures?id=1"),
    apiKey: "k",
    pathname: "/fixtures",
    params: { id: 1 },
    cacheKey: "k1",
    persistence: false,
    ttlSeconds: 60,
    staleSeconds: 120,
    essential: false,
    onFreshness: (f) => { observedWithDate = f; },
  });
  await requester({
    url: new URL("http://127.0.0.1:4310/fixtures?id=2"),
    apiKey: "k",
    pathname: "/fixtures",
    params: { id: 2 },
    cacheKey: "k2",
    persistence: false,
    ttlSeconds: 60,
    staleSeconds: 120,
    essential: false,
    onFreshness: (f) => { observedWithoutDate = f; },
  });
  assert.equal(observedWithDate.updatedAt, "2026-12-08T12:00:00.000Z");
  assert.equal(observedWithoutDate.updatedAt, null, "Non-persistent fetch without HTTP Date header must not fabricate new Date()");

  // 5. Repeated cache hits preserve dataFetchedAt while browserLastCheckedAt & pollCycleToken advance, AND fresh H2H never mutates overviewFreshness
  const clock = makeVirtualClock(Date.parse("2026-12-08T15:24:00.000Z"));
  const oldOverviewFetchedAt = "2026-12-08T15:20:00.000Z";
  const freshH2hFetchedAt = "2026-12-08T15:25:30.000Z";
  let overviewCalls = 0;

  const controller = new MatchCentreLifecycleController(
    {
      fixture: makeFixture({ id: 910001, status: "1H" }),
      coverage: null,
      coverageStatus: "known",
      initialFreshness: {
        providerSourceUpdatedAt: null,
        dataFetchedAt: oldOverviewFetchedAt,
        apiRespondedAt: null,
        state: "fresh",
        source: "persistent-cache",
        staleUntil: null,
      },
      planMode: "current",
    },
    {
      ...clock,
      fetchFn: async (url) => {
        const s = String(url);
        if (s.includes("section=h2h")) {
          return new Response(JSON.stringify({
            ok: true,
            section: "h2h",
            availability: "available",
            h2h: { pairKey: "9201-9202", limit: 10, totalMeetingsDisplayed: 0, completedSampleSize: 0, unplayedExcludedCount: 0, focusHomeWins: 0, draws: 0, focusAwayWins: 0, meetings: [] },
            freshness: {
              providerSourceUpdatedAt: null,
              dataFetchedAt: freshH2hFetchedAt,
              apiRespondedAt: new Date(clock.nowFn()).toISOString(),
              state: "fresh",
              source: "provider",
              staleUntil: null,
            },
          }), { status: 200 });
        }
        overviewCalls += 1;
        // Repeated cache hit returns UNCHANGED dataFetchedAt while apiRespondedAt advances
        return new Response(JSON.stringify({
          ok: true,
          section: "overview",
          fixture: makeFixture({ id: 910001, status: "1H" }),
          freshness: {
            providerSourceUpdatedAt: null,
            dataFetchedAt: oldOverviewFetchedAt,
            apiRespondedAt: new Date(clock.nowFn()).toISOString(),
            state: "fresh",
            source: "persistent-cache",
            staleUntil: null,
          },
          apiRespondedAt: new Date(clock.nowFn()).toISOString(),
        }), { status: 200 });
      },
    },
  );

  controller.startScheduling();
  await clock.advanceBy(60_000);
  const afterPoll1 = controller.getState();
  assert.equal(overviewCalls, 1);
  assert.equal(afterPoll1.overviewFreshness.dataFetchedAt, oldOverviewFetchedAt);
  assert.equal(afterPoll1.browserLastCheckedAt, "2026-12-08T15:25:00.000Z");
  assert.equal(afterPoll1.pollCycleToken, 1);
  assert.equal(controller.hasActiveTimer(), true, "Polling MUST continue even when cached dataFetchedAt did not change");

  // Load fresh H2H — must NOT advance overviewFreshness.dataFetchedAt!
  await controller.loadSection("h2h");
  const afterH2h = controller.getState();
  assert.equal(afterH2h.sectionState.h2h?.freshness?.dataFetchedAt, freshH2hFetchedAt);
  assert.equal(afterH2h.overviewFreshness.dataFetchedAt, oldOverviewFetchedAt, "Fresh H2H must NEVER make old live overview look freshly fetched");

  // Second poll fires cleanly 60s later
  await clock.advanceBy(60_000);
  assert.equal(overviewCalls, 2);
  assert.equal(controller.getState().browserLastCheckedAt, "2026-12-08T15:26:00.000Z");
  assert.equal(controller.getState().overviewFreshness.dataFetchedAt, oldOverviewFetchedAt);
  controller.dispose();
});

/* -------------------------------------------------------------------------- */
/* Finding P1-B — Cross-fixture async response isolation                      */
/* -------------------------------------------------------------------------- */
test("P2.2-P1B cross-fixture navigation aborts in-flight overview/H2H/section requests, discards late-resolving responses, never increments failures on abort, and preserves fixture B state", async () => {
  const clock = makeVirtualClock();
  const abortEvents = [];
  let resolveSlowOverviewA;
  let resolveSlowH2hA;
  let rejectAbortedStatsA;

  const controller = new MatchCentreLifecycleController(
    {
      fixture: makeFixture({ id: 910001, home: { id: 9201, name: "Team A1", logo: "", winner: null, goals: 1 }, away: { id: 9202, name: "Team A2", logo: "", winner: null, goals: 0 } }),
      coverage: null,
      coverageStatus: "known",
      initialFreshness: buildMatchDataFreshness(null, null),
      planMode: "current",
    },
    {
      ...clock,
      fetchFn: (url, init) => {
        const s = String(url);
        init?.signal?.addEventListener("abort", () => abortEvents.push(s));
        if (s.includes("/910001?section=overview")) {
          // Intentionally ignore AbortSignal and resolve late AFTER navigation to B!
          return new Promise((resolve) => { resolveSlowOverviewA = resolve; });
        }
        if (s.includes("/910001?section=h2h")) {
          return new Promise((resolve) => { resolveSlowH2hA = resolve; });
        }
        if (s.includes("/910001?section=statistics")) {
          return new Promise((_resolve, reject) => { rejectAbortedStatsA = reject; });
        }
        if (s.includes("/910008?section=overview")) {
          return Promise.resolve(new Response(JSON.stringify({
            ok: true,
            section: "overview",
            fixture: makeFixture({ id: 910008, status: "FT", home: { id: 9215, name: "Team B1", logo: "", winner: true, goals: 3 }, away: { id: 9216, name: "Team B2", logo: "", winner: false, goals: 1 } }),
            freshness: buildMatchDataFreshness({ state: "fresh", source: "provider", updatedAt: "2026-12-08T15:25:00.000Z" }),
          }), { status: 200 }));
        }
        throw new Error(`Unexpected URL ${s}`);
      },
    },
  );

  // Start slow overview, H2H, and statistics requests on fixture A
  const pOverviewA = controller.refreshOverview();
  const pH2hA = controller.loadSection("h2h");
  const pStatsA = controller.loadSection("statistics");
  assert.equal(controller.activeRequestCount(), 3);

  // Navigate to fixture B while ALL three requests on A are still pending
  controller.resetForFixture({
    fixture: makeFixture({ id: 910008, status: "FT", home: { id: 9215, name: "Team B1", logo: "", winner: true, goals: 3 }, away: { id: 9216, name: "Team B2", logo: "", winner: false, goals: 1 } }),
    coverage: null,
    coverageStatus: "known",
    initialFreshness: buildMatchDataFreshness(null, null),
    planMode: "current",
  });

  // All 3 controllers for fixture A MUST have been aborted immediately
  assert.equal(abortEvents.length, 3);
  assert.equal(controller.activeRequestCount(), 0);
  assert.equal(controller.getState().fixture.id, 910008);
  assert.equal(controller.getState().isRefreshing, false);

  // Now resolve A's delayed promises AFTER navigation to B (simulating browser/fetch resolving after abort)
  resolveSlowOverviewA(new Response(JSON.stringify({
    ok: true,
    section: "overview",
    fixture: makeFixture({ id: 910001, home: { id: 9201, name: "STALE TEAM A", logo: "", winner: null, goals: 9 }, away: { id: 9202, name: "STALE A2", logo: "", winner: null, goals: 9 } }),
    freshness: buildMatchDataFreshness({ state: "fresh", source: "provider", updatedAt: "2026-12-08T15:29:00.000Z" }),
  }), { status: 200 }));
  resolveSlowH2hA(new Response(JSON.stringify({
    ok: true,
    section: "h2h",
    availability: "available",
    h2h: { pairKey: "9201-9202", limit: 10, totalMeetingsDisplayed: 5, completedSampleSize: 5, unplayedExcludedCount: 0, focusHomeWins: 5, draws: 0, focusAwayWins: 0, meetings: [] },
  }), { status: 200 }));
  const abortErr = new Error("Aborted");
  abortErr.name = "AbortError";
  rejectAbortedStatsA(abortErr);

  await Promise.all([pOverviewA, pH2hA, pStatsA]);

  // Fixture B state MUST be 100% uncontaminated by A's late responses or abort rejection!
  const finalState = controller.getState();
  assert.equal(finalState.fixture.id, 910008);
  assert.equal(finalState.fixture.home.name, "Team B1");
  assert.equal(finalState.fixture.home.goals, 3);
  assert.equal(finalState.h2hData, null, "Fixture A H2H must never leak into Fixture B");
  assert.equal(finalState.h2hLoaded, false);
  assert.equal(finalState.consecutiveFailures, 0, "Aborted fixture A requests must NOT increment failures");
  assert.equal(finalState.refreshError, null);
  assert.equal(finalState.sectionState.statistics, undefined);
  controller.dispose();
});

/* -------------------------------------------------------------------------- */
/* Finding P1-C — Essential quota protection & trusted provenance             */
/* -------------------------------------------------------------------------- */
test("P2.2-P1C arbitrary/unknown and historical fixture IDs never consume essential reserve while server-verified active fixtures retain priority", () => {
  const nowMs = Date.parse("2026-12-08T15:00:00Z");

  // 1. Provenance classification
  assert.equal(classifyFixtureProvenanceFromRecord({ status: "1H", kickoffIso: "2026-12-08T14:30:00Z", nowMs }), "known_active");
  assert.equal(classifyFixtureProvenanceFromRecord({ status: "HT", kickoffIso: "2026-12-08T14:00:00Z", nowMs }), "known_active");
  assert.equal(classifyFixtureProvenanceFromRecord({ status: "P", kickoffIso: "2026-12-08T13:00:00Z", nowMs }), "known_active");
  assert.equal(classifyFixtureProvenanceFromRecord({ status: "1H", kickoffIso: "2026-12-08T07:00:00Z", nowMs }), "known_historical", "Stale live status outside the plausible match window must lose priority");
  assert.equal(classifyFixtureProvenanceFromRecord({ status: "SUSP", kickoffIso: "2026-12-07T15:00:00Z", nowMs }), "known_historical", "Old suspended fixtures must not retain essential priority");
  assert.equal(classifyFixtureProvenanceFromRecord({ status: "LIVE", kickoffIso: null, nowMs }), "known_historical", "Active status without a trustworthy kickoff must fail closed");
  assert.equal(isTrustedProvenanceObservation(nowMs - 6 * 3_600_000, nowMs, 6 * 3_600_000), true);
  assert.equal(isTrustedProvenanceObservation(nowMs - 6 * 3_600_000 - 1, nowMs, 6 * 3_600_000), false, "Expired cache observations must not renew provenance");
  assert.equal(isTrustedProvenanceObservation(nowMs + 1, nowMs, 6 * 3_600_000), false, "Future cache observations must fail closed");
  assert.equal(classifyFixtureProvenanceFromRecord({ status: "NS", kickoffIso: "2026-12-08T22:45:00Z", nowMs }), "known_active");
  assert.equal(classifyFixtureProvenanceFromRecord({ status: "FT", kickoffIso: "2026-12-08T13:30:00Z", nowMs }), "known_active", "Recently completed within 3h post-match window");
  assert.equal(classifyFixtureProvenanceFromRecord({ status: "FT", kickoffIso: "2022-11-12T14:00:00Z", nowMs }), "known_historical");
  assert.equal(classifyFixtureProvenanceFromRecord({ status: "NS", kickoffIso: "2027-05-01T14:00:00Z", nowMs }), "known_historical");
  assert.equal(classifyFixtureProvenanceFromRecord({ status: "CANC", kickoffIso: "2026-12-08T15:00:00Z", nowMs }), "known_historical");

  // 2. Essential priority gating
  assert.equal(isEssentialRequest("/fixtures", { id: 88888001 }, new Date(nowMs)), false, "Unknown ID with omitted context -> non-essential");
  assert.equal(isEssentialRequest("/fixtures", { id: 88888001 }, new Date(nowMs), { fixtureProvenance: "unknown" }), false);
  assert.equal(isEssentialRequest("/fixtures", { id: 88888001 }, new Date(nowMs), { fixtureProvenance: "known_nonexistent" }), false);
  assert.equal(isEssentialRequest("/fixtures", { id: 919005 }, new Date(nowMs), { fixtureProvenance: "known_historical" }), false);
  assert.equal(isEssentialRequest("/fixtures", { id: 910001 }, new Date(nowMs), { fixtureProvenance: "known_active" }), true);
  assert.equal(isEssentialRequest("/fixtures", { id: 0 }, new Date(nowMs), { fixtureProvenance: "known_active" }), false, "Invalid ID <= 0 rejected even if context spoofed");
  assert.equal(isEssentialRequest("/fixtures", { id: 2_147_483_648 }, new Date(nowMs), { fixtureProvenance: "known_active" }), false, "Out-of-bounds ID rejected");
  assert.equal(isEssentialRequest("/fixtures/headtohead", { h2h: "9201-9202", last: 10 }, new Date(nowMs)), false);
  assert.equal(isEssentialRequest("/fixtures/events", { fixture: 910001 }, new Date(nowMs)), false);
  assert.equal(isEssentialRequest("/fixtures/statistics", { fixture: 910001 }, new Date(nowMs)), false);
  assert.equal(isEssentialRequest("/fixtures/lineups", { fixture: 910001 }, new Date(nowMs)), false);
  assert.equal(isEssentialRequest("/fixtures/players", { fixture: 910001 }, new Date(nowMs)), false);

  // 3. Quota reserve protection: when only reserve remains (90/100 daily, 8/10 minute), arbitrary/unknown & historical blocked, known_active allowed
  const cfg = { enabled: true, dailyLimit: 100, reserve: 10, minuteLimit: 10, minuteReserve: 2, cooldownMs: 300_000 };
  const unknownEssential = isEssentialRequest("/fixtures", { id: 88888001 }, new Date(nowMs), { fixtureProvenance: "unknown" });
  const histEssential = isEssentialRequest("/fixtures", { id: 919005 }, new Date(nowMs), { fixtureProvenance: "known_historical" });
  const activeEssential = isEssentialRequest("/fixtures", { id: 910001 }, new Date(nowMs), { fixtureProvenance: "known_active" });
  assert.equal(quotaAllowsRequest(90, unknownEssential, cfg, 1), false, "Daily reserve protects against arbitrary unknown IDs");
  assert.equal(quotaAllowsRequest(90, histEssential, cfg, 1), false, "Daily reserve protects against historical IDs");
  assert.equal(quotaAllowsRequest(90, activeEssential, cfg, 1), true, "Daily reserve stays available for known_active live fixture");
  assert.equal(quotaAllowsRequest(10, unknownEssential, cfg, 8), false, "Minute reserve protects against arbitrary unknown IDs");
  assert.equal(quotaAllowsRequest(10, activeEssential, cfg, 8), true, "Minute reserve stays available for known_active live fixture");
});

/* -------------------------------------------------------------------------- */
/* Phase P2.3.1 — Invalid/Missing Kickoff Fail-Closed & Observation Age       */
/* -------------------------------------------------------------------------- */
test("P2.3.1-P1C missing, empty, malformed, coerced, distant, and stale-observation kickoffs fail closed to non-essential while valid imminent NS/TBD retain priority", () => {
  const nowMs = Date.parse("2026-12-08T15:00:00Z");
  const nowDate = new Date(nowMs);
  const maxAgeMs = 6 * 3_600_000;
  const fixtureParams = { id: 910014 };
  const reserveCfg = { enabled: true, dailyLimit: 100, reserve: 10, minuteLimit: 10, minuteReserve: 2, cooldownMs: 300_000 };

  const assertNonEssential = (label, record) => {
    const provenance = classifyFixtureProvenanceFromRecord({ ...record, nowMs });
    assert.equal(provenance, "known_historical", `${label}: provenance must fail closed to known_historical`);
    const essential = isEssentialRequest("/fixtures", fixtureParams, nowDate, { fixtureProvenance: provenance });
    assert.equal(essential, false, `${label}: isEssentialRequest must return false`);
    assert.equal(quotaAllowsRequest(90, essential, reserveCfg, 1), false, `${label}: must be blocked at daily reserve`);
    assert.equal(quotaAllowsRequest(10, essential, reserveCfg, 8), false, `${label}: must be blocked at minute reserve`);
  };

  const assertEssential = (label, record) => {
    const provenance = classifyFixtureProvenanceFromRecord({ ...record, nowMs });
    assert.equal(provenance, "known_active", `${label}: provenance must classify as known_active`);
    const essential = isEssentialRequest("/fixtures", fixtureParams, nowDate, { fixtureProvenance: provenance });
    assert.equal(essential, true, `${label}: isEssentialRequest must return true`);
    assert.equal(quotaAllowsRequest(90, essential, reserveCfg, 1), true, `${label}: must retain daily reserve eligibility`);
    assert.equal(quotaAllowsRequest(10, essential, reserveCfg, 8), true, `${label}: must retain minute reserve eligibility`);
  };

  // 1–5: NS & TBD with null, missing, empty, whitespace, malformed, impossible-date, or JS-coercible kickoffs -> NON-ESSENTIAL
  assertNonEssential("1. NS with null kickoff", { status: "NS", kickoffIso: null });
  assertNonEssential("2. NS with missing kickoff", { status: "NS" });
  assertNonEssential("2b. NS with empty kickoff", { status: "NS", kickoffIso: "" });
  assertNonEssential("2c. NS with whitespace kickoff", { status: "NS", kickoffIso: "   " });
  assertNonEssential("3. NS with malformed kickoff", { status: "NS", kickoffIso: "not-a-timestamp" });
  assertNonEssential("3b. NS with impossible calendar date", { status: "NS", kickoffIso: "2026-02-30T15:00:00Z" });
  assertNonEssential("3c. NS with bare numeric string", { status: "NS", kickoffIso: "1" });
  assertNonEssential("3d. NS with JS non-string coercion (0)", { status: "NS", kickoffIso: 0 });
  assertNonEssential("4. TBD with null kickoff", { status: "TBD", kickoffIso: null });
  assertNonEssential("4b. TBD with missing kickoff", { status: "TBD" });
  assertNonEssential("4c. TBD with empty kickoff", { status: "TBD", kickoffIso: "" });
  assertNonEssential("5. TBD with malformed kickoff", { status: "TBD", kickoffIso: "TBD 2026" });
  assertNonEssential("5b. TBD with JS object coercion", { status: "TBD", kickoffIso: {} });

  // 6–7: Valid imminent NS & TBD fixtures -> ESSENTIAL
  assertEssential("6. Valid imminent NS fixture (+2h)", { status: "NS", kickoffIso: "2026-12-08T17:00:00Z" });
  assertEssential("6b. Valid imminent NS fixture (-2h)", { status: "NS", kickoffIso: "2026-12-08T13:00:00Z" });
  assertEssential("7. Valid imminent TBD fixture (+4h)", { status: "TBD", kickoffIso: "2026-12-08T19:00:00Z" });

  // 8: Distant-future NS and TBD fixtures (> +36h) -> NON-ESSENTIAL
  assertNonEssential("8a. Distant-future NS fixture (+48h)", { status: "NS", kickoffIso: "2026-12-10T15:00:00Z" });
  assertNonEssential("8b. Distant-future TBD fixture (+72h)", { status: "TBD", kickoffIso: "2026-12-11T15:00:00Z" });

  // 9: Postponed fixtures with valid kickoff -> NON-ESSENTIAL
  assertNonEssential("9. Postponed PST fixture with valid kickoff", { status: "PST", kickoffIso: "2026-12-08T16:00:00Z" });

  // 10: Missing, invalid, future, or expired provenance observation timestamps -> non-trusted -> unknown -> NON-ESSENTIAL
  const observationCases = [
    ["missing/NaN observation", Number.NaN],
    ["invalid Infinity observation", Number.POSITIVE_INFINITY],
    ["future observation (+1ms)", nowMs + 1],
    ["expired observation (6h + 1ms)", nowMs - maxAgeMs - 1],
  ];
  for (const [label, observedAtMs] of observationCases) {
    const trusted = isTrustedProvenanceObservation(observedAtMs, nowMs, maxAgeMs);
    assert.equal(trusted, false, `${label}: observation must be rejected`);
    const effectiveProvenance = trusted
      ? classifyFixtureProvenanceFromRecord({ status: "NS", kickoffIso: "2026-12-08T17:00:00Z", nowMs })
      : "unknown";
    assert.equal(
      isEssentialRequest("/fixtures", fixtureParams, nowDate, { fixtureProvenance: effectiveProvenance }),
      false,
      `${label}: untrusted observation must yield non-essential decision`,
    );
  }
  assert.equal(isTrustedProvenanceObservation(nowMs - maxAgeMs, nowMs, maxAgeMs), true, "Exact 6h observation boundary remains valid");
});

/* -------------------------------------------------------------------------- */
/* Phase P2.3.3 — Strict Timezone-Aware Kickoff Matrix & Cross-TZ Subprocess  */
/* -------------------------------------------------------------------------- */
test("P2.3.3-P1C strict timezone-aware kickoff parser rejects all 19 incomplete/malformed input classes and accepts exact UTC, explicit-offset, fractional, and leap-year instants", () => {
  const nowMs = Date.parse("2026-12-08T12:00:00Z");
  const nowDate = new Date(nowMs);
  const fixtureParams = { id: 910015 };
  const reserveCfg = { enabled: true, dailyLimit: 100, reserve: 10, minuteLimit: 10, minuteReserve: 2, cooldownMs: 300_000 };

  const invalidCases = [
    ["null", null],
    ["undefined", undefined],
    ["empty string", ""],
    ["whitespace only", "   "],
    ["date-only", "2026-12-08"],
    ["timezone-less datetime", "2026-12-08T13:00:00"],
    ["timezone-less with fractional seconds", "2026-12-08T13:00:00.500"],
    ["missing seconds (UTC)", "2026-12-08T13:00Z"],
    ["missing seconds (offset)", "2026-12-08T13:00+02:00"],
    ["space-separated datetime", "2026-12-08 13:00:00Z"],
    ["lowercase t separator", "2026-12-08t13:00:00Z"],
    ["lowercase z suffix", "2026-12-08T13:00:00z"],
    ["offset without colon", "2026-12-08T13:00:00+0200"],
    ["impossible calendar date (Feb 30)", "2026-02-30T13:00:00Z"],
    ["impossible calendar date (Apr 31)", "2026-04-31T13:00:00Z"],
    ["invalid leap-year date (2025-02-29)", "2025-02-29T13:00:00Z"],
    ["invalid month (13)", "2026-13-08T13:00:00Z"],
    ["invalid month (00)", "2026-00-08T13:00:00Z"],
    ["invalid hour (24)", "2026-12-08T24:00:00Z"],
    ["invalid minute (60)", "2026-12-08T13:60:00Z"],
    ["invalid second (60)", "2026-12-08T13:00:60Z"],
    ["invalid offset hour (+24:00)", "2026-12-08T13:00:00+24:00"],
    ["invalid offset minute (+02:60)", "2026-12-08T13:00:00+02:60"],
    ["trailing dot without fraction", "2026-12-08T13:00:00.Z"],
    ["numeric value (0)", 0],
    ["numeric epoch ms", 1796734800000],
    ["numeric string", "1796734800000"],
    ["object value", { iso: "2026-12-08T13:00:00Z" }],
    ["array value", ["2026-12-08T13:00:00Z"]],
    ["trailing malformed characters", "2026-12-08T13:00:00Zabc"],
    ["trailing timezone word", "2026-12-08T13:00:00Z UTC"],
  ];

  for (const [label, kickoffIso] of invalidCases) {
    assert.equal(Number.isNaN(parseKickoffMs(kickoffIso)), true, `${label}: parseKickoffMs must return NaN`);
    for (const status of ["NS", "TBD"]) {
      const provenance = classifyFixtureProvenanceFromRecord({ status, kickoffIso, nowMs });
      assert.equal(provenance, "known_historical", `${label} (${status}): must fail closed to known_historical`);
      const essential = isEssentialRequest("/fixtures", fixtureParams, nowDate, { fixtureProvenance: provenance });
      assert.equal(essential, false, `${label} (${status}): must not be essential`);
      assert.equal(quotaAllowsRequest(90, essential, reserveCfg, 1), false, `${label} (${status}): must be blocked at daily reserve`);
      assert.equal(quotaAllowsRequest(10, essential, reserveCfg, 8), false, `${label} (${status}): must be blocked at minute reserve`);
    }
  }

  // Positive equivalent instants, fractional seconds, and valid leap-year date
  const expectedInstantMs = Date.parse("2026-12-08T13:00:00Z");
  for (const equivalentIso of [
    "2026-12-08T13:00:00Z",
    "2026-12-08T15:00:00+02:00",
    "2026-12-08T08:00:00-05:00",
  ]) {
    assert.equal(parseKickoffMs(equivalentIso), expectedInstantMs, `Equivalent instant ${equivalentIso} must parse identically`);
    for (const status of ["NS", "TBD"]) {
      const provenance = classifyFixtureProvenanceFromRecord({ status, kickoffIso: equivalentIso, nowMs });
      assert.equal(provenance, "known_active", `${equivalentIso} (${status}) must classify as known_active`);
      const essential = isEssentialRequest("/fixtures", fixtureParams, nowDate, { fixtureProvenance: provenance });
      assert.equal(essential, true, `${equivalentIso} (${status}) must retain essential eligibility`);
      assert.equal(quotaAllowsRequest(90, essential, reserveCfg, 1), true);
      assert.equal(quotaAllowsRequest(10, essential, reserveCfg, 8), true);
    }
  }

  assert.equal(parseKickoffMs("2026-12-08T13:00:00.250Z"), expectedInstantMs + 250);
  assert.equal(parseKickoffMs("2026-12-08T15:00:00.250+02:00"), expectedInstantMs + 250);
  const leapNowMs = Date.parse("2028-02-29T12:00:00Z");
  assert.equal(
    classifyFixtureProvenanceFromRecord({ status: "NS", kickoffIso: "2028-02-29T13:00:00Z", nowMs: leapNowMs }),
    "known_active",
    "Valid leap-year date 2028-02-29 must be accepted",
  );
  assert.equal(
    classifyFixtureProvenanceFromRecord({ status: "NS", kickoffIso: "2025-02-29T13:00:00Z", nowMs: Date.parse("2025-02-28T12:00:00Z") }),
    "known_historical",
    "Invalid non-leap-year date 2025-02-29 must be rejected",
  );
});

test("P2.3.3-TZ actual production classifier yields identical results across UTC, Africa/Johannesburg, America/New_York, and Pacific/Auckland subprocesses", () => {
  const tsxCli = resolveTsxCliPath();
  const probeScript = `
    import { classifyFixtureProvenanceFromRecord, isEssentialRequest, parseKickoffMs } from "./src/lib/football-quota.ts";
    const nowMs = Date.parse("2026-12-08T12:00:00Z");
    const evalCase = (status, kickoffIso, customNowMs = nowMs) => {
      const provenance = classifyFixtureProvenanceFromRecord({ status, kickoffIso, nowMs: customNowMs });
      const essential = isEssentialRequest("/fixtures", { id: 910015 }, new Date(customNowMs), { fixtureProvenance: provenance });
      const parsedMs = parseKickoffMs(kickoffIso);
      return { provenance, essential, parsedMs: Number.isFinite(parsedMs) ? parsedMs : null };
    };
    const results = {
      dateOnlyNs: evalCase("NS", "2026-12-08"),
      dateOnlyTbd: evalCase("TBD", "2026-12-08"),
      tzLessNs: evalCase("NS", "2026-12-08T13:00:00"),
      tzLessTbd: evalCase("TBD", "2026-12-08T13:00:00"),
      invalidFeb30: evalCase("NS", "2026-02-30T13:00:00Z"),
      invalidOffset: evalCase("NS", "2026-12-08T13:00:00+0200"),
      utcInstant: evalCase("NS", "2026-12-08T13:00:00Z"),
      plusTwoInstant: evalCase("NS", "2026-12-08T15:00:00+02:00"),
      minusFiveInstant: evalCase("NS", "2026-12-08T08:00:00-05:00"),
      fractionalUtc: evalCase("TBD", "2026-12-08T13:00:00.250Z"),
      fractionalOffset: evalCase("TBD", "2026-12-08T15:00:00.250+02:00"),
      leapValid: evalCase("NS", "2028-02-29T13:00:00Z", Date.parse("2028-02-29T12:00:00Z")),
      leapInvalid: evalCase("NS", "2025-02-29T13:00:00Z", Date.parse("2025-02-28T12:00:00Z")),
    };
    console.log(JSON.stringify({ tzEnv: process.env.TZ, resolvedTz: Intl.DateTimeFormat().resolvedOptions().timeZone, results }));
  `;

  const zones = ["UTC", "Africa/Johannesburg", "America/New_York", "Pacific/Auckland"];
  const outputs = {};
  for (const tz of zones) {
    const cleanEnv = { ...process.env, TZ: tz };
    delete cleanEnv.FOOTBALL_FIXED_DATE_UTC;
    const stdout = execFileSync(process.execPath, [tsxCli, "-e", probeScript], {
      env: cleanEnv,
      encoding: "utf8",
      windowsHide: true,
    });
    const parsed = JSON.parse(stdout.trim());
    assert.equal(parsed.tzEnv, tz);
    outputs[tz] = parsed.results;

    assert.equal(parsed.results.dateOnlyNs.essential, false);
    assert.equal(parsed.results.dateOnlyTbd.essential, false);
    assert.equal(parsed.results.tzLessNs.essential, false);
    assert.equal(parsed.results.tzLessTbd.essential, false);
    assert.equal(parsed.results.invalidFeb30.essential, false);
    assert.equal(parsed.results.invalidOffset.essential, false);
    assert.equal(parsed.results.leapInvalid.essential, false);

    assert.equal(parsed.results.utcInstant.essential, true);
    assert.equal(parsed.results.plusTwoInstant.essential, true);
    assert.equal(parsed.results.minusFiveInstant.essential, true);
    assert.equal(parsed.results.utcInstant.parsedMs, parsed.results.plusTwoInstant.parsedMs);
    assert.equal(parsed.results.utcInstant.parsedMs, parsed.results.minusFiveInstant.parsedMs);
    assert.equal(parsed.results.fractionalUtc.essential, true);
    assert.equal(parsed.results.fractionalUtc.parsedMs, parsed.results.fractionalOffset.parsedMs);
    assert.equal(parsed.results.leapValid.essential, true);
  }

  for (const tz of zones.slice(1)) {
    assert.deepEqual(outputs[tz], outputs.UTC, `Subprocess TZ=${tz} diverged from TZ=UTC`);
  }
});

/* -------------------------------------------------------------------------- */
/* Phase P2.3.5 — Shared Strict Kickoff Presentation & Cross-TZ Determinism   */
/* -------------------------------------------------------------------------- */
test("P2.3.5-DISPLAY shared strict parser and formatLocalDateTimeDisplay reject incomplete kickoffs while preserving valid instants and calendar dates", () => {
  assert.equal(parseKickoffMs.name, "parseStrictIsoTimestampMs", "Quota parser must re-export parseStrictIsoTimestampMs from dates.ts");
  const quotaSrc = readFileSync(new URL("./football-quota.ts", import.meta.url), "utf8");
  const tzSrc = readFileSync(new URL("./football-timezone.ts", import.meta.url), "utf8");
  assert.match(quotaSrc, /import\s*\{[^}]*parseStrictIsoTimestampMs[^}]*\}\s*from\s*"@\/lib\/dates"/);
  assert.match(tzSrc, /import\s*\{[^}]*parseStrictIsoTimestampMs[^}]*\}\s*from\s*"@\/lib\/dates"/);
  assert.doesNotMatch(quotaSrc, /const\s+ISO_KICKOFF_PATTERN\s*=/, "football-quota.ts must not duplicate the strict kickoff regex");
  assert.doesNotMatch(tzSrc, /const\s+ISO_KICKOFF_PATTERN\s*=/, "football-timezone.ts must not duplicate the strict kickoff regex");

  const incompleteInputs = [
    ["null", null],
    ["missing/undefined", undefined],
    ["empty", ""],
    ["whitespace", "   "],
    ["date-only", "2026-12-08"],
    ["timezone-less", "2026-12-08T14:00:00"],
    ["missing seconds", "2026-12-08T14:00Z"],
    ["space-separated", "2026-12-08 14:00:00Z"],
    ["impossible calendar date", "2026-02-30T14:00:00Z"],
    ["invalid leap-year", "2025-02-29T14:00:00Z"],
    ["invalid hour", "2026-12-08T24:00:00Z"],
    ["invalid minute", "2026-12-08T14:60:00Z"],
    ["invalid offset hour", "2026-12-08T14:00:00+24:00"],
    ["invalid offset minute", "2026-12-08T14:00:00+02:60"],
    ["colonless offset", "2026-12-08T14:00:00+0200"],
  ];

  for (const [label, value] of incompleteInputs) {
    assert.ok(Number.isNaN(parseStrictIsoTimestampMs(value)), `${label}: parseStrictIsoTimestampMs must return NaN`);
    assert.ok(Number.isNaN(parseKickoffMs(value)), `${label}: parseKickoffMs must return NaN`);
    assert.equal(parseKickoffInstant(value), null, `${label}: parseKickoffInstant must return null`);
    assert.equal(formatKickoffInTimeZone(value, "Africa/Johannesburg"), "—", `${label}: formatKickoffInTimeZone must not fabricate a time`);
    const timeDisplay = formatLocalDateTimeDisplay({
      value,
      mode: "time",
      timeZone: "Africa/Johannesburg",
      fallback: "Time not confirmed",
    });
    assert.equal(timeDisplay.text, "Time not confirmed", `${label}: mode=time must render fallback`);
    assert.equal(timeDisplay.dateTimeAttr, undefined, `${label}: mode=time must not emit misleading dateTime`);
    assert.equal(timeDisplay.isConfirmedInstant, false);

    const dtDisplay = formatLocalDateTimeDisplay({
      value,
      mode: "datetime",
      timeZone: "Africa/Johannesburg",
      fallback: "Time not confirmed",
    });
    assert.equal(dtDisplay.text, "Time not confirmed", `${label}: mode=datetime must render fallback`);
    assert.equal(dtDisplay.dateTimeAttr, undefined);
  }

  // Legitimate calendar-date compatibility: YYYY-MM-DD works in mode="date" and calendar navigation helpers
  const calDisplay = formatLocalDateTimeDisplay({
    value: "2026-12-08",
    mode: "date",
    timeZone: "Africa/Johannesburg",
    fallback: "TBD",
  });
  assert.equal(calDisplay.text, "Tue, 8 Dec 2026");
  assert.equal(calDisplay.dateTimeAttr, "2026-12-08");
  assert.equal(calDisplay.isConfirmedInstant, false);
  assert.equal(formatCalendarDate("2026-12-08", "en-GB", "UTC"), "Tue, 8 Dec 2026");
  assert.deepEqual(utcDatesForLocalDay("2026-12-08", "Africa/Johannesburg"), ["2026-12-07", "2026-12-08"]);
  assert.deepEqual(resolveDailyDateNavigation("2026-12-08", "2026-12-08"), {
    selectedDate: "2026-12-08",
    previousDate: "2026-12-07",
    nextDate: "2026-12-09",
    todayDate: "2026-12-08",
    isToday: true,
  });

  // Valid complete timestamps (UTC, explicit offset, fractional seconds, leap year) convert identically
  for (const equivalentIso of [
    "2026-12-08T14:00:00Z",
    "2026-12-08T16:00:00+02:00",
    "2026-12-08T09:00:00-05:00",
    "2026-12-08T14:00:00.250Z",
  ]) {
    const disp = formatLocalDateTimeDisplay({
      value: equivalentIso,
      mode: "time",
      timeZone: "Africa/Johannesburg",
      fallback: "Time not confirmed",
    });
    assert.equal(disp.text, "16:00", `${equivalentIso} must format as 16:00 in Africa/Johannesburg`);
    assert.equal(disp.isConfirmedInstant, true);
    assert.ok(disp.dateTimeAttr?.startsWith("2026-12-08T14:00:00."));
    assert.equal(dateInTimeZone(equivalentIso, "Africa/Johannesburg"), "2026-12-08");
  }

  const leapDisp = formatLocalDateTimeDisplay({
    value: "2028-02-29T22:30:00Z",
    mode: "date",
    timeZone: "Africa/Johannesburg",
  });
  assert.equal(leapDisp.text, "Wed, 1 Mar 2028");
  assert.equal(leapDisp.isConfirmedInstant, true);
});

test("P2.3.5-DISPLAY-TZ actual fixture presentation helper yields identical results across UTC, Africa/Johannesburg, America/New_York, and Pacific/Auckland subprocesses", () => {
  const tsxCli = resolveTsxCliPath();
  const probeScript = `
    import { formatLocalDateTimeDisplay, formatKickoffInTimeZone, parseKickoffInstant } from "./src/lib/football-timezone.ts";
    const tz = "Africa/Johannesburg";
    const check = (value, mode = "time", fallback = "Time not confirmed") => ({
      instant: parseKickoffInstant(value)?.toISOString() ?? null,
      kickoff: formatKickoffInTimeZone(value, tz),
      display: formatLocalDateTimeDisplay({ value, mode, timeZone: tz, fallback }),
    });
    const results = {
      missing: check(null),
      empty: check(""),
      dateOnlyTime: check("2026-12-08", "time"),
      dateOnlyDate: check("2026-12-08", "date", "TBD"),
      tzLessTime: check("2026-12-08T14:00:00", "time"),
      tzLessDate: check("2026-12-08T14:00:00", "date", "TBD"),
      missingSec: check("2026-12-08T14:00Z", "time"),
      spaceSep: check("2026-12-08 14:00:00Z", "time"),
      impossibleDate: check("2026-02-30T14:00:00Z", "time"),
      validUtc: check("2026-12-08T14:00:00Z", "time"),
      validPlus2: check("2026-12-08T16:00:00+02:00", "time"),
      validMinus5: check("2026-12-08T09:00:00-05:00", "time"),
      validFractional: check("2026-12-08T14:00:00.500Z", "time"),
      validLeap: check("2028-02-29T14:00:00Z", "time"),
    };
    console.log(JSON.stringify({ tzEnv: process.env.TZ, resolvedTz: Intl.DateTimeFormat().resolvedOptions().timeZone, results }));
  `;

  const zones = ["UTC", "Africa/Johannesburg", "America/New_York", "Pacific/Auckland"];
  const outputs = {};
  for (const tz of zones) {
    const cleanEnv = { ...process.env, TZ: tz };
    delete cleanEnv.FOOTBALL_FIXED_DATE_UTC;
    const stdout = execFileSync(process.execPath, [tsxCli, "-e", probeScript], {
      env: cleanEnv,
      encoding: "utf8",
      windowsHide: true,
    });
    const parsed = JSON.parse(stdout.trim());
    assert.equal(parsed.tzEnv, tz);
    outputs[tz] = parsed.results;

    // Unknown / incomplete cases must never fabricate a time or dateTimeAttr
    assert.equal(parsed.results.tzLessTime.display.text, "Time not confirmed");
    assert.equal(parsed.results.tzLessTime.display.dateTimeAttr, undefined);
    assert.equal(parsed.results.tzLessDate.display.text, "TBD");
    assert.equal(parsed.results.dateOnlyTime.display.text, "Time not confirmed");
    assert.equal(parsed.results.dateOnlyTime.display.dateTimeAttr, undefined);
    assert.equal(parsed.results.dateOnlyDate.display.text, "Tue, 8 Dec 2026");
    assert.equal(parsed.results.dateOnlyDate.display.dateTimeAttr, "2026-12-08");
    assert.equal(parsed.results.missing.display.text, "Time not confirmed");

    // Equivalent valid instants must all display 16:00 in Africa/Johannesburg
    assert.equal(parsed.results.validUtc.display.text, "16:00");
    assert.equal(parsed.results.validPlus2.display.text, "16:00");
    assert.equal(parsed.results.validMinus5.display.text, "16:00");
    assert.equal(parsed.results.validFractional.display.text, "16:00");
    assert.equal(parsed.results.validLeap.display.text, "16:00");
  }

  for (const tz of zones.slice(1)) {
    assert.deepEqual(outputs[tz], outputs.UTC, `Display subprocess TZ=${tz} diverged from TZ=UTC`);
  }
});

/* -------------------------------------------------------------------------- */
/* Finding P1-D — Exact 10-key verify / 4-key inject-failure DB contract      */
/* -------------------------------------------------------------------------- */
test("P2.2-P1D strict DB report validator enforces exact 10-key verify & 4-key inject-failure contracts and rejects all 13 malformed/partial variants", () => {
  const valid = makeFullValidVerifyReport();
  assert.equal(validateCataloguePersistenceReportJson(JSON.stringify(valid), "verify").ownedKeysVerified, 10);

  // 1. Reject 8-key report (previous pre-P2.2 threshold!)
  const eightKeys = makeFullValidVerifyReport({
    ownedKeysVerified: 8,
    ownedCacheKeyLabels: valid.ownedCacheKeyLabels.slice(0, 8),
    ownedCacheKeys: valid.ownedCacheKeys.slice(0, 8),
    cleanup: { ownedKeysTargeted: 8, deleted: { football_provider_cache: 8 } },
  });
  assert.throws(() => validateCataloguePersistenceReportJson(JSON.stringify(eightKeys), "verify"), /exactly 10/);

  // 2. Reject 9-key report (missing match-detail or H2H)
  const nineKeys = makeFullValidVerifyReport({
    ownedKeysVerified: 9,
    ownedCacheKeyLabels: valid.ownedCacheKeyLabels.slice(0, 9),
    ownedCacheKeys: valid.ownedCacheKeys.slice(0, 9),
    cleanup: { ownedKeysTargeted: 9, deleted: { football_provider_cache: 9 } },
  });
  assert.throws(() => validateCataloguePersistenceReportJson(JSON.stringify(nineKeys), "verify"), /exactly 10/);

  // 3. Reject 10 unrelated keys
  const unrelatedLabels = valid.ownedCacheKeyLabels.map((l, i) => (i === 9 ? "bogus-key" : l));
  const unrelatedKeys = makeFullValidVerifyReport({
    ownedCacheKeyLabels: unrelatedLabels,
    ownedCacheKeys: unrelatedLabels.map((label, idx) => ({ label, cacheKey: `${(idx + 1).toString(16).padStart(64, "d")}` })),
  });
  assert.throws(() => validateCataloguePersistenceReportJson(JSON.stringify(unrelatedKeys), "verify"), /exact expected label set/);

  const arbitraryCanonicalShapes = makeFullValidVerifyReport({
    ownedCacheKeys: valid.ownedCacheKeys.map((entry, idx) => ({
      ...entry,
      cacheKey: `${(idx + 1).toString(16).padStart(64, "a")}`,
    })),
  });
  assert.throws(
    () => validateCataloguePersistenceReportJson(JSON.stringify(arbitraryCanonicalShapes), "verify"),
    /canonical production cache-key derivation/,
  );

  // 4. Reject duplicate labels / duplicate hashes
  const dupLabels = makeFullValidVerifyReport({
    ownedCacheKeyLabels: [...valid.ownedCacheKeyLabels.slice(0, 9), "countries"],
  });
  assert.throws(() => validateCataloguePersistenceReportJson(JSON.stringify(dupLabels), "verify"), /duplicates/);

  const dupHash = makeFullValidVerifyReport({
    ownedCacheKeys: valid.ownedCacheKeys.map((entry, idx) => (idx === 1 ? { ...entry, cacheKey: valid.ownedCacheKeys[0].cacheKey } : entry)),
  });
  assert.throws(() => validateCataloguePersistenceReportJson(JSON.stringify(dupHash), "verify"), /Duplicate ownedCacheKeys hash/);

  // 5. Reject missing match-detail cache reuse / timestamp preservation
  assert.throws(
    () => validateCataloguePersistenceReportJson(JSON.stringify(makeFullValidVerifyReport({ matchDetailCacheReuse: null })), "verify"),
    /matchDetailCacheReuse/,
  );
  assert.throws(
    () => validateCataloguePersistenceReportJson(JSON.stringify(makeFullValidVerifyReport({
      matchDetailCacheReuse: { ...valid.matchDetailCacheReuse, warmDataFetchedAt: "2026-12-08T12:00:59.000Z", preservedDataFetchedAt: false },
    })), "verify"),
    /preserve exact coldDataFetchedAt/,
  );

  // 6. Reject missing H2H cache reuse
  assert.throws(
    () => validateCataloguePersistenceReportJson(JSON.stringify(makeFullValidVerifyReport({ h2hCacheReuse: null })), "verify"),
    /h2hCacheReuse/,
  );

  // 7. Reject unexpected extra provider endpoint or count !== 1
  assert.throws(
    () => validateCataloguePersistenceReportJson(JSON.stringify(makeFullValidVerifyReport({
      providerRequests: { ...valid.providerRequests, "/fixtures/statistics?fixture=910001": 1 },
    })), "verify"),
    /exactly 10 distinct providerRequests/,
  );
  assert.throws(
    () => validateCataloguePersistenceReportJson(JSON.stringify(makeFullValidVerifyReport({
      providerRequests: { ...valid.providerRequests, "/fixtures?id=910001": 2 },
    })), "verify"),
    /=== 1/,
  );

  // 8. Reject wrong mode mismatch (inject-failure report validated as verify or vice versa)
  assert.throws(() => validateCataloguePersistenceReportJson(JSON.stringify(valid), "inject-failure"), /mode must equal/);

  // 9. Reject incomplete cleanup deletion count
  assert.throws(
    () => validateCataloguePersistenceReportJson(JSON.stringify(makeFullValidVerifyReport({
      cleanup: { ownedKeysTargeted: 10, deleted: { football_provider_cache: 9 } },
    })), "verify"),
    /football_provider_cache must equal 10/,
  );

  // 10. Reject contaminated stdout / stderr
  assert.throws(() => validateCataloguePersistenceReportJson(`WARN noise\n${JSON.stringify(valid)}`, "verify"), /not clean JSON/);
});

/* -------------------------------------------------------------------------- */
/* Finding P2-A — Missing vs. empty vs. malformed bundled data                */
/* -------------------------------------------------------------------------- */
test("P2.2-P2A bundled data classifier distinguishes present_populated, present_empty, absent, and malformed without coercing malformed to valid empty", () => {
  const populated = classifyBundledFixtureData({
    events: [{ type: "Goal" }],
    statistics: [{ team: { id: 1 }, statistics: [] }],
    lineups: [{ team: { id: 1 }, startXI: [] }],
    players: [{ team: { id: 1 }, players: [] }],
  });
  assert.deepEqual(populated, {
    events: "present_populated",
    statistics: "present_populated",
    lineups: "present_populated",
    players: "present_populated",
  });

  const empty = classifyBundledFixtureData({ events: [], statistics: [], lineups: [], players: [] });
  assert.deepEqual(empty, {
    events: "present_empty",
    statistics: "present_empty",
    lineups: "present_empty",
    players: "present_empty",
  });

  const absent = classifyBundledFixtureData({ events: undefined, statistics: null });
  assert.deepEqual(absent, {
    events: "absent",
    statistics: "absent",
    lineups: "absent",
    players: "absent",
  });

  const malformed = classifyBundledFixtureData({
    events: "not-an-array",
    statistics: { broken: true },
    lineups: [null],
    players: [42],
  });
  assert.deepEqual(malformed, {
    events: "malformed",
    statistics: "malformed",
    lineups: "malformed",
    players: "malformed",
  });

  // Availability resolution preserves malformed vs coverage_unknown vs not_covered vs not_published
  assert.equal(
    resolveSectionAvailability({ section: "statistics", fixtureStatus: "1H", hasData: false, coverage: null, coverageStatus: "known", bundledState: "malformed" }),
    "malformed",
  );
  assert.equal(
    resolveSectionAvailability({ section: "statistics", fixtureStatus: "FT", hasData: false, coverage: null, coverageStatus: "unknown", bundledState: "present_empty" }),
    "coverage_unknown",
  );
  assert.equal(
    resolveSectionAvailability({
      section: "statistics",
      fixtureStatus: "FT",
      hasData: false,
      coverage: { fixtures: { events: true, lineups: true, statistics_fixtures: false, statistics_players: false }, standings: true, players: true, top_scorers: false, top_assists: false, top_cards: false, injuries: false, predictions: false, odds: false },
      coverageStatus: "known",
      bundledState: "present_empty",
    }),
    "not_covered",
  );
});

/* -------------------------------------------------------------------------- */
/* Finding P2-B — Exact-season competition coverage                           */
/* -------------------------------------------------------------------------- */
test("P2.2-P2B resolveExactSeasonCoverage matches exact season ONLY and never falls back to current or first season", () => {
  const fullCov = { fixtures: { events: true, lineups: true, statistics_fixtures: true, statistics_players: true }, standings: true, players: true, top_scorers: true, top_assists: true, top_cards: true, injuries: true, predictions: true, odds: false };
  const minimalCov = { fixtures: { events: true, lineups: false, statistics_fixtures: false, statistics_players: false }, standings: false, players: false, top_scorers: false, top_assists: false, top_cards: false, injuries: false, predictions: false, odds: false };

  const competitions = [
    {
      id: 9003,
      name: "Synthetic Premier Division",
      type: "League",
      logo: "",
      country: { name: "South Africa", code: "ZA", flag: null },
      routeKey: "synthetic-premier-division-9003",
      currentSeason: 2026,
      seasons: [
        { year: 2024, start: "2024-08-01", end: "2025-05-31", current: false, coverage: minimalCov },
        { year: 2026, start: "2026-08-01", end: "2027-05-31", current: true, coverage: fullCov },
      ],
    },
    {
      id: 9099,
      name: "Incomplete Coverage Cup",
      type: "Cup",
      logo: "",
      country: { name: "World", code: null, flag: null },
      routeKey: "incomplete-coverage-cup-9099",
      currentSeason: 2026,
      seasons: [
        { year: 2026, start: "2026-01-01", end: "2026-12-31", current: true, coverage: { fixtures: { events: true } } },
      ],
    },
  ];

  // Exact current season match
  const exact2026 = resolveExactSeasonCoverage(competitions, 9003, 2026);
  assert.equal(exact2026.status, "known");
  assert.equal(exact2026.coverage?.fixtures.statistics_fixtures, true);

  // Exact historical season match uses 2024's minimal coverage, NOT 2026's full coverage!
  const exact2024 = resolveExactSeasonCoverage(competitions, 9003, 2024);
  assert.equal(exact2024.status, "known");
  assert.equal(exact2024.coverage?.fixtures.statistics_fixtures, false);

  // Missing historical season 2022 -> MUST return unknown, NEVER fall back to current 2026 or first 2024!
  const missing2022 = resolveExactSeasonCoverage(competitions, 9003, 2022);
  assert.equal(missing2022.status, "unknown");
  assert.equal(missing2022.coverage, null);
  assert.equal(missing2022.reason, "season_missing");

  // Missing competition -> unknown
  const missingComp = resolveExactSeasonCoverage(competitions, 99999, 2026);
  assert.equal(missingComp.status, "unknown");
  assert.equal(missingComp.reason, "competition_missing");

  // Incomplete coverage payload -> unknown
  const incomplete = resolveExactSeasonCoverage(competitions, 9099, 2026);
  assert.equal(incomplete.status, "unknown");
  assert.equal(incomplete.reason, "coverage_incomplete");

  // Invalid inputs -> unknown
  assert.equal(resolveExactSeasonCoverage(competitions, 0, 2026).reason, "invalid_input");
  assert.equal(resolveExactSeasonCoverage(competitions, 9003, 1800).reason, "invalid_input");
});

/* -------------------------------------------------------------------------- */
/* Finding P2-C — Non-destructive events & cautious period/shootout inference */
/* -------------------------------------------------------------------------- */
test("P2.2-P2C event normalization preserves identical same-minute events, uses multiset reconciliation, and never misclassifies elapsed > 120 without shootout marker", () => {
  const twoIdenticalYellows = [
    { time: { elapsed: 88, extra: null }, team: { id: 1, name: "Home", logo: null }, player: { id: null, name: null }, assist: { id: null, name: null }, type: "Card", detail: "Yellow Card", comments: "Bench dissent" },
    { time: { elapsed: 88, extra: null }, team: { id: 1, name: "Home", logo: null }, player: { id: null, name: null }, assist: { id: null, name: null }, type: "Card", detail: "Yellow Card", comments: "Bench dissent" },
  ];
  const norm = normalizeFixtureEvents(twoIdenticalYellows, 1, 2, "2H");
  assert.equal(norm.length, 2, "Both identical unattributed same-minute events MUST be preserved");
  assert.equal(norm[0].occurrenceIndex, 0);
  assert.equal(norm[1].occurrenceIndex, 1);
  assert.notEqual(norm[0].key, norm[1].key);
  assert.equal(norm[0].periodDerived, true);

  // Multiset reconciliation: removing one of two identical events reports removed=1, added=0
  const oneYellow = normalizeFixtureEvents([twoIdenticalYellows[0]], 1, 2, "2H");
  const rec = reconcileFixtureEvents(norm, oneYellow);
  assert.deepEqual(rec.diff, { added: 0, removed: 1, changed: true });

  // elapsed > 120 WITHOUT shootout text on a regular ET match MUST NOT be classified as Penalty Shootout!
  const anomalousLate = normalizeFixtureEvents(
    [
      { time: { elapsed: 122, extra: null }, team: { id: 1, name: "Home", logo: null }, player: { id: 10, name: "Late Scorer" }, assist: { id: null, name: null }, type: "Goal", detail: "Normal Goal", comments: null },
      { time: { elapsed: 123, extra: null }, team: { id: 2, name: "Away", logo: null }, player: { id: 20, name: "Late Card" }, assist: { id: null, name: null }, type: "Card", detail: "Yellow Card", comments: null },
    ],
    1,
    2,
    "ET",
  );
  assert.equal(anomalousLate[0].category, "goal", "Normal Goal at 122' in ET must remain goal, not penalty_shootout");
  assert.equal(anomalousLate[0].period, "UNKNOWN", "elapsed > 120 without explicit shootout marker goes to UNKNOWN derived period");
  assert.equal(anomalousLate[1].category, "yellow_card");
  assert.equal(anomalousLate[1].period, "UNKNOWN");

  // Explicit shootout comment OR Penalty event during PEN status at >= 120' IS classified as penalty_shootout
  const explicitShootout = normalizeFixtureEvents(
    [
      { time: { elapsed: 120, extra: null }, team: { id: 1, name: "Home", logo: null }, player: { id: 11, name: "Kicker 1" }, assist: { id: null, name: null }, type: "Goal", detail: "Penalty", comments: "Penalty Shootout" },
      { time: { elapsed: 120, extra: null }, team: { id: 2, name: "Away", logo: null }, player: { id: 21, name: "Kicker 2" }, assist: { id: null, name: null }, type: "Goal", detail: "Missed Penalty", comments: null },
    ],
    1,
    2,
    "PEN",
  );
  assert.equal(explicitShootout[0].category, "penalty_shootout");
  assert.equal(explicitShootout[0].period, "PEN");
  assert.equal(explicitShootout[1].category, "penalty_shootout");
  assert.equal(explicitShootout[1].period, "PEN");
});

/* -------------------------------------------------------------------------- */
/* Free-mode 900s retry floor & revised Section 12 quota model                */
/* -------------------------------------------------------------------------- */
test("P2.2 free-mode retry backoff never drops below 900s floor and revised quota model separates cold, refresh, H2H, granular, retry, and unknown discovery costs", () => {
  const f0 = computeMatchRefreshPolicy({ status: "1H", planMode: "free", consecutiveFailures: 0 });
  const f1 = computeMatchRefreshPolicy({ status: "1H", planMode: "free", consecutiveFailures: 1 });
  const f2 = computeMatchRefreshPolicy({ status: "1H", planMode: "free", consecutiveFailures: 2 });
  const f3 = computeMatchRefreshPolicy({ status: "1H", planMode: "free", consecutiveFailures: 3 });
  const f4 = computeMatchRefreshPolicy({ status: "1H", planMode: "free", consecutiveFailures: 4 });
  assert.equal(f0.effectiveIntervalMs, 900_000);
  assert.equal(f1.effectiveIntervalMs, 1_800_000, "Free-mode 1st failure must back off to 1800s, NEVER drop to 300s");
  assert.equal(f2.effectiveIntervalMs, 3_600_000);
  assert.equal(f3.effectiveIntervalMs, 3_600_000);
  assert.equal(f4.enabled, false);
  assert.equal(f4.stoppedForFailures, true);

  // Revised quota model breakdown
  const model = estimateMatchCentreQuotaModel({
    simultaneousLiveFixtures: 5,
    matchDurationMinutes: 60,
    concurrentVisitorsPerFixture: 500,
    includeH2hTabOpened: true,
    granularFallbacksPerFixture: 1,
    unknownDiscoveryRequests: 10,
    retryAllowanceRatio: 0.1,
    includeInitialColdFetch: true,
    configuredDailyLimit: 100,
    configuredDailyReserve: 10,
    configuredMinuteLimit: 10,
    configuredMinuteReserve: 2,
  });
  assert.equal(model.initialColdDetailDispatches, 5);
  assert.equal(model.windowRefreshDetailDispatches, 300);
  assert.equal(model.upstreamFixtureDetailDispatches, 305);
  assert.equal(model.upstreamH2hDispatches, 5);
  assert.equal(model.upstreamGranularFallbackDispatches, 5);
  assert.equal(model.upstreamUnknownDiscoveryDispatches, 10);
  assert.equal(model.upstreamRetryDispatches, 33);
  assert.equal(model.totalUpstreamDispatches, 305 + 5 + 5 + 10 + 33);
  assert.equal(model.fitsConfiguredDailyLimit, false);
  assert.equal(model.assumptions.length >= 3, true);
});

/* -------------------------------------------------------------------------- */
/* Phase P2.5.1 — Stable Synthetic Fixture Identity Across Fixed-Date Envs    */
/* -------------------------------------------------------------------------- */
test("P2.5.1-SYNTHETIC-ID canonical and date-shifted fixture lookups remain stable across 2026-12-08, 2026-11-25, and unset FOOTBALL_FIXED_DATE_UTC", () => {
  const envs = {
    dec08: { FOOTBALL_FIXED_DATE_UTC: SYNTHETIC_CANONICAL_DATE },
    nov25: { FOOTBALL_FIXED_DATE_UTC: SYNTHETIC_CI_LOAD_DATE },
    unset: {},
  };

  const baselineCanonical = querySyntheticFixtures(
    new URLSearchParams("id=910001"),
    { ciMode: "loopback", env: envs.dec08 },
  );
  assert.equal(baselineCanonical.response.length, 1);
  const f910001 = baselineCanonical.response[0];
  assert.equal(f910001.fixture.id, 910001);
  assert.equal(f910001.fixture.date, "2026-12-08T00:30:00+00:00");
  assert.equal(f910001.teams.home.id, 9201);
  assert.equal(f910001.teams.away.id, 9202);
  assert.equal(f910001.league.id, 9003);
  assert.equal(f910001.league.season, 2026);
  assert.equal(f910001.events.length, 3);
  assert.equal(f910001.lineups.length, 2);
  assert.equal(f910001.statistics.length, 2);
  assert.equal(f910001.players.length, 2);

  for (const [label, env] of Object.entries(envs)) {
    for (const ciMode of ["loopback", "protected"]) {
      // Canonical 910001 must resolve identically regardless of operational reference date or provider mode
      const res = querySyntheticFixtures(new URLSearchParams("id=910001"), { ciMode, env });
      assert.deepEqual(res.errors, []);
      assert.equal(res.response.length, 1, `${label}/${ciMode}: canonical 910001 must resolve`);
      assert.deepEqual(
        res.response[0],
        f910001,
        `${label}/${ciMode}: canonical 910001 must keep identical date, teams, competition, and payload`,
      );

      // All four granular ID-based endpoints must resolve identical canonical 910001 data
      assert.deepEqual(querySyntheticFixtureEvents(new URLSearchParams("fixture=910001"), { ciMode, env }).response, f910001.events);
      assert.deepEqual(querySyntheticFixtureStatistics(new URLSearchParams("fixture=910001"), { ciMode, env }).response, f910001.statistics);
      assert.deepEqual(querySyntheticFixtureLineups(new URLSearchParams("fixture=910001"), { ciMode, env }).response, f910001.lineups);
      assert.deepEqual(querySyntheticFixturePlayers(new URLSearchParams("fixture=910001"), { ciMode, env }).response, f910001.players);

      // Existing G5 fixture 990001 preserves exact mode-specific team names
      const ciFixture = querySyntheticFixtures(new URLSearchParams("id=990001"), { ciMode, env });
      assert.equal(ciFixture.response.length, 1);
      assert.equal(ciFixture.response[0].fixture.id, 990001);
      assert.equal(ciFixture.response[0].teams.home.name, ciMode === "protected" ? "Synthetic Home" : "CI Home");
      assert.equal(ciFixture.response[0].teams.away.name, ciMode === "protected" ? "Synthetic Away" : "CI Away");

      // Special P2 test fixtures remain intact under every operational fixed date
      assert.equal(querySyntheticFixtures(new URLSearchParams(`id=${SYNTHETIC_CORRECTION_FIXTURE_ID}`), { ciMode, env: { ...env, revision: 1 } }).response[0].goals.home, 1);
      assert.equal(querySyntheticFixtures(new URLSearchParams(`id=${SYNTHETIC_CORRECTION_FIXTURE_ID}`), { ciMode, env: { ...env, revision: 2 } }).response[0].goals.home, 0);
      assert.ok(querySyntheticFixtures(new URLSearchParams(`id=${SYNTHETIC_ERROR_ENVELOPE_FIXTURE_ID}`), { ciMode, env }).errors.fixture);
      assert.equal(querySyntheticFixtures(new URLSearchParams(`id=${SYNTHETIC_UNAVAILABLE_FIXTURE_ID}`), { ciMode, env }).httpStatus, 503);
      assert.equal(querySyntheticFixtures(new URLSearchParams(`id=${SYNTHETIC_MISSING_STATS_FIXTURE_ID}`), { ciMode, env }).response[0].statistics, undefined);
      assert.equal(querySyntheticFixtureStatistics(new URLSearchParams(`fixture=${SYNTHETIC_MISSING_STATS_FIXTURE_ID}`), { ciMode, env }).response.length, 2);
      assert.equal(querySyntheticFixtures(new URLSearchParams(`id=${SYNTHETIC_UNKNOWN_SEASON_FIXTURE_ID}`), { ciMode, env }).response[0].league.season, 2022);

      // Unknown IDs always return empty (never fabricated fallback)
      for (const unknownId of ["999999", "88888001", "910099", "0", "-1", "abc"]) {
        const missing = querySyntheticFixtures(new URLSearchParams(`id=${unknownId}`), { ciMode, env });
        assert.equal(missing.response.length, 0, `${label}/${ciMode}: unknown id=${unknownId} must return empty`);
      }

      // Date-filtered canonical Dec 8 preserves all 22 canonical fixtures
      const dec8List = querySyntheticFixtures(new URLSearchParams("date=2026-12-08&timezone=UTC"), { ciMode, env });
      assert.equal(dec8List.response.length, 22);
      assert.equal(dec8List.response[0].fixture.id, 910001);

      // Date-filtered Nov 25 preserves 1-fixture CI contract by default, and 22 shifted fixtures in p1-global profile
      const nov25Ci = querySyntheticFixtures(new URLSearchParams("date=2026-11-25&timezone=UTC"), { ciMode, env });
      assert.equal(nov25Ci.response.length, 1);
      assert.equal(nov25Ci.response[0].fixture.id, 990001);
      const nov25Global = querySyntheticFixtures(
        new URLSearchParams("date=2026-11-25&timezone=UTC"),
        { ciMode, env: { ...env, SYNTHETIC_DATASET_PROFILE: "p1-global" } },
      );
      assert.equal(nov25Global.response.length, 22);
      assert.equal(nov25Global.response[0].fixture.id, 948801);
      assert.equal(nov25Global.response[0].fixture.date, "2026-11-25T00:30:00+00:00");
    }
  }

  // Date-shifted Nov 25 fixture 948801 resolves cleanly under Nov 25 env and does NOT bleed into Dec 8 env
  const shiftedNov25 = querySyntheticFixtures(new URLSearchParams("id=948801"), { ciMode: "loopback", env: envs.nov25 });
  assert.equal(shiftedNov25.response.length, 1);
  assert.equal(shiftedNov25.response[0].fixture.id, 948801);
  assert.equal(shiftedNov25.response[0].fixture.date, "2026-11-25T00:30:00+00:00");
  assert.equal(querySyntheticFixtureEvents(new URLSearchParams("fixture=948801"), { ciMode: "loopback", env: envs.nov25 }).response.length, 0);
  assert.equal(querySyntheticFixtures(new URLSearchParams("id=948801"), { ciMode: "loopback", env: envs.dec08 }).response.length, 0);

  // Batch ids lookup resolves both canonical 910001 and shifted 948801 + 990001 without duplicates
  const batchRes = querySyntheticFixtures(new URLSearchParams("ids=910001-948801-990001-999999"), { ciMode: "loopback", env: envs.nov25 });
  assert.deepEqual(batchRes.response.map((item) => item.fixture.id).sort((a, b) => a - b), [910001, 948801, 990001]);

  // Canonical H2H pair 9201-9202 preserved
  const h2hRes = querySyntheticHeadToHead(new URLSearchParams("h2h=9201-9202&last=10"));
  assert.deepEqual(h2hRes.errors, []);
  assert.equal(h2hRes.response.length, 5);
});

test("P2.5.1-PROVIDER-PARITY protected synthetic provider HTTP server matches loopback dataset semantics under FOOTBALL_FIXED_DATE_UTC=2026-11-25", async () => {
  const callerSa = "football-runtime@football-scores-dev.iam.gserviceaccount.com";
  const adminSa = "football-ci-test@football-scores-dev.iam.gserviceaccount.com";
  const expectedAudience = "https://synthetic-provider.example.invalid";
  const envNov25 = {
    SYNTHETIC_PROVIDER_SERVICE_AUTHORISED: "true",
    SYNTHETIC_PROVIDER_API_KEY: "integration-test-key",
    SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE: expectedAudience,
    SYNTHETIC_PROVIDER_ALLOWED_CALLER_SA: callerSa,
    SYNTHETIC_PROVIDER_ALLOWED_TEST_SA: adminSa,
    SYNTHETIC_PROVIDER_DELAY_MS: "0",
    HOSTNAME: "127.0.0.1",
    PORT: "0",
    FOOTBALL_FIXED_DATE_UTC: "2026-11-25",
  };
  const { server } = createSyntheticProviderServer({
    env: envNov25,
    verifyIdToken: async (idToken, audience) => {
      if (idToken === "caller-token") return { aud: audience, email: callerSa, email_verified: true };
      if (idToken === "admin-token") return { aud: audience, email: adminSa, email_verified: true };
      throw new Error("invalid token");
    },
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const callerHeaders = {
    authorization: "Bearer caller-token",
    "x-apisports-key": "integration-test-key",
    "x-football-instance-id": "p251-parity-test",
  };
  const adminHeaders = { authorization: "Bearer admin-token" };

  try {
    const expectedCanonical = querySyntheticFixtures(new URLSearchParams("id=910001"), { ciMode: "loopback", env: { FOOTBALL_FIXED_DATE_UTC: "2026-11-25" } });
    const expectedShifted = querySyntheticFixtures(new URLSearchParams("id=948801"), { ciMode: "loopback", env: { FOOTBALL_FIXED_DATE_UTC: "2026-11-25" } });

    const r910001 = await (await fetch(`${baseUrl}/fixtures?id=910001`, { headers: callerHeaders })).json();
    assert.deepEqual(r910001.response, expectedCanonical.response);

    const rEvents = await (await fetch(`${baseUrl}/fixtures/events?fixture=910001`, { headers: callerHeaders })).json();
    assert.deepEqual(rEvents.response, expectedCanonical.response[0].events);

    const rStats = await (await fetch(`${baseUrl}/fixtures/statistics?fixture=910001`, { headers: callerHeaders })).json();
    assert.deepEqual(rStats.response, expectedCanonical.response[0].statistics);

    const rLineups = await (await fetch(`${baseUrl}/fixtures/lineups?fixture=910001`, { headers: callerHeaders })).json();
    assert.deepEqual(rLineups.response, expectedCanonical.response[0].lineups);

    const rPlayers = await (await fetch(`${baseUrl}/fixtures/players?fixture=910001`, { headers: callerHeaders })).json();
    assert.deepEqual(rPlayers.response, expectedCanonical.response[0].players);

    const rShifted = await (await fetch(`${baseUrl}/fixtures?id=948801`, { headers: callerHeaders })).json();
    assert.deepEqual(rShifted.response, expectedShifted.response);

    const rUnknown = await (await fetch(`${baseUrl}/fixtures?id=999999`, { headers: callerHeaders })).json();
    assert.equal(rUnknown.response.length, 0);

    const rH2h = await (await fetch(`${baseUrl}/fixtures/headtohead?h2h=9201-9202&last=10`, { headers: callerHeaders })).json();
    assert.equal(rH2h.response.length, 5);

    const stats = await (await fetch(`${baseUrl}/__stats`, { headers: adminHeaders })).json();
    assert.equal(stats.requests["/fixtures?id=910001"], 1);
    assert.equal(stats.requests["/fixtures?id=948801"], 1);
    assert.equal(stats.requests["/fixtures?id=999999"], 1);
    assert.equal(stats.requests["/fixtures/headtohead?h2h=9201-9202&last=10"], 1);
    assert.equal(stats.requests["/fixtures/events?fixture=910001"], 1);
    assert.equal(stats.requests["/fixtures/statistics?fixture=910001"], 1);
    assert.equal(stats.requests["/fixtures/lineups?fixture=910001"], 1);
    assert.equal(stats.requests["/fixtures/players?fixture=910001"], 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

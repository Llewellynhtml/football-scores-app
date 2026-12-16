import assert from "node:assert/strict";
import test from "node:test";
import { cacheKey, cachePolicy } from "./football-cache.ts";
import {
  buildPlayerMetadataLookup,
  canonicalH2hPair,
  computeMatchRefreshPolicy,
  estimateMatchCentreQuotaModel,
  MAX_CONSECUTIVE_POLL_FAILURES,
  normalizeFixtureEvents,
  normalizeHeadToHead,
  normalizeMatchStatistics,
  normalizePlayerStatistics,
  normalizeTeamLineup,
  parseBoundedPositiveId,
  parseGridCoordinate,
  parseMatchCentreTab,
  parseStatNumeric,
  reconcileFixtureEvents,
  resolveSectionAvailability,
} from "./football-match-centre.ts";
import { isEssentialRequest, quotaAllowsRequest } from "./football-quota.ts";
import { createFootballRequester } from "./football-request.ts";
import {
  buildSyntheticDailyFixtures,
  querySyntheticFixtureEvents,
  querySyntheticFixtureLineups,
  querySyntheticFixturePlayers,
  querySyntheticFixtures,
  querySyntheticFixtureStatistics,
  querySyntheticHeadToHead,
  SYNTHETIC_CI_LOAD_DATE,
  SYNTHETIC_CORRECTION_FIXTURE_ID,
  SYNTHETIC_ERROR_ENVELOPE_FIXTURE_ID,
  SYNTHETIC_UNAVAILABLE_FIXTURE_ID,
} from "../../scripts/lib/synthetic-football-dataset.mjs";
import {
  assertSafeCatalogueCleanupEnvironment,
  buildCanonicalCacheNamespace,
  deriveOwnedCatalogueCacheKeys,
} from "../../scripts/lib/catalogue-persistence-cleanup.mjs";
import { syntheticProviderPolicy } from "./football-synthetic-provider.ts";

test("P2-01 match events normalization classifies all documented event types, orders chronologically, preserves identical same-minute occurrences non-destructively, and reconciles provider corrections", () => {
  const rawEvents = [
    // Out-of-order shootout, ET, 2H, 1H, identical same-minute events, nullable names, unknown type
    { time: { elapsed: 120, extra: 2 }, team: { id: 2, name: "Away FC", logo: null }, player: { id: 201, name: "Away Striker" }, assist: { id: null, name: null }, type: "Goal", detail: "Missed Penalty", comments: "Penalty Shootout" },
    { time: { elapsed: 104, extra: null }, team: { id: 1, name: "Home FC", logo: null }, player: { id: 101, name: "Home Winger" }, assist: { id: 102, name: "Home Mid" }, type: "Goal", detail: "Normal Goal", comments: null },
    { time: { elapsed: 71, extra: null }, team: { id: 2, name: "Away FC", logo: null }, player: { id: 202, name: "Away Def" }, assist: { id: null, name: null }, type: "Card", detail: "Second Yellow card", comments: null },
    { time: { elapsed: 71, extra: null }, team: { id: 2, name: "Away FC", logo: null }, player: { id: 202, name: "Away Def" }, assist: { id: null, name: null }, type: "Card", detail: "Red Card", comments: null },
    { time: { elapsed: 59, extra: null }, team: { id: 2, name: "Away FC", logo: null }, player: { id: 201, name: "Away Striker" }, assist: { id: null, name: null }, type: "Var", detail: "Goal cancelled", comments: "Offside" },
    { time: { elapsed: 52, extra: null }, team: { id: 1, name: "Home FC", logo: null }, player: { id: 101, name: "Home Winger" }, assist: { id: null, name: null }, type: "Goal", detail: "Missed Penalty", comments: null },
    { time: { elapsed: 45, extra: 2 }, team: { id: 1, name: "Home FC", logo: null }, player: { id: 103, name: "Home Nine" }, assist: { id: null, name: null }, type: "Goal", detail: "Penalty", comments: null },
    { time: { elapsed: 29, extra: null }, team: { id: 2, name: "Away FC", logo: null }, player: { id: 104, name: "Home CB" }, assist: { id: null, name: null }, type: "Goal", detail: "Own Goal", comments: null },
    { time: { elapsed: 18, extra: null }, team: { id: 2, name: "Away FC", logo: null }, player: { id: null, name: null }, assist: { id: null, name: null }, type: "Card", detail: "Yellow Card", comments: "Bench dissent" },
    // Second identical same-minute event (e.g. two unattributed bench bookings in 18') — MUST be preserved non-destructively with unique occurrence key
    { time: { elapsed: 18, extra: null }, team: { id: 2, name: "Away FC", logo: null }, player: { id: null, name: null }, assist: { id: null, name: null }, type: "Card", detail: "Yellow Card", comments: "Bench dissent" },
    { time: { elapsed: 65, extra: null }, team: { id: 1, name: "Home FC", logo: null }, player: { id: 121, name: "Home Sub" }, assist: { id: 101, name: "Home Winger" }, type: "subst", detail: "Substitution 1", comments: null },
    { time: { elapsed: 80, extra: null }, team: { id: 1, name: "Home FC", logo: null }, player: { id: 101, name: "Home Winger" }, assist: { id: null, name: null }, type: "Var", detail: "Penalty confirmed", comments: null },
    { time: { elapsed: 85, extra: null }, team: { id: 999, name: "Neutral", logo: null }, player: { id: null, name: null }, assist: { id: null, name: null }, type: "CoolingBreak", detail: "Hydration", comments: null },
  ];

  const normalized = normalizeFixtureEvents(rawEvents, 1, 2);
  assert.equal(normalized.length, 13, "Both identical same-minute events must be preserved non-destructively");
  assert.notEqual(normalized[0].key, normalized[1].key, "Occurrence keys must remain unique for React rendering");
  assert.deepEqual(
    normalized.map((e) => `${e.period}:${e.minuteLabel}:${e.category}`),
    [
      "1H:18':yellow_card",
      "1H:18':yellow_card",
      "1H:29':own_goal",
      "1H:45+2':penalty_goal",
      "2H:52':missed_penalty",
      "2H:59':disallowed_goal",
      "2H:65':substitution",
      "2H:71':second_yellow_card",
      "2H:71':red_card",
      "2H:80':var",
      "2H:85':other",
      "ET:104':goal",
      "PEN:PEN:penalty_shootout",
    ],
  );
  assert.equal(normalized[0].player.name, null);
  assert.equal(normalized[10].teamSide, "neutral");

  // Provider correction reconciliation: previously reported goal replaced by VAR disallowal
  const corrected = normalizeFixtureEvents(
    rawEvents.filter((e) => e.time.elapsed !== 104).concat([
      { time: { elapsed: 104, extra: null }, team: { id: 1, name: "Home FC", logo: null }, player: { id: 101, name: "Home Winger" }, assist: { id: null, name: null }, type: "Var", detail: "Goal cancelled", comments: "VAR review" },
    ]),
    1,
    2,
  );
  const { events: authoritative, diff } = reconcileFixtureEvents(normalized, corrected);
  assert.equal(diff.changed, true);
  assert.equal(diff.added, 1);
  assert.equal(diff.removed, 1);
  assert.equal(authoritative.some((e) => e.elapsed === 104 && e.category === "disallowed_goal"), true);
  assert.equal(authoritative.some((e) => e.elapsed === 104 && e.category === "goal"), false);
});

test("P2-02 match statistics normalization distinguishes missing null values from genuine zero, parses percentages/decimals, and aligns home/away by canonical ID", () => {
  assert.equal(parseStatNumeric("58%"), 58);
  assert.equal(parseStatNumeric("1.84"), 1.84);
  assert.equal(parseStatNumeric(0), 0);
  assert.equal(parseStatNumeric("0"), 0);
  assert.equal(parseStatNumeric(null), null);
  assert.equal(parseStatNumeric(""), null);
  assert.equal(parseStatNumeric("not-a-number"), null);

  // Provider returns away team FIRST — normalizer must still place home on left and away on right
  const stats = normalizeMatchStatistics(
    [
      {
        team: { id: 20, name: "Away United", logo: null },
        statistics: [
          { type: "Ball Possession", value: "42%" },
          { type: "expected_goals", value: null },
          { type: "Yellow Cards", value: 0 },
          { type: "Custom Provider Metric", value: "7" },
        ],
      },
      {
        team: { id: 10, name: "Home City", logo: null },
        statistics: [
          { type: "Ball Possession", value: "58%" },
          { type: "expected_goals", value: "1.45" },
          { type: "Yellow Cards", value: 0 },
          { type: "Custom Provider Metric", value: "3" },
        ],
      },
    ],
    { id: 10, name: "Home City" },
    { id: 20, name: "Away United" },
  );

  assert.equal(stats.homeTeamName, "Home City");
  assert.equal(stats.awayTeamName, "Away United");
  const possession = stats.rows.find((r) => r.key === "ball possession");
  assert.equal(possession?.homeDisplay, "58%");
  assert.equal(possession?.awayDisplay, "42%");
  assert.equal(possession?.homeBarPercent, 58);
  assert.equal(possession?.awayBarPercent, 42);

  // Missing null stat must NEVER become 0 or draw a comparative bar
  const xg = stats.rows.find((r) => r.key === "expected_goals");
  assert.equal(xg?.homeDisplay, "1.45");
  assert.equal(xg?.awayDisplay, "—");
  assert.equal(xg?.awayNumeric, null);
  assert.equal(xg?.comparable, false);
  assert.equal(xg?.homeBarPercent, null);

  // Genuine 0 vs 0 remains "0" / "0" with neutral 50/50 bar
  const yc = stats.rows.find((r) => r.key === "yellow cards");
  assert.equal(yc?.homeDisplay, "0");
  assert.equal(yc?.awayDisplay, "0");
  assert.equal(yc?.comparable, true);
  assert.equal(yc?.homeBarPercent, 50);

  // Unknown stat preserved safely
  const custom = stats.rows.find((r) => r.label === "Custom Provider Metric");
  assert.equal(custom?.homeDisplay, "3");
  assert.equal(custom?.awayDisplay, "7");
});

test("P2-03 lineups and formation parser supports arbitrary formations, detects malformed grids cleanly for list fallback, and distinguishes availability states", () => {
  assert.deepEqual(parseGridCoordinate("4:3"), { row: 4, col: 3 });
  assert.equal(parseGridCoordinate("0:1"), null);
  assert.equal(parseGridCoordinate("bad"), null);
  assert.equal(parseGridCoordinate(null), null);

  // Verify synthetic 910001 (4-3-3 & 4-2-3-1) renders pitch and 910009 (broken away grid) falls back cleanly
  const f1 = querySyntheticFixtures(new URLSearchParams({ id: "910001" })).response[0];
  const lookup = buildPlayerMetadataLookup(
    f1.players.map((t) => ({
      team: t.team,
      players: t.players.map((p) => ({
        player: p.player,
        games: p.statistics[0].games,
        offsides: p.statistics[0].offsides,
        shots: p.statistics[0].shots,
        goals: p.statistics[0].goals,
        passes: p.statistics[0].passes,
        tackles: p.statistics[0].tackles,
        duels: p.statistics[0].duels,
        dribbles: p.statistics[0].dribbles,
        fouls: p.statistics[0].fouls,
        cards: p.statistics[0].cards,
        penalty: p.statistics[0].penalty,
      })),
    })),
  );
  const home433 = normalizeTeamLineup(
    { ...f1.lineups[0], startXI: f1.lineups[0].startXI.map((x) => x.player), substitutes: f1.lineups[0].substitutes.map((x) => x.player) },
    lookup,
  );
  const away4231 = normalizeTeamLineup(
    { ...f1.lineups[1], startXI: f1.lineups[1].startXI.map((x) => x.player), substitutes: f1.lineups[1].substitutes.map((x) => x.player) },
    lookup,
  );
  assert.equal(home433.confirmed, true);
  assert.equal(home433.pitchMode, "pitch");
  assert.deepEqual(home433.pitchRows.map((r) => r.players.length), [1, 4, 3, 3]);
  assert.equal(home433.startXI.filter((p) => p.captain).length, 1, "Captain badge only shown when provider explicitly supplies captain=true");

  assert.equal(away4231.confirmed, true);
  assert.equal(away4231.pitchMode, "pitch");
  assert.deepEqual(away4231.pitchRows.map((r) => r.players.length), [1, 4, 2, 3, 1]);

  // Broken grid on fixture 910009 away team triggers accessible list-fallback
  const f9 = querySyntheticFixtures(new URLSearchParams({ id: "910009" })).response[0];
  const brokenAway = normalizeTeamLineup({
    ...f9.lineups[1],
    startXI: f9.lineups[1].startXI.map((x) => x.player),
    substitutes: f9.lineups[1].substitutes.map((x) => x.player),
  });
  assert.equal(brokenAway.pitchMode, "list-fallback");
  assert.equal(brokenAway.pitchRows.length, 0);
  assert.match(brokenAway.pitchFallbackReason ?? "", /incomplete or malformed/);

  // Availability states distinguish not_announced, not_covered, unavailable, available
  const fullCov = { fixtures: { events: true, lineups: true, statistics_fixtures: true, statistics_players: true }, standings: true, players: true, top_scorers: true, top_assists: true, top_cards: true, injuries: true, predictions: true, odds: false };
  const noCov = { ...fullCov, fixtures: { events: false, lineups: false, statistics_fixtures: false, statistics_players: false } };
  assert.equal(resolveSectionAvailability({ section: "lineups", fixtureStatus: "NS", hasData: false, coverage: fullCov }), "not_announced");
  assert.equal(resolveSectionAvailability({ section: "lineups", fixtureStatus: "NS", hasData: false, coverage: noCov }), "not_covered");
  assert.equal(resolveSectionAvailability({ section: "lineups", fixtureStatus: "1H", hasData: false, coverage: fullCov, hasError: true }), "unavailable");
  assert.equal(resolveSectionAvailability({ section: "lineups", fixtureStatus: "NS", hasData: true, coverage: fullCov }), "available");
});

test("P2-04 player match statistics preserves missing ratings as null and orders starters before substitutes", () => {
  const f1 = querySyntheticFixtures(new URLSearchParams({ id: "910001" })).response[0];
  const groups = normalizePlayerStatistics(
    f1.players.map((t) => ({
      team: t.team,
      players: t.players.map((p) => ({
        player: p.player,
        games: p.statistics[0].games,
        offsides: p.statistics[0].offsides,
        shots: p.statistics[0].shots,
        goals: p.statistics[0].goals,
        passes: p.statistics[0].passes,
        tackles: p.statistics[0].tackles,
        duels: p.statistics[0].duels,
        dribbles: p.statistics[0].dribbles,
        fouls: p.statistics[0].fouls,
        cards: p.statistics[0].cards,
        penalty: p.statistics[0].penalty,
      })),
    })),
    9201,
    9202,
  );
  assert.equal(groups.length, 2);
  assert.equal(groups[0].team.id, 9201);
  assert.equal(groups[0].players[0].games.substitute, false);
  assert.equal(groups[0].players[groups[0].players.length - 1].games.substitute, true);
  assert.equal(groups[0].players.some((p) => p.games.rating === null), true, "Missing ratings must remain null, never fabricated");
});

test("P2-05 head-to-head handles canonical team-pair ordering, reversed home/away wins, penalty winners, and excludes unplayed fixtures from W/D/L", () => {
  assert.equal(canonicalH2hPair(9202, 9201), "9201-9202");
  assert.equal(canonicalH2hPair(9201, 9202), "9201-9202");
  assert.throws(() => canonicalH2hPair(9201, 9201), /distinct/);
  assert.throws(() => canonicalH2hPair(0, 9202), /distinct/);

  const rawH2h = querySyntheticHeadToHead(new URLSearchParams({ h2h: "9201-9202", last: "10" })).response;
  const mapped = rawH2h.map((item) => ({
    id: item.fixture.id,
    date: item.fixture.date,
    status: item.fixture.status.short,
    statusLong: item.fixture.status.long,
    elapsed: item.fixture.status.elapsed,
    extra: item.fixture.status.extra,
    timezone: item.fixture.timezone,
    timestamp: item.fixture.timestamp,
    periods: item.fixture.periods,
    referee: item.fixture.referee,
    venue: item.fixture.venue,
    league: item.league,
    home: { ...item.teams.home, goals: item.goals.home },
    away: { ...item.teams.away, goals: item.goals.away },
    scoreBreakdown: item.score,
    events: [],
    lineups: [],
    statistics: [],
    players: [],
  }));

  // Focus home=9201 vs away=9202: 4 completed (9201 won away 1-2, drew 1-1, lost away 2-0, won home 3-1) + 1 NS unplayed
  const summary = normalizeHeadToHead(mapped, 9201, 9202, { limit: 10 });
  assert.equal(summary.totalMeetingsDisplayed, 5);
  assert.equal(summary.completedSampleSize, 4);
  assert.equal(summary.unplayedExcludedCount, 1);
  assert.equal(summary.focusHomeWins, 2, "Includes away win in reversed home/away fixture 980104");
  assert.equal(summary.draws, 1);
  assert.equal(summary.focusAwayWins, 1);
  assert.equal(summary.meetings[0].outcomeForFocusHome, "unplayed");

  // Reversed perspective: focus home=9202 vs away=9201 must mirror wins/losses exactly
  const mirrored = normalizeHeadToHead(mapped, 9202, 9201, { limit: 10 });
  assert.equal(mirrored.focusHomeWins, 1);
  assert.equal(mirrored.draws, 1);
  assert.equal(mirrored.focusAwayWins, 2);

  // Penalty shootout H2H winner attribution (9205-9206 fixture 980201: 1-1, pen 3-4 -> away 9206 won)
  const penRaw = querySyntheticHeadToHead(new URLSearchParams({ h2h: "9205-9206", last: "10" })).response.map((item) => ({
    id: item.fixture.id,
    date: item.fixture.date,
    status: item.fixture.status.short,
    statusLong: item.fixture.status.long,
    elapsed: item.fixture.status.elapsed,
    extra: item.fixture.status.extra,
    timezone: item.fixture.timezone,
    timestamp: item.fixture.timestamp,
    periods: item.fixture.periods,
    referee: item.fixture.referee,
    venue: item.fixture.venue,
    league: item.league,
    home: { ...item.teams.home, goals: item.goals.home },
    away: { ...item.teams.away, goals: item.goals.away },
    scoreBreakdown: item.score,
    events: [],
    lineups: [],
    statistics: [],
    players: [],
  }));
  const penSummary = normalizeHeadToHead(penRaw, 9205, 9206, { limit: 10 });
  assert.equal(penSummary.focusHomeWins, 1);
  assert.equal(penSummary.focusAwayWins, 1);
  assert.equal(penSummary.draws, 0);
});

test("P2-06 refresh scheduler enforces server cache TTL alignment, hidden-tab pause, bounded backoff, and terminal-state stop with deterministic clocks", () => {
  const kickoff = "2026-12-08T18:00:00Z";
  const kickoffMs = Date.parse(kickoff);

  // Active live (current): 60s (>= 60s server TTL)
  const live = computeMatchRefreshPolicy({ status: "1H", kickoffIso: kickoff, nowMs: kickoffMs + 20 * 60_000, planMode: "current" });
  assert.equal(live.phase, "live_active");
  assert.equal(live.enabled, true);
  assert.equal(live.effectiveIntervalMs, 60_000);
  assert.ok(live.effectiveIntervalMs >= live.serverCacheTtlSeconds * 1000);

  // Free plan aligns with 900s server TTL (never bypasses cache!)
  const liveFree = computeMatchRefreshPolicy({ status: "2H", kickoffIso: kickoff, nowMs: kickoffMs + 60 * 60_000, planMode: "free" });
  assert.equal(liveFree.effectiveIntervalMs, 900_000);

  // Hidden tab pauses polling cleanly
  const hiddenLive = computeMatchRefreshPolicy({ status: "1H", kickoffIso: kickoff, nowMs: kickoffMs + 20 * 60_000, hidden: true, planMode: "current" });
  assert.equal(hiddenLive.enabled, false);
  assert.equal(hiddenLive.pausedForHiddenTab, true);

  // Exponential bounded backoff and stop after MAX_CONSECUTIVE_POLL_FAILURES
  const backoff1 = computeMatchRefreshPolicy({ status: "1H", kickoffIso: kickoff, nowMs: kickoffMs + 20 * 60_000, consecutiveFailures: 1, planMode: "current" });
  assert.equal(backoff1.effectiveIntervalMs, 120_000);
  const backoff3 = computeMatchRefreshPolicy({ status: "1H", kickoffIso: kickoff, nowMs: kickoffMs + 20 * 60_000, consecutiveFailures: 3, planMode: "current" });
  assert.equal(backoff3.effectiveIntervalMs, 300_000);
  const stopped = computeMatchRefreshPolicy({ status: "1H", kickoffIso: kickoff, nowMs: kickoffMs + 20 * 60_000, consecutiveFailures: MAX_CONSECUTIVE_POLL_FAILURES, planMode: "current" });
  assert.equal(stopped.enabled, false);
  assert.equal(stopped.stoppedForFailures, true);

  // Approaching kickoff (45 min before) polls at 120s; distant upcoming (5 hours before) does not poll
  const approaching = computeMatchRefreshPolicy({ status: "NS", kickoffIso: kickoff, nowMs: kickoffMs - 45 * 60_000, planMode: "current" });
  assert.equal(approaching.phase, "approaching_kickoff");
  assert.equal(approaching.enabled, true);
  assert.equal(approaching.effectiveIntervalMs, 120_000);

  const distant = computeMatchRefreshPolicy({ status: "NS", kickoffIso: kickoff, nowMs: kickoffMs - 300 * 60_000, planMode: "current" });
  assert.equal(distant.phase, "upcoming");
  assert.equal(distant.enabled, false);

  // Recently completed allows bounded post-match checks then stops; historical terminal never polls
  const recentFt = computeMatchRefreshPolicy({ status: "FT", kickoffIso: kickoff, nowMs: kickoffMs + 130 * 60_000, postMatchChecksDone: 0, planMode: "current" });
  assert.equal(recentFt.phase, "recently_completed");
  assert.equal(recentFt.enabled, true);
  const recentFtDone = computeMatchRefreshPolicy({ status: "FT", kickoffIso: kickoff, nowMs: kickoffMs + 130 * 60_000, postMatchChecksDone: 3, planMode: "current" });
  assert.equal(recentFtDone.phase, "historical_terminal");
  assert.equal(recentFtDone.enabled, false);

  // Postponed, cancelled, abandoned, AWD, WO, and unknown statuses never poll
  for (const terminal of ["PST", "CANC", "ABD", "AWD", "WO", "UNKNOWN_X"]) {
    const p = computeMatchRefreshPolicy({ status: terminal, kickoffIso: kickoff, nowMs: kickoffMs + 10 * 60_000, planMode: "current" });
    assert.equal(p.enabled, false, `Status ${terminal} must not poll`);
  }
});

test("P2-07 quota model proves visitor-independent upstream scaling, non-essential reserve protection, and H2H cache policy", () => {
  assert.deepEqual(cachePolicy("/fixtures/headtohead", { h2h: "9201-9202", last: 10 }, "current"), { ttlSeconds: 21600, staleSeconds: 86400 });
  assert.equal(isEssentialRequest("/fixtures", { id: 910001 }), false, "Unknown fixture ID without server-verified active provenance must NOT be essential");
  assert.equal(isEssentialRequest("/fixtures", { id: 910001 }, new Date(), { fixtureProvenance: "known_active" }), true);
  for (const subPath of ["/fixtures/events", "/fixtures/statistics", "/fixtures/lineups", "/fixtures/players", "/fixtures/headtohead"]) {
    assert.equal(isEssentialRequest(subPath, { fixture: 910001 }), false, `${subPath} must remain non-essential`);
  }

  // Reserve protection: at 91/100 (reserve 10), essential /fixtures?id= allowed, non-essential H2H blocked
  const cfg = { enabled: true, dailyLimit: 100, reserve: 10, minuteLimit: 10, minuteReserve: 2, cooldownMs: 300_000 };
  assert.equal(quotaAllowsRequest(91, true, cfg, 1), true);
  assert.equal(quotaAllowsRequest(91, false, cfg, 1), false);

  // Visitor independence: 1 visitor vs 10,000 concurrent visitors on 10 live fixtures produce IDENTICAL upstream dispatches
  const oneVisitor = estimateMatchCentreQuotaModel({ simultaneousLiveFixtures: 10, concurrentVisitorsPerFixture: 1, includeH2hTabOpened: true });
  const tenThousandVisitors = estimateMatchCentreQuotaModel({ simultaneousLiveFixtures: 10, concurrentVisitorsPerFixture: 10_000, includeH2hTabOpened: true });
  assert.equal(oneVisitor.totalUpstreamDispatches, tenThousandVisitors.totalUpstreamDispatches);
  assert.ok(tenThousandVisitors.cacheHitRatioPercent > 99.9);
  assert.equal(parseMatchCentreTab("lineups"), "lineups");
  assert.equal(parseMatchCentreTab("invalid-tab"), "summary");
  assert.equal(parseBoundedPositiveId("910001"), 910001);
  assert.equal(parseBoundedPositiveId("0"), null);
  assert.equal(parseBoundedPositiveId("999999999999"), null);
});

test("P2-08 requester deduplicates concurrent match-detail requests, reuses persistent cache, serves stale on transient error, and never caches provider error envelopes", async () => {
  const store = new Map();
  let upstreamCalls = 0;
  let shouldFail = false;
  let returnProviderError = false;

  const requester = createFootballRequester({
    env: {},
    fetch: async () => {
      upstreamCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      if (shouldFail) {
        return new Response(JSON.stringify({ errors: { upstream: "temp outage" }, response: [] }), { status: 503 });
      }
      if (returnProviderError) {
        return new Response(JSON.stringify({ errors: { fixture: "Synthetic error envelope" }, response: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({ errors: [], response: [{ fixture: { id: 910001 } }] }), {
        status: 200,
        headers: { "content-type": "application/json", "x-ratelimit-requests-limit": "100", "x-ratelimit-requests-remaining": "99" },
      });
    },
    readCache: async (key, allowStale = false) => {
      const row = store.get(key);
      if (!row) return null;
      if (!allowStale && row.expired) return null;
      return { response: row.payload, stale: row.expired, staleUntil: "2099-01-01T00:00:00Z", updatedAt: "2026-12-09T12:00:00Z" };
    },
    writeCache: async (key, payload) => {
      store.set(key, { payload, expired: false });
    },
    acquireLease: async () => true,
    releaseLease: async () => {},
    reserveQuota: async () => "ACQUIRED",
    markDispatched: async () => "DISPATCHED",
    recordAttempt: () => {},
    recordOutcome: async () => {},
  });

  const req = {
    url: new URL("http://127.0.0.1:4310/fixtures?id=910001"),
    apiKey: "integration-test-key",
    pathname: "/fixtures",
    params: { id: 910001 },
    cacheKey: cacheKey("/fixtures", { id: 910001 }, "test"),
    persistence: true,
    ttlSeconds: 60,
    staleSeconds: 120,
    essential: true,
  };

  // Concurrent identical requests collapse to 1 upstream call
  const [a, b, c] = await Promise.all([requester(req), requester(req), requester(req)]);
  assert.equal(upstreamCalls, 1);
  assert.equal(a.length, 1);
  assert.equal(b.length, 1);
  assert.equal(c.length, 1);

  // Subsequent warm call hits persistent cache (0 extra upstream calls)
  await requester(req);
  assert.equal(upstreamCalls, 1);

  // Mark cache expired & simulate 503 outage -> stale fallback returned with freshness.state === "stale"
  store.get(req.cacheKey).expired = true;
  shouldFail = true;
  let observedFreshness = null;
  const staleRes = await requester({ ...req, onFreshness: (f) => { observedFreshness = f; } });
  assert.equal(staleRes.length, 1);
  assert.equal(observedFreshness?.state, "stale");

  // Provider error envelope on uncached key must throw AND never cache the error as empty data
  shouldFail = false;
  returnProviderError = true;
  const errKey = cacheKey("/fixtures", { id: 919002 }, "test");
  await assert.rejects(
    () => requester({ ...req, url: new URL("http://127.0.0.1:4310/fixtures?id=919002"), params: { id: 919002 }, cacheKey: errKey }),
    /Synthetic error envelope|API-Football error/,
  );
  assert.equal(store.has(errKey), false, "Provider error envelopes must never be cached");
});

test("P2-09 synthetic dataset covers all P2 match-centre scenarios while preserving P1 22-fixture daily count and G5 990001 contract", () => {
  // P1 & G5 preservation
  assert.equal(buildSyntheticDailyFixtures("2026-12-08").length, 22);
  const g5 = querySyntheticFixtures(new URLSearchParams({ date: SYNTHETIC_CI_LOAD_DATE }), { ciMode: "loopback" });
  assert.equal(g5.response.length, 1);
  assert.equal(g5.response[0].fixture.id, 990001);
  assert.equal(g5.response[0].teams.home.name, "CI Home");

  // P2 scenarios via both detail and granular sub-endpoints
  assert.ok(querySyntheticFixtureEvents(new URLSearchParams({ fixture: "910003" })).response.length >= 10);
  assert.equal(querySyntheticFixtureEvents(new URLSearchParams({ fixture: "910002" })).response.length, 0);
  assert.ok(querySyntheticFixtureStatistics(new URLSearchParams({ fixture: "910002" })).response.length === 2);
  assert.equal(querySyntheticFixtureLineups(new URLSearchParams({ fixture: "910012" })).response.length, 2);
  assert.equal(querySyntheticFixtureLineups(new URLSearchParams({ fixture: "910013" })).response.length, 0);
  assert.equal(querySyntheticFixturePlayers(new URLSearchParams({ fixture: "910008" })).response.length, 2);
  assert.equal(querySyntheticFixturePlayers(new URLSearchParams({ fixture: "910018" })).response.length, 0);

  // Deterministic VAR score/event correction between revision 1 and revision 2
  const rev1 = querySyntheticFixtures(new URLSearchParams({ id: String(SYNTHETIC_CORRECTION_FIXTURE_ID) }), { env: { revision: 1 } }).response[0];
  const rev2 = querySyntheticFixtures(new URLSearchParams({ id: String(SYNTHETIC_CORRECTION_FIXTURE_ID) }), { env: { revision: 2 } }).response[0];
  assert.equal(rev1.goals.home, 1);
  assert.equal(rev2.goals.home, 0);
  assert.equal(rev2.events[0].type, "Var");

  // Deterministic error envelope & temporary 503 unavailability
  const envErr = querySyntheticFixtures(new URLSearchParams({ id: String(SYNTHETIC_ERROR_ENVELOPE_FIXTURE_ID) }));
  assert.ok(envErr.errors && !Array.isArray(envErr.errors));
  const unavail = querySyntheticFixtures(new URLSearchParams({ id: String(SYNTHETIC_UNAVAILABLE_FIXTURE_ID) }));
  assert.equal(unavail.httpStatus, 503);
});

test("P2-10 owned catalogue/match-centre persistence keys match production cacheKey() bit-for-bit and pass both CI security guards", () => {
  const ciEnv = {
    CI: "true",
    MARIADB_ISOLATED_DATABASE: "true",
    DATABASE_PROVIDER: "mysql",
    SQL_DATABASE_ENGINE: "mariadb",
    MYSQL_HOST: "127.0.0.1",
    MYSQL_PORT: "3306",
    MYSQL_DATABASE: "football_scores_test_catalogue_ci",
    PRIMARY_INTEGRATION_DATABASE: "football_scores_test_ci",
    MYSQL_USER: "football_runtime",
    MYSQL_PASSWORD: "ci-runtime-only",
    API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback",
    API_FOOTBALL_BASE_URL: "http://127.0.0.1:4310",
    API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: "http://127.0.0.1:4310",
    API_FOOTBALL_KEY: "integration-test-key",
    API_SPORTS_KEY: "integration-test-key",
    FOOTBALL_FIXED_DATE_UTC: "2026-11-25",
    FOOTBALL_QUOTA_SCOPE: "mariadb-m3-catalogue-persistence-ci-mariadb-99999",
  };
  assert.equal(syntheticProviderPolicy(ciEnv)?.environment, "ci");
  assert.equal(assertSafeCatalogueCleanupEnvironment(ciEnv).quotaScope, ciEnv.FOOTBALL_QUOTA_SCOPE);

  const ns = buildCanonicalCacheNamespace(ciEnv);
  const owned = deriveOwnedCatalogueCacheKeys(ciEnv, "verify");
  const matchKey = owned.find((k) => k.label === "match-910001-detail");
  const h2hKey = owned.find((k) => k.label === "match-910001-h2h");
  assert.ok(matchKey, "Match detail cache key must be explicitly owned before dispatch");
  assert.ok(h2hKey, "Head-to-head cache key must be explicitly owned before dispatch");
  assert.equal(matchKey.cacheKey, cacheKey("/fixtures", { id: 910001 }, ns));
  assert.equal(h2hKey.cacheKey, cacheKey("/fixtures/headtohead", { h2h: "9201-9202", last: 10 }, ns));
});

import assert from "node:assert/strict";
import test from "node:test";
import { isISODate, prettyDate, shiftDate } from "./dates.ts";
import { cachePolicy } from "./football-cache.ts";
import {
  P1_DATASET_INGESTION_POLICIES,
  countDailyFixtureStatuses,
  deduplicateFixtures,
  extractAvailableFixtureDates,
  filterDailyFixtures,
  formatScorePair,
  formatScoreValue,
  groupFixturesByCompetition,
  groupNavigationByCountry,
  normalizeAvailableSeasons,
  normalizeCompetition,
  normalizeCompetitions,
  normalizeCountries,
  normalizeCountry,
  normalizeCoverage,
  normalizeMatchScore,
  normalizeRounds,
  normalizeSupportedTimezones,
  sortFixturesChronologically,
} from "./football-catalogue.ts";
import { isNumberArray, isRoundArray, isStringArray, parseProviderEnvelope } from "./football-provider-contract.ts";
import { isEssentialRequest, quotaAllowsRequest } from "./football-quota.ts";
import { createFootballRequester } from "./football-request.ts";
import { describeFixtureStatus, formatLiveClock, isFinishedFixtureStatus, isLiveFixtureStatus, isUpcomingFixtureStatus } from "./football-status.ts";
import {
  dateInTimeZone,
  dayShiftRelativeToDate,
  formatKickoffInTimeZone,
  isValidIanaTimeZone,
  parseKickoffInstant,
  resolveDailyDateNavigation,
  utcDatesForLocalDay,
} from "./football-timezone.ts";
import { buildPageMetadata, isIndexableEnvironment, isSyntheticProviderRuntime } from "./seo.ts";
import {
  SYNTHETIC_CI_LOAD_DATE,
  SYNTHETIC_COUNTRIES,
  SYNTHETIC_EMPTY_DATE,
  SYNTHETIC_ERROR_DATE,
  SYNTHETIC_LEAGUES,
  SYNTHETIC_SEASONS,
  SYNTHETIC_TIMEZONES,
  buildSyntheticDailyFixtures,
  querySyntheticCountries,
  querySyntheticFixtures,
  querySyntheticLeagues,
  querySyntheticRounds,
} from "../../scripts/lib/synthetic-football-dataset.mjs";
import { createSyntheticProviderServer } from "../../scripts/lib/synthetic-provider-server.mjs";

function toDomainFixture(raw) {
  return {
    id: raw.fixture.id,
    date: raw.fixture.date,
    status: raw.fixture.status.short,
    statusLong: raw.fixture.status.long,
    elapsed: raw.fixture.status.elapsed,
    extra: raw.fixture.status.extra,
    timezone: raw.fixture.timezone,
    timestamp: raw.fixture.timestamp,
    periods: raw.fixture.periods,
    referee: raw.fixture.referee,
    venue: raw.fixture.venue,
    league: { ...raw.league },
    home: { ...raw.teams.home, goals: raw.goals.home },
    away: { ...raw.teams.away, goals: raw.goals.away },
    scoreBreakdown: raw.score,
  };
}

test("P1-01 country normalization supports international entries, countries without codes, flag allowlisting, and deduplication", () => {
  const normalized = normalizeCountries([
    { name: "South Africa", code: "za", flag: "https://media.api-sports.io/flags/za.svg" },
    { name: "south africa", code: null, flag: null },
    { name: "Kosovo", code: null, flag: "https://untrusted.example/flag.svg" },
    { name: "World", code: "WW", flag: null },
    { name: "England", code: "GB-ENG", flag: "https://media.api-sports.io/flags/gb-eng.svg" },
    { name: "   ", code: "XX", flag: null },
  ]);

  assert.equal(normalized.length, 4);
  assert.equal(normalized[0].name, "World");
  assert.equal(normalized[0].isInternational, true);
  assert.equal(normalized[0].code, null);

  const za = normalized.find((c) => c.name === "South Africa");
  assert.equal(za?.code, "ZA");
  assert.equal(za?.flag, "https://media.api-sports.io/flags/za.svg");

  const kosovo = normalized.find((c) => c.name === "Kosovo");
  assert.equal(kosovo?.code, null);
  assert.equal(kosovo?.flag, null);
  assert.equal(kosovo?.isInternational, false);

  assert.equal(normalizeCountry({ name: "" }), null);
});

test("P1-02 competition normalization, season selection, and strict non-fabricated coverage", () => {
  const competitions = normalizeCompetitions(SYNTHETIC_LEAGUES, (seasons) =>
    seasons.find((s) => s.current) ?? seasons[0],
  );
  assert.equal(competitions.length, SYNTHETIC_LEAGUES.length);

  const intlCup = competitions.find((c) => c.id === 9001);
  assert.equal(intlCup?.category, "international");
  assert.equal(intlCup?.country.isInternational, true);
  assert.equal(intlCup?.activeSeason.year, 2026);
  assert.equal(intlCup?.activeSeason.current, true);
  assert.deepEqual(intlCup?.availableSeasonYears, [2026, 2025, 2024]);
  assert.equal(intlCup?.routeKey, "synthetic-continental-champions-cup-9001");

  const zaCup = competitions.find((c) => c.id === 9004);
  assert.equal(zaCup?.category, "domestic_cup");
  assert.equal(zaCup?.activeSeason.coverage.standings, false);
  assert.equal(zaCup?.activeSeason.coverage.fixtures.events, true);

  const nzLeague = competitions.find((c) => c.id === 9012);
  assert.equal(nzLeague?.category, "domestic_league");
  assert.equal(nzLeague?.logo, null);
  assert.equal(nzLeague?.activeSeason.coverage.standings, false);
  assert.equal(nzLeague?.activeSeason.coverage.fixtures.events, false);

  // Coverage must never fabricate true for omitted or truthy-string fields
  const strictCoverage = normalizeCoverage({
    fixtures: { events: "true", lineups: 1, statistics_fixtures: true },
    standings: "yes",
    odds: undefined,
  });
  assert.equal(strictCoverage.fixtures.events, false);
  assert.equal(strictCoverage.fixtures.lineups, false);
  assert.equal(strictCoverage.fixtures.statistics_fixtures, true);
  assert.equal(strictCoverage.standings, false);
  assert.equal(strictCoverage.odds, false);

  // Invalid competition without seasons or positive ID rejected
  assert.equal(normalizeCompetition({ league: { id: 0, name: "Bad" }, seasons: [] }), null);
  assert.equal(normalizeCompetition({ league: { id: 10, name: "No Seasons" }, seasons: [] }), null);

  // Explicit season selector override works cleanly
  const historic = normalizeCompetition(SYNTHETIC_LEAGUES[0], (seasons) => seasons.find((s) => s.year === 2024));
  assert.equal(historic?.activeSeason.year, 2024);
  assert.equal(historic?.activeSeason.current, false);
});

test("P1-03 seasons, timezones, and rounds normalization handles string and dated round formats", () => {
  assert.deepEqual(normalizeAvailableSeasons([2024, 2026, 2025, 2026, "2023", -5]), [2026, 2025, 2024]);
  const zones = normalizeSupportedTimezones(["Africa/Johannesburg", "Invalid/Zone", "UTC", "Africa/Johannesburg", 42]);
  assert.deepEqual(zones, ["Africa/Johannesburg", "UTC"]);

  const roundsFromStrings = normalizeRounds(["Regular Season - 1", "Regular Season - 2", "Regular Season - 1", ""]);
  assert.deepEqual(roundsFromStrings, [
    { name: "Regular Season - 1", dates: [] },
    { name: "Regular Season - 2", dates: [] },
  ]);

  const roundsFromObjects = normalizeRounds([
    { round: "Quarter-finals", dates: ["2026-12-08", "2026-02-30", "2026-12-07"] },
    { round: "Semi-finals", dates: ["2026-12-12"] },
  ]);
  assert.deepEqual(roundsFromObjects, [
    { name: "Quarter-finals", dates: ["2026-12-07", "2026-12-08"] },
    { name: "Semi-finals", dates: ["2026-12-12"] },
  ]);

  assert.equal(isNumberArray([2024, 2025]), true);
  assert.equal(isNumberArray(["2024"]), false);
  assert.equal(isStringArray(["UTC", "Africa/Johannesburg"]), true);
  assert.equal(isStringArray([123]), false);
  assert.equal(isRoundArray(["Round 1", { round: "Round 2", dates: [] }]), true);
  assert.equal(isRoundArray([null]), false);
});

test("P1-04 match status mapping covers all documented API-Football codes and keeps unknown statuses neutral", () => {
  const cases = [
    ["NS", "Scheduled", false, false, true],
    ["TBD", "Time to be determined", false, false, true],
    ["1H", "First half", true, false, false],
    ["HT", "Halftime", true, false, false],
    ["2H", "Second half", true, false, false],
    ["ET", "Extra time", true, false, false],
    ["BT", "Break time", true, false, false],
    ["P", "Penalties", true, false, false],
    ["LIVE", "Live", true, false, false],
    ["FT", "Full time", false, true, false],
    ["AET", "Finished after extra time", false, true, false],
    ["PEN", "Finished after penalties", false, true, false],
    ["PST", "Postponed", false, false, false],
    ["SUSP", "Suspended", true, false, false],
    ["INT", "Interrupted", true, false, false],
    ["ABD", "Abandoned", false, true, false],
    ["CANC", "Cancelled", false, true, false],
    ["AWD", "Technical loss", false, true, false],
    ["WO", "Walkover", false, true, false],
  ];

  for (const [code, label, live, finished, upcoming] of cases) {
    const info = describeFixtureStatus(code);
    assert.equal(info.isKnown, true, `Expected ${code} to be known`);
    assert.equal(info.label, label, `Label mismatch for ${code}`);
    assert.equal(info.isLive, live, `isLive mismatch for ${code}`);
    assert.equal(info.isFinished, finished, `isFinished mismatch for ${code}`);
    assert.equal(info.isUpcoming, upcoming, `isUpcoming mismatch for ${code}`);
    assert.equal(isLiveFixtureStatus(code), live);
    assert.equal(isFinishedFixtureStatus(code), finished);
    assert.equal(isUpcomingFixtureStatus(code), upcoming);
  }

  // Live clock formatting including 0 minute and stoppage time
  assert.equal(formatLiveClock(0), "0'");
  assert.equal(formatLiveClock(90, 4), "90+4'");
  assert.equal(formatLiveClock(null), null);
  assert.equal(describeFixtureStatus("2H", { elapsed: 90, extra: 4 }).shortLabel, "90+4'");
  assert.equal(describeFixtureStatus("ET", { elapsed: 108, extra: 1 }).shortLabel, "ET 108+1'");
  assert.equal(describeFixtureStatus("LIVE", { elapsed: 0 }).shortLabel, "0'");

  // Unknown provider status MUST NOT be represented as live or finished
  const unknown = describeFixtureStatus("VARX", { statusLong: "Competition Review" });
  assert.equal(unknown.isKnown, false);
  assert.equal(unknown.state, "unknown");
  assert.equal(unknown.category, "unknown");
  assert.equal(unknown.isLive, false);
  assert.equal(unknown.isFinished, false);
  assert.equal(unknown.isUpcoming, false);
  assert.equal(unknown.label, "Competition Review");
});

test("P1-05 score normalization distinguishes 0-0 from null and unavailable scores", () => {
  const zeroZero = normalizeMatchScore({
    home: { goals: 0 },
    away: { goals: 0 },
    scoreBreakdown: {
      halftime: { home: 0, away: 0 },
      fulltime: { home: 0, away: 0 },
      extratime: { home: null, away: null },
      penalty: { home: null, away: null },
    },
  });
  assert.equal(zeroZero.total.available, true);
  assert.equal(formatScoreValue(zeroZero.total.home), "0");
  assert.equal(formatScoreValue(zeroZero.total.away), "0");
  assert.equal(formatScorePair(zeroZero.total), "0–0");
  assert.equal(formatScorePair(zeroZero.halftime), "0–0");
  assert.equal(zeroZero.extratime.available, false);
  assert.equal(formatScorePair(zeroZero.extratime), "–");

  const unplayed = normalizeMatchScore({
    home: { goals: null },
    away: { goals: null },
    scoreBreakdown: {
      halftime: { home: null, away: null },
      fulltime: { home: null, away: null },
      extratime: { home: null, away: null },
      penalty: { home: null, away: null },
    },
  });
  assert.equal(unplayed.total.available, false);
  assert.equal(formatScoreValue(unplayed.total.home), "–");
  assert.equal(formatScorePair(unplayed.total), "–");
});

test("P1-06 date validation, date navigation, and international timezone midnight/DST conversions", () => {
  // Strict calendar validation rejects impossible dates
  assert.equal(isISODate("2026-12-08"), true);
  assert.equal(isISODate("2024-02-29"), true);
  assert.equal(isISODate("2026-02-29"), false);
  assert.equal(isISODate("2026-02-30"), false);
  assert.equal(isISODate("2026-13-01"), false);
  assert.equal(isISODate("not-a-date"), false);
  assert.equal(prettyDate("2026-02-30"), "—");

  // Date navigation across month/year boundaries
  const dec31 = resolveDailyDateNavigation("2026-12-31", "2026-12-08");
  assert.equal(dec31.previousDate, "2026-12-30");
  assert.equal(dec31.nextDate, "2027-01-01");
  assert.equal(dec31.isToday, false);
  assert.equal(shiftDate("2026-03-01", -1), "2026-02-28");

  // Invalid selectedDate falls back cleanly to todayDate
  const fallbackNav = resolveDailyDateNavigation("2026-02-30", "2026-12-08");
  assert.equal(fallbackNav.selectedDate, "2026-12-08");
  assert.equal(fallbackNav.isToday, true);

  // Midnight crossing in Africa/Johannesburg (UTC+2) and America/New_York (UTC-5 in Dec)
  const lateUtcKickoff = "2026-12-08T22:45:00+00:00";
  assert.equal(formatKickoffInTimeZone(lateUtcKickoff, "UTC"), "22:45");
  assert.equal(formatKickoffInTimeZone(lateUtcKickoff, "Africa/Johannesburg"), "00:45");
  assert.equal(dateInTimeZone(lateUtcKickoff, "Africa/Johannesburg"), "2026-12-09");
  assert.equal(dayShiftRelativeToDate(lateUtcKickoff, "2026-12-08", "Africa/Johannesburg"), 1);

  const earlyUtcKickoff = "2026-12-08T00:30:00+00:00";
  assert.equal(formatKickoffInTimeZone(earlyUtcKickoff, "Africa/Johannesburg"), "02:30");
  assert.equal(formatKickoffInTimeZone(earlyUtcKickoff, "America/New_York"), "19:30");
  assert.equal(dateInTimeZone(earlyUtcKickoff, "America/New_York"), "2026-12-07");
  assert.equal(dayShiftRelativeToDate(earlyUtcKickoff, "2026-12-08", "America/New_York"), -1);

  // DST transition in Europe/London (BST UTC+1 in summer vs GMT UTC+0 in winter) and America/New_York (EDT UTC-4 vs EST UTC-5)
  assert.equal(formatKickoffInTimeZone("2026-07-15T18:00:00Z", "Europe/London"), "19:00");
  assert.equal(formatKickoffInTimeZone("2026-12-15T18:00:00Z", "Europe/London"), "18:00");
  assert.equal(formatKickoffInTimeZone("2026-07-15T18:00:00Z", "America/New_York"), "14:00");
  assert.equal(formatKickoffInTimeZone("2026-12-15T18:00:00Z", "America/New_York"), "13:00");
  assert.equal(formatKickoffInTimeZone("2026-12-08T14:00:00Z", "Asia/Tokyo"), "23:00");
  assert.equal(formatKickoffInTimeZone("2026-12-08T14:00:00Z", "Pacific/Auckland"), "03:00");

  // Local day -> adjacent UTC date resolution
  assert.deepEqual(utcDatesForLocalDay("2026-12-08", "Africa/Johannesburg"), ["2026-12-07", "2026-12-08"]);
  assert.deepEqual(utcDatesForLocalDay("2026-12-08", "UTC"), ["2026-12-08"]);
  assert.throws(() => utcDatesForLocalDay("2026-02-30", "Africa/Johannesburg"), /Invalid local calendar date/);

  // Adjacent synthetic UTC dates have distinct fixture IDs and merge cleanly into Africa/Johannesburg local day
  const mergedSa = filterDailyFixtures(
    [
      ...buildSyntheticDailyFixtures("2026-12-07").map(toDomainFixture),
      ...buildSyntheticDailyFixtures("2026-12-08").map(toDomainFixture),
    ],
    { localDate: "2026-12-08", timeZone: "Africa/Johannesburg" },
  );
  assert.equal(mergedSa.length, 22);
  assert.equal(new Set(mergedSa.map((f) => f.id)).size, 22);
  assert.ok(mergedSa.every((f) => dateInTimeZone(f.date, "Africa/Johannesburg") === "2026-12-08"));

  // Missing / invalid kickoff dates handled safely
  assert.equal(parseKickoffInstant(null), null);
  assert.equal(parseKickoffInstant("not-a-timestamp"), null);
  assert.equal(formatKickoffInTimeZone(null, "Africa/Johannesburg"), "—");
  assert.equal(isValidIanaTimeZone("Africa/Johannesburg"), true);
  assert.equal(isValidIanaTimeZone("Mars/Olympus"), false);
});

test("P1-07 fixture deduplication, chronological sorting, filtering, and competition/country grouping", () => {
  const domainFixtures = buildSyntheticDailyFixtures("2026-12-08").map(toDomainFixture);
  const competitions = normalizeCompetitions(SYNTHETIC_LEAGUES);
  const compLookup = new Map(competitions.map((c) => [c.id, c]));

  // Inject duplicate fixture entries to prove deduplication prevents double rendering
  const withDuplicates = [...domainFixtures, domainFixtures[0], domainFixtures[3], domainFixtures[0]];
  const deduped = deduplicateFixtures(withDuplicates);
  assert.equal(deduped.length, domainFixtures.length);

  // Chronological ordering is deterministic
  const sorted = sortFixturesChronologically([...deduped].reverse());
  for (let i = 1; i < sorted.length; i += 1) {
    assert.ok(Date.parse(sorted[i - 1].date) <= Date.parse(sorted[i].date));
  }

  // Grouping by canonical league.id never duplicates any fixture across groups
  const groups = groupFixturesByCompetition(withDuplicates, compLookup);
  const groupedIds = groups.flatMap((g) => g.fixtures.map((f) => f.id));
  assert.equal(groupedIds.length, domainFixtures.length);
  assert.equal(new Set(groupedIds).size, domainFixtures.length);
  assert.equal(groups[0].country, "World");

  // Filtering by live / upcoming / finished / country / league
  const counts = countDailyFixtureStatuses(withDuplicates);
  assert.equal(counts.all, domainFixtures.length);
  assert.ok(counts.live >= 7);
  assert.ok(counts.upcoming >= 3);
  assert.ok(counts.finished >= 7);
  assert.ok(counts.disrupted >= 1);
  assert.equal(counts.unknown, 1);

  const liveFiltered = filterDailyFixtures(withDuplicates, { status: "live" });
  assert.equal(liveFiltered.length, counts.live);
  assert.ok(liveFiltered.every((f) => isLiveFixtureStatus(f.status)));

  const zaFiltered = filterDailyFixtures(withDuplicates, { country: "south-africa" });
  assert.ok(zaFiltered.length >= 3);
  assert.ok(zaFiltered.every((f) => f.league.country === "South Africa"));

  // Sidebar navigation includes competitions with zero fixtures (Synthetic Empty Cup 9013)
  const navGroups = groupNavigationByCountry(groups, competitions);
  const franceGroup = navGroups.find((g) => g.country.name === "France");
  assert.ok(franceGroup);
  assert.equal(franceGroup.totalMatches, 0);
  assert.ok(franceGroup.competitions.some((c) => c.id === 9013));

  // Extract available fixture dates cleanly
  assert.deepEqual(extractAvailableFixtureDates(domainFixtures, "UTC"), ["2026-12-08"]);
  assert.deepEqual(extractAvailableFixtureDates(domainFixtures, "Africa/Johannesburg"), ["2026-12-08", "2026-12-09"]);
});

test("P1-08 dataset-specific cache policies, requester deduplication, and quota preservation", async () => {
  // Reference datasets have long TTLs while live fixtures stay short
  assert.deepEqual(cachePolicy("/countries", {}, "current"), { ttlSeconds: 604800, staleSeconds: 2592000 });
  assert.deepEqual(cachePolicy("/leagues/seasons", {}, "current"), { ttlSeconds: 604800, staleSeconds: 2592000 });
  assert.deepEqual(cachePolicy("/timezone", {}, "current"), { ttlSeconds: 604800, staleSeconds: 2592000 });
  assert.deepEqual(cachePolicy("/leagues", {}, "current"), { ttlSeconds: 86400, staleSeconds: 604800 });
  assert.deepEqual(cachePolicy("/fixtures/rounds", { league: 9001, season: 2026 }, "current"), { ttlSeconds: 21600, staleSeconds: 86400 });
  assert.deepEqual(cachePolicy("/fixtures", { live: "all" }, "current"), { ttlSeconds: 20, staleSeconds: 60 });
  assert.ok(P1_DATASET_INGESTION_POLICIES.some((policy) => policy.dataset === "countries"));

  // Quota reserve protects essential fixture calls over non-essential catalogue endpoints
  const quotaCfg = { enabled: true, dailyLimit: 100, reserve: 10, minuteLimit: 10, minuteReserve: 2, cooldownMs: 1000 };
  assert.equal(isEssentialRequest("/countries", {}), false);
  assert.equal(isEssentialRequest("/leagues", {}), false);
  const quotaClock = new Date("2026-12-08T12:00:00.000Z");
  assert.equal(isEssentialRequest("/fixtures", { date: "2026-12-08" }, quotaClock), true);
  assert.equal(quotaAllowsRequest(92, isEssentialRequest("/countries", {}), quotaCfg, 0), false);
  assert.equal(quotaAllowsRequest(92, isEssentialRequest("/fixtures", { date: "2026-12-08" }, quotaClock), quotaCfg, 0), true);

  // Concurrent catalogue requests deduplicate and subsequent requests hit persistent cache
  const cacheStore = new Map();
  let fetchCount = 0;
  const requester = createFootballRequester({
    fetch: async () => {
      fetchCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return new Response(JSON.stringify({ errors: [], results: 2, response: SYNTHETIC_COUNTRIES.slice(0, 2) }), { status: 200 });
    },
    readCache: async (key) => cacheStore.get(key) ?? null,
    writeCache: async (key, payload) => {
      cacheStore.set(key, { response: payload, stale: false, staleUntil: "2099-01-01T00:00:00Z", updatedAt: new Date().toISOString() });
    },
    recordAttempt: () => {},
    recordOutcome: () => {},
    env: {},
  });

  const req = {
    url: new URL("https://provider.test/countries"),
    apiKey: "test",
    pathname: "/countries",
    params: {},
    cacheKey: "c".repeat(64),
    persistence: true,
    ttlSeconds: 604800,
    staleSeconds: 2592000,
  };

  const [first, second] = await Promise.all([requester(req), requester(req)]);
  assert.equal(first.length, 2);
  assert.equal(second.length, 2);
  assert.equal(fetchCount, 1);

  const third = await requester(req);
  assert.equal(third.length, 2);
  assert.equal(fetchCount, 1);
});

test("P1-09 synthetic dataset covers empty dates, provider errors, global endpoints, and preserves CI 2026-11-25 contract", async () => {
  // Query helper checks
  assert.ok(querySyntheticCountries(new URLSearchParams("code=ZA")).length === 1);
  assert.ok(querySyntheticLeagues(new URLSearchParams("country=World")).length === 2);
  assert.deepEqual(querySyntheticRounds(new URLSearchParams("league=9013&season=2026")).response, []);
  assert.ok(querySyntheticRounds(new URLSearchParams("league=9001&season=2026&dates=true")).response.length === 3);

  // Empty date returns empty array, NOT an error
  const emptyResult = querySyntheticFixtures(new URLSearchParams(`date=${SYNTHETIC_EMPTY_DATE}`));
  assert.deepEqual(emptyResult.errors, []);
  assert.deepEqual(emptyResult.response, []);

  // Error date returns a real provider error envelope rejected by parseProviderEnvelope
  const errorResult = querySyntheticFixtures(new URLSearchParams(`date=${SYNTHETIC_ERROR_DATE}`));
  assert.throws(() => parseProviderEnvelope({ errors: errorResult.errors, results: 0, response: [] }, Array.isArray), /provider error/);

  // CI contract preserved for 2026-11-25 in both loopback and protected modes
  const ciLoopback = querySyntheticFixtures(new URLSearchParams(`date=${SYNTHETIC_CI_LOAD_DATE}`), { ciMode: "loopback", env: {} });
  assert.equal(ciLoopback.response.length, 1);
  assert.equal(ciLoopback.response[0].fixture.id, 990001);
  assert.equal(ciLoopback.response[0].teams.home.name, "CI Home");
  assert.equal(ciLoopback.response[0].teams.away.name, "CI Away");

  const ciProtected = querySyntheticFixtures(new URLSearchParams(`date=${SYNTHETIC_CI_LOAD_DATE}`), { ciMode: "protected", env: {} });
  assert.equal(ciProtected.response.length, 1);
  assert.equal(ciProtected.response[0].fixture.id, 990001);
  assert.equal(ciProtected.response[0].teams.home.name, "Synthetic Home");
  assert.equal(ciProtected.response[0].teams.away.name, "Synthetic Away");

  // Protected synthetic provider server serves all P1 endpoints with strict auth
  const serviceEnv = {
    SYNTHETIC_PROVIDER_SERVICE_AUTHORISED: "true",
    SYNTHETIC_PROVIDER_API_KEY: "gcp-development-synthetic-p1-test",
    SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE: "https://synthetic.example.test",
    SYNTHETIC_PROVIDER_ALLOWED_CALLER_SA: "app@football-scores-dev.iam.gserviceaccount.com",
    SYNTHETIC_PROVIDER_ALLOWED_TEST_SA: "tester@football-scores-dev.iam.gserviceaccount.com",
    SYNTHETIC_PROVIDER_DELAY_MS: "0",
    HOSTNAME: "127.0.0.1",
    PORT: "0",
  };
  const { server } = createSyntheticProviderServer({
    env: serviceEnv,
    verifyIdToken: async (token) => {
      if (token === "app-token") return { aud: serviceEnv.SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE, email: serviceEnv.SYNTHETIC_PROVIDER_ALLOWED_CALLER_SA, email_verified: true };
      throw new Error("Unauthorized");
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const headers = { authorization: "Bearer app-token", "x-apisports-key": serviceEnv.SYNTHETIC_PROVIDER_API_KEY };

    const countriesRes = await (await fetch(`${baseUrl}/countries`, { headers })).json();
    assert.equal(countriesRes.results, SYNTHETIC_COUNTRIES.length);

    const seasonsRes = await (await fetch(`${baseUrl}/leagues/seasons`, { headers })).json();
    assert.deepEqual(seasonsRes.response, SYNTHETIC_SEASONS);

    const tzRes = await (await fetch(`${baseUrl}/timezone`, { headers })).json();
    assert.deepEqual(tzRes.response, SYNTHETIC_TIMEZONES);

    const leaguesRes = await (await fetch(`${baseUrl}/leagues`, { headers })).json();
    assert.equal(leaguesRes.results, SYNTHETIC_LEAGUES.length);

    const roundsRes = await (await fetch(`${baseUrl}/fixtures/rounds?league=9003&season=2026&dates=true`, { headers })).json();
    assert.equal(roundsRes.results, 3);

    const p1FixturesRes = await (await fetch(`${baseUrl}/fixtures?date=2026-12-08`, { headers })).json();
    assert.ok(p1FixturesRes.results >= 20);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("P1-10 SEO foundation blocks indexing in synthetic and development environments and enforces clean canonicals", () => {
  assert.equal(isSyntheticProviderRuntime({ API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback" }), true);
  assert.equal(isSyntheticProviderRuntime({ API_FOOTBALL_PROVIDER_MODE: "synthetic-https" }), true);
  assert.equal(isSyntheticProviderRuntime({}), false);

  assert.equal(isIndexableEnvironment({ API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback", ALLOW_SEARCH_INDEXING: "true" }), false);
  assert.equal(isIndexableEnvironment({}), false);

  const meta = buildPageMetadata({
    title: "Test Page | Live Sports",
    description: "Test description",
    canonicalPath: "/leagues",
  });
  assert.equal(meta.title, "Test Page | Live Sports");
  assert.equal(meta.alternates?.canonical, "http://localhost:3000/leagues");
  assert.deepEqual(meta.robots, { index: false, follow: !isSyntheticProviderRuntime() });
});

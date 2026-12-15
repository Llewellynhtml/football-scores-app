export const SYNTHETIC_CI_LOAD_DATE = "2026-11-25";
export const SYNTHETIC_CANONICAL_DATE = "2026-12-08";
export const SYNTHETIC_EMPTY_DATE = "2026-12-01";
export const SYNTHETIC_ERROR_DATE = "2026-12-02";
export const SYNTHETIC_CORRECTION_FIXTURE_ID = 919001;
export const SYNTHETIC_ERROR_ENVELOPE_FIXTURE_ID = 919002;
export const SYNTHETIC_UNAVAILABLE_FIXTURE_ID = 919003;
export const SYNTHETIC_MISSING_STATS_FIXTURE_ID = 919004;
export const SYNTHETIC_UNKNOWN_SEASON_FIXTURE_ID = 919005;

export const SYNTHETIC_SEASONS = [2023, 2024, 2025, 2026];

export const SYNTHETIC_TIMEZONES = [
  "Africa/Cairo",
  "Africa/Casablanca",
  "Africa/Johannesburg",
  "Africa/Lagos",
  "America/Argentina/Buenos_Aires",
  "America/New_York",
  "America/Sao_Paulo",
  "Asia/Seoul",
  "Asia/Tokyo",
  "Europe/Berlin",
  "Europe/London",
  "Europe/Madrid",
  "Europe/Paris",
  "Pacific/Auckland",
  "UTC",
];

export const SYNTHETIC_COUNTRIES = [
  { name: "World", code: null, flag: null },
  { name: "Argentina", code: "AR", flag: "https://example.invalid/flags/ar.svg" },
  { name: "Brazil", code: "BR", flag: "https://example.invalid/flags/br.svg" },
  { name: "Egypt", code: "EG", flag: "https://example.invalid/flags/eg.svg" },
  { name: "England", code: "GB-ENG", flag: "https://example.invalid/flags/gb-eng.svg" },
  { name: "France", code: "FR", flag: "https://example.invalid/flags/fr.svg" },
  { name: "Germany", code: "DE", flag: "https://example.invalid/flags/de.svg" },
  { name: "Japan", code: "JP", flag: "https://example.invalid/flags/jp.svg" },
  { name: "Kosovo", code: null, flag: null },
  { name: "Morocco", code: "MA", flag: "https://example.invalid/flags/ma.svg" },
  { name: "New Zealand", code: "NZ", flag: "https://example.invalid/flags/nz.svg" },
  { name: "Nigeria", code: "NG", flag: "https://example.invalid/flags/ng.svg" },
  { name: "South Africa", code: "ZA", flag: "https://example.invalid/flags/za.svg" },
  { name: "South Korea", code: "KR", flag: "https://example.invalid/flags/kr.svg" },
  { name: "Spain", code: "ES", flag: "https://example.invalid/flags/es.svg" },
  { name: "USA", code: "US", flag: "https://example.invalid/flags/us.svg" },
];

const FULL_COVERAGE = {
  fixtures: { events: true, lineups: true, statistics_fixtures: true, statistics_players: true },
  standings: true,
  players: true,
  top_scorers: true,
  top_assists: true,
  top_cards: true,
  injuries: true,
  predictions: true,
  odds: false,
};

const CUP_COVERAGE = {
  fixtures: { events: true, lineups: true, statistics_fixtures: true, statistics_players: false },
  standings: false,
  players: true,
  top_scorers: true,
  top_assists: false,
  top_cards: false,
  injuries: false,
  predictions: true,
  odds: false,
};

const STANDARD_LEAGUE_COVERAGE = {
  fixtures: { events: true, lineups: true, statistics_fixtures: false, statistics_players: false },
  standings: true,
  players: true,
  top_scorers: true,
  top_assists: true,
  top_cards: false,
  injuries: false,
  predictions: false,
  odds: false,
};

const MINIMAL_COVERAGE = {
  fixtures: { events: false, lineups: false, statistics_fixtures: false, statistics_players: false },
  standings: false,
  players: false,
  top_scorers: false,
  top_assists: false,
  top_cards: false,
  injuries: false,
  predictions: false,
  odds: false,
};

function makeSeasons(years, currentYear, coverage) {
  return years.map((year) => ({
    year,
    start: `${year}-08-01`,
    end: `${year + 1}-05-31`,
    current: year === currentYear,
    coverage,
  }));
}

export const SYNTHETIC_LEAGUES = [
  {
    league: { id: 9001, name: "Synthetic Continental Champions Cup", type: "Cup", logo: "https://example.invalid/leagues/9001.png" },
    country: { name: "World", code: null, flag: null },
    seasons: makeSeasons([2024, 2025, 2026], 2026, FULL_COVERAGE),
  },
  {
    league: { id: 9002, name: "Synthetic Intercontinental Nations Series", type: "League", logo: "" },
    country: { name: "World", code: null, flag: null },
    seasons: makeSeasons([2025, 2026], 2026, STANDARD_LEAGUE_COVERAGE),
  },
  {
    league: { id: 9003, name: "Synthetic Premier Division", type: "League", logo: "https://example.invalid/leagues/9003.png" },
    country: { name: "South Africa", code: "ZA", flag: "https://example.invalid/flags/za.svg" },
    seasons: makeSeasons([2024, 2025, 2026], 2026, FULL_COVERAGE),
  },
  {
    league: { id: 9004, name: "Synthetic Nedbank Cup", type: "Cup", logo: "https://example.invalid/leagues/9004.png" },
    country: { name: "South Africa", code: "ZA", flag: "https://example.invalid/flags/za.svg" },
    seasons: makeSeasons([2025, 2026], 2026, CUP_COVERAGE),
  },
  {
    league: { id: 9005, name: "Synthetic Nile Premier League", type: "League", logo: "https://example.invalid/leagues/9005.png" },
    country: { name: "Egypt", code: "EG", flag: "https://example.invalid/flags/eg.svg" },
    seasons: makeSeasons([2025, 2026], 2026, STANDARD_LEAGUE_COVERAGE),
  },
  {
    league: { id: 9006, name: "Synthetic Premier League", type: "League", logo: "https://example.invalid/leagues/9006.png" },
    country: { name: "England", code: "GB-ENG", flag: "https://example.invalid/flags/gb-eng.svg" },
    seasons: makeSeasons([2024, 2025, 2026], 2026, FULL_COVERAGE),
  },
  {
    league: { id: 9007, name: "Synthetic FA Challenge Cup", type: "Cup", logo: "https://example.invalid/leagues/9007.png" },
    country: { name: "England", code: "GB-ENG", flag: "https://example.invalid/flags/gb-eng.svg" },
    seasons: makeSeasons([2025, 2026], 2026, CUP_COVERAGE),
  },
  {
    league: { id: 9008, name: "Synthetic Primera Division", type: "League", logo: "https://example.invalid/leagues/9008.png" },
    country: { name: "Spain", code: "ES", flag: "https://example.invalid/flags/es.svg" },
    seasons: makeSeasons([2025, 2026], 2026, FULL_COVERAGE),
  },
  {
    league: { id: 9009, name: "Synthetic Serie A Brasil", type: "League", logo: "https://example.invalid/leagues/9009.png" },
    country: { name: "Brazil", code: "BR", flag: "https://example.invalid/flags/br.svg" },
    seasons: makeSeasons([2025, 2026], 2026, STANDARD_LEAGUE_COVERAGE),
  },
  {
    league: { id: 9010, name: "Synthetic J1 League", type: "League", logo: "https://example.invalid/leagues/9010.png" },
    country: { name: "Japan", code: "JP", flag: "https://example.invalid/flags/jp.svg" },
    seasons: makeSeasons([2025, 2026], 2026, STANDARD_LEAGUE_COVERAGE),
  },
  {
    league: { id: 9011, name: "Synthetic Major Soccer League", type: "League", logo: "https://example.invalid/leagues/9011.png" },
    country: { name: "USA", code: "US", flag: "https://example.invalid/flags/us.svg" },
    seasons: makeSeasons([2025, 2026], 2026, STANDARD_LEAGUE_COVERAGE),
  },
  {
    league: { id: 9012, name: "Synthetic National League", type: "League", logo: "" },
    country: { name: "New Zealand", code: "NZ", flag: "https://example.invalid/flags/nz.svg" },
    seasons: makeSeasons([2025, 2026], 2026, MINIMAL_COVERAGE),
  },
  {
    league: { id: 9013, name: "Synthetic Empty Cup", type: "Cup", logo: "" },
    country: { name: "France", code: "FR", flag: "https://example.invalid/flags/fr.svg" },
    seasons: makeSeasons([2025, 2026], 2026, MINIMAL_COVERAGE),
  },
  {
    league: { id: 9014, name: "Synthetic Superliga", type: "League", logo: "" },
    country: { name: "Kosovo", code: null, flag: null },
    seasons: makeSeasons([2025, 2026], 2026, STANDARD_LEAGUE_COVERAGE),
  },
];

const LEAGUE_BY_ID = new Map(SYNTHETIC_LEAGUES.map((entry) => [entry.league.id, entry]));

function makeFixture({
  id,
  date,
  timeUtc,
  leagueId,
  season = 2026,
  round = "Synthetic Matchday 12",
  statusShort,
  statusLong,
  elapsed = null,
  extra = null,
  home,
  away,
  goalsHome = null,
  goalsAway = null,
  htHome = null,
  htAway = null,
  ftHome = null,
  ftAway = null,
  etHome = null,
  etAway = null,
  penHome = null,
  penAway = null,
  referee = "Synthetic Official",
  venueName = "Synthetic Arena",
  venueCity = "Synthetic City",
}) {
  const leagueEntry = LEAGUE_BY_ID.get(leagueId) ?? SYNTHETIC_LEAGUES[0];
  const isoDate = `${date}T${timeUtc}+00:00`;
  const timestamp = Math.floor(Date.parse(`${date}T${timeUtc}Z`) / 1000);
  return {
    fixture: {
      id,
      date: isoDate,
      referee,
      timezone: "UTC",
      timestamp,
      periods: {
        first: elapsed !== null || ["FT", "AET", "PEN"].includes(statusShort) ? timestamp : null,
        second: (elapsed !== null && elapsed >= 45) || ["FT", "AET", "PEN"].includes(statusShort) ? timestamp + 3600 : null,
      },
      venue: { name: venueName, city: venueCity },
      status: { long: statusLong, short: statusShort, elapsed, extra },
    },
    league: {
      id: leagueEntry.league.id,
      name: leagueEntry.league.name,
      country: leagueEntry.country.name,
      logo: leagueEntry.league.logo,
      flag: leagueEntry.country.flag,
      season,
      round,
    },
    teams: {
      home: { id: home.id, name: home.name, logo: home.logo ?? "", winner: home.winner ?? null },
      away: { id: away.id, name: away.name, logo: away.logo ?? "", winner: away.winner ?? null },
    },
    goals: { home: goalsHome, away: goalsAway },
    score: {
      halftime: { home: htHome, away: htAway },
      fulltime: { home: ftHome, away: ftAway },
      extratime: { home: etHome, away: etAway },
      penalty: { home: penHome, away: penAway },
    },
  };
}

function dateIdOffset(date) {
  if (date === SYNTHETIC_CANONICAL_DATE) return 0;
  const anchorMs = Date.parse(`${SYNTHETIC_CANONICAL_DATE}T00:00:00Z`);
  const targetMs = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(targetMs)) return 100000;
  const dayDelta = Math.round((targetMs - anchorMs) / 86_400_000);
  const bucket = ((dayDelta % 400) + 400) % 400;
  return (bucket + 1) * 100;
}

/**
 * Bounded, deterministic synthetic daily fixture lookup by canonical or
 * operational-date-shifted ID.
 *
 * Canonical IDs (910001..910022, offset 0 for SYNTHETIC_CANONICAL_DATE) are
 * strictly disjoint from date-shifted IDs (offset >= 100 -> >= 910101 for every
 * other valid ISO date), so lookup order cannot introduce ambiguous collisions
 * and changing FOOTBALL_FIXED_DATE_UTC never mutates a canonical fixture's
 * identity, kickoff date, teams, competition, or season.
 */
function findSyntheticDailyFixtureById(targetId, referenceDate) {
  const canonicalHit = buildSyntheticDailyFixtures(SYNTHETIC_CANONICAL_DATE)
    .find((item) => item.fixture.id === targetId);
  if (canonicalHit) return canonicalHit;

  if (
    typeof referenceDate === "string"
    && /^\d{4}-\d{2}-\d{2}$/.test(referenceDate)
    && referenceDate !== SYNTHETIC_CANONICAL_DATE
  ) {
    const shiftedHit = buildSyntheticDailyFixtures(referenceDate)
      .find((item) => item.fixture.id === targetId);
    if (shiftedHit) return shiftedHit;
  }

  return null;
}

function resolveSyntheticFixtureById(
  fixtureId,
  { ciMode = "loopback", env = process.env, referenceDate = undefined, includeMissingStats = false, enrichCiFixture = false } = {},
) {
  const targetId = Number(fixtureId);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return { invalidId: true, errors: { fixture: "Invalid fixture id" }, fixture: null };
  }
  if (targetId === SYNTHETIC_ERROR_ENVELOPE_FIXTURE_ID) {
    return { errors: { fixture: "Synthetic provider error envelope simulation" }, fixture: null };
  }
  if (targetId === SYNTHETIC_UNAVAILABLE_FIXTURE_ID) {
    return { httpStatus: 503, errors: { upstream: "Synthetic temporary match unavailability" }, fixture: null };
  }
  if (targetId === SYNTHETIC_CORRECTION_FIXTURE_ID) {
    return { errors: [], fixture: buildSyntheticCorrectionFixture(env.revision ?? 1) };
  }
  if (targetId === SYNTHETIC_MISSING_STATS_FIXTURE_ID) {
    return { errors: [], fixture: buildSyntheticMissingStatsFixture({ includeStats: includeMissingStats }) };
  }
  if (targetId === SYNTHETIC_UNKNOWN_SEASON_FIXTURE_ID) {
    return { errors: [], fixture: buildSyntheticUnknownSeasonFixture() };
  }
  if (targetId === 990001) {
    const ciFixture = buildCiSingleFixture(SYNTHETIC_CI_LOAD_DATE, { mode: ciMode });
    return { errors: [], fixture: enrichCiFixture ? enrichFixtureDetail(ciFixture) : ciFixture };
  }
  const effectiveReferenceDate = referenceDate ?? env.FOOTBALL_FIXED_DATE_UTC ?? SYNTHETIC_CANONICAL_DATE;
  const found = findSyntheticDailyFixtureById(targetId, effectiveReferenceDate);
  return { errors: [], fixture: found ? enrichFixtureDetail(found) : null };
}

export function buildSyntheticDailyFixtures(date) {
  const offset = dateIdOffset(date);
  const fid = (baseId) => baseId + offset;
  return [
    // 1. Live 1H — South Africa Domestic League (early UTC morning / SA morning)
    makeFixture({
      id: fid(910001),
      date,
      timeUtc: "00:30:00",
      leagueId: 9003,
      round: "Synthetic Round 14",
      statusShort: "1H",
      statusLong: "First Half",
      elapsed: 24,
      home: { id: 9201, name: "Synthetic Johannesburg FC", logo: "https://example.invalid/teams/9201.png" },
      away: { id: 9202, name: "Synthetic Cape Town United", logo: "" },
      goalsHome: 1,
      goalsAway: 0,
      htHome: 1,
      htAway: 0,
      venueName: "Synthetic Highveld Park",
      venueCity: "Johannesburg",
    }),
    // 2. Live HT — South Africa Domestic Cup
    makeFixture({
      id: fid(910002),
      date,
      timeUtc: "13:00:00",
      leagueId: 9004,
      round: "Synthetic Quarter-finals",
      statusShort: "HT",
      statusLong: "Halftime",
      elapsed: 45,
      home: { id: 9203, name: "Synthetic Durban Rovers", logo: "" },
      away: { id: 9204, name: "Synthetic Pretoria Athletic", logo: "" },
      goalsHome: 0,
      goalsAway: 0,
      htHome: 0,
      htAway: 0,
      venueName: "Synthetic Coastal Ground",
      venueCity: "Durban",
    }),
    // 3. Live 2H with stoppage time — International Cup
    makeFixture({
      id: fid(910003),
      date,
      timeUtc: "14:00:00",
      leagueId: 9001,
      round: "Synthetic Group Stage - 4",
      statusShort: "2H",
      statusLong: "Second Half",
      elapsed: 90,
      extra: 4,
      home: { id: 9205, name: "Synthetic Metro Stars", logo: "https://example.invalid/teams/9205.png" },
      away: { id: 9206, name: "Synthetic Atlas SC", logo: "https://example.invalid/teams/9206.png" },
      goalsHome: 2,
      goalsAway: 2,
      htHome: 1,
      htAway: 1,
      venueName: "Synthetic Continental Bowl",
      venueCity: "Brussels",
    }),
    // 4. Live ET — England Cup
    makeFixture({
      id: fid(910004),
      date,
      timeUtc: "14:30:00",
      leagueId: 9007,
      round: "Synthetic Semi-finals",
      statusShort: "ET",
      statusLong: "Extra Time",
      elapsed: 108,
      extra: 1,
      home: { id: 9207, name: "Synthetic Northbridge FC", logo: "" },
      away: { id: 9208, name: "Synthetic Thames Wanderers", logo: "" },
      goalsHome: 2,
      goalsAway: 1,
      htHome: 0,
      htAway: 1,
      ftHome: 1,
      ftAway: 1,
      etHome: 1,
      etAway: 0,
      venueName: "Synthetic Wembley North",
      venueCity: "London",
    }),
    // 5. Live BT (Break Time before ET second half) — England Cup
    makeFixture({
      id: fid(910005),
      date,
      timeUtc: "14:45:00",
      leagueId: 9007,
      round: "Synthetic Semi-finals",
      statusShort: "BT",
      statusLong: "Break Time",
      elapsed: 105,
      home: { id: 9209, name: "Synthetic Albion City", logo: "" },
      away: { id: 9210, name: "Synthetic Mersey Athletic", logo: "" },
      goalsHome: 1,
      goalsAway: 1,
      htHome: 1,
      htAway: 0,
      ftHome: 1,
      ftAway: 1,
      venueName: "Synthetic Valley Stadium",
      venueCity: "Manchester",
    }),
    // 6. Live P (Penalties in progress) — International Cup
    makeFixture({
      id: fid(910006),
      date,
      timeUtc: "15:00:00",
      leagueId: 9001,
      round: "Synthetic Knockout Round",
      statusShort: "P",
      statusLong: "Penalty In Progress",
      elapsed: 120,
      home: { id: 9211, name: "Synthetic Iberia FC", logo: "" },
      away: { id: 9212, name: "Synthetic Rhine SC", logo: "" },
      goalsHome: 2,
      goalsAway: 2,
      htHome: 1,
      htAway: 1,
      ftHome: 2,
      ftAway: 2,
      etHome: 0,
      etAway: 0,
      penHome: 3,
      penAway: 3,
      venueName: "Synthetic Olympic Arena",
      venueCity: "Madrid",
    }),
    // 7. Live generic LIVE with elapsed=0 (tests zero-minute live clock) — Egypt
    makeFixture({
      id: fid(910007),
      date,
      timeUtc: "15:30:00",
      leagueId: 9005,
      round: "Synthetic Matchday 10",
      statusShort: "LIVE",
      statusLong: "In Play",
      elapsed: 0,
      home: { id: 9213, name: "Synthetic Cairo Red", logo: "" },
      away: { id: 9214, name: "Synthetic Alexandria Port", logo: "" },
      goalsHome: 0,
      goalsAway: 0,
      venueName: "Synthetic Nile Stadium",
      venueCity: "Cairo",
    }),
    // 8. Finished FT (non-zero score) — England League
    makeFixture({
      id: fid(910008),
      date,
      timeUtc: "12:30:00",
      leagueId: 9006,
      round: "Synthetic Matchday 15",
      statusShort: "FT",
      statusLong: "Match Finished",
      elapsed: 90,
      home: { id: 9215, name: "Synthetic Crown FC", logo: "", winner: true },
      away: { id: 9216, name: "Synthetic Midlands Town", logo: "", winner: false },
      goalsHome: 3,
      goalsAway: 1,
      htHome: 1,
      htAway: 1,
      ftHome: 3,
      ftAway: 1,
      venueName: "Synthetic Bridge Ground",
      venueCity: "London",
    }),
    // 9. Finished FT (0-0 score — explicitly verifies zero scores never display as null) — Spain League
    makeFixture({
      id: fid(910009),
      date,
      timeUtc: "11:00:00",
      leagueId: 9008,
      round: "Synthetic Jornada 15",
      statusShort: "FT",
      statusLong: "Match Finished",
      elapsed: 90,
      home: { id: 9217, name: "Synthetic Sol Real", logo: "", winner: null },
      away: { id: 9218, name: "Synthetic Valencia Bay", logo: "", winner: null },
      goalsHome: 0,
      goalsAway: 0,
      htHome: 0,
      htAway: 0,
      ftHome: 0,
      ftAway: 0,
      venueName: "Synthetic Castellana Park",
      venueCity: "Madrid",
    }),
    // 10. Finished AET — International Cup
    makeFixture({
      id: fid(910010),
      date,
      timeUtc: "10:00:00",
      leagueId: 9001,
      round: "Synthetic Quarter-finals",
      statusShort: "AET",
      statusLong: "Match Finished",
      elapsed: 120,
      home: { id: 9219, name: "Synthetic Harbour United", logo: "", winner: false },
      away: { id: 9220, name: "Synthetic Summit FC", logo: "", winner: true },
      goalsHome: 1,
      goalsAway: 2,
      htHome: 1,
      htAway: 0,
      ftHome: 1,
      ftAway: 1,
      etHome: 0,
      etAway: 1,
      venueName: "Synthetic Central Dome",
      venueCity: "Zurich",
    }),
    // 11. Finished PEN — Brazil League
    makeFixture({
      id: fid(910011),
      date,
      timeUtc: "01:45:00",
      leagueId: 9009,
      round: "Synthetic Final Leg 2",
      statusShort: "PEN",
      statusLong: "Match Finished",
      elapsed: 120,
      home: { id: 9221, name: "Synthetic Rio Atlantico", logo: "", winner: true },
      away: { id: 9222, name: "Synthetic Sao Paulo Verde", logo: "", winner: false },
      goalsHome: 1,
      goalsAway: 1,
      htHome: 0,
      htAway: 1,
      ftHome: 1,
      ftAway: 1,
      etHome: 0,
      etAway: 0,
      penHome: 5,
      penAway: 4,
      venueName: "Synthetic Maracana Sul",
      venueCity: "Rio de Janeiro",
    }),
    // 12. Scheduled NS (late UTC crossing midnight into Africa/Johannesburg next day!) — South Africa
    makeFixture({
      id: fid(910012),
      date,
      timeUtc: "22:45:00",
      leagueId: 9003,
      round: "Synthetic Round 14",
      statusShort: "NS",
      statusLong: "Not Started",
      home: { id: 9223, name: "Synthetic Soweto Chiefs", logo: "" },
      away: { id: 9224, name: "Synthetic Bloemfontein Celtic", logo: "" },
      venueName: "Synthetic Soweto Stadium",
      venueCity: "Johannesburg",
    }),
    // 13. Scheduled NS (very late UTC 23:30Z -> next day in Europe/Africa, same evening in America/New_York) — USA
    makeFixture({
      id: fid(910013),
      date,
      timeUtc: "23:30:00",
      leagueId: 9011,
      round: "Synthetic Week 22",
      statusShort: "NS",
      statusLong: "Not Started",
      home: { id: 9225, name: "Synthetic Hudson Metro", logo: "" },
      away: { id: 9226, name: "Synthetic Pacific Galaxy", logo: "" },
      venueName: "Synthetic Liberty Field",
      venueCity: "New York",
    }),
    // 14. Scheduled TBD — Japan League (missing referee & venue)
    makeFixture({
      id: fid(910014),
      date,
      timeUtc: "09:00:00",
      leagueId: 9010,
      round: "Synthetic Round 20",
      statusShort: "TBD",
      statusLong: "Time To Be Defined",
      home: { id: 9227, name: "Synthetic Tokyo Sakura", logo: "" },
      away: { id: 9228, name: "Synthetic Osaka Bay", logo: "" },
      referee: null,
      venueName: null,
      venueCity: null,
    }),
    // 15. Postponed PST — England League
    makeFixture({
      id: fid(910015),
      date,
      timeUtc: "16:30:00",
      leagueId: 9006,
      round: "Synthetic Matchday 15",
      statusShort: "PST",
      statusLong: "Match Postponed",
      home: { id: 9229, name: "Synthetic Yorkshire FC", logo: "" },
      away: { id: 9230, name: "Synthetic Devon Rovers", logo: "" },
      venueName: "Synthetic Moorland Park",
      venueCity: "Leeds",
    }),
    // 16. Suspended SUSP — Spain League
    makeFixture({
      id: fid(910016),
      date,
      timeUtc: "17:00:00",
      leagueId: 9008,
      round: "Synthetic Jornada 15",
      statusShort: "SUSP",
      statusLong: "Match Suspended",
      elapsed: 61,
      home: { id: 9231, name: "Synthetic Seville Norte", logo: "" },
      away: { id: 9232, name: "Synthetic Bilbao Iron", logo: "" },
      goalsHome: 1,
      goalsAway: 1,
      htHome: 0,
      htAway: 1,
      venueName: "Synthetic Andalusia Ground",
      venueCity: "Seville",
    }),
    // 17. Interrupted INT — Brazil League
    makeFixture({
      id: fid(910017),
      date,
      timeUtc: "18:00:00",
      leagueId: 9009,
      round: "Synthetic Round 18",
      statusShort: "INT",
      statusLong: "Match Interrupted",
      elapsed: 37,
      home: { id: 9233, name: "Synthetic Bahia Sol", logo: "" },
      away: { id: 9234, name: "Synthetic Porto Alegre SC", logo: "" },
      goalsHome: 0,
      goalsAway: 1,
      venueName: "Synthetic Fonte Park",
      venueCity: "Salvador",
    }),
    // 18. Abandoned ABD — New Zealand League (minimal coverage)
    makeFixture({
      id: fid(910018),
      date,
      timeUtc: "06:00:00",
      leagueId: 9012,
      round: "Synthetic Round 7",
      statusShort: "ABD",
      statusLong: "Match Abandoned",
      elapsed: 52,
      home: { id: 9235, name: "Synthetic Auckland Harbour", logo: "" },
      away: { id: 9236, name: "Synthetic Wellington Winds", logo: "" },
      goalsHome: 1,
      goalsAway: 0,
      venueName: "Synthetic Tasman Field",
      venueCity: "Auckland",
    }),
    // 19. Cancelled CANC — Kosovo (country without ISO code & missing logo)
    makeFixture({
      id: fid(910019),
      date,
      timeUtc: "17:30:00",
      leagueId: 9014,
      round: "Synthetic Round 11",
      statusShort: "CANC",
      statusLong: "Match Cancelled",
      home: { id: 9237, name: "Synthetic Pristina FC", logo: "" },
      away: { id: 9238, name: "Synthetic Peja United", logo: "" },
      venueName: null,
      venueCity: null,
    }),
    // 20. Technical Loss AWD + Walkover WO — International Nations Series
    makeFixture({
      id: fid(910020),
      date,
      timeUtc: "19:00:00",
      leagueId: 9002,
      round: "Synthetic Matchday 3",
      statusShort: "AWD",
      statusLong: "Technical Loss",
      home: { id: 9239, name: "Synthetic Northlands XI", logo: "", winner: true },
      away: { id: 9240, name: "Synthetic Southlands XI", logo: "", winner: false },
      goalsHome: 3,
      goalsAway: 0,
      ftHome: 3,
      ftAway: 0,
      venueName: "Synthetic Neutral Ground",
      venueCity: "Geneva",
    }),
    makeFixture({
      id: fid(910021),
      date,
      timeUtc: "19:30:00",
      leagueId: 9002,
      round: "Synthetic Matchday 3",
      statusShort: "WO",
      statusLong: "Walkover",
      home: { id: 9241, name: "Synthetic Eastlands XI", logo: "", winner: true },
      away: { id: 9242, name: "Synthetic Westlands XI", logo: "", winner: false },
      goalsHome: 3,
      goalsAway: 0,
      ftHome: 3,
      ftAway: 0,
      venueName: "Synthetic Neutral Ground",
      venueCity: "Geneva",
    }),
    // 21. Unknown future provider status code VARX — verifies unknown codes are NOT shown as live or finished
    makeFixture({
      id: fid(910022),
      date,
      timeUtc: "20:00:00",
      leagueId: 9014,
      round: "Synthetic Round 11",
      statusShort: "VARX",
      statusLong: "Awaiting Competition Review",
      home: { id: 9243, name: "Synthetic Gjakova SC", logo: "" },
      away: { id: 9244, name: "Synthetic Ferizaj FC", logo: "" },
      venueName: null,
      venueCity: null,
    }),
  ];
}

export function buildCiSingleFixture(date, { mode = "loopback" } = {}) {
  const isProtected = mode === "protected";
  return {
    fixture: {
      id: 990001,
      date: `${date}T18:00:00+00:00`,
      referee: isProtected ? "Synthetic Referee" : "CI Referee",
      timezone: "UTC",
      timestamp: Math.floor(Date.parse(`${date}T18:00:00Z`) / 1000),
      periods: { first: null, second: null },
      venue: { name: isProtected ? "Synthetic Stadium" : "CI Stadium", city: isProtected ? "Brussels" : "Test City" },
      status: { long: "Not Started", short: "NS", elapsed: null, extra: null },
    },
    league: {
      id: 990,
      name: isProtected ? "Synthetic Development League" : "CI League",
      country: "Test",
      logo: "https://example.invalid/league.png",
      flag: null,
      season: 2026,
      round: isProtected ? "Synthetic Round" : "CI Round",
    },
    teams: {
      home: { id: 991, name: isProtected ? "Synthetic Home" : "CI Home", logo: "https://example.invalid/home.png", winner: null },
      away: { id: 992, name: isProtected ? "Synthetic Away" : "CI Away", logo: "https://example.invalid/away.png", winner: null },
    },
    goals: { home: null, away: null },
    score: {
      halftime: { home: null, away: null },
      fulltime: { home: null, away: null },
      extratime: { home: null, away: null },
      penalty: { home: null, away: null },
    },
  };
}

export function querySyntheticCountries(searchParams) {
  const name = searchParams.get("name")?.trim().toLowerCase();
  const code = searchParams.get("code")?.trim().toUpperCase();
  const search = searchParams.get("search")?.trim().toLowerCase();

  return SYNTHETIC_COUNTRIES.filter((country) => {
    if (name && country.name.toLowerCase() !== name) return false;
    if (code && (country.code ?? "").toUpperCase() !== code) return false;
    if (search && !country.name.toLowerCase().includes(search)) return false;
    return true;
  });
}

export function querySyntheticLeagues(searchParams) {
  const idParam = searchParams.get("id")?.trim();
  const nameParam = searchParams.get("name")?.trim().toLowerCase();
  const countryParam = searchParams.get("country")?.trim().toLowerCase();
  const codeParam = searchParams.get("code")?.trim().toUpperCase();
  const typeParam = searchParams.get("type")?.trim().toLowerCase();
  const currentParam = searchParams.get("current")?.trim().toLowerCase();
  const seasonParam = searchParams.get("season")?.trim();
  const searchParam = searchParams.get("search")?.trim().toLowerCase();

  return SYNTHETIC_LEAGUES.filter((entry) => {
    if (idParam && String(entry.league.id) !== idParam) return false;
    if (nameParam && entry.league.name.toLowerCase() !== nameParam) return false;
    if (countryParam && entry.country.name.toLowerCase() !== countryParam) return false;
    if (codeParam && (entry.country.code ?? "").toUpperCase() !== codeParam) return false;
    if (typeParam && entry.league.type.toLowerCase() !== typeParam) return false;
    if (currentParam === "true" && !entry.seasons.some((season) => season.current)) return false;
    if (seasonParam && !entry.seasons.some((season) => String(season.year) === seasonParam)) return false;
    if (
      searchParam
      && !entry.league.name.toLowerCase().includes(searchParam)
      && !entry.country.name.toLowerCase().includes(searchParam)
    ) {
      return false;
    }
    return true;
  });
}

export function querySyntheticRounds(searchParams) {
  const leagueId = Number(searchParams.get("league"));
  const season = Number(searchParams.get("season"));
  const currentOnly = searchParams.get("current")?.trim().toLowerCase() === "true";
  const includeDates = searchParams.get("dates")?.trim().toLowerCase() === "true";

  if (!Number.isInteger(leagueId) || !Number.isInteger(season)) {
    return { errors: { league: "league and season are required" }, response: [] };
  }
  const leagueEntry = LEAGUE_BY_ID.get(leagueId);
  if (!leagueEntry || leagueId === 9013) {
    return { errors: [], response: [] };
  }

  const baseRounds = leagueEntry.league.type === "Cup"
    ? [
        { round: "Synthetic Quarter-finals", dates: [`${season}-11-28`, `${season}-11-29`] },
        { round: "Synthetic Semi-finals", dates: [`${season}-12-08`, `${season}-12-09`] },
        { round: "Synthetic Final", dates: [`${season}-12-15`] },
      ]
    : [
        { round: "Synthetic Round 11", dates: [`${season}-12-01`, `${season}-12-02`] },
        { round: "Synthetic Round 12", dates: [`${season}-12-07`, `${season}-12-08`] },
        { round: "Synthetic Round 13", dates: [`${season}-12-14`, `${season}-12-15`] },
      ];

  const selected = currentOnly ? [baseRounds[1]] : baseRounds;
  return {
    errors: [],
    response: includeDates ? selected : selected.map((entry) => entry.round),
  };
}

function p3Standing(rank, id, name, points, group, overrides = {}) {
  const played = 6;
  const win = Math.max(0, 5 - rank);
  const draw = rank % 2;
  const lose = played - win - draw;
  const goalsFor = 12 - rank;
  const goalsAgainst = 3 + rank;
  return {
    rank, team: { id, name, logo: overrides.logo ?? `https://example.invalid/teams/${id}.png` },
    points, goalsDiff: goalsFor - goalsAgainst, group, form: overrides.form ?? "WWDLW",
    status: "same", description: overrides.description ?? null,
    all: { played, win, draw, lose, goals: { for: goalsFor, against: goalsAgainst } },
    home: { played: 3, win: overrides.nullHome ? null : Math.min(win, 3), draw: overrides.nullHome ? null : draw, lose: overrides.nullHome ? null : Math.max(0, 3 - Math.min(win, 3) - draw), goals: { for: overrides.nullHome ? null : goalsFor - 4, against: overrides.nullHome ? null : goalsAgainst - 2 } },
    away: { played: 3, win: Math.max(0, win - 3), draw: 0, lose: Math.min(3, lose), goals: { for: 4, against: 2 } },
    update: "2026-12-14T12:00:00+00:00",
  };
}

export function querySyntheticStandings(searchParams, { env = process.env } = {}) {
  const league = Number(searchParams.get("league"));
  const season = Number(searchParams.get("season"));
  if (!Number.isInteger(league) || !Number.isInteger(season)) return { errors: { parameters: "league and season are required" }, response: [] };
  if (env.SYNTHETIC_P3_FAILURE === "standings") return { httpStatus: 503, errors: { service: "synthetic temporary failure" }, response: [] };
  if (league === 9012 || league === 9013) return { errors: [], response: [] };
  const groupA = [
    p3Standing(1, 9301, "Synthetic Aurora FC", 13, league === 9001 ? "Group A" : "League", { description: "Qualification" }),
    p3Standing(2, 9302, "Synthetic Harbour United", 10, league === 9001 ? "Group A" : "League", { logo: "", nullHome: true }),
    p3Standing(3, 9303, "Synthetic Valley Athletic", 7, league === 9001 ? "Group A" : "League", { description: "Relegation playoff" }),
  ];
  const groups = league === 9001 ? [groupA, [p3Standing(1, 9311, "Synthetic Atlas SC", 15, "Group B"), p3Standing(2, 9312, "Synthetic Metro Stars", 9, "Group B")]] : [groupA];
  return { errors: [], response: [{ league: { id: league, name: "Synthetic Competition", country: "Synthetic", logo: "", flag: null, season, standings: groups } }] };
}

function p3Player(rank, league, season, overrides = {}) {
  const id = 9400 + rank;
  const primary = {
    team: { id: 9500 + rank, name: `Synthetic Club ${rank}`, logo: rank === 2 ? null : `https://example.invalid/teams/${9500 + rank}.png` },
    league: { id: league, season }, games: { appearences: rank === 3 ? null : 18 - rank, minutes: rank === 3 ? null : 1400 - rank * 50 },
    goals: { total: 15 - rank, assists: rank === 2 ? null : 8 - rank }, penalty: { scored: rank === 3 ? null : 3 - rank },
    cards: { yellow: rank + 1, yellowred: rank === 2 ? 1 : 0, red: rank === 1 ? 1 : 0 },
  };
  return { player: { id, name: `Synthetic Player ${rank}`, photo: rank === 2 ? null : `https://example.invalid/players/${id}.png` }, statistics: [{ ...primary, ...overrides }, { ...primary, team: { id: 9999, name: "Unrelated Club", logo: null }, league: { id: 9999, season: season - 1 } }] };
}

export function querySyntheticPlayerRankings(searchParams, category, { env = process.env } = {}) {
  const league = Number(searchParams.get("league"));
  const season = Number(searchParams.get("season"));
  if (!Number.isInteger(league) || !Number.isInteger(season)) return { errors: { parameters: "league and season are required" }, response: [] };
  if (env.SYNTHETIC_P3_FAILURE === category) return { httpStatus: 503, errors: { service: "synthetic temporary failure" }, response: [] };
  if (league === 9012 || league === 9013) return { errors: [], response: [] };
  return { errors: [], response: [1, 2, 3].map((rank) => p3Player(rank, league, season)) };
}

const P3_PROFILE_PLAYER = {
  id: 9401, name: "Synthetic Player 1", firstname: "Synthetic", lastname: "Player 1", age: 24,
  birth: { date: "2002-04-12", place: "Cape Town", country: "South Africa" }, nationality: "South Africa",
  height: "181 cm", weight: "76 kg", injured: false, photo: "https://example.invalid/players/9401.png",
};
const P3_PROFILE_TEAM = { id: 9501, name: "Synthetic Club 1", code: "SC1", country: "South Africa", founded: 1998, national: false, logo: "https://example.invalid/teams/9501.png" };
const P3_VENUE = { id: 9601, name: "Synthetic Community Stadium", address: "1 Test Avenue", city: "Cape Town", capacity: 24000, surface: "grass", image: "https://example.invalid/venues/9601.png" };
const P3_STATISTIC = { team: P3_PROFILE_TEAM, league: { id: 9001, name: "Synthetic Continental Champions Cup", country: "World", logo: "", season: 2026 }, games: { appearences: 17, lineups: 15, minutes: 1375, position: "Attacker", rating: "7.42" }, goals: { total: 14, assists: 7 }, cards: { yellow: 2, yellowred: 0, red: 0 }, penalty: { scored: 2, missed: 0 } };

export function querySyntheticProductEndpoint(pathname, searchParams) {
  const player = Number(searchParams.get("id") ?? searchParams.get("player"));
  const team = Number(searchParams.get("team"));
  const season = Number(searchParams.get("season") || 2026);
  if (pathname === "/players/profiles") return { response: [{ player: P3_PROFILE_PLAYER }] };
  if (pathname === "/players") return { response: player === 9401 ? [{ player: P3_PROFILE_PLAYER, statistics: [{ ...P3_STATISTIC, league: { ...P3_STATISTIC.league, season } }] }] : [] };
  if (pathname === "/players/teams") return { response: player === 9401 ? [{ team: P3_PROFILE_TEAM, seasons: [2024, 2025, 2026] }, { team: { id: 9502, name: "Synthetic Former Club", logo: null }, seasons: [2023] }] : [] };
  if (pathname === "/players/squads") return { response: team === 9501 ? [{ team: P3_PROFILE_TEAM, players: [P3_PROFILE_PLAYER, { id: 9402, name: "Synthetic Keeper", age: 29, number: 1, position: "Goalkeeper", photo: null }] }] : [] };
  if (pathname === "/teams") return { response: [{ team: P3_PROFILE_TEAM, venue: P3_VENUE }] };
  if (pathname === "/teams/statistics") return { response: team === 9501 ? { league: P3_STATISTIC.league, team: P3_PROFILE_TEAM, form: "WWDLW", fixtures: { played: { total: 17 } }, clean_sheet: { total: 6 }, failed_to_score: { total: 2 } } : {} };
  if (pathname === "/coachs") return { response: team === 9501 ? [{ id: 9701, name: "Synthetic Coach", firstname: "Synthetic", lastname: "Coach", age: 48, nationality: "South Africa", photo: null, team: P3_PROFILE_TEAM }] : [] };
  if (pathname === "/transfers") return { response: team === 9501 ? [{ player: { id: 9401, name: "Synthetic Player 1" }, update: [{ date: "2026-07-01", type: "Free", teams: { in: { id: 9501, name: "Synthetic Club 1" }, out: { id: 9502, name: "Synthetic Former Club" } } }] }] : [] };
  if (pathname === "/injuries") return { response: (player === 9401 || team === 9501) ? [{ league: P3_STATISTIC.league, team: P3_PROFILE_TEAM, fixture: { id: 980401, date: "2026-09-18" }, player: { id: 9401, name: "Synthetic Player 1", type: "Missing Fixture", reason: "Knock" } }] : [] };
  if (pathname === "/trophies") return { response: player === 9401 ? [{ league: "Synthetic Premier Division", country: "South Africa", season: "2025", place: "Winner" }] : [] };
  if (pathname === "/venues") return { response: [P3_VENUE] };
  return null;
}

export function querySyntheticFixtures(searchParams, { ciMode = "loopback", env = process.env } = {}) {
  const dateParam = searchParams.get("date")?.trim();
  const idParam = searchParams.get("id")?.trim();
  const idsParam = searchParams.get("ids")?.trim();
  const leagueParam = searchParams.get("league")?.trim();
  const liveParam = searchParams.get("live")?.trim();
  const statusParam = searchParams.get("status")?.trim();
  const profile = (env.SYNTHETIC_DATASET_PROFILE ?? "").trim().toLowerCase();

  if (dateParam && !/^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
    return { errors: { date: "Invalid date format" }, response: [] };
  }

  const referenceDate = dateParam ?? env.FOOTBALL_FIXED_DATE_UTC ?? SYNTHETIC_CANONICAL_DATE;

  if (idParam) {
    const resolved = resolveSyntheticFixtureById(idParam, {
      ciMode,
      env,
      referenceDate,
      includeMissingStats: false,
      enrichCiFixture: false,
    });
    if (resolved.invalidId) {
      return { errors: [], response: [] };
    }
    return {
      httpStatus: resolved.httpStatus,
      errors: resolved.errors,
      response: resolved.fixture ? [resolved.fixture] : [],
    };
  }

  if (idsParam) {
    const requestedIds = new Set(idsParam.split("-").map(Number).filter(Number.isInteger));
    const pool = [
      buildCiSingleFixture(SYNTHETIC_CI_LOAD_DATE, { mode: ciMode }),
      ...buildSyntheticDailyFixtures(SYNTHETIC_CANONICAL_DATE),
      ...(referenceDate !== SYNTHETIC_CANONICAL_DATE ? buildSyntheticDailyFixtures(referenceDate) : []),
    ];
    const seen = new Set();
    const matched = [];
    for (const item of pool) {
      if (requestedIds.has(item.fixture.id) && !seen.has(item.fixture.id)) {
        seen.add(item.fixture.id);
        matched.push(item);
      }
    }
    return { errors: [], response: matched };
  }

  if (dateParam === SYNTHETIC_ERROR_DATE) {
    return { errors: { date: "Synthetic provider error simulation" }, response: [] };
  }

  if (dateParam === SYNTHETIC_EMPTY_DATE) {
    return { errors: [], response: [] };
  }

  // Preserve exact 1-fixture CI contract on 2026-11-25 unless p1-global profile is explicitly requested
  if (
    !leagueParam
    && !liveParam
    && !statusParam
    && dateParam === SYNTHETIC_CI_LOAD_DATE
    && profile !== "p1-global"
  ) {
    return { errors: [], response: [buildCiSingleFixture(dateParam, { mode: ciMode })] };
  }

  let fixtures = buildSyntheticDailyFixtures(referenceDate);

  if (leagueParam) {
    const leagueId = Number(leagueParam);
    const seasonParam = searchParams.get("season")?.trim();
    const requestedSeason = seasonParam && /^\d{4}$/.test(seasonParam) ? Number(seasonParam) : null;
    const leagueEntry = LEAGUE_BY_ID.get(leagueId);
    if (requestedSeason !== null && leagueEntry && !leagueEntry.seasons.some((s) => s.year === requestedSeason)) {
      return { errors: [], response: [] };
    }
    fixtures = fixtures
      .filter((item) => item.league.id === leagueId)
      .map((item) => (requestedSeason !== null ? { ...item, league: { ...item.league, season: requestedSeason } } : item));
  }

  if (liveParam) {
    const liveStatuses = new Set(["1H", "HT", "2H", "ET", "BT", "P", "LIVE", "SUSP", "INT"]);
    fixtures = fixtures.filter((item) => liveStatuses.has(item.fixture.status.short));
    if (liveParam !== "all") {
      const allowedLeagues = new Set(liveParam.split("-").map(Number).filter(Number.isInteger));
      fixtures = fixtures.filter((item) => allowedLeagues.has(item.league.id));
    }
  }

  if (statusParam) {
    const allowedStatuses = new Set(statusParam.toUpperCase().split("-").filter(Boolean));
    fixtures = fixtures.filter((item) => allowedStatuses.has(item.fixture.status.short.toUpperCase()));
  }

  return { errors: [], response: fixtures };
}

/* -------------------------------------------------------------------------- */
/* Phase P2 — Deterministic Match Centre Payloads (Events/Stats/Lineups/H2H)  */
/* -------------------------------------------------------------------------- */

const FORMATION_GRIDS = {
  "4-3-3": ["1:1", "2:1", "2:2", "2:3", "2:4", "3:1", "3:2", "3:3", "4:1", "4:2", "4:3"],
  "4-2-3-1": ["1:1", "2:1", "2:2", "2:3", "2:4", "3:1", "3:2", "4:1", "4:2", "4:3", "5:1"],
  "4-4-2": ["1:1", "2:1", "2:2", "2:3", "2:4", "3:1", "3:2", "3:3", "3:4", "4:1", "4:2"],
  "3-5-2": ["1:1", "2:1", "2:2", "2:3", "3:1", "3:2", "3:3", "3:4", "3:5", "4:1", "4:2"],
  "3-4-2-1": ["1:1", "2:1", "2:2", "2:3", "3:1", "3:2", "3:3", "3:4", "4:1", "4:2", "5:1"],
};

const POS_FOR_INDEX = ["G", "D", "D", "D", "D", "M", "M", "M", "F", "F", "F"];

function buildTeamLineup(team, formation, coachName, idBase, { brokenGrid = false } = {}) {
  const grids = FORMATION_GRIDS[formation] ?? FORMATION_GRIDS["4-3-3"];
  const startXI = grids.map((grid, idx) => ({
    player: {
      id: idBase + idx + 1,
      name: `${team.name.replace(/^Synthetic\s+/, "")} Player ${idx + 1}`,
      number: idx + 1,
      pos: POS_FOR_INDEX[idx] ?? "M",
      grid: brokenGrid ? (idx === 0 ? "1:1" : idx === 1 ? "invalid-grid" : null) : grid,
    },
  }));
  const substitutes = [12, 14, 17, 19, 22].map((num, idx) => ({
    player: {
      id: idBase + 20 + idx,
      name: `${team.name.replace(/^Synthetic\s+/, "")} Sub ${idx + 1}`,
      number: num,
      pos: idx === 0 ? "G" : idx < 3 ? "M" : "F",
      grid: null,
    },
  }));
  return {
    team: { id: team.id, name: team.name, logo: team.logo ?? "" },
    formation,
    coach: { id: idBase + 90, name: coachName, photo: null },
    startXI,
    substitutes,
  };
}

function buildTeamPlayerStats(team, idBase, { goalsByFirst = 0, assistsBySecond = 0, includeMissingRatings = true, isLive = false } = {}) {
  const shortName = team.name.replace(/^Synthetic\s+/, "");
  const starters = Array.from({ length: 11 }, (_, idx) => {
    const minutes = isLive ? 24 : 90;
    const isGk = idx === 0;
    const isCaptain = idx === 4;
    const ratingMissing = includeMissingRatings && idx === 10;
    return {
      player: { id: idBase + idx + 1, name: `${shortName} Player ${idx + 1}`, photo: null },
      statistics: [
        {
          games: {
            minutes,
            number: idx + 1,
            position: POS_FOR_INDEX[idx] ?? "M",
            rating: ratingMissing ? null : (isCaptain ? "7.8" : idx === 8 && goalsByFirst > 0 ? "8.2" : "6.9"),
            captain: isCaptain,
            substitute: false,
          },
          offsides: idx >= 8 ? 1 : 0,
          shots: { total: isGk ? 0 : idx >= 8 ? 3 : 1, on: isGk ? 0 : idx >= 8 ? 2 : 0 },
          goals: {
            total: idx === 8 ? goalsByFirst : 0,
            conceded: isGk ? 1 : 0,
            assists: idx === 7 ? assistsBySecond : 0,
            saves: isGk ? 4 : null,
          },
          passes: { total: isGk ? 24 : 42 + idx, key: idx === 7 ? 3 : 1, accuracy: isGk ? "79%" : "86%" },
          tackles: { total: isGk ? 0 : 2, blocks: idx <= 4 ? 1 : 0, interceptions: idx <= 6 ? 2 : 0 },
          duels: { total: 8, won: 5 },
          dribbles: { attempts: idx >= 6 ? 3 : 1, success: idx >= 6 ? 2 : 1, past: 1 },
          fouls: { drawn: 1, committed: idx === 5 ? 2 : 1 },
          cards: { yellow: idx === 5 ? 1 : 0, red: 0 },
          penalty: { won: 0, committed: 0, scored: 0, missed: 0, saved: 0 },
        },
      ],
    };
  });
  const sub = {
    player: { id: idBase + 21, name: `${shortName} Sub 2`, photo: null },
    statistics: [
      {
        games: { minutes: isLive ? 4 : 18, number: 14, position: "M", rating: null, captain: false, substitute: true },
        offsides: 0,
        shots: { total: 1, on: 0 },
        goals: { total: 0, conceded: 0, assists: 0, saves: null },
        passes: { total: 12, key: 0, accuracy: "83%" },
        tackles: { total: 1, blocks: 0, interceptions: 0 },
        duels: { total: 3, won: 2 },
        dribbles: { attempts: 1, success: 1, past: 0 },
        fouls: { drawn: 0, committed: 0 },
        cards: { yellow: 0, red: 0 },
        penalty: { won: 0, committed: 0, scored: 0, missed: 0, saved: 0 },
      },
    ],
  };
  return {
    team: { id: team.id, name: team.name, logo: team.logo ?? "" },
    players: [...starters, sub],
  };
}

function buildFullStatistics(home, away, { homePos = "56%", awayPos = "44%", homeXg = "1.84", awayXg = "1.12", partial = false } = {}) {
  if (partial) {
    return [
      {
        team: { id: home.id, name: home.name, logo: home.logo ?? "" },
        statistics: [
          { type: "Ball Possession", value: homePos },
          { type: "Total Shots", value: 4 },
          { type: "Shots on Goal", value: 1 },
          { type: "Corner Kicks", value: 2 },
          { type: "Yellow Cards", value: 0 },
          { type: "Offsides", value: null },
          { type: "expected_goals", value: null },
        ],
      },
      {
        team: { id: away.id, name: away.name, logo: away.logo ?? "" },
        statistics: [
          { type: "Ball Possession", value: awayPos },
          { type: "Total Shots", value: 3 },
          { type: "Shots on Goal", value: 0 },
          { type: "Corner Kicks", value: 1 },
          { type: "Yellow Cards", value: 0 },
          { type: "Offsides", value: null },
          { type: "expected_goals", value: null },
        ],
      },
    ];
  }
  return [
    {
      team: { id: home.id, name: home.name, logo: home.logo ?? "" },
      statistics: [
        { type: "Ball Possession", value: homePos },
        { type: "expected_goals", value: homeXg },
        { type: "Total Shots", value: 14 },
        { type: "Shots on Goal", value: 6 },
        { type: "Shots off Goal", value: 5 },
        { type: "Blocked Shots", value: 3 },
        { type: "Shots insidebox", value: 9 },
        { type: "Shots outsidebox", value: 5 },
        { type: "Corner Kicks", value: 7 },
        { type: "Fouls", value: 11 },
        { type: "Offsides", value: 2 },
        { type: "Yellow Cards", value: 2 },
        { type: "Red Cards", value: 0 },
        { type: "Goalkeeper Saves", value: 4 },
        { type: "Total passes", value: 512 },
        { type: "Passes accurate", value: 441 },
        { type: "Passes %", value: "86%" },
      ],
    },
    {
      team: { id: away.id, name: away.name, logo: away.logo ?? "" },
      statistics: [
        { type: "Ball Possession", value: awayPos },
        { type: "expected_goals", value: awayXg },
        { type: "Total Shots", value: 10 },
        { type: "Shots on Goal", value: 4 },
        { type: "Shots off Goal", value: 4 },
        { type: "Blocked Shots", value: 2 },
        { type: "Shots insidebox", value: 6 },
        { type: "Shots outsidebox", value: 4 },
        { type: "Corner Kicks", value: 4 },
        { type: "Fouls", value: 13 },
        { type: "Offsides", value: 1 },
        { type: "Yellow Cards", value: 3 },
        { type: "Red Cards", value: 0 },
        { type: "Goalkeeper Saves", value: 5 },
        { type: "Total passes", value: 404 },
        { type: "Passes accurate", value: 331 },
        { type: "Passes %", value: "82%" },
      ],
    },
  ];
}

function makeEvent(elapsed, extra, team, playerId, playerName, assistId, assistName, type, detail, comments = null) {
  return {
    time: { elapsed, extra },
    team: { id: team.id, name: team.name, logo: team.logo ?? "" },
    player: { id: playerId, name: playerName },
    assist: { id: assistId, name: assistName },
    type,
    detail,
    comments,
  };
}

function buildSyntheticCorrectionFixture(revision = 1) {
  const base = makeFixture({
    id: SYNTHETIC_CORRECTION_FIXTURE_ID,
    date: "2026-12-08",
    timeUtc: "14:15:00",
    leagueId: 9001,
    round: "Synthetic VAR Correction Check",
    statusShort: "2H",
    statusLong: "Second Half",
    elapsed: revision >= 2 ? 70 : 68,
    home: { id: 9205, name: "Synthetic Metro Stars", logo: "https://example.invalid/teams/9205.png" },
    away: { id: 9206, name: "Synthetic Atlas SC", logo: "https://example.invalid/teams/9206.png" },
    goalsHome: revision >= 2 ? 0 : 1,
    goalsAway: 0,
    htHome: 0,
    htAway: 0,
    venueName: "Synthetic Continental Bowl",
    venueCity: "Brussels",
  });
  const events = revision >= 2
    ? [
        makeEvent(67, null, base.teams.home, 920509, "Metro Stars Player 9", null, null, "Var", "Goal cancelled", "Offside confirmed by VAR"),
      ]
    : [
        makeEvent(67, null, base.teams.home, 920509, "Metro Stars Player 9", 920508, "Metro Stars Player 8", "Goal", "Normal Goal"),
      ];
  return {
    ...base,
    events,
    lineups: [
      buildTeamLineup(base.teams.home, "4-3-3", "Synthetic Coach Home", 920500),
      buildTeamLineup(base.teams.away, "4-4-2", "Synthetic Coach Away", 920600),
    ],
    statistics: buildFullStatistics(base.teams.home, base.teams.away),
    players: [
      buildTeamPlayerStats(base.teams.home, 920500, { goalsByFirst: revision >= 2 ? 0 : 1, isLive: true }),
      buildTeamPlayerStats(base.teams.away, 920600, { isLive: true }),
    ],
  };
}

function enrichFixtureDetail(fixture) {
  const id = fixture.fixture.id;
  const home = fixture.teams.home;
  const away = fixture.teams.away;

  // 910001: Live 1H (goals, cards, subs, confirmed 4-3-3 & 4-2-3-1, full stats, player stats w/ missing rating)
  if (id === 910001) {
    return {
      ...fixture,
      events: [
        makeEvent(12, null, home, 920109, "Johannesburg FC Player 9", 920108, "Johannesburg FC Player 8", "Goal", "Normal Goal"),
        makeEvent(18, null, away, 920206, "Cape Town United Player 6", null, null, "Card", "Yellow Card", "Late tackle"),
        makeEvent(21, null, home, 920121, "Johannesburg FC Sub 2", 920107, "Johannesburg FC Player 7", "subst", "Substitution 1"),
      ],
      lineups: [
        buildTeamLineup(home, "4-3-3", "Synthetic Coach Mokoena", 920100),
        buildTeamLineup(away, "4-2-3-1", "Synthetic Coach Botha", 920200),
      ],
      statistics: buildFullStatistics(home, away, { homePos: "58%", awayPos: "42%", homeXg: "1.14", awayXg: "0.48" }),
      players: [
        buildTeamPlayerStats(home, 920100, { goalsByFirst: 1, assistsBySecond: 1, includeMissingRatings: true, isLive: true }),
        buildTeamPlayerStats(away, 920200, { includeMissingRatings: true, isLive: true }),
      ],
    };
  }

  // 910002: HT 0-0 with empty events, partial statistics (null xG/offsides, zero yellow cards), confirmed 3-5-2 & 4-4-2, players not covered
  if (id === 910002) {
    return {
      ...fixture,
      events: [],
      lineups: [
        buildTeamLineup(home, "3-5-2", "Synthetic Coach Zulu", 920300),
        buildTeamLineup(away, "4-4-2", "Synthetic Coach Ndlovu", 920400),
      ],
      statistics: buildFullStatistics(home, away, { homePos: "51%", awayPos: "49%", partial: true }),
      players: [],
    };
  }

  // 910003: Live 2H 90+4' with rich event suite (Goal, Own Goal, Penalty, Missed Penalty, Yellow, Second Yellow, Red, Sub, VAR Disallowed Goal, VAR Confirmed)
  if (id === 910003) {
    return {
      ...fixture,
      events: [
        makeEvent(14, null, home, 920509, "Metro Stars Player 9", 920508, "Metro Stars Player 8", "Goal", "Normal Goal"),
        makeEvent(29, null, away, 920503, "Metro Stars Player 3", null, null, "Goal", "Own Goal"),
        makeEvent(41, null, away, 920606, "Atlas SC Player 6", null, null, "Card", "Yellow Card"),
        makeEvent(52, null, home, 920510, "Metro Stars Player 10", null, null, "Goal", "Missed Penalty"),
        makeEvent(59, null, away, 920609, "Atlas SC Player 9", null, null, "Var", "Goal cancelled", "Handball in buildup"),
        makeEvent(64, null, away, 920609, "Atlas SC Player 9", null, null, "Goal", "Penalty"),
        makeEvent(71, null, away, 920606, "Atlas SC Player 6", null, null, "Card", "Second Yellow card"),
        makeEvent(71, null, away, 920606, "Atlas SC Player 6", null, null, "Card", "Red Card"),
        makeEvent(78, null, home, 920521, "Metro Stars Sub 2", 920510, "Metro Stars Player 10", "subst", "Substitution 1"),
        makeEvent(86, null, home, 920509, "Metro Stars Player 9", null, null, "Var", "Goal confirmed"),
        makeEvent(90, 2, home, 920509, "Metro Stars Player 9", 920521, "Metro Stars Sub 2", "Goal", "Normal Goal"),
      ],
      lineups: [
        buildTeamLineup(home, "4-3-3", "Synthetic Coach Peeters", 920500),
        buildTeamLineup(away, "3-4-2-1", "Synthetic Coach El-Mansouri", 920600),
      ],
      statistics: buildFullStatistics(home, away, { homePos: "61%", awayPos: "39%", homeXg: "2.41", awayXg: "1.65" }),
      players: [
        buildTeamPlayerStats(home, 920500, { goalsByFirst: 2, assistsBySecond: 1, includeMissingRatings: true }),
        buildTeamPlayerStats(away, 920600, { goalsByFirst: 1, includeMissingRatings: true }),
      ],
    };
  }

  // 910004: Extra-time fixture (1H, 2H, and ET goals)
  if (id === 910004) {
    return {
      ...fixture,
      events: [
        makeEvent(33, null, away, 920809, "Thames Wanderers Player 9", 920807, "Thames Wanderers Player 7", "Goal", "Normal Goal"),
        makeEvent(74, null, home, 920709, "Northbridge FC Player 9", 920708, "Northbridge FC Player 8", "Goal", "Normal Goal"),
        makeEvent(104, null, home, 920710, "Northbridge FC Player 10", 920709, "Northbridge FC Player 9", "Goal", "Normal Goal"),
      ],
      lineups: [
        buildTeamLineup(home, "4-4-2", "Synthetic Coach Clarke", 920700),
        buildTeamLineup(away, "4-3-3", "Synthetic Coach Ward", 920800),
      ],
      statistics: buildFullStatistics(home, away, { homePos: "53%", awayPos: "47%", homeXg: "2.05", awayXg: "1.40" }),
      players: [],
    };
  }

  // 910006 & 910011: Penalty shootout fixtures
  if (id === 910006 || id === 910011) {
    const isFinishedPen = id === 910011;
    return {
      ...fixture,
      events: [
        makeEvent(27, null, away, id * 10 + 1, `${away.name.replace(/^Synthetic\s+/, "")} Player 9`, null, null, "Goal", "Normal Goal"),
        makeEvent(68, null, home, id * 10 + 2, `${home.name.replace(/^Synthetic\s+/, "")} Player 9`, null, null, "Goal", "Normal Goal"),
        makeEvent(120, 1, home, id * 10 + 2, `${home.name.replace(/^Synthetic\s+/, "")} Player 9`, null, null, "Goal", "Penalty", "Penalty Shootout"),
        makeEvent(120, 2, away, id * 10 + 1, `${away.name.replace(/^Synthetic\s+/, "")} Player 9`, null, null, "Goal", "Penalty", "Penalty Shootout"),
        makeEvent(120, 3, away, id * 10 + 3, `${away.name.replace(/^Synthetic\s+/, "")} Player 7`, null, null, "Goal", "Missed Penalty", "Penalty Shootout"),
        ...(isFinishedPen
          ? [makeEvent(120, 4, home, id * 10 + 4, `${home.name.replace(/^Synthetic\s+/, "")} Player 10`, null, null, "Goal", "Penalty", "Penalty Shootout")]
          : []),
      ],
      lineups: [
        buildTeamLineup(home, "4-3-3", "Synthetic Coach Home", id * 100),
        buildTeamLineup(away, "4-2-3-1", "Synthetic Coach Away", id * 100 + 50),
      ],
      statistics: isFinishedPen ? [] : buildFullStatistics(home, away),
      players: [],
    };
  }

  // 910008: Completed FT 3-1 with full stats, full lineups, full player stats
  if (id === 910008) {
    return {
      ...fixture,
      events: [
        makeEvent(19, null, home, 921509, "Crown FC Player 9", 921508, "Crown FC Player 8", "Goal", "Normal Goal"),
        makeEvent(38, null, away, 921609, "Midlands Town Player 9", null, null, "Goal", "Normal Goal"),
        makeEvent(62, null, home, 921510, "Crown FC Player 10", 921509, "Crown FC Player 9", "Goal", "Normal Goal"),
        makeEvent(84, null, home, 921509, "Crown FC Player 9", null, null, "Goal", "Penalty"),
      ],
      lineups: [
        buildTeamLineup(home, "4-3-3", "Synthetic Coach Sterling", 921500),
        buildTeamLineup(away, "4-4-2", "Synthetic Coach Cooper", 921600),
      ],
      statistics: buildFullStatistics(home, away, { homePos: "62%", awayPos: "38%", homeXg: "2.74", awayXg: "0.89" }),
      players: [
        buildTeamPlayerStats(home, 921500, { goalsByFirst: 2, assistsBySecond: 1, includeMissingRatings: true }),
        buildTeamPlayerStats(away, 921600, { goalsByFirst: 1, includeMissingRatings: true }),
      ],
    };
  }

  // 910009: Completed FT 0-0 with incomplete/malformed formation grid on away team (tests accessible list fallback)
  if (id === 910009) {
    return {
      ...fixture,
      events: [
        makeEvent(55, null, home, 921706, "Sol Real Player 6", null, null, "Card", "Yellow Card"),
      ],
      lineups: [
        buildTeamLineup(home, "4-3-3", "Synthetic Coach Ortega", 921700),
        buildTeamLineup(away, "4-4-2", "Synthetic Coach Navarro", 921800, { brokenGrid: true }),
      ],
      statistics: buildFullStatistics(home, away, { homePos: "50%", awayPos: "50%", homeXg: "0.42", awayXg: "0.39" }),
      players: [
        buildTeamPlayerStats(home, 921700, { includeMissingRatings: true }),
        buildTeamPlayerStats(away, 921800, { includeMissingRatings: true }),
      ],
    };
  }

  // 910012: Upcoming NS match WITH confirmed pre-match lineups
  if (id === 910012) {
    return {
      ...fixture,
      events: [],
      lineups: [
        buildTeamLineup(home, "4-3-3", "Synthetic Coach Khumalo", 922300),
        buildTeamLineup(away, "4-4-2", "Synthetic Coach Sithole", 922400),
      ],
      statistics: [],
      players: [],
    };
  }

  // 910013 (NS without lineups), 910018 (ABD minimal coverage), and all others return clean empty sub-arrays
  return {
    ...fixture,
    events: [],
    lineups: [],
    statistics: [],
    players: [],
  };
}

function resolveSyntheticFixtureDetailById(fixtureId, { ciMode = "loopback", env = process.env } = {}) {
  const { httpStatus, errors, fixture } = resolveSyntheticFixtureById(fixtureId, {
    ciMode,
    env,
    includeMissingStats: true,
    enrichCiFixture: true,
  });
  return { httpStatus, errors, fixture };
}

function buildSyntheticMissingStatsFixture({ includeStats = false } = {}) {
  const home = { id: 9291, name: "Synthetic Missing-Stats FC", logo: "" };
  const away = { id: 9292, name: "Synthetic Fallback United", logo: "" };
  const base = makeFixture({
    id: SYNTHETIC_MISSING_STATS_FIXTURE_ID,
    date: "2026-12-08",
    timeUtc: "15:15:00",
    leagueId: 9003,
    season: 2026,
    round: "Synthetic Round 14",
    statusShort: "1H",
    statusLong: "First Half",
    elapsed: 33,
    home,
    away,
    goalsHome: 1,
    goalsAway: 0,
    htHome: 1,
    htAway: 0,
    venueName: "Synthetic Fallback Park",
    venueCity: "Johannesburg",
  });
  const detail = {
    ...base,
    events: [
      {
        time: { elapsed: 19, extra: null },
        team: home,
        player: { id: 929109, name: "Missing-Stats Striker" },
        assist: { id: 929107, name: "Missing-Stats Winger" },
        type: "Goal",
        detail: "Normal Goal",
        comments: null,
      },
    ],
    lineups: [
      buildTeamLineup(home, "4-3-3", "Synthetic Coach A", 929100),
      buildTeamLineup(away, "4-4-2", "Synthetic Coach B", 929200),
    ],
    players: [],
  };
  if (includeStats) {
    return {
      ...detail,
      statistics: buildFullStatistics(home, away, { homePos: "54%", awayPos: "46%", homeXg: "1.12", awayXg: "0.48" }),
    };
  }
  // Intentionally omit `statistics` key so bundledPresence.statistics === "absent"
  return detail;
}

function buildSyntheticUnknownSeasonFixture() {
  const home = { id: 9293, name: "Synthetic Archive FC", logo: "" };
  const away = { id: 9294, name: "Synthetic Legacy Town", logo: "" };
  const base = makeFixture({
    id: SYNTHETIC_UNKNOWN_SEASON_FIXTURE_ID,
    date: "2022-11-12",
    timeUtc: "14:00:00",
    leagueId: 9003,
    season: 2022,
    round: "Synthetic Round 9",
    statusShort: "FT",
    statusLong: "Match Finished",
    elapsed: 90,
    home: { ...home, winner: true },
    away: { ...away, winner: false },
    goalsHome: 2,
    goalsAway: 1,
    htHome: 1,
    htAway: 1,
    ftHome: 2,
    ftAway: 1,
    venueName: "Synthetic Archive Ground",
    venueCity: "Johannesburg",
  });
  return {
    ...base,
    events: [],
    lineups: [],
    statistics: [],
    players: [],
  };
}

export function querySyntheticFixtureEvents(searchParams, options = {}) {
  const { errors, fixture, httpStatus } = resolveSyntheticFixtureDetailById(searchParams.get("fixture"), options);
  return { httpStatus, errors, response: fixture?.events ?? [] };
}

export function querySyntheticFixtureStatistics(searchParams, options = {}) {
  const { errors, fixture, httpStatus } = resolveSyntheticFixtureDetailById(searchParams.get("fixture"), options);
  return { httpStatus, errors, response: fixture?.statistics ?? [] };
}

export function querySyntheticFixtureLineups(searchParams, options = {}) {
  const { errors, fixture, httpStatus } = resolveSyntheticFixtureDetailById(searchParams.get("fixture"), options);
  return { httpStatus, errors, response: fixture?.lineups ?? [] };
}

export function querySyntheticFixturePlayers(searchParams, options = {}) {
  const { errors, fixture, httpStatus } = resolveSyntheticFixtureDetailById(searchParams.get("fixture"), options);
  return { httpStatus, errors, response: fixture?.players ?? [] };
}

export function querySyntheticHeadToHead(searchParams) {
  const h2h = (searchParams.get("h2h") ?? "").trim();
  const match = h2h.match(/^(\d+)-(\d+)$/);
  if (!match) {
    return { errors: { h2h: "h2h must be formatted as team1-team2" }, response: [] };
  }
  const teamA = Number(match[1]);
  const teamB = Number(match[2]);
  const lastParam = searchParams.get("last");
  const limit = lastParam && /^\d+$/.test(lastParam) ? Math.max(1, Math.min(20, Number(lastParam))) : 10;

  // Deterministic historical meetings for key pairs (including reversed home/away AND 1 unplayed meeting!)
  const pairKey = `${Math.min(teamA, teamB)}-${Math.max(teamA, teamB)}`;
  const catalog = {
    "9201-9202": [
      // Unplayed upcoming meeting — must be excluded from historical W/D/L tally!
      makeFixture({
        id: 980105,
        date: "2027-02-14",
        timeUtc: "17:00:00",
        leagueId: 9003,
        season: 2026,
        round: "Synthetic Round 28",
        statusShort: "NS",
        statusLong: "Not Started",
        home: { id: 9202, name: "Synthetic Cape Town United", logo: "" },
        away: { id: 9201, name: "Synthetic Johannesburg FC", logo: "https://example.invalid/teams/9201.png" },
      }),
      // Reversed orientation: 9202 at home, 9201 won 1-2 away
      makeFixture({
        id: 980104,
        date: "2026-04-19",
        timeUtc: "15:00:00",
        leagueId: 9003,
        season: 2025,
        round: "Synthetic Round 24",
        statusShort: "FT",
        statusLong: "Match Finished",
        elapsed: 90,
        home: { id: 9202, name: "Synthetic Cape Town United", logo: "", winner: false },
        away: { id: 9201, name: "Synthetic Johannesburg FC", logo: "https://example.invalid/teams/9201.png", winner: true },
        goalsHome: 1,
        goalsAway: 2,
        htHome: 1,
        htAway: 1,
        ftHome: 1,
        ftAway: 2,
      }),
      // Draw 1-1 at 9201 home
      makeFixture({
        id: 980103,
        date: "2025-11-08",
        timeUtc: "16:00:00",
        leagueId: 9003,
        season: 2025,
        round: "Synthetic Round 10",
        statusShort: "FT",
        statusLong: "Match Finished",
        elapsed: 90,
        home: { id: 9201, name: "Synthetic Johannesburg FC", logo: "https://example.invalid/teams/9201.png", winner: null },
        away: { id: 9202, name: "Synthetic Cape Town United", logo: "", winner: null },
        goalsHome: 1,
        goalsAway: 1,
        htHome: 0,
        htAway: 1,
        ftHome: 1,
        ftAway: 1,
      }),
      // Away team 9202 won 2-0 at home
      makeFixture({
        id: 980102,
        date: "2025-03-15",
        timeUtc: "14:00:00",
        leagueId: 9004,
        season: 2024,
        round: "Synthetic Quarter-finals",
        statusShort: "FT",
        statusLong: "Match Finished",
        elapsed: 90,
        home: { id: 9202, name: "Synthetic Cape Town United", logo: "", winner: true },
        away: { id: 9201, name: "Synthetic Johannesburg FC", logo: "https://example.invalid/teams/9201.png", winner: false },
        goalsHome: 2,
        goalsAway: 0,
        htHome: 1,
        htAway: 0,
        ftHome: 2,
        ftAway: 0,
      }),
      // Home team 9201 won 3-1 at home
      makeFixture({
        id: 980101,
        date: "2024-10-20",
        timeUtc: "15:30:00",
        leagueId: 9003,
        season: 2024,
        round: "Synthetic Round 8",
        statusShort: "FT",
        statusLong: "Match Finished",
        elapsed: 90,
        home: { id: 9201, name: "Synthetic Johannesburg FC", logo: "https://example.invalid/teams/9201.png", winner: true },
        away: { id: 9202, name: "Synthetic Cape Town United", logo: "", winner: false },
        goalsHome: 3,
        goalsAway: 1,
        htHome: 2,
        htAway: 0,
        ftHome: 3,
        ftAway: 1,
      }),
    ],
    "9205-9206": [
      makeFixture({
        id: 980202,
        date: "2025-10-14",
        timeUtc: "19:00:00",
        leagueId: 9001,
        season: 2025,
        round: "Synthetic Group Stage - 2",
        statusShort: "FT",
        statusLong: "Match Finished",
        elapsed: 90,
        home: { id: 9206, name: "Synthetic Atlas SC", logo: "https://example.invalid/teams/9206.png", winner: false },
        away: { id: 9205, name: "Synthetic Metro Stars", logo: "https://example.invalid/teams/9205.png", winner: true },
        goalsHome: 0,
        goalsAway: 1,
        htHome: 0,
        htAway: 0,
        ftHome: 0,
        ftAway: 1,
      }),
      makeFixture({
        id: 980201,
        date: "2024-11-26",
        timeUtc: "19:00:00",
        leagueId: 9001,
        season: 2024,
        round: "Synthetic Group Stage - 5",
        statusShort: "PEN",
        statusLong: "Match Finished",
        elapsed: 120,
        home: { id: 9205, name: "Synthetic Metro Stars", logo: "https://example.invalid/teams/9205.png", winner: false },
        away: { id: 9206, name: "Synthetic Atlas SC", logo: "https://example.invalid/teams/9206.png", winner: true },
        goalsHome: 1,
        goalsAway: 1,
        htHome: 1,
        htAway: 0,
        ftHome: 1,
        ftAway: 1,
        etHome: 0,
        etAway: 0,
        penHome: 3,
        penAway: 4,
      }),
    ],
    "9215-9216": [
      makeFixture({
        id: 980302,
        date: "2026-02-01",
        timeUtc: "15:00:00",
        leagueId: 9006,
        season: 2025,
        round: "Synthetic Matchday 23",
        statusShort: "FT",
        statusLong: "Match Finished",
        elapsed: 90,
        home: { id: 9216, name: "Synthetic Midlands Town", logo: "", winner: null },
        away: { id: 9215, name: "Synthetic Crown FC", logo: "", winner: null },
        goalsHome: 2,
        goalsAway: 2,
        htHome: 1,
        htAway: 1,
        ftHome: 2,
        ftAway: 2,
      }),
      makeFixture({
        id: 980301,
        date: "2025-08-30",
        timeUtc: "14:00:00",
        leagueId: 9006,
        season: 2025,
        round: "Synthetic Matchday 3",
        statusShort: "FT",
        statusLong: "Match Finished",
        elapsed: 90,
        home: { id: 9215, name: "Synthetic Crown FC", logo: "", winner: true },
        away: { id: 9216, name: "Synthetic Midlands Town", logo: "", winner: false },
        goalsHome: 2,
        goalsAway: 0,
        htHome: 1,
        htAway: 0,
        ftHome: 2,
        ftAway: 0,
      }),
    ],
  };

  return { errors: [], response: (catalog[pairKey] ?? []).slice(0, limit) };
}

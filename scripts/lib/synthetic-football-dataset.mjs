export const SYNTHETIC_CI_LOAD_DATE = "2026-11-25";
export const SYNTHETIC_EMPTY_DATE = "2026-12-01";
export const SYNTHETIC_ERROR_DATE = "2026-12-02";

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
  if (date === "2026-12-08") return 0;
  const anchorMs = Date.parse("2026-12-08T00:00:00Z");
  const targetMs = Date.parse(`${date}T00:00:00Z`);
  if (!Number.isFinite(targetMs)) return 100000;
  const dayDelta = Math.round((targetMs - anchorMs) / 86_400_000);
  const bucket = ((dayDelta % 400) + 400) % 400;
  return (bucket + 1) * 100;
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

  const referenceDate = dateParam ?? env.FOOTBALL_FIXED_DATE_UTC ?? "2026-12-08";

  if (idParam) {
    const targetId = Number(idParam);
    if (targetId === 990001) {
      return { errors: [], response: [buildCiSingleFixture(SYNTHETIC_CI_LOAD_DATE, { mode: ciMode })] };
    }
    const found = buildSyntheticDailyFixtures(referenceDate).find((item) => item.fixture.id === targetId);
    return { errors: [], response: found ? [found] : [] };
  }

  if (idsParam) {
    const requestedIds = new Set(idsParam.split("-").map(Number).filter(Number.isInteger));
    const pool = [
      buildCiSingleFixture(SYNTHETIC_CI_LOAD_DATE, { mode: ciMode }),
      ...buildSyntheticDailyFixtures(referenceDate),
    ];
    return { errors: [], response: pool.filter((item) => requestedIds.has(item.fixture.id)) };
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

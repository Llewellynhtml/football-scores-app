import { isISODate, shiftDate } from "@/lib/dates";
import { FOOTBALL_SOURCE_TIMEZONE, footballQueryDate, selectFootballSeason } from "@/lib/football-config";
import type { RequestFreshness } from "@/lib/football-request";
import {
  describeFixtureStatus,
  isFinishedFixtureStatus,
  isLiveFixtureStatus,
  isUpcomingFixtureStatus,
  type MatchStatusInfo,
} from "@/lib/football-status";
import { dateInTimeZone, isValidIanaTimeZone, parseKickoffInstant } from "@/lib/football-timezone";
import { safeMediaUrl, validName, validPositiveId } from "@/lib/data-validation";
import { slugify } from "@/lib/slug";

/* -------------------------------------------------------------------------- */
/* 1. Provider Response Shapes (API-Football v3 wire contracts)               */
/* -------------------------------------------------------------------------- */

export type ApiFootballCountryResponse = {
  name?: unknown;
  code?: unknown;
  flag?: unknown;
};

export type ApiFootballCoverageResponse = {
  fixtures?: {
    events?: unknown;
    lineups?: unknown;
    statistics_fixtures?: unknown;
    statistics_players?: unknown;
  };
  standings?: unknown;
  players?: unknown;
  top_scorers?: unknown;
  top_assists?: unknown;
  top_cards?: unknown;
  injuries?: unknown;
  predictions?: unknown;
  odds?: unknown;
};

export type ApiFootballSeasonResponse = {
  year?: unknown;
  start?: unknown;
  end?: unknown;
  current?: unknown;
  coverage?: ApiFootballCoverageResponse | null;
};

export type ApiFootballLeagueResponse = {
  league?: {
    id?: unknown;
    name?: unknown;
    type?: unknown;
    logo?: unknown;
  };
  country?: ApiFootballCountryResponse;
  seasons?: ApiFootballSeasonResponse[];
};

export type ApiFootballRoundResponse =
  | string
  | {
      round?: unknown;
      dates?: unknown;
    };

/* -------------------------------------------------------------------------- */
/* 2. Internal Domain Models                                                  */
/* -------------------------------------------------------------------------- */

export type Country = {
  name: string;
  code: string | null;
  flag: string | null;
  slug: string;
  isInternational: boolean;
};

export type CompetitionCoverage = {
  fixtures: {
    events: boolean;
    lineups: boolean;
    statistics_fixtures: boolean;
    statistics_players: boolean;
  };
  standings: boolean;
  players: boolean;
  top_scorers: boolean;
  top_assists: boolean;
  top_cards: boolean;
  injuries: boolean;
  predictions: boolean;
  odds: boolean;
};

export type CompetitionSeason = {
  year: number;
  start: string | null;
  end: string | null;
  current: boolean;
  coverage: CompetitionCoverage;
};

export type CompetitionCategory = "domestic_league" | "domestic_cup" | "international" | "other";

export type Competition = {
  id: number;
  name: string;
  type: string;
  category: CompetitionCategory;
  logo: string | null;
  country: Country;
  seasons: CompetitionSeason[];
  activeSeason: CompetitionSeason;
  availableSeasonYears: number[];
  routeKey: string;
};

export type CompetitionRound = {
  name: string;
  dates: string[];
};

export type TeamSummary = {
  id: number;
  name: string;
  logo: string | null;
  winner: boolean | null;
};

export type ScorePair = {
  home: number | null;
  away: number | null;
  available: boolean;
};

export type MatchScore = {
  total: ScorePair;
  halftime: ScorePair;
  fulltime: ScorePair;
  extratime: ScorePair;
  penalty: ScorePair;
};

export type FixtureLike = {
  id: number;
  date: string;
  status: string;
  statusLong: string;
  elapsed: number | null;
  extra: number | null;
  timestamp: number | null;
  league: {
    id: number;
    name: string;
    country: string;
    logo: string;
    flag: string | null;
    season: number;
    round: string | null;
  };
  home: { id: number; name: string; logo: string; winner: boolean | null; goals: number | null };
  away: { id: number; name: string; logo: string; winner: boolean | null; goals: number | null };
  scoreBreakdown: {
    halftime: { home: number | null; away: number | null };
    fulltime: { home: number | null; away: number | null };
    extratime: { home: number | null; away: number | null };
    penalty: { home: number | null; away: number | null };
  };
  freshness?: RequestFreshness;
};

/* -------------------------------------------------------------------------- */
/* 3. UI Presentation & Future-Ingestion Boundary Models                      */
/* -------------------------------------------------------------------------- */

export type CompetitionFixtureGroup<TFixture extends FixtureLike = FixtureLike> = {
  id: number;
  routeKey: string;
  name: string;
  country: string;
  countrySlug: string;
  countryCode: string | null;
  flag: string | null;
  logo: string | null;
  season: number;
  type: string | null;
  category: CompetitionCategory;
  fixtures: TFixture[];
  liveCount: number;
  upcomingCount: number;
  finishedCount: number;
};

export type CountryNavigationGroup = {
  country: Country;
  competitions: Array<{
    id: number;
    name: string;
    routeKey: string;
    type: string | null;
    logo: string | null;
    matchCount: number;
    liveCount: number;
  }>;
  totalMatches: number;
  liveMatches: number;
};

export type DailyStatusFilterValue = "all" | "live" | "upcoming" | "finished";

export type DailyFixtureCounts = {
  all: number;
  live: number;
  upcoming: number;
  finished: number;
  disrupted: number;
  unknown: number;
};

export type DatasetIngestionPolicy = {
  dataset: "countries" | "leagues" | "seasons" | "timezones" | "rounds" | "daily_fixtures" | "live_fixtures";
  endpoint: string;
  ttlSeconds: number;
  staleSeconds: number;
  essential: boolean;
  projectionTarget: "cloud_sql_cache" | "firebase_rtdb_future";
};

export type CatalogSnapshotEnvelope<T> = {
  dataset: DatasetIngestionPolicy["dataset"];
  generatedAt: string;
  freshness?: RequestFreshness;
  items: T[];
};

export const P1_DATASET_INGESTION_POLICIES: readonly DatasetIngestionPolicy[] = [
  { dataset: "countries", endpoint: "/countries", ttlSeconds: 604800, staleSeconds: 2592000, essential: false, projectionTarget: "cloud_sql_cache" },
  { dataset: "seasons", endpoint: "/leagues/seasons", ttlSeconds: 604800, staleSeconds: 2592000, essential: false, projectionTarget: "cloud_sql_cache" },
  { dataset: "timezones", endpoint: "/timezone", ttlSeconds: 604800, staleSeconds: 2592000, essential: false, projectionTarget: "cloud_sql_cache" },
  { dataset: "leagues", endpoint: "/leagues", ttlSeconds: 86400, staleSeconds: 604800, essential: false, projectionTarget: "cloud_sql_cache" },
  { dataset: "rounds", endpoint: "/fixtures/rounds", ttlSeconds: 21600, staleSeconds: 86400, essential: false, projectionTarget: "cloud_sql_cache" },
  { dataset: "daily_fixtures", endpoint: "/fixtures", ttlSeconds: 60, staleSeconds: 120, essential: true, projectionTarget: "cloud_sql_cache" },
  { dataset: "live_fixtures", endpoint: "/fixtures", ttlSeconds: 20, staleSeconds: 60, essential: true, projectionTarget: "firebase_rtdb_future" },
] as const;

/* -------------------------------------------------------------------------- */
/* 4. Normalization Functions                                                 */
/* -------------------------------------------------------------------------- */

const INTERNATIONAL_COUNTRY_NAMES = new Set(["world", "international", "intl"]);

export function isInternationalCountryName(name: string): boolean {
  return INTERNATIONAL_COUNTRY_NAMES.has(name.trim().toLowerCase());
}

export function normalizeCountryCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toUpperCase();
  if (!trimmed || trimmed.length > 10) return null;
  return /^[A-Z0-9-]+$/.test(trimmed) ? trimmed : null;
}

export function normalizeCountry(raw: ApiFootballCountryResponse | null | undefined): Country | null {
  if (!raw || !validName(raw.name)) return null;
  const name = (raw.name as string).trim();
  const isInternational = isInternationalCountryName(name);
  const code = isInternational ? null : normalizeCountryCode(raw.code);
  const flag = safeMediaUrl(raw.flag);
  const slug = slugify(name) || "country";
  return { name, code, flag, slug, isInternational };
}

export function normalizeCountries(raw: ApiFootballCountryResponse[]): Country[] {
  const byName = new Map<string, Country>();
  for (const item of raw) {
    const normalized = normalizeCountry(item);
    if (!normalized) continue;
    const key = normalized.name.toLowerCase();
    const existing = byName.get(key);
    if (!existing || (!existing.flag && normalized.flag) || (!existing.code && normalized.code)) {
      byName.set(key, normalized);
    }
  }
  return [...byName.values()].sort((a, b) => {
    if (a.isInternational !== b.isInternational) return a.isInternational ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export function normalizeCoverage(raw: ApiFootballCoverageResponse | null | undefined): CompetitionCoverage {
  return {
    fixtures: {
      events: raw?.fixtures?.events === true,
      lineups: raw?.fixtures?.lineups === true,
      statistics_fixtures: raw?.fixtures?.statistics_fixtures === true,
      statistics_players: raw?.fixtures?.statistics_players === true,
    },
    standings: raw?.standings === true,
    players: raw?.players === true,
    top_scorers: raw?.top_scorers === true,
    top_assists: raw?.top_assists === true,
    top_cards: raw?.top_cards === true,
    injuries: raw?.injuries === true,
    predictions: raw?.predictions === true,
    odds: raw?.odds === true,
  };
}

export function normalizeCompetitionSeason(raw: ApiFootballSeasonResponse | null | undefined): CompetitionSeason | null {
  if (!raw || typeof raw.year !== "number" || !Number.isInteger(raw.year) || raw.year < 1850 || raw.year > 2200) {
    return null;
  }
  const start = typeof raw.start === "string" && isISODate(raw.start.trim()) ? raw.start.trim() : null;
  const end = typeof raw.end === "string" && isISODate(raw.end.trim()) ? raw.end.trim() : null;
  return {
    year: raw.year,
    start,
    end,
    current: raw.current === true,
    coverage: normalizeCoverage(raw.coverage),
  };
}

export function classifyCompetitionCategory(type: string, country: Country): CompetitionCategory {
  if (country.isInternational) return "international";
  const normalizedType = type.trim().toLowerCase();
  if (normalizedType === "cup") return "domestic_cup";
  if (normalizedType === "league") return "domestic_league";
  return "other";
}

export function normalizeCompetition(
  raw: ApiFootballLeagueResponse | null | undefined,
  seasonSelector: <T extends { year: number; current?: boolean }>(seasons: T[]) => T | undefined = selectFootballSeason,
): Competition | null {
  if (!raw?.league || !validPositiveId(raw.league.id) || !validName(raw.league.name)) return null;

  const country = normalizeCountry(raw.country) ?? {
    name: "World",
    code: null,
    flag: null,
    slug: "world",
    isInternational: true,
  };

  const seasonMap = new Map<number, CompetitionSeason>();
  for (const entry of raw.seasons ?? []) {
    const normalized = normalizeCompetitionSeason(entry);
    if (!normalized) continue;
    const existing = seasonMap.get(normalized.year);
    if (!existing || (!existing.current && normalized.current)) {
      seasonMap.set(normalized.year, normalized);
    }
  }

  const seasons = [...seasonMap.values()].sort((a, b) => b.year - a.year);
  if (!seasons.length) return null;

  const activeSeason = seasonSelector(seasons) ?? seasons[0];
  const name = (raw.league.name as string).trim();
  const type = typeof raw.league.type === "string" && raw.league.type.trim() ? raw.league.type.trim() : "League";
  const category = classifyCompetitionCategory(type, country);
  const logo = safeMediaUrl(raw.league.logo);

  return {
    id: raw.league.id,
    name,
    type,
    category,
    logo,
    country,
    seasons,
    activeSeason,
    availableSeasonYears: seasons.map((season) => season.year),
    routeKey: `${slugify(name)}-${raw.league.id}`,
  };
}

export function normalizeCompetitions(
  raw: ApiFootballLeagueResponse[],
  seasonSelector?: <T extends { year: number; current?: boolean }>(seasons: T[]) => T | undefined,
): Competition[] {
  const byId = new Map<number, Competition>();
  for (const entry of raw) {
    const competition = normalizeCompetition(entry, seasonSelector);
    if (!competition) continue;
    if (!byId.has(competition.id)) byId.set(competition.id, competition);
  }
  return [...byId.values()].sort((a, b) => {
    if (a.country.isInternational !== b.country.isInternational) return a.country.isInternational ? -1 : 1;
    const countryCompare = a.country.name.localeCompare(b.country.name);
    if (countryCompare !== 0) return countryCompare;
    const nameCompare = a.name.localeCompare(b.name);
    return nameCompare !== 0 ? nameCompare : a.id - b.id;
  });
}

export function normalizeAvailableSeasons(raw: unknown[]): number[] {
  const years = new Set<number>();
  for (const item of raw) {
    if (typeof item === "number" && Number.isInteger(item) && item >= 1850 && item <= 2200) {
      years.add(item);
    }
  }
  return [...years].sort((a, b) => b - a);
}

export function normalizeSupportedTimezones(raw: unknown[]): string[] {
  const zones = new Set<string>();
  for (const item of raw) {
    if (typeof item === "string" && isValidIanaTimeZone(item)) {
      zones.add(item.trim());
    }
  }
  return [...zones].sort((a, b) => a.localeCompare(b));
}

export function normalizeRounds(raw: ApiFootballRoundResponse[]): CompetitionRound[] {
  const seen = new Map<string, CompetitionRound>();
  for (const entry of raw) {
    if (typeof entry === "string") {
      const name = entry.trim();
      if (!name || seen.has(name)) continue;
      seen.set(name, { name, dates: [] });
      continue;
    }
    if (entry && typeof entry === "object" && typeof entry.round === "string") {
      const name = entry.round.trim();
      if (!name) continue;
      const dates = Array.isArray(entry.dates)
        ? [...new Set(entry.dates.filter((value): value is string => typeof value === "string" && isISODate(value.trim())).map((value) => value.trim()))].sort()
        : [];
      const existing = seen.get(name);
      if (!existing || (existing.dates.length === 0 && dates.length > 0)) {
        seen.set(name, { name, dates });
      }
    }
  }
  return [...seen.values()];
}

/* -------------------------------------------------------------------------- */
/* 5. Score, Fixture Deduplication, Sorting, Filtering & Grouping             */
/* -------------------------------------------------------------------------- */

function toNullableGoal(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function makeScorePair(home: number | null | undefined, away: number | null | undefined): ScorePair {
  const normalizedHome = toNullableGoal(home);
  const normalizedAway = toNullableGoal(away);
  return {
    home: normalizedHome,
    away: normalizedAway,
    available: normalizedHome !== null || normalizedAway !== null,
  };
}

export function normalizeMatchScore(fixture: Pick<FixtureLike, "home" | "away" | "scoreBreakdown">): MatchScore {
  return {
    total: makeScorePair(fixture.home.goals, fixture.away.goals),
    halftime: makeScorePair(fixture.scoreBreakdown.halftime.home, fixture.scoreBreakdown.halftime.away),
    fulltime: makeScorePair(fixture.scoreBreakdown.fulltime.home, fixture.scoreBreakdown.fulltime.away),
    extratime: makeScorePair(fixture.scoreBreakdown.extratime.home, fixture.scoreBreakdown.extratime.away),
    penalty: makeScorePair(fixture.scoreBreakdown.penalty.home, fixture.scoreBreakdown.penalty.away),
  };
}

export function formatScoreValue(value: number | null): string {
  return value === null ? "–" : String(value);
}

export function formatScorePair(pair: ScorePair): string {
  if (!pair.available) return "–";
  return `${formatScoreValue(pair.home)}–${formatScoreValue(pair.away)}`;
}

export function deduplicateFixtures<TFixture extends Pick<FixtureLike, "id">>(fixtures: TFixture[]): TFixture[] {
  const seen = new Set<number>();
  const unique: TFixture[] = [];
  for (const fixture of fixtures) {
    if (!validPositiveId(fixture?.id) || seen.has(fixture.id)) continue;
    seen.add(fixture.id);
    unique.push(fixture);
  }
  return unique;
}

export function sortFixturesChronologically<TFixture extends Pick<FixtureLike, "id" | "date" | "timestamp" | "league">>(
  fixtures: TFixture[],
): TFixture[] {
  return [...fixtures].sort((a, b) => {
    const aMs = parseKickoffInstant(a.date)?.getTime() ?? (typeof a.timestamp === "number" ? a.timestamp * 1000 : Number.POSITIVE_INFINITY);
    const bMs = parseKickoffInstant(b.date)?.getTime() ?? (typeof b.timestamp === "number" ? b.timestamp * 1000 : Number.POSITIVE_INFINITY);
    if (aMs !== bMs) return aMs - bMs;
    if (a.league.id !== b.league.id) return a.league.id - b.league.id;
    return a.id - b.id;
  });
}

export function normalizeDailyStatusFilter(value: string | undefined): DailyStatusFilterValue {
  const normalized = (value ?? "").trim().toLowerCase();
  if (normalized === "live") return "live";
  if (normalized === "upcoming" || normalized === "scheduled") return "upcoming";
  if (normalized === "finished" || normalized === "completed") return "finished";
  return "all";
}

export function countDailyFixtureStatuses(fixtures: FixtureLike[]): DailyFixtureCounts {
  const unique = deduplicateFixtures(fixtures);
  const counts: DailyFixtureCounts = {
    all: unique.length,
    live: 0,
    upcoming: 0,
    finished: 0,
    disrupted: 0,
    unknown: 0,
  };
  for (const fixture of unique) {
    const info: MatchStatusInfo = describeFixtureStatus(fixture.status, {
      elapsed: fixture.elapsed,
      extra: fixture.extra,
      statusLong: fixture.statusLong,
    });
    if (info.isLive) counts.live += 1;
    else if (info.isUpcoming) counts.upcoming += 1;
    else if (info.isFinished) counts.finished += 1;
    else if (info.category === "disrupted") counts.disrupted += 1;
    else counts.unknown += 1;
  }
  return counts;
}

export function filterDailyFixtures<TFixture extends FixtureLike>(
  fixtures: TFixture[],
  options: {
    status?: DailyStatusFilterValue | string;
    league?: string;
    country?: string;
    query?: string;
    localDate?: string;
    timeZone?: string;
  } = {},
): TFixture[] {
  let result = sortFixturesChronologically(deduplicateFixtures(fixtures));

  if (options.localDate && options.timeZone && isISODate(options.localDate) && isValidIanaTimeZone(options.timeZone)) {
    result = result.filter((fixture) => dateInTimeZone(fixture.date, options.timeZone!) === options.localDate);
  }

  if (options.country && options.country.trim()) {
    const targetCountry = slugify(options.country.trim());
    result = result.filter((fixture) => slugify(fixture.league.country) === targetCountry);
  }

  if (options.league && options.league.trim()) {
    const target = options.league.trim();
    const numericId = /^\d+$/.test(target) ? Number(target) : null;
    result = result.filter((fixture) => {
      if (numericId !== null && fixture.league.id === numericId) return true;
      const routeKey = `${slugify(fixture.league.name)}-${fixture.league.id}`;
      return routeKey === target || slugify(fixture.league.name) === target;
    });
  }

  const statusFilter = normalizeDailyStatusFilter(options.status);
  if (statusFilter === "live") {
    result = result.filter((fixture) => isLiveFixtureStatus(fixture.status));
  } else if (statusFilter === "upcoming") {
    result = result.filter((fixture) => isUpcomingFixtureStatus(fixture.status));
  } else if (statusFilter === "finished") {
    result = result.filter((fixture) => isFinishedFixtureStatus(fixture.status));
  }

  if (options.query && options.query.trim()) {
    const needle = options.query.trim().toLowerCase();
    result = result.filter((fixture) =>
      fixture.home.name.toLowerCase().includes(needle)
      || fixture.away.name.toLowerCase().includes(needle)
      || fixture.league.name.toLowerCase().includes(needle)
      || fixture.league.country.toLowerCase().includes(needle),
    );
  }

  return result;
}

export function groupFixturesByCompetition<TFixture extends FixtureLike>(
  fixtures: TFixture[],
  competitionLookup?: ReadonlyMap<number, Competition>,
): CompetitionFixtureGroup<TFixture>[] {
  const uniqueSorted = sortFixturesChronologically(deduplicateFixtures(fixtures));
  const groups = new Map<number, CompetitionFixtureGroup<TFixture>>();

  for (const fixture of uniqueSorted) {
    let group = groups.get(fixture.league.id);
    if (!group) {
      const catalogEntry = competitionLookup?.get(fixture.league.id);
      const countryName = catalogEntry?.country.name ?? fixture.league.country ?? "World";
      const countryObj: Country = catalogEntry?.country ?? {
        name: countryName,
        code: null,
        flag: safeMediaUrl(fixture.league.flag),
        slug: slugify(countryName) || "world",
        isInternational: isInternationalCountryName(countryName),
      };
      const type = catalogEntry?.type ?? null;
      const category = catalogEntry?.category ?? classifyCompetitionCategory(type ?? "League", countryObj);

      group = {
        id: fixture.league.id,
        routeKey: catalogEntry?.routeKey ?? `${slugify(fixture.league.name)}-${fixture.league.id}`,
        name: catalogEntry?.name ?? fixture.league.name,
        country: countryObj.name,
        countrySlug: countryObj.slug,
        countryCode: countryObj.code,
        flag: countryObj.flag ?? safeMediaUrl(fixture.league.flag),
        logo: catalogEntry?.logo ?? safeMediaUrl(fixture.league.logo),
        season: fixture.league.season,
        type,
        category,
        fixtures: [],
        liveCount: 0,
        upcomingCount: 0,
        finishedCount: 0,
      };
      groups.set(fixture.league.id, group);
    }

    group.fixtures.push(fixture);
    if (isLiveFixtureStatus(fixture.status)) group.liveCount += 1;
    else if (isUpcomingFixtureStatus(fixture.status)) group.upcomingCount += 1;
    else if (isFinishedFixtureStatus(fixture.status)) group.finishedCount += 1;
  }

  return [...groups.values()].sort((a, b) => {
    const aIntl = isInternationalCountryName(a.country);
    const bIntl = isInternationalCountryName(b.country);
    if (aIntl !== bIntl) return aIntl ? -1 : 1;
    const countryCompare = a.country.localeCompare(b.country);
    if (countryCompare !== 0) return countryCompare;
    const nameCompare = a.name.localeCompare(b.name);
    return nameCompare !== 0 ? nameCompare : a.id - b.id;
  });
}

export function groupNavigationByCountry(
  fixtureGroups: CompetitionFixtureGroup[],
  catalogCompetitions: Competition[] = [],
): CountryNavigationGroup[] {
  const byCountrySlug = new Map<string, CountryNavigationGroup>();
  const competitionCounts = new Map<number, { total: number; live: number }>();

  for (const group of fixtureGroups) {
    competitionCounts.set(group.id, { total: group.fixtures.length, live: group.liveCount });
    const entry = byCountrySlug.get(group.countrySlug) ?? {
      country: {
        name: group.country,
        code: group.countryCode,
        flag: group.flag,
        slug: group.countrySlug,
        isInternational: isInternationalCountryName(group.country),
      },
      competitions: [],
      totalMatches: 0,
      liveMatches: 0,
    };

    entry.competitions.push({
      id: group.id,
      name: group.name,
      routeKey: group.routeKey,
      type: group.type,
      logo: group.logo,
      matchCount: group.fixtures.length,
      liveCount: group.liveCount,
    });
    entry.totalMatches += group.fixtures.length;
    entry.liveMatches += group.liveCount;
    byCountrySlug.set(group.countrySlug, entry);
  }

  for (const comp of catalogCompetitions) {
    if (competitionCounts.has(comp.id)) continue;
    const entry = byCountrySlug.get(comp.country.slug) ?? {
      country: comp.country,
      competitions: [],
      totalMatches: 0,
      liveMatches: 0,
    };
    entry.competitions.push({
      id: comp.id,
      name: comp.name,
      routeKey: comp.routeKey,
      type: comp.type,
      logo: comp.logo,
      matchCount: 0,
      liveCount: 0,
    });
    byCountrySlug.set(comp.country.slug, entry);
  }

  return [...byCountrySlug.values()]
    .map((group) => ({
      ...group,
      competitions: group.competitions.sort((a, b) => {
        if (b.matchCount !== a.matchCount) return b.matchCount - a.matchCount;
        return a.name.localeCompare(b.name);
      }),
    }))
    .sort((a, b) => {
      if (a.totalMatches > 0 !== b.totalMatches > 0) return a.totalMatches > 0 ? -1 : 1;
      if (a.country.isInternational !== b.country.isInternational) return a.country.isInternational ? -1 : 1;
      return a.country.name.localeCompare(b.country.name);
    });
}

export function extractAvailableFixtureDates(fixtures: Array<Pick<FixtureLike, "date">>, timeZone = "UTC"): string[] {
  const dates = new Set<string>();
  const safeZone = isValidIanaTimeZone(timeZone) ? timeZone : "UTC";
  for (const fixture of fixtures) {
    const resolved = dateInTimeZone(fixture.date, safeZone);
    if (resolved) dates.add(resolved);
  }
  return [...dates].sort();
}

export function buildSeasonFixtureQueryParams(
  leagueId: number,
  season: number,
  options: {
    isCurrentSeason?: boolean;
    seasonStart?: string | null;
    seasonEnd?: string | null;
    todayDate?: string;
    timeZone?: string;
  } = {},
): Record<string, string | number | undefined> {
  const timezone = options.timeZone ?? FOOTBALL_SOURCE_TIMEZONE;
  const isCurrent = options.isCurrentSeason !== false;
  if (isCurrent) {
    const today = options.todayDate ?? process.env.FOOTBALL_FIXED_DATE_UTC ?? footballQueryDate();
    return {
      league: leagueId,
      season,
      from: shiftDate(today, -14),
      to: shiftDate(today, 30),
      timezone,
    };
  }
  return {
    league: leagueId,
    season,
    from: options.seasonStart ?? undefined,
    to: options.seasonEnd ?? undefined,
    timezone,
  };
}

/**
 * Maximum character lengths for public /api/catalogue text query parameters.
 * Both limits comfortably accommodate all ISO-3166/FIFA Unicode country names
 * and official international competition titles while preventing oversized input.
 */
export const CATALOGUE_COUNTRY_MAX_LENGTH = 100;
export const CATALOGUE_SEARCH_MAX_LENGTH = 128;

export type ParsedCatalogueQuery =
  | {
      ok: true;
      country?: string;
      type?: "league" | "cup";
      current?: "true" | "false";
      season?: number;
      search?: string;
      includeTimezones: boolean;
    }
  | {
      ok: false;
      error: string;
    };

function readSingleQueryParam(
  searchParams: URLSearchParams,
  name: string,
  maxRawLength: number,
): { ok: true; value: string | undefined } | { ok: false; error: string } {
  const values = searchParams.getAll(name);
  if (values.length === 0) return { ok: true, value: undefined };
  if (values.length > 1) {
    return { ok: false, error: `Duplicate "${name}" query parameter is not allowed` };
  }
  const raw = values[0] ?? "";
  if (raw.length > maxRawLength) {
    return { ok: false, error: `Query parameter "${name}" exceeds maximum allowed length` };
  }
  const trimmed = raw.trim().normalize("NFC");
  return { ok: true, value: trimmed.length > 0 ? trimmed : undefined };
}

export function parseCatalogueQueryParams(searchParams: URLSearchParams): ParsedCatalogueQuery {
  const countryRead = readSingleQueryParam(searchParams, "country", CATALOGUE_COUNTRY_MAX_LENGTH * 2);
  if (!countryRead.ok) return countryRead;
  if (countryRead.value && Array.from(countryRead.value).length > CATALOGUE_COUNTRY_MAX_LENGTH) {
    return {
      ok: false,
      error: `Invalid country filter; maximum length is ${CATALOGUE_COUNTRY_MAX_LENGTH} characters`,
    };
  }

  const searchRead = readSingleQueryParam(searchParams, "search", CATALOGUE_SEARCH_MAX_LENGTH * 2);
  if (!searchRead.ok) return searchRead;
  if (searchRead.value && Array.from(searchRead.value).length > CATALOGUE_SEARCH_MAX_LENGTH) {
    return {
      ok: false,
      error: `Invalid search filter; maximum length is ${CATALOGUE_SEARCH_MAX_LENGTH} characters`,
    };
  }

  const typeRead = readSingleQueryParam(searchParams, "type", 32);
  if (!typeRead.ok) return typeRead;
  const typeParam = typeRead.value?.toLowerCase();
  if (typeParam && typeParam !== "league" && typeParam !== "cup") {
    return { ok: false, error: "Invalid competition type; expected league or cup" };
  }

  const currentRead = readSingleQueryParam(searchParams, "current", 16);
  if (!currentRead.ok) return currentRead;
  const currentParam = currentRead.value?.toLowerCase();
  if (currentParam && currentParam !== "true" && currentParam !== "false") {
    return { ok: false, error: "Invalid current flag; expected true or false" };
  }

  const seasonRead = readSingleQueryParam(searchParams, "season", 16);
  if (!seasonRead.ok) return seasonRead;
  if (seasonRead.value && !/^\d{4}$/.test(seasonRead.value)) {
    return { ok: false, error: "Invalid season year; expected YYYY" };
  }

  const tzRead = readSingleQueryParam(searchParams, "includeTimezones", 16);
  if (!tzRead.ok) return tzRead;
  const includeTimezonesParam = tzRead.value?.toLowerCase();
  if (includeTimezonesParam && includeTimezonesParam !== "true" && includeTimezonesParam !== "false") {
    return { ok: false, error: "Invalid includeTimezones flag; expected true or false" };
  }

  return {
    ok: true,
    country: countryRead.value,
    type: typeParam as "league" | "cup" | undefined,
    current: currentParam as "true" | "false" | undefined,
    season: seasonRead.value ? Number(seasonRead.value) : undefined,
    search: searchRead.value?.toLocaleLowerCase("en"),
    includeTimezones: includeTimezonesParam === "true",
  };
}

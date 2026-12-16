import { cache } from "react";
import { isISODate, shiftDate } from "@/lib/dates";
import { FOOTBALL_DATA_MODE, FOOTBALL_FREE_SEASON, FOOTBALL_SOURCE_TIMEZONE, fixtureDateAllowed, footballCacheNamespace, footballQueryDate, selectFootballSeason } from "@/lib/football-config";
import { getApiUsage, recordDiagnostic, recordProviderAttempt, recordProviderOutcome, setUsageQueueDiagnostics } from "@/lib/api-usage";
import { acquireCacheLease, cacheKey, footballQuotaScope, markProviderAttemptDispatched, persistenceEnabled, persistUsageEvent, readCached, writeCached, recordDurableUsage, releaseCacheLease, reserveProviderQuota, type QuotaReservationResult } from "@/lib/football-persistence";
import { cachePolicy } from "@/lib/football-cache";
import { createUsageQueue } from "@/lib/usage-queue";
import {
  classifyFixtureProvenanceFromRecord,
  isTrustedProvenanceObservation,
  FootballQuotaUnavailableError,
  isEssentialRequest,
  quotaAllowsRequest,
  quotaConfig,
  type FixtureProvenance,
} from "@/lib/football-quota";
import { fixtureIdsParameter } from "@/lib/fixture-batching";
import { isNumberArray, isObjectArray, isRoundArray, isStringArray } from "@/lib/football-provider-contract";
import {
  buildSeasonFixtureQueryParams,
  deduplicateFixtures,
  normalizeAvailableSeasons,
  normalizeCompetitions,
  normalizeCountries,
  normalizeRounds,
  normalizeSupportedTimezones,
  sortFixturesChronologically,
  type ApiFootballCountryResponse,
  type ApiFootballLeagueResponse,
  type ApiFootballRoundResponse,
  type Competition,
  type CompetitionRound,
  type Country,
} from "@/lib/football-catalogue";
import {
  canonicalH2hPair,
  H2H_DEFAULT_LIMIT,
  H2H_MAX_LIMIT,
  parseBoundedPositiveId,
  resolveExactSeasonCoverage,
  type BundledFieldState,
  type ExactSeasonCoverageResult,
  type FixtureBundledDataState,
} from "@/lib/football-match-centre";
import { dateInTimeZone, parseKickoffInstant, utcDatesForLocalDay } from "@/lib/football-timezone";
import type { LocalMemoryCacheEntry, RequestFreshness } from "@/lib/football-request";
import { validDateLike, validName, validNullableScore, validPositiveId } from "@/lib/data-validation";
import { slugify } from "@/lib/slug";
import { createFootballRequester } from "@/lib/football-request";

export type FixtureEvent = {
  time: { elapsed: number | null; extra: number | null };
  team: { id: number | null; name: string | null; logo: string | null };
  player: { id: number | null; name: string | null };
  assist: { id: number | null; name: string | null };
  type: string | null;
  detail: string | null;
  comments: string | null;
};

export type FixtureLineupPlayer = {
  id: number | null;
  name: string | null;
  number: number | null;
  pos: string | null;
  grid: string | null;
};

export type FixtureLineup = {
  team: { id: number | null; name: string | null; logo: string | null };
  formation: string | null;
  coach: { id: number | null; name: string | null; photo: string | null };
  startXI: FixtureLineupPlayer[];
  substitutes: FixtureLineupPlayer[];
};

export type FixtureTeamStatistics = {
  team: { id: number | null; name: string | null; logo: string | null };
  statistics: Array<{ type: string; value: string | number | null }>;
};

export type FixturePlayerPerformance = {
  player: { id: number | null; name: string | null; photo: string | null };
  games: {
    minutes: number | null;
    number: number | null;
    position: string | null;
    rating: string | null;
    captain: boolean | null;
    substitute: boolean | null;
  };
  offsides: number | null;
  shots: { total: number | null; on: number | null };
  goals: { total: number | null; conceded: number | null; assists: number | null; saves: number | null };
  passes: { total: number | null; key: number | null; accuracy: string | number | null };
  tackles: { total: number | null; blocks: number | null; interceptions: number | null };
  duels: { total: number | null; won: number | null };
  dribbles: { attempts: number | null; success: number | null; past: number | null };
  fouls: { drawn: number | null; committed: number | null };
  cards: { yellow: number | null; red: number | null };
  penalty: {
    won: number | null;
    committed: number | null;
    scored: number | null;
    missed: number | null;
    saved: number | null;
  };
};

export type FixturePlayerStatistics = {
  team: { id: number | null; name: string | null; logo: string | null };
  players: FixturePlayerPerformance[];
};

export type Fixture = {
  id: number;
  date: string;
  status: string;
  statusLong: string;
  elapsed: number | null;
  extra: number | null;
  timezone: string | null;
  timestamp: number | null;
  periods: { first: number | null; second: number | null };
  referee: string | null;
  venue: { name: string | null; city: string | null };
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
  events: FixtureEvent[];
  lineups: FixtureLineup[];
  statistics: FixtureTeamStatistics[];
  players: FixturePlayerStatistics[];
  bundledPresence: FixtureBundledDataState;
  freshness?: RequestFreshness;
};

export type FixtureCompetition = {
  id: number;
  name: string;
  country: string;
  logo: string;
  season: number;
  routeKey: string;
};

export type StandingRecord = {
  played: number | null;
  win: number | null;
  draw: number | null;
  lose: number | null;
  goalsFor: number | null;
  goalsAgainst: number | null;
};

export type StandingRow = {
  rank: number;
  team: { id: number; name: string; logo: string };
  points: number | null;
  goalsDiff: number | null;
  group: string | null;
  form: string | null;
  status: string | null;
  description: string | null;
  played: number | null;
  win: number | null;
  draw: number | null;
  lose: number | null;
  goalsFor: number | null;
  goalsAgainst: number | null;
  home: StandingRecord;
  away: StandingRecord;
  update: string | null;
};

export type StandingsScope = "overall" | "home" | "away";
export type StandingGroup = { name: string; rows: StandingRow[] };
export type CompetitionStandings = {
  groups: StandingGroup[];
  freshness?: RequestFreshness;
  leagueId: number;
  season: number;
};

export type PlayerRankingCategory = "topscorers" | "topassists" | "topyellowcards" | "topredcards";
export type PlayerRankingEntry = {
  rank: number;
  player: { id: number; name: string; photo: string | null };
  team: { id: number; name: string; logo: string | null };
  appearances: number | null;
  minutes: number | null;
  goals: number | null;
  assists: number | null;
  penaltyGoals: number | null;
  yellowCards: number | null;
  yellowRedCards: number | null;
  redCards: number | null;
};

export type PlayerRankings = {
  category: PlayerRankingCategory;
  entries: PlayerRankingEntry[];
  freshness?: RequestFreshness;
  leagueId: number;
  season: number;
};

export type TeamProfile = {
  id: number;
  name: string;
  code: string | null;
  country: string;
  founded: number | null;
  national: boolean;
  logo: string;
  venue: {
    name: string | null;
    address: string | null;
    city: string | null;
    capacity: number | null;
    surface: string | null;
    image: string | null;
  } | null;
};

export type LeagueCoverage = {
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

export type LeagueMetadata = {
  id: number;
  name: string;
  type: string;
  logo: string;
  country: {
    name: string;
    code: string | null;
    flag: string | null;
  };
  season: {
    year: number;
    start: string | null;
    end: string | null;
    current: boolean;
    coverage: LeagueCoverage;
  };
};

export type LeagueCatalogItem = LeagueMetadata & {
  routeKey: string;
};

export type LeagueDataSnapshot = {
  slug: string;
  season: number;
  generatedAt: string;
  metadata: LeagueMetadata;
  teams: TeamProfile[];
  standings: StandingRow[];
  fixtures: Fixture[];
};

type ApiFootballFixture = {
  fixture: {
    id: number;
    date: string;
    referee: string | null;
    timezone: string | null;
    timestamp: number | null;
    periods: { first: number | null; second: number | null };
    status: { long: string; short: string; elapsed: number | null; extra: number | null };
    venue: { name: string | null; city: string | null };
  };
  league: {
    id: number;
    name: string;
    country: string;
    logo: string;
    flag: string | null;
    season: number;
    round: string | null;
  };
  teams: {
    home: { id: number; name: string; logo: string; winner: boolean | null };
    away: { id: number; name: string; logo: string; winner: boolean | null };
  };
  goals: { home: number | null; away: number | null };
  score: {
    halftime: { home: number | null; away: number | null };
    fulltime: { home: number | null; away: number | null };
    extratime: { home: number | null; away: number | null };
    penalty: { home: number | null; away: number | null };
  };
  events?: Array<{
    time?: { elapsed?: number | null; extra?: number | null };
    team?: { id?: number | null; name?: string | null; logo?: string | null };
    player?: { id?: number | null; name?: string | null };
    assist?: { id?: number | null; name?: string | null };
    type?: string | null;
    detail?: string | null;
    comments?: string | null;
  }>;
  lineups?: Array<{
    team?: { id?: number | null; name?: string | null; logo?: string | null };
    formation?: string | null;
    coach?: { id?: number | null; name?: string | null; photo?: string | null };
    startXI?: Array<{ player?: { id?: number | null; name?: string | null; number?: number | null; pos?: string | null; grid?: string | null } }>;
    substitutes?: Array<{ player?: { id?: number | null; name?: string | null; number?: number | null; pos?: string | null; grid?: string | null } }>;
  }>;
  statistics?: Array<{
    team?: { id?: number | null; name?: string | null; logo?: string | null };
    statistics?: Array<{ type?: string | null; value?: string | number | null }>;
  }>;
  players?: Array<{
    team?: { id?: number | null; name?: string | null; logo?: string | null };
    players?: Array<{
      player?: { id?: number | null; name?: string | null; photo?: string | null };
      statistics?: Array<{
        games?: {
          minutes?: number | null;
          number?: number | null;
          position?: string | null;
          rating?: string | null;
          captain?: boolean | null;
          substitute?: boolean | null;
        };
        offsides?: number | null;
        shots?: { total?: number | null; on?: number | null };
        goals?: { total?: number | null; conceded?: number | null; assists?: number | null; saves?: number | null };
        passes?: { total?: number | null; key?: number | null; accuracy?: string | number | null };
        tackles?: { total?: number | null; blocks?: number | null; interceptions?: number | null };
        duels?: { total?: number | null; won?: number | null };
        dribbles?: { attempts?: number | null; success?: number | null; past?: number | null };
        fouls?: { drawn?: number | null; committed?: number | null };
        cards?: { yellow?: number | null; red?: number | null };
        penalty?: {
          won?: number | null;
          committed?: number | null;
          scored?: number | null;
          missed?: number | null;
          saved?: number | null;
        };
      }>;
    }>;
  }>;
};

type ApiStandingRecord = {
  played?: number | null;
  win?: number | null;
  draw?: number | null;
  lose?: number | null;
  goals?: { for?: number | null; against?: number | null } | null;
};

type ApiStanding = {
  rank: number;
  team: { id: number; name: string; logo: string };
  points: number | null;
  goalsDiff: number | null;
  group: string | null;
  form: string | null;
  status: string | null;
  description: string | null;
  all?: ApiStandingRecord | null;
  home?: ApiStandingRecord | null;
  away?: ApiStandingRecord | null;
  update: string | null;
};

type ApiPlayerRanking = {
  player?: { id?: number | null; name?: string | null; photo?: string | null };
  statistics?: Array<{
    team?: { id?: number | null; name?: string | null; logo?: string | null };
    league?: { id?: number | null; season?: number | null };
    games?: { appearences?: number | null; appearances?: number | null; minutes?: number | null };
    goals?: { total?: number | null; assists?: number | null };
    penalty?: { scored?: number | null };
    cards?: { yellow?: number | null; yellowred?: number | null; red?: number | null };
  }>;
};

type ApiTeam = {
  team: {
    id: number;
    name: string;
    code: string | null;
    country: string;
    founded: number | null;
    national: boolean;
    logo: string;
  };
  venue: {
    name: string | null;
    address: string | null;
    city: string | null;
    capacity: number | null;
    surface: string | null;
    image: string | null;
  } | null;
};

type ApiLeagueEnvelope = {
  league: {
    id: number;
    name: string;
    type: string;
    logo: string;
  };
  country: {
    name: string;
    code: string | null;
    flag: string | null;
  };
  seasons: Array<{
    year: number;
    start: string | null;
    end: string | null;
    current: boolean;
    coverage: LeagueCoverage;
  }>;
};

const BASE_URL = process.env.API_FOOTBALL_BASE_URL ?? "https://v3.football.api-sports.io";
const TIMEZONE = FOOTBALL_SOURCE_TIMEZONE;

/* -------------------------------------------------------------------------- */
/* Trusted Server-Side Fixture Provenance & Bounded Process-Local Abuse Guard */
/* NOTE: Process-local maps below are strictly bounded fast-path / abuse      */
/* controls within a single Node.js instance. Distributed cross-instance      */
/* protection is enforced by the MariaDB/MySQL quota & cache layer.           */
/* -------------------------------------------------------------------------- */
const MAX_PROVENANCE_ENTRIES = 2_000;
const PROVENANCE_TTL_MS = 6 * 3_600_000;
const MAX_NEGATIVE_CACHE_ENTRIES = 500;
const NEGATIVE_CACHE_TTL_MS = 300_000;

type ProvenanceRecord = {
  status: string;
  kickoffIso: string | null;
  observedAtMs: number;
};

type FootballProcessGlobalState = {
  trustedFixtureProvenance: Map<number, ProvenanceRecord>;
  negativeFixtureCache: Map<number, number>;
  unknownDiscoveryTimestamps: number[];
  localMemoryCache: Map<string, LocalMemoryCacheEntry>;
};

const globalForFootball = globalThis as typeof globalThis & {
  __footballProcessState?: FootballProcessGlobalState;
};

const processState: FootballProcessGlobalState = globalForFootball.__footballProcessState ??= {
  trustedFixtureProvenance: new Map<number, ProvenanceRecord>(),
  negativeFixtureCache: new Map<number, number>(),
  unknownDiscoveryTimestamps: [],
  localMemoryCache: new Map<string, LocalMemoryCacheEntry>(),
};

const trustedFixtureProvenance = processState.trustedFixtureProvenance;
const negativeFixtureCache = processState.negativeFixtureCache;

function unknownDiscoveryLimitPerMinute(): number {
  const raw = process.env.FOOTBALL_UNKNOWN_DISCOVERY_PER_MINUTE?.trim();
  if (raw && /^\d+$/.test(raw)) {
    const parsed = Number(raw);
    if (parsed >= 1 && parsed <= 100) return parsed;
  }
  return 15;
}

function recordTrustedFixtureProvenance(fixtures: Fixture[], observedAtMs = Date.now()) {
  for (const fixture of fixtures) {
    if (!validPositiveId(fixture.id)) continue;
    negativeFixtureCache.delete(fixture.id);
    if (trustedFixtureProvenance.has(fixture.id)) {
      trustedFixtureProvenance.delete(fixture.id);
    }
    trustedFixtureProvenance.set(fixture.id, {
      status: fixture.status,
      kickoffIso: fixture.date || null,
      observedAtMs,
    });
    while (trustedFixtureProvenance.size > MAX_PROVENANCE_ENTRIES) {
      const oldestKey = trustedFixtureProvenance.keys().next().value;
      if (oldestKey === undefined) break;
      trustedFixtureProvenance.delete(oldestKey);
    }
  }
}

function recordNegativeFixtureCache(fixtureId: number, nowMs = Date.now()) {
  trustedFixtureProvenance.delete(fixtureId);
  if (negativeFixtureCache.has(fixtureId)) {
    negativeFixtureCache.delete(fixtureId);
  }
  negativeFixtureCache.set(fixtureId, nowMs + NEGATIVE_CACHE_TTL_MS);
  while (negativeFixtureCache.size > MAX_NEGATIVE_CACHE_ENTRIES) {
    const oldestKey = negativeFixtureCache.keys().next().value;
    if (oldestKey === undefined) break;
    negativeFixtureCache.delete(oldestKey);
  }
}

function consumeUnknownDiscoverySlot(nowMs = Date.now()): boolean {
  const cutoff = nowMs - 60_000;
  processState.unknownDiscoveryTimestamps = processState.unknownDiscoveryTimestamps.filter((ts) => ts > cutoff);
  if (processState.unknownDiscoveryTimestamps.length >= unknownDiscoveryLimitPerMinute()) {
    return false;
  }
  processState.unknownDiscoveryTimestamps.push(nowMs);
  return true;
}

export function resetFixtureProvenanceStateForTesting() {
  trustedFixtureProvenance.clear();
  negativeFixtureCache.clear();
  processState.unknownDiscoveryTimestamps = [];
  processState.localMemoryCache.clear();
}

async function resolveServerFixtureProvenance(
  fixtureId: number,
  nowMs = Date.now(),
): Promise<{ provenance: FixtureProvenance; negativeCacheHit: boolean }> {
  const negExpiresAt = negativeFixtureCache.get(fixtureId);
  if (negExpiresAt !== undefined) {
    if (negExpiresAt > nowMs) {
      return { provenance: "known_nonexistent", negativeCacheHit: true };
    }
    negativeFixtureCache.delete(fixtureId);
  }

  const localRecord = trustedFixtureProvenance.get(fixtureId);
  if (localRecord) {
    if (isTrustedProvenanceObservation(localRecord.observedAtMs, nowMs, PROVENANCE_TTL_MS)) {
      return {
        provenance: classifyFixtureProvenanceFromRecord({
          status: localRecord.status,
          kickoffIso: localRecord.kickoffIso,
        }),
        negativeCacheHit: false,
      };
    }
    trustedFixtureProvenance.delete(fixtureId);
  }

  // In persistent mode, perform read-only cache lookup (zero upstream dispatch, zero lease)
  // to recover fixture provenance across cold restarts or sibling instances.
  if (persistenceEnabled()) {
    const namespace = footballCacheNamespace();
    const probeKeys: string[] = [
      cacheKey("/fixtures", { id: fixtureId }, namespace),
      cacheKey("/fixtures", { live: "all" }, namespace),
    ];
    const anchorDate = footballQueryDate();
    for (const dayOffset of [0, -1, 1]) {
      probeKeys.push(cacheKey("/fixtures", { date: shiftDate(anchorDate, dayOffset), timezone: TIMEZONE }, namespace));
    }
    for (const keyToProbe of probeKeys) {
      try {
        const cached = await readCached(keyToProbe, true);
        if (!cached || !Array.isArray(cached.response)) continue;
        const observedAtMs = cached.updatedAt ? Date.parse(cached.updatedAt) : Number.NaN;
        if (!isTrustedProvenanceObservation(observedAtMs, nowMs, PROVENANCE_TTL_MS)) {
          continue;
        }
        const matchItem = (cached.response as ApiFootballFixture[]).find((item) => item?.fixture?.id === fixtureId);
        if (matchItem) {
          const mapped = mapFixture(matchItem);
          if (mapped) {
            recordTrustedFixtureProvenance([mapped], observedAtMs);
            return {
              provenance: classifyFixtureProvenanceFromRecord({
                status: mapped.status,
                kickoffIso: mapped.date || null,
              }),
              negativeCacheHit: false,
            };
          }
        }
      } catch {
        // Read-only probe failure must not block or escalate provenance
      }
    }
  }

  return { provenance: "unknown", negativeCacheHit: false };
}

export function classifyBundledField(value: unknown): BundledFieldState {
  if (value === undefined || value === null) return "absent";
  if (!Array.isArray(value)) return "malformed";
  if (value.length === 0) return "present_empty";
  if (value.some((entry) => !entry || typeof entry !== "object" || Array.isArray(entry))) {
    return "malformed";
  }
  return "present_populated";
}

export function classifyBundledFixtureData(item: Record<string, unknown>): FixtureBundledDataState {
  return {
    events: classifyBundledField(item.events),
    statistics: classifyBundledField(item.statistics),
    lineups: classifyBundledField(item.lineups),
    players: classifyBundledField(item.players),
  };
}
const usageQueue = createUsageQueue(
  persistUsageEvent,
  {
    maxSize: Number(process.env.FOOTBALL_USAGE_QUEUE_MAX ?? 100),
    maxAttempts: Number(process.env.FOOTBALL_USAGE_RETRY_MAX ?? 3),
    onChange: setUsageQueueDiagnostics,
  },
);

const footballRequester = createFootballRequester({
  fetch: (...args) => fetch(...args),
  readCache: readCached,
  writeCache: writeCached,
  localMemoryCache: processState.localMemoryCache,
  acquireLease: acquireCacheLease,
  releaseLease: releaseCacheLease,
  reserveQuota: async (attemptId, attemptedAt, essential): Promise<QuotaReservationResult> => {
    const configured = quotaConfig();
    const usage = getApiUsage();
    const config = {
      ...configured,
      dailyLimit: configured.enabled ? (usage.providerLimit ? Math.min(configured.dailyLimit, usage.providerLimit) : configured.dailyLimit) : 10_000_000,
      minuteLimit: configured.enabled ? (usage.providerMinuteLimit ? Math.min(configured.minuteLimit, usage.providerMinuteLimit) : configured.minuteLimit) : 10_000,
      reserve: configured.enabled ? configured.reserve : 0,
      minuteReserve: configured.enabled ? configured.minuteReserve : 0,
    };
    const locallyAllowed = !configured.enabled || quotaAllowsRequest(usage.providerFetchInvocations, essential, config, usage.recentMinuteAttempts);
    if (!locallyAllowed) return usage.recentMinuteAttempts >= config.minuteLimit - (essential ? 0 : config.minuteReserve) ? "MINUTE_LIMIT_REACHED" : "DAILY_LIMIT_REACHED";
    if (!persistenceEnabled()) return "DEGRADED";
    try { return await reserveProviderQuota(attemptId, attemptedAt, essential, config); }
    catch { return configured.enabled ? "INVALID_REQUEST" : "DEGRADED"; }
  },
  markDispatched: markProviderAttemptDispatched,
  recordAttempt: () => recordProviderAttempt(),
  diagnostic: (name) => recordDiagnostic(name === "cache_hit" ? "cacheHits" : name === "stale" ? "staleResponses" : name === "lease_contention" ? "leaseContentions" : "deduplicatedRequests"),
  recordOutcome: async (outcome, status, headers, attemptId, attemptedAt) => {
    recordProviderOutcome(outcome, headers, attemptedAt);
    if (persistenceEnabled()) {
      try { await recordDurableUsage(outcome, status, headers, attemptId, attemptedAt); }
      catch {
        const numberHeader = (name: string) => {
          const value = headers?.get(name);
          return value != null && /^\d+$/.test(value) ? Number(value) : null;
        };
        usageQueue.enqueue({
          attemptId, quotaScope: footballQuotaScope(), attemptedAt, outcome, status,
          providerLimit: numberHeader("x-ratelimit-requests-limit"),
          providerRemaining: numberHeader("x-ratelimit-requests-remaining"),
          providerMinuteLimit: numberHeader("x-ratelimit-limit"),
          providerMinuteRemaining: numberHeader("x-ratelimit-remaining"),
          quotaObservedAt: headers ? new Date().toISOString() : null,
        });
      }
    }
  },
});

async function apiGet<T>(
  pathname: string,
  params: Record<string, string | number | undefined>,
  revalidate: number,
  onFreshness?: (freshness: RequestFreshness) => void,
  validateResponse: (response: unknown) => response is unknown[] = isObjectArray,
  options: { fixtureProvenance?: FixtureProvenance; staleSecondsOverride?: number; normalizeResponse?: (response: unknown) => unknown[] } = {},
): Promise<T[]> {
  const key = process.env.API_FOOTBALL_KEY ?? process.env.API_SPORTS_KEY;
  if (!key) throw new Error("API-Football is not configured");

  const url = new URL(pathname, BASE_URL);
  Object.entries(params).forEach(([keyName, value]) => {
    if (value !== undefined) url.searchParams.set(keyName, String(value));
  });

  const persist = persistenceEnabled();
  const cacheId = cacheKey(pathname, params, footballCacheNamespace());
  const policy = cachePolicy(pathname, params, FOOTBALL_DATA_MODE);
  return footballRequester<T>({
    url, apiKey: key, pathname, params, cacheKey: cacheId, persistence: persist,
    ttlSeconds: Math.min(revalidate, policy.ttlSeconds),
    staleSeconds: options.staleSecondsOverride ?? policy.staleSeconds,
    essential: isEssentialRequest(pathname, params, new Date(), { fixtureProvenance: options.fixtureProvenance }),
    cooldownMilliseconds: quotaConfig().cooldownMs,
    validateResponse,
    normalizeResponse: options.normalizeResponse,
    onFreshness,
  });
}


function mapLineupPlayer(entry: { player?: { id?: number | null; name?: string | null; number?: number | null; pos?: string | null; grid?: string | null } }): FixtureLineupPlayer {
  return {
    id: entry.player?.id ?? null,
    name: entry.player?.name ?? null,
    number: entry.player?.number ?? null,
    pos: entry.player?.pos ?? null,
    grid: entry.player?.grid ?? null,
  };
}

function mapPlayerPerformance(entry: NonNullable<NonNullable<ApiFootballFixture["players"]>[number]["players"]>[number]): FixturePlayerPerformance {
  const stats = entry.statistics?.[0] ?? {};
  return {
    player: {
      id: entry.player?.id ?? null,
      name: entry.player?.name ?? null,
      photo: entry.player?.photo ?? null,
    },
    games: {
      minutes: stats.games?.minutes ?? null,
      number: stats.games?.number ?? null,
      position: stats.games?.position ?? null,
      rating: stats.games?.rating ?? null,
      captain: stats.games?.captain ?? null,
      substitute: stats.games?.substitute ?? null,
    },
    offsides: stats.offsides ?? null,
    shots: { total: stats.shots?.total ?? null, on: stats.shots?.on ?? null },
    goals: {
      total: stats.goals?.total ?? null,
      conceded: stats.goals?.conceded ?? null,
      assists: stats.goals?.assists ?? null,
      saves: stats.goals?.saves ?? null,
    },
    passes: {
      total: stats.passes?.total ?? null,
      key: stats.passes?.key ?? null,
      accuracy: stats.passes?.accuracy ?? null,
    },
    tackles: {
      total: stats.tackles?.total ?? null,
      blocks: stats.tackles?.blocks ?? null,
      interceptions: stats.tackles?.interceptions ?? null,
    },
    duels: { total: stats.duels?.total ?? null, won: stats.duels?.won ?? null },
    dribbles: {
      attempts: stats.dribbles?.attempts ?? null,
      success: stats.dribbles?.success ?? null,
      past: stats.dribbles?.past ?? null,
    },
    fouls: { drawn: stats.fouls?.drawn ?? null, committed: stats.fouls?.committed ?? null },
    cards: { yellow: stats.cards?.yellow ?? null, red: stats.cards?.red ?? null },
    penalty: {
      won: stats.penalty?.won ?? null,
      committed: stats.penalty?.committed ?? null,
      scored: stats.penalty?.scored ?? null,
      missed: stats.penalty?.missed ?? null,
      saved: stats.penalty?.saved ?? null,
    },
  };
}

function mapFixtureEvent(event: NonNullable<ApiFootballFixture["events"]>[number]): FixtureEvent {
  return {
    time: { elapsed: event.time?.elapsed ?? null, extra: event.time?.extra ?? null },
    team: {
      id: event.team?.id ?? null,
      name: event.team?.name ?? null,
      logo: event.team?.logo ?? null,
    },
    player: { id: event.player?.id ?? null, name: event.player?.name ?? null },
    assist: { id: event.assist?.id ?? null, name: event.assist?.name ?? null },
    type: event.type ?? null,
    detail: event.detail ?? null,
    comments: event.comments ?? null,
  };
}

function mapFixtureLineup(lineup: NonNullable<ApiFootballFixture["lineups"]>[number]): FixtureLineup {
  return {
    team: {
      id: lineup.team?.id ?? null,
      name: lineup.team?.name ?? null,
      logo: lineup.team?.logo ?? null,
    },
    formation: lineup.formation ?? null,
    coach: {
      id: lineup.coach?.id ?? null,
      name: lineup.coach?.name ?? null,
      photo: lineup.coach?.photo ?? null,
    },
    startXI: (lineup.startXI ?? []).map(mapLineupPlayer),
    substitutes: (lineup.substitutes ?? []).map(mapLineupPlayer),
  };
}

function mapFixtureTeamStatistics(teamStats: NonNullable<ApiFootballFixture["statistics"]>[number]): FixtureTeamStatistics {
  return {
    team: {
      id: teamStats.team?.id ?? null,
      name: teamStats.team?.name ?? null,
      logo: teamStats.team?.logo ?? null,
    },
    statistics: (teamStats.statistics ?? [])
      .filter((stat): stat is { type: string; value?: string | number | null } => typeof stat.type === "string")
      .map((stat) => ({ type: stat.type, value: stat.value ?? null })),
  };
}

function mapFixturePlayerStatistics(teamPlayers: NonNullable<ApiFootballFixture["players"]>[number]): FixturePlayerStatistics {
  return {
    team: {
      id: teamPlayers.team?.id ?? null,
      name: teamPlayers.team?.name ?? null,
      logo: teamPlayers.team?.logo ?? null,
    },
    players: (teamPlayers.players ?? []).map(mapPlayerPerformance),
  };
}

function toNullableGoalNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const numeric = typeof value === "number" ? value : typeof value === "string" ? Number(value.trim()) : Number.NaN;
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
}

function mapFixture(item: ApiFootballFixture, freshness?: RequestFreshness): Fixture | null {
  const statusShort = typeof item?.fixture?.status?.short === "string" ? item.fixture.status.short.trim() : "";
  const allowMissingDate = statusShort.toUpperCase() === "TBD";
  const hasValidDate = validDateLike(item?.fixture?.date);

  if (
    !validPositiveId(item?.fixture?.id)
    || (!hasValidDate && !allowMissingDate)
    || !validName(statusShort)
    || !validPositiveId(item?.league?.id)
    || !validName(item?.league?.name)
    || !validPositiveId(item?.teams?.home?.id)
    || !validPositiveId(item?.teams?.away?.id)
    || !validName(item?.teams?.home?.name)
    || !validName(item?.teams?.away?.name)
    || !validNullableScore(item?.goals?.home)
    || !validNullableScore(item?.goals?.away)
    || !validNullableScore(item?.score?.halftime?.home)
    || !validNullableScore(item?.score?.halftime?.away)
    || !validNullableScore(item?.score?.fulltime?.home)
    || !validNullableScore(item?.score?.fulltime?.away)
    || !validNullableScore(item?.score?.extratime?.home)
    || !validNullableScore(item?.score?.extratime?.away)
    || !validNullableScore(item?.score?.penalty?.home)
    || !validNullableScore(item?.score?.penalty?.away)
  ) return null;

  const bundledPresence = classifyBundledFixtureData(item as unknown as Record<string, unknown>);
  return {
    id: item.fixture.id,
    date: hasValidDate ? item.fixture.date : "",
    status: statusShort,
    statusLong: item.fixture.status.long,
    elapsed: item.fixture.status.elapsed,
    extra: item.fixture.status.extra ?? null,
    timezone: item.fixture.timezone ?? null,
    timestamp: item.fixture.timestamp ?? null,
    periods: {
      first: item.fixture.periods?.first ?? null,
      second: item.fixture.periods?.second ?? null,
    },
    referee: item.fixture.referee,
    venue: item.fixture.venue,
    league: {
      ...item.league,
      flag: item.league.flag ?? null,
      round: item.league.round ?? null,
    },
    home: { ...item.teams.home, winner: item.teams.home.winner ?? null, goals: toNullableGoalNumber(item.goals.home) },
    away: { ...item.teams.away, winner: item.teams.away.winner ?? null, goals: toNullableGoalNumber(item.goals.away) },
    scoreBreakdown: {
      halftime: {
        home: toNullableGoalNumber(item.score?.halftime?.home),
        away: toNullableGoalNumber(item.score?.halftime?.away),
      },
      fulltime: {
        home: toNullableGoalNumber(item.score?.fulltime?.home),
        away: toNullableGoalNumber(item.score?.fulltime?.away),
      },
      extratime: {
        home: toNullableGoalNumber(item.score?.extratime?.home),
        away: toNullableGoalNumber(item.score?.extratime?.away),
      },
      penalty: {
        home: toNullableGoalNumber(item.score?.penalty?.home),
        away: toNullableGoalNumber(item.score?.penalty?.away),
      },
    },
    events: bundledPresence.events === "present_populated" && Array.isArray(item.events) ? item.events.map(mapFixtureEvent) : [],
    lineups: bundledPresence.lineups === "present_populated" && Array.isArray(item.lineups) ? item.lineups.map(mapFixtureLineup) : [],
    statistics: bundledPresence.statistics === "present_populated" && Array.isArray(item.statistics) ? item.statistics.map(mapFixtureTeamStatistics) : [],
    players: bundledPresence.players === "present_populated" && Array.isArray(item.players) ? item.players.map(mapFixturePlayerStatistics) : [],
    bundledPresence,
    freshness,
  };
}

function validFixtures(data: ApiFootballFixture[], freshness?: RequestFreshness) {
  const mapped = data.map((item) => mapFixture(item, freshness)).filter((item): item is Fixture => item !== null);
  recordTrustedFixtureProvenance(mapped);
  return mapped;
}

function mapTeam(item: ApiTeam): TeamProfile | null {
  if (!validPositiveId(item?.team?.id) || !validName(item?.team?.name)) return null;
  return { ...item.team, venue: item.venue ?? null };
}

function mapLeague(item: ApiLeagueEnvelope): LeagueCatalogItem | null {
  if (!validPositiveId(item?.league?.id) || !validName(item?.league?.name)) return null;

  const season = selectFootballSeason(item.seasons ?? []);

  if (!season) return null;

  return {
    id: item.league.id,
    name: item.league.name,
    type: item.league.type,
    logo: item.league.logo,
    country: item.country,
    season,
    routeKey: `${slugify(item.league.name)}-${item.league.id}`,
  };
}

export function competitionsFromFixtures(fixtures: Fixture[]): FixtureCompetition[] {
  const map = new Map<number, FixtureCompetition>();

  for (const fixture of fixtures) {
    if (!map.has(fixture.league.id)) {
      map.set(fixture.league.id, {
        id: fixture.league.id,
        name: fixture.league.name,
        country: fixture.league.country,
        logo: fixture.league.logo,
        season: fixture.league.season,
        routeKey: `${slugify(fixture.league.name)}-${fixture.league.id}`,
      });
    }
  }

  return [...map.values()].sort((a, b) => {
    const country = a.country.localeCompare(b.country);
    return country !== 0 ? country : a.name.localeCompare(b.name);
  });
}

export async function getFixturesByDate(date: string): Promise<Fixture[]> {
  if (!fixtureDateAllowed(date)) throw new Error("This fixture date is outside the configured API-Football plan window.");
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<ApiFootballFixture>(
    "/fixtures",
    { date, timezone: TIMEZONE },
    FOOTBALL_DATA_MODE === "current" ? 60 : 1800,
    (value) => { freshness = value; },
  );
  return sortFixturesChronologically(deduplicateFixtures(validFixtures(data, freshness)));
}

export async function getDailyFixturesResult(date: string): Promise<{
  date: string;
  fixtures: Fixture[];
  freshness?: RequestFreshness;
}> {
  if (!fixtureDateAllowed(date)) throw new Error("This fixture date is outside the configured API-Football plan window.");
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<ApiFootballFixture>(
    "/fixtures",
    { date, timezone: TIMEZONE },
    FOOTBALL_DATA_MODE === "current" ? 60 : 1800,
    (value) => { freshness = value; },
  );
  return {
    date,
    fixtures: sortFixturesChronologically(deduplicateFixtures(validFixtures(data, freshness))),
    freshness,
  };
}

export async function getFixturesForLocalDay(
  localDate: string,
  timeZone: string,
): Promise<{
  localDate: string;
  timeZone: string;
  utcDatesQueried: string[];
  fixtures: Fixture[];
  freshness?: RequestFreshness;
}> {
  const utcDates = utcDatesForLocalDay(localDate, timeZone);
  const results = await Promise.all(utcDates.map((utcDate) => getDailyFixturesResult(utcDate)));
  const matching = results.flatMap((result) =>
    result.fixtures.filter((fixture) => {
      if (parseKickoffInstant(fixture.date) !== null) {
        return dateInTimeZone(fixture.date, timeZone) === localDate;
      }
      if (result.date !== localDate) return false;
      const trimmed = fixture.date.trim();
      return !isISODate(trimmed) || trimmed === localDate;
    }),
  );
  const filtered = sortFixturesChronologically(deduplicateFixtures(matching));
  const staleFreshness = results.find((result) => result.freshness?.state === "stale")?.freshness;
  return {
    localDate,
    timeZone,
    utcDatesQueried: utcDates,
    fixtures: filtered,
    freshness: staleFreshness ?? results[0]?.freshness,
  };
}

export async function getCountries(
  params: { name?: string; code?: string; search?: string } = {},
): Promise<{ countries: Country[]; freshness?: RequestFreshness }> {
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<ApiFootballCountryResponse>(
    "/countries",
    params,
    604800,
    (value) => { freshness = value; },
    isObjectArray,
  );
  return { countries: normalizeCountries(data), freshness };
}

export async function getAvailableSeasons(): Promise<{ seasons: number[]; freshness?: RequestFreshness }> {
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<number>(
    "/leagues/seasons",
    {},
    604800,
    (value) => { freshness = value; },
    isNumberArray,
  );
  return { seasons: normalizeAvailableSeasons(data), freshness };
}

export async function getSupportedTimezones(): Promise<{ timezones: string[]; freshness?: RequestFreshness }> {
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<string>(
    "/timezone",
    {},
    604800,
    (value) => { freshness = value; },
    isStringArray,
  );
  return { timezones: normalizeSupportedTimezones(data), freshness };
}

export async function getCompetitionCatalog(
  params: {
    id?: number;
    country?: string;
    code?: string;
    type?: string;
    current?: "true" | "false";
    season?: number;
    search?: string;
  } = {},
): Promise<{ competitions: Competition[]; freshness?: RequestFreshness }> {
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<ApiFootballLeagueResponse>(
    "/leagues",
    params,
    86400,
    (value) => { freshness = value; },
    isObjectArray,
  );
  return { competitions: normalizeCompetitions(data), freshness };
}

export const getCompetitionByIdOrRoute = cache(async function getCompetitionByIdOrRoute(routeKey: string): Promise<Competition | null> {
  const { competitions } = await getCompetitionCatalog();
  const exact = competitions.find((item) => item.routeKey === routeKey);
  if (exact) return exact;

  const idMatch = routeKey.match(/(?:^|-)(\d+)$/);
  if (idMatch) {
    const id = Number(idMatch[1]);
    const byId = competitions.find((item) => item.id === id);
    if (byId) return byId;
  }

  return competitions.find((item) => slugify(item.name) === routeKey) ?? null;
});

export async function getFixtureRounds(
  leagueId: number,
  season: number,
  options: { current?: boolean; dates?: boolean } = {},
): Promise<{ rounds: CompetitionRound[]; freshness?: RequestFreshness }> {
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<ApiFootballRoundResponse>(
    "/fixtures/rounds",
    {
      league: leagueId,
      season,
      current: options.current ? "true" : undefined,
      dates: options.dates ? "true" : undefined,
    },
    21600,
    (value) => { freshness = value; },
    isRoundArray,
  );
  return { rounds: normalizeRounds(data), freshness };
}

export { buildSeasonFixtureQueryParams };

export async function getCompetitionFixturesForSeason(
  leagueId: number,
  season: number,
  options: { isCurrentSeason?: boolean; seasonStart?: string | null; seasonEnd?: string | null } = {},
): Promise<{ fixtures: Fixture[]; freshness?: RequestFreshness }> {
  let freshness: RequestFreshness | undefined;
  const params = buildSeasonFixtureQueryParams(leagueId, season, { ...options, timeZone: TIMEZONE });
  const data = await apiGet<ApiFootballFixture>(
    "/fixtures",
    params,
    43200,
    (value) => { freshness = value; },
  );
  return {
    fixtures: sortFixturesChronologically(deduplicateFixtures(validFixtures(data, freshness))),
    freshness,
  };
}

export async function getFixtureByIdWithProvenance(
  id: number,
): Promise<{ fixture: Fixture | null; provenance: FixtureProvenance; negativeCacheHit: boolean }> {
  const validId = parseBoundedPositiveId(id);
  if (!validId) return { fixture: null, provenance: "known_nonexistent", negativeCacheHit: false };

  const initial = await resolveServerFixtureProvenance(validId);
  if (initial.negativeCacheHit) {
    return { fixture: null, provenance: "known_nonexistent", negativeCacheHit: true };
  }

  if (quotaConfig().enabled && initial.provenance === "unknown" && !consumeUnknownDiscoverySlot()) {
    throw new FootballQuotaUnavailableError();
  }

  let freshness: RequestFreshness | undefined;
  const revalidateSeconds = initial.provenance === "known_historical"
    ? 21600
    : FOOTBALL_DATA_MODE === "current"
      ? 60
      : 900;
  const staleOverride = initial.provenance === "known_historical" ? 604800 : undefined;

  const data = await apiGet<ApiFootballFixture>(
    "/fixtures",
    { id: validId },
    revalidateSeconds,
    (value) => { freshness = value; },
    isObjectArray,
    { fixtureProvenance: initial.provenance, staleSecondsOverride: staleOverride },
  );

  if (data.length === 0) {
    // Only cache negative lookup after a genuine HTTP 200 empty response array.
    // Transient errors, provider error envelopes, and quota errors throw before reaching here.
    recordNegativeFixtureCache(validId);
    return { fixture: null, provenance: "known_nonexistent", negativeCacheHit: false };
  }

  const mapped = mapFixture(data[0], freshness);
  if (!mapped) {
    return { fixture: null, provenance: initial.provenance, negativeCacheHit: false };
  }
  recordTrustedFixtureProvenance([mapped]);
  const updatedProvenance = classifyFixtureProvenanceFromRecord({
    status: mapped.status,
    kickoffIso: mapped.date || null,
  });
  return { fixture: mapped, provenance: updatedProvenance, negativeCacheHit: false };
}

export const getFixtureById = cache(async function getFixtureById(id: number): Promise<Fixture | null> {
  const result = await getFixtureByIdWithProvenance(id);
  return result.fixture;
});

export async function getCompetitionCoverageForLeague(
  leagueId: number,
  seasonYear: number,
): Promise<ExactSeasonCoverageResult> {
  const validLeagueId = parseBoundedPositiveId(leagueId);
  if (!validLeagueId) {
    return { status: "unknown", seasonYear, coverage: null, reason: "invalid_input" };
  }
  try {
    const { competitions } = await getCompetitionCatalog();
    return resolveExactSeasonCoverage(competitions, validLeagueId, seasonYear);
  } catch {
    return { status: "unknown", seasonYear, coverage: null, reason: "catalogue_unavailable" };
  }
}

export async function getFixtureEvents(
  fixtureId: number,
): Promise<{ events: FixtureEvent[]; freshness?: RequestFreshness }> {
  const validId = parseBoundedPositiveId(fixtureId);
  if (!validId) throw new Error("Invalid fixture identifier");
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<NonNullable<ApiFootballFixture["events"]>[number]>(
    "/fixtures/events",
    { fixture: validId },
    30,
    (value) => { freshness = value; },
    isObjectArray,
  );
  return { events: data.map(mapFixtureEvent), freshness };
}

export async function getFixtureStatistics(
  fixtureId: number,
): Promise<{ statistics: FixtureTeamStatistics[]; freshness?: RequestFreshness }> {
  const validId = parseBoundedPositiveId(fixtureId);
  if (!validId) throw new Error("Invalid fixture identifier");
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<NonNullable<ApiFootballFixture["statistics"]>[number]>(
    "/fixtures/statistics",
    { fixture: validId },
    60,
    (value) => { freshness = value; },
    isObjectArray,
  );
  return { statistics: data.map(mapFixtureTeamStatistics), freshness };
}

export async function getFixtureLineups(
  fixtureId: number,
): Promise<{ lineups: FixtureLineup[]; freshness?: RequestFreshness }> {
  const validId = parseBoundedPositiveId(fixtureId);
  if (!validId) throw new Error("Invalid fixture identifier");
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<NonNullable<ApiFootballFixture["lineups"]>[number]>(
    "/fixtures/lineups",
    { fixture: validId },
    120,
    (value) => { freshness = value; },
    isObjectArray,
  );
  return { lineups: data.map(mapFixtureLineup), freshness };
}

export async function getFixturePlayers(
  fixtureId: number,
): Promise<{ players: FixturePlayerStatistics[]; freshness?: RequestFreshness }> {
  const validId = parseBoundedPositiveId(fixtureId);
  if (!validId) throw new Error("Invalid fixture identifier");
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<NonNullable<ApiFootballFixture["players"]>[number]>(
    "/fixtures/players",
    { fixture: validId },
    60,
    (value) => { freshness = value; },
    isObjectArray,
  );
  return { players: data.map(mapFixturePlayerStatistics), freshness };
}

export async function getFixtureHeadToHead(
  homeTeamId: number,
  awayTeamId: number,
  last = H2H_DEFAULT_LIMIT,
): Promise<{ fixtures: Fixture[]; freshness?: RequestFreshness; h2hPair: string; limit: number }> {
  const h2hPair = canonicalH2hPair(homeTeamId, awayTeamId);
  const clampedLimit = Math.max(1, Math.min(H2H_MAX_LIMIT, Math.floor(last)));
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<ApiFootballFixture>(
    "/fixtures/headtohead",
    { h2h: h2hPair, last: clampedLimit },
    21600,
    (value) => { freshness = value; },
    isObjectArray,
  );
  return {
    fixtures: validFixtures(data, freshness),
    freshness,
    h2hPair,
    limit: clampedLimit,
  };
}

export async function getFixturesByIds(ids: number[]): Promise<Fixture[]> {
  if (process.env.API_FOOTBALL_FIXTURE_BATCHING_ENABLED?.trim().toLowerCase() !== "true") {
    throw new Error("Fixture batching is disabled until subscription support is verified");
  }
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<ApiFootballFixture>("/fixtures", { ids: fixtureIdsParameter(ids) }, FOOTBALL_DATA_MODE === "current" ? 60 : 900, (value) => { freshness = value; });
  return validFixtures(data, freshness);
}

export async function getFootballLeagueCatalog(): Promise<LeagueCatalogItem[]> {
  const data = await apiGet<ApiLeagueEnvelope>(
    "/leagues",
    { current: "true" },
    86400,
  );

  return data
    .map(mapLeague)
    .filter((item): item is LeagueCatalogItem => item !== null)
    .sort((a, b) => {
      const country = a.country.name.localeCompare(b.country.name);
      return country !== 0 ? country : a.name.localeCompare(b.name);
    });
}

export async function resolveLeague(routeKey: string): Promise<LeagueCatalogItem | null> {
  const catalog = await getFootballLeagueCatalog();

  const exact = catalog.find((item) => item.routeKey === routeKey);
  if (exact) return exact;

  const idMatch = routeKey.match(/-(\d+)$/);
  if (idMatch) {
    const id = Number(idMatch[1]);
    const byId = catalog.find((item) => item.id === id);
    if (byId) return byId;
  }

  return catalog.find((item) => slugify(item.name) === routeKey) ?? null;
}

export async function getLeagueMetadata(routeKey: string): Promise<LeagueMetadata | null> {
  return resolveLeague(routeKey);
}

async function getLeagueTeamsFor(ref: LeagueCatalogItem): Promise<TeamProfile[]> {
  const data = await apiGet<ApiTeam>(
    "/teams",
    { league: ref.id, season: ref.season.year },
    86400,
  );
  return data.map(mapTeam).filter((team): team is TeamProfile => team !== null);
}

async function getLeagueFixturesFor(ref: LeagueCatalogItem): Promise<Fixture[]> {
  const today = footballQueryDate();
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<ApiFootballFixture>(
    "/fixtures",
    {
      league: ref.id,
      season: ref.season.year,
      from: shiftDate(today, -14),
      to: shiftDate(today, 30),
      timezone: TIMEZONE,
    },
    43200,
    (value) => { freshness = value; },
  );
  return validFixtures(data, freshness);
}

async function getStandingsFor(ref: LeagueCatalogItem): Promise<StandingRow[]> {
  if (!ref.season.coverage.standings) return [];

  const data = await apiGet<{ league: { standings: ApiStanding[][] } }>(
    "/standings",
    { league: ref.id, season: ref.season.year },
    43200,
  );

  const tables = data[0]?.league.standings ?? [];
  const record = (value: ApiStandingRecord | null | undefined): StandingRecord => ({
    played: value?.played ?? null,
    win: value?.win ?? null,
    draw: value?.draw ?? null,
    lose: value?.lose ?? null,
    goalsFor: value?.goals?.for ?? null,
    goalsAgainst: value?.goals?.against ?? null,
  });
  return tables
    .flat()
    .filter((row) => validPositiveId(row?.team?.id) && validName(row?.team?.name))
    .map((row) => ({
      rank: row.rank,
      team: row.team,
      points: row.points,
      goalsDiff: row.goalsDiff,
      group: row.group ?? null,
      form: row.form ?? null,
      status: row.status ?? null,
      description: row.description ?? null,
      played: row.all?.played ?? null,
      win: row.all?.win ?? null,
      draw: row.all?.draw ?? null,
      lose: row.all?.lose ?? null,
      goalsFor: row.all?.goals?.for ?? null,
      goalsAgainst: row.all?.goals?.against ?? null,
      home: record(row.home),
      away: record(row.away),
      update: row.update ?? null,
    }));
}

function validSeason(value: number): boolean {
  return Number.isInteger(value) && value >= 1900 && value <= 2200;
}

function rankingEndpoint(category: PlayerRankingCategory): string {
  return `/players/${category}`;
}

export function normalizeStandingGroups(tables: ApiStanding[][]): StandingGroup[] {
  return tables.map((table, index) => {
    const rows = table
      .filter((row) => validPositiveId(row?.team?.id) && validName(row?.team?.name) && Number.isInteger(row.rank) && row.rank > 0)
      .map((row) => {
        const record = (value: ApiStandingRecord | null | undefined): StandingRecord => ({
          played: value?.played ?? null,
          win: value?.win ?? null,
          draw: value?.draw ?? null,
          lose: value?.lose ?? null,
          goalsFor: value?.goals?.for ?? null,
          goalsAgainst: value?.goals?.against ?? null,
        });
        const overall = record(row.all);
        return {
          rank: row.rank,
          team: row.team,
          points: row.points ?? null,
          goalsDiff: row.goalsDiff ?? null,
          group: row.group ?? null,
          form: row.form ?? null,
          status: row.status ?? null,
          description: row.description ?? null,
          played: overall.played,
          win: overall.win,
          draw: overall.draw,
          lose: overall.lose,
          goalsFor: overall.goalsFor,
          goalsAgainst: overall.goalsAgainst,
          home: record(row.home),
          away: record(row.away),
          update: row.update ?? null,
        } satisfies StandingRow;
      });
    return { name: rows[0]?.group?.trim() || `Standings${tables.length > 1 ? ` ${index + 1}` : ""}`, rows };
  }).filter((group) => group.rows.length > 0);
}

export async function getCompetitionStandings(
  leagueId: number,
  season: number,
  covered = true,
): Promise<CompetitionStandings> {
  if (!validPositiveId(leagueId) || !validSeason(season)) throw new Error("Invalid standings league or season");
  if (!covered) return { groups: [], leagueId, season };
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<{ league?: { id?: number; season?: number; standings?: ApiStanding[][] } }>(
    "/standings",
    { league: leagueId, season },
    21600,
    (value) => { freshness = value; },
  );
  const envelope = data.find((item) => item?.league?.id === leagueId && item.league.season === season);
  return { groups: normalizeStandingGroups(envelope?.league?.standings ?? []), freshness, leagueId, season };
}

export function normalizePlayerRankings(
  response: ApiPlayerRanking[],
  leagueId: number,
  season: number,
): PlayerRankingEntry[] {
  return response.flatMap((item, index) => {
    const player = item.player;
    if (!validPositiveId(player?.id) || !validName(player?.name)) return [];
    const statistic = item.statistics?.find((entry) => entry.league?.id === leagueId && entry.league?.season === season);
    if (!statistic || !validPositiveId(statistic.team?.id) || !validName(statistic.team?.name)) return [];
    const playerName = player.name as string;
    const teamName = statistic.team.name as string;
    return [{
      rank: index + 1,
      player: { id: player.id, name: playerName, photo: player.photo ?? null },
      team: { id: statistic.team.id, name: teamName, logo: statistic.team.logo ?? null },
      appearances: statistic.games?.appearences ?? statistic.games?.appearances ?? null,
      minutes: statistic.games?.minutes ?? null,
      goals: statistic.goals?.total ?? null,
      assists: statistic.goals?.assists ?? null,
      penaltyGoals: statistic.penalty?.scored ?? null,
      yellowCards: statistic.cards?.yellow ?? null,
      yellowRedCards: statistic.cards?.yellowred ?? null,
      redCards: statistic.cards?.red ?? null,
    }];
  });
}

export async function getCompetitionPlayerRankings(
  leagueId: number,
  season: number,
  category: PlayerRankingCategory,
  covered = true,
): Promise<PlayerRankings> {
  if (!validPositiveId(leagueId) || !validSeason(season)) throw new Error("Invalid player ranking league or season");
  if (!["topscorers", "topassists", "topyellowcards", "topredcards"].includes(category)) {
    throw new Error("Invalid player ranking category");
  }
  if (!covered) return { category, entries: [], leagueId, season };
  let freshness: RequestFreshness | undefined;
  const data = await apiGet<ApiPlayerRanking>(
    rankingEndpoint(category),
    { league: leagueId, season },
    21600,
    (value) => { freshness = value; },
  );
  return { category, entries: normalizePlayerRankings(data, leagueId, season), freshness, leagueId, season };
}

export async function getLeagueTeams(routeKey: string): Promise<TeamProfile[]> {
  const ref = await resolveLeague(routeKey);
  return ref ? getLeagueTeamsFor(ref) : [];
}

export async function getLeagueFixtures(routeKey: string): Promise<Fixture[]> {
  const ref = await resolveLeague(routeKey);
  return ref ? getLeagueFixturesFor(ref) : [];
}

export async function getStandings(routeKey: string): Promise<StandingRow[]> {
  const ref = await resolveLeague(routeKey);
  return ref ? getStandingsFor(ref) : [];
}

export async function getLeagueSnapshot(routeKey: string): Promise<LeagueDataSnapshot | null> {
  const ref = await resolveLeague(routeKey);
  if (!ref) return null;

  const [teams, standings, fixtures] = await Promise.all([
    getLeagueTeamsFor(ref),
    getStandingsFor(ref),
    getLeagueFixturesFor(ref),
  ]);

  return {
    slug: routeKey,
    season: ref.season.year,
    generatedAt: new Date().toISOString(),
    metadata: ref,
    teams,
    standings,
    fixtures,
  };
}

export async function searchTeams(query: string): Promise<TeamProfile[]> {
  const search = query.trim();
  if (search.length < 3 || search.length > 80) return [];

  const data = await apiGet<ApiTeam>("/teams", { search }, 86400);
  return data
    .map(mapTeam)
    .filter((team): team is TeamProfile => team !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getTeamBySlug(slug: string): Promise<TeamProfile | null> {
  if (!slug || slug.length > 120) return null;
  const idMatch = slug.match(/-(\d+)$/);
  const id = idMatch ? Number(idMatch[1]) : null;
  const hasValidId = Number.isSafeInteger(id) && Number(id) > 0 && Number(id) <= 2_147_483_647;
  const search = slug.replace(/-\d+$/, "").replace(/-/g, " ");
  if (!hasValidId && (search.length < 3 || search.length > 80)) return null;
  const data = await apiGet<ApiTeam>("/teams", hasValidId ? { id: Number(id) } : { search }, 43200);
  const teams = data
    .map(mapTeam)
    .filter((team): team is TeamProfile => team !== null);

  return hasValidId
    ? teams.find((team) => team.id === id) ?? null
    : teams.find((team) => slugify(team.name) === slug) ?? null;
}

export async function getTeamFixtures(teamId: number): Promise<Fixture[]> {
  const params = FOOTBALL_DATA_MODE === "free"
    ? { team: teamId, season: FOOTBALL_FREE_SEASON, last: 8, timezone: TIMEZONE }
    : { team: teamId, next: 8, timezone: TIMEZONE };

  let freshness: RequestFreshness | undefined;
  const data = await apiGet<ApiFootballFixture>(
    "/fixtures",
    params,
    1800,
    (value) => { freshness = value; },
  );
  return validFixtures(data, freshness);
}

export type PlayerProfile = {
  id: number; name: string; firstname: string | null; lastname: string | null;
  age: number | null; birth: { date: string | null; place: string | null; country: string | null };
  nationality: string | null; height: string | null; weight: string | null; injured: boolean | null; photo: string | null;
};
export type PlayerSeasonStatistic = {
  team: { id: number; name: string; logo: string | null };
  league: { id: number; name: string; country: string | null; logo: string | null; season: number };
  games: { appearances: number | null; lineups: number | null; minutes: number | null; position: string | null; rating: string | null };
  goals: { total: number | null; assists: number | null };
  cards: { yellow: number | null; yellowRed: number | null; red: number | null };
  raw: Record<string, unknown>;
};
export type CareerTeam = { id: number; name: string; logo: string | null; seasons: number[] };
export type Trophy = { league: string; country: string | null; season: string; place: string };
export type InjuryRecord = { league: string | null; team: string | null; fixtureId: number | null; type: string | null; reason: string | null; date: string | null };
export type PlayerDetailSection = "overview" | "trophies" | "injuries";
export type PlayerDetail = { player: PlayerProfile; statistics: PlayerSeasonStatistic[]; careerTeams: CareerTeam[]; trophies: Trophy[]; injuries: InjuryRecord[]; season: number; section: PlayerDetailSection };
export type SquadPlayer = { id: number; name: string; age: number | null; number: number | null; position: string | null; photo: string | null };
export type CoachProfile = { id: number; name: string; firstname: string | null; lastname: string | null; age: number | null; nationality: string | null; photo: string | null };
export type TransferRecord = { player: { id: number; name: string }; date: string | null; type: string | null; from: { id: number | null; name: string | null }; to: { id: number | null; name: string | null } };
export type TeamDetailSection = "squad" | "coaches" | "transfers" | "statistics" | "injuries";
export type TeamExtendedData = { squad: SquadPlayer[]; coaches: CoachProfile[]; transfers: TransferRecord[]; injuries: InjuryRecord[]; statistics: Record<string, unknown> | null; section: TeamDetailSection };

const objectValue = (value: unknown): Record<string, unknown> | null => typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
const nullableText = (value: unknown): string | null => typeof value === "string" && value.trim() ? value : null;
const nullableNumber = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;

function mapPlayer(value: unknown): PlayerProfile | null {
  const item = objectValue(value);
  if (!item || !validPositiveId(item.id) || !validName(item.name)) return null;
  const birth = objectValue(item.birth);
  return { id: item.id, name: item.name as string, firstname: nullableText(item.firstname), lastname: nullableText(item.lastname), age: nullableNumber(item.age), birth: { date: nullableText(birth?.date), place: nullableText(birth?.place), country: nullableText(birth?.country) }, nationality: nullableText(item.nationality), height: nullableText(item.height), weight: nullableText(item.weight), injured: typeof item.injured === "boolean" ? item.injured : null, photo: nullableText(item.photo) };
}

function mapSeasonStatistic(value: unknown): PlayerSeasonStatistic | null {
  const item = objectValue(value); const team = objectValue(item?.team); const league = objectValue(item?.league);
  if (!item || !validPositiveId(team?.id) || !validName(team?.name) || !validPositiveId(league?.id) || !validName(league?.name) || !Number.isInteger(league?.season)) return null;
  const games = objectValue(item.games); const goals = objectValue(item.goals); const cards = objectValue(item.cards);
  return { team: { id: team.id, name: team.name as string, logo: nullableText(team.logo) }, league: { id: league.id, name: league.name as string, country: nullableText(league.country), logo: nullableText(league.logo), season: Number(league.season) }, games: { appearances: nullableNumber(games?.appearences ?? games?.appearances), lineups: nullableNumber(games?.lineups), minutes: nullableNumber(games?.minutes), position: nullableText(games?.position), rating: nullableText(games?.rating) }, goals: { total: nullableNumber(goals?.total), assists: nullableNumber(goals?.assists) }, cards: { yellow: nullableNumber(cards?.yellow), yellowRed: nullableNumber(cards?.yellowred), red: nullableNumber(cards?.red) }, raw: item };
}

export async function searchPlayers(query: string): Promise<PlayerProfile[]> {
  const search = query.trim(); if (search.length < 4 || search.length > 80) return [];
  const data = await apiGet<Record<string, unknown>>("/players/profiles", { search, page: 1 }, 604800);
  return data.map((item) => mapPlayer(item.player ?? item)).filter((item): item is PlayerProfile => item !== null);
}

export async function getPlayerDetail(playerId: number, season: number, section: PlayerDetailSection = "overview"): Promise<PlayerDetail | null> {
  if (!validPositiveId(playerId) || !validSeason(season)) throw new Error("Invalid player or season");
  if (!["overview", "trophies", "injuries"].includes(section)) throw new Error("Invalid player detail section");
  const [players, career, trophies, injuries] = await Promise.all([
    apiGet<Record<string, unknown>>("/players", { id: playerId, season }, 43200),
    apiGet<Record<string, unknown>>("/players/teams", { player: playerId }, 604800),
    section === "trophies" ? apiGet<Record<string, unknown>>("/trophies", { player: playerId }, 86400) : Promise.resolve([]),
    section === "injuries" ? apiGet<Record<string, unknown>>("/injuries", { player: playerId, season }, 14400) : Promise.resolve([]),
  ]);
  const playerEnvelope = players.find((item) => mapPlayer(item.player)?.id === playerId);
  const player = mapPlayer(playerEnvelope?.player); if (!player) return null;
  const statistics = Array.isArray(playerEnvelope?.statistics) ? playerEnvelope.statistics.map(mapSeasonStatistic).filter((item): item is PlayerSeasonStatistic => item !== null && item.league.season === season) : [];
  const careerTeams: CareerTeam[] = career.flatMap((entry) => { const team = objectValue(entry.team); const seasons = Array.isArray(entry.seasons) ? entry.seasons.filter((value): value is number => Number.isInteger(value)) : []; return validPositiveId(team?.id) && validName(team?.name) ? [{ id: team.id, name: team.name as string, logo: nullableText(team.logo), seasons }] : []; });
  const trophyRows: Trophy[] = trophies.flatMap((entry) => validName(entry.league) && validName(entry.season) && validName(entry.place) ? [{ league: entry.league as string, country: nullableText(entry.country), season: entry.season as string, place: entry.place as string }] : []);
  return { player, statistics, careerTeams, trophies: trophyRows, injuries: injuries.map(mapInjury).filter((item): item is InjuryRecord => item !== null), season, section };
}

function mapInjury(value: unknown): InjuryRecord | null {
  const item = objectValue(value); if (!item) return null; const league = objectValue(item.league); const team = objectValue(item.team); const fixture = objectValue(item.fixture); const player = objectValue(item.player);
  return { league: nullableText(league?.name), team: nullableText(team?.name), fixtureId: nullableNumber(fixture?.id), type: nullableText(player?.type ?? item.type), reason: nullableText(player?.reason ?? item.reason), date: nullableText(fixture?.date ?? item.date) };
}

export async function getTeamExtendedData(teamId: number, league?: number, season?: number, section: TeamDetailSection = "squad"): Promise<TeamExtendedData> {
  if (!validPositiveId(teamId)) throw new Error("Invalid team");
  if (!["squad", "coaches", "transfers", "statistics", "injuries"].includes(section)) throw new Error("Invalid team detail section");
  const contextValid = league !== undefined && season !== undefined && validPositiveId(league) && validSeason(season);
  const [squads, coaches, transfers, injuries, statistics] = await Promise.all([
    section === "squad" ? apiGet<Record<string, unknown>>("/players/squads", { team: teamId }, 604800) : Promise.resolve([]),
    section === "coaches" ? apiGet<Record<string, unknown>>("/coachs", { team: teamId }, 604800) : Promise.resolve([]),
    section === "transfers" ? apiGet<Record<string, unknown>>("/transfers", { team: teamId }, 86400) : Promise.resolve([]),
    section === "injuries" && contextValid ? apiGet<Record<string, unknown>>("/injuries", { team: teamId, league, season }, 14400) : Promise.resolve([]),
    section === "statistics" && contextValid ? apiGet<Record<string, unknown>>("/teams/statistics", { team: teamId, league, season }, 43200, undefined, isObjectArray, { normalizeResponse: (response) => objectValue(response) ? [response] : [] }) : Promise.resolve([]),
  ]);
  const squad = squads.flatMap((entry) => Array.isArray(entry.players) ? entry.players : []).map((entry) => { const player = objectValue(entry); return player && validPositiveId(player.id) && validName(player.name) ? { id: player.id, name: player.name, age: nullableNumber(player.age), number: nullableNumber(player.number), position: nullableText(player.position), photo: nullableText(player.photo) } : null; }).filter((item): item is SquadPlayer => item !== null);
  const coachRows = coaches.map((entry) => ({ id: nullableNumber(entry.id), name: nullableText(entry.name), firstname: nullableText(entry.firstname), lastname: nullableText(entry.lastname), age: nullableNumber(entry.age), nationality: nullableText(entry.nationality), photo: nullableText(entry.photo) })).filter((item): item is CoachProfile => item.id !== null && item.name !== null).map((item) => ({ ...item, id: item.id as number, name: item.name as string }));
  const transferRows: TransferRecord[] = transfers.flatMap((entry) => { const player = objectValue(entry.player); const updates = Array.isArray(entry.update) ? entry.update : Array.isArray(entry.transfers) ? entry.transfers : []; if (!validPositiveId(player?.id) || !validName(player?.name)) return []; const playerId = player.id; const playerName = player.name as string; return updates.flatMap((raw) => { const transfer = objectValue(raw); const teams = objectValue(transfer?.teams); const from = objectValue(teams?.in ?? teams?.from); const to = objectValue(teams?.out ?? teams?.to); return [{ player: { id: playerId, name: playerName }, date: nullableText(transfer?.date), type: nullableText(transfer?.type), from: { id: nullableNumber(from?.id), name: nullableText(from?.name) }, to: { id: nullableNumber(to?.id), name: nullableText(to?.name) } }]; }); });
  return { squad, coaches: coachRows, transfers: transferRows, injuries: injuries.map(mapInjury).filter((item): item is InjuryRecord => item !== null), statistics: statistics[0] ?? null, section };
}

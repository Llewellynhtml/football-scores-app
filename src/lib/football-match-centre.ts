import type {
  Fixture,
  FixtureEvent,
  FixtureLineup,
  FixtureLineupPlayer,
  FixturePlayerPerformance,
  FixturePlayerStatistics,
  FixtureTeamStatistics,
  LeagueCoverage,
} from "@/lib/football";
import type { Competition } from "@/lib/football-catalogue";
import type { RequestFreshness } from "@/lib/football-request";
import { describeFixtureStatus } from "@/lib/football-status";

export type MatchFreshnessState = "fresh" | "stale" | "unavailable";

export type MatchDataFreshness = {
  /** Provider source-update timestamp ONLY when genuinely supplied by upstream. Never fabricated. */
  providerSourceUpdatedAt: string | null;
  /** Actual successful provider retrieval / persistent-cache write timestamp, or null when unavailable. */
  dataFetchedAt: string | null;
  /** Server API response timestamp (never shown as provider data retrieval time). */
  apiRespondedAt: string | null;
  state: MatchFreshnessState;
  source: "provider" | "persistent-cache" | "unknown";
  staleUntil: string | null;
};

export function buildMatchDataFreshness(
  requestFreshness: RequestFreshness | null | undefined,
  apiRespondedAt: string | null = null,
): MatchDataFreshness {
  if (!requestFreshness) {
    return {
      providerSourceUpdatedAt: null,
      dataFetchedAt: null,
      apiRespondedAt,
      state: "fresh",
      source: "unknown",
      staleUntil: null,
    };
  }
  const parsedUpdatedAt =
    typeof requestFreshness.updatedAt === "string" && Number.isFinite(Date.parse(requestFreshness.updatedAt))
      ? new Date(Date.parse(requestFreshness.updatedAt)).toISOString()
      : null;
  return {
    providerSourceUpdatedAt: null,
    dataFetchedAt: parsedUpdatedAt,
    apiRespondedAt,
    state: requestFreshness.state === "stale" ? "stale" : "fresh",
    source: requestFreshness.source,
    staleUntil: requestFreshness.staleUntil ?? null,
  };
}

export type BundledFieldState = "present_populated" | "present_empty" | "absent" | "malformed";

export type FixtureBundledDataState = {
  events: BundledFieldState;
  statistics: BundledFieldState;
  lineups: BundledFieldState;
  players: BundledFieldState;
};

export type ExactSeasonCoverageResult = {
  status: "known" | "unknown";
  seasonYear: number;
  coverage: LeagueCoverage | null;
  reason: "exact_season_match" | "season_missing" | "competition_missing" | "catalogue_unavailable" | "invalid_input" | "coverage_incomplete";
};

function hasCompleteFixtureCoverage(coverage: unknown): coverage is LeagueCoverage {
  if (!coverage || typeof coverage !== "object") return false;
  const f = (coverage as { fixtures?: Record<string, unknown> }).fixtures;
  if (!f || typeof f !== "object") return false;
  return (
    typeof f.events === "boolean"
    && typeof f.lineups === "boolean"
    && typeof f.statistics_fixtures === "boolean"
    && typeof f.statistics_players === "boolean"
  );
}

/**
 * Resolves competition coverage strictly for the fixture's exact competition and season.
 * Never substitutes another season (e.g. current or first season) when the requested season is absent.
 */
export function resolveExactSeasonCoverage(
  competitions: Competition[],
  leagueId: number,
  seasonYear: number,
): ExactSeasonCoverageResult {
  if (!parseBoundedPositiveId(leagueId) || !Number.isInteger(seasonYear) || seasonYear < 1900 || seasonYear > 2100) {
    return { status: "unknown", seasonYear, coverage: null, reason: "invalid_input" };
  }
  const competition = competitions.find((item) => item.id === leagueId);
  if (!competition) {
    return { status: "unknown", seasonYear, coverage: null, reason: "competition_missing" };
  }
  const exactSeason = competition.seasons.find((s) => s.year === seasonYear);
  if (!exactSeason) {
    return { status: "unknown", seasonYear, coverage: null, reason: "season_missing" };
  }
  if (!hasCompleteFixtureCoverage(exactSeason.coverage)) {
    return { status: "unknown", seasonYear, coverage: null, reason: "coverage_incomplete" };
  }
  return {
    status: "known",
    seasonYear,
    coverage: exactSeason.coverage,
    reason: "exact_season_match",
  };
}

export const MATCH_CENTRE_TABS = ["summary", "statistics", "lineups", "players", "h2h"] as const;
export type MatchCentreTabId = (typeof MATCH_CENTRE_TABS)[number];

export function parseMatchCentreTab(raw?: string | null): MatchCentreTabId {
  const normalized = (raw ?? "").trim().toLowerCase();
  if ((MATCH_CENTRE_TABS as readonly string[]).includes(normalized)) {
    return normalized as MatchCentreTabId;
  }
  return "summary";
}

export const BOUNDED_MAX_PROVIDER_ID = 2_147_483_647;
export const H2H_DEFAULT_LIMIT = 10;
export const H2H_MAX_LIMIT = 10;

export function parseBoundedPositiveId(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw >= 1 && raw <= BOUNDED_MAX_PROVIDER_ID ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!/^\d{1,10}$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= BOUNDED_MAX_PROVIDER_ID ? parsed : null;
  }
  return null;
}

export function canonicalH2hPair(teamA: number, teamB: number): string {
  const idA = parseBoundedPositiveId(teamA);
  const idB = parseBoundedPositiveId(teamB);
  if (!idA || !idB || idA === idB) {
    throw new Error("Head-to-head requires two distinct positive bounded team identifiers");
  }
  return `${Math.min(idA, idB)}-${Math.max(idA, idB)}`;
}

/* -------------------------------------------------------------------------- */
/* 1. Match Events & Timeline Normalization                                   */
/* -------------------------------------------------------------------------- */

export type MatchEventCategory =
  | "goal"
  | "own_goal"
  | "penalty_goal"
  | "missed_penalty"
  | "yellow_card"
  | "second_yellow_card"
  | "red_card"
  | "substitution"
  | "var"
  | "disallowed_goal"
  | "penalty_shootout"
  | "other";

export type MatchEventPeriod = "1H" | "2H" | "ET" | "PEN" | "UNKNOWN";

export type NormalizedMatchEvent = {
  key: string;
  fingerprint: string;
  occurrenceIndex: number;
  category: MatchEventCategory;
  categoryLabel: string;
  period: MatchEventPeriod;
  /** True when period grouping was derived from elapsed minutes rather than an explicit provider period field. */
  periodDerived: boolean;
  elapsed: number | null;
  extra: number | null;
  minuteLabel: string;
  teamSide: "home" | "away" | "neutral";
  team: { id: number | null; name: string | null; logo: string | null };
  player: { id: number | null; name: string | null };
  assist: { id: number | null; name: string | null };
  rawType: string | null;
  detail: string | null;
  comments: string | null;
};

export type EventCorrectionDiff = {
  added: number;
  removed: number;
  changed: boolean;
};

const PERIOD_SORT_RANK: Record<MatchEventPeriod, number> = {
  "1H": 1,
  "2H": 2,
  ET: 3,
  PEN: 4,
  UNKNOWN: 5,
};

function classifyMatchEvent(
  event: FixtureEvent,
  fixtureStatus?: string | null,
): { category: MatchEventCategory; label: string; isExplicitShootout: boolean } {
  const rawType = (event.type ?? "").trim().toLowerCase();
  const detail = (event.detail ?? "").trim().toLowerCase();
  const comments = (event.comments ?? "").trim().toLowerCase();
  const elapsed = event.time.elapsed;
  const statusCode = (fixtureStatus ?? "").trim().toUpperCase();

  // Never treat elapsed > 120 alone as definitive proof of a penalty shootout.
  // Require explicit shootout text in comments/detail OR explicit shootout match context with penalty detail.
  const hasExplicitShootoutText =
    comments.includes("penalty shootout")
    || comments.includes("shootout")
    || detail.includes("shootout");
  const hasShootoutMatchContext =
    (statusCode === "PEN" || statusCode === "P")
    && rawType === "goal"
    && detail.includes("penalty")
    && elapsed !== null
    && elapsed >= 120;
  const isExplicitShootout = hasExplicitShootoutText || hasShootoutMatchContext;

  if (rawType === "goal") {
    if (isExplicitShootout) {
      if (detail.includes("missed")) return { category: "penalty_shootout", label: "Shootout Miss", isExplicitShootout: true };
      return { category: "penalty_shootout", label: "Shootout Goal", isExplicitShootout: true };
    }
    if (detail.includes("own goal")) return { category: "own_goal", label: "Own Goal", isExplicitShootout: false };
    if (detail.includes("missed penalty")) return { category: "missed_penalty", label: "Missed Penalty", isExplicitShootout: false };
    if (detail.includes("penalty")) return { category: "penalty_goal", label: "Penalty Goal", isExplicitShootout: false };
    return { category: "goal", label: "Goal", isExplicitShootout: false };
  }

  if (rawType === "card") {
    if (detail.includes("second yellow")) return { category: "second_yellow_card", label: "Second Yellow Card", isExplicitShootout: false };
    if (detail.includes("red")) return { category: "red_card", label: "Red Card", isExplicitShootout: false };
    if (detail.includes("yellow")) return { category: "yellow_card", label: "Yellow Card", isExplicitShootout: false };
    return { category: "other", label: event.detail?.trim() || "Card", isExplicitShootout: false };
  }

  if (rawType === "subst" || rawType === "substitution") {
    return { category: "substitution", label: "Substitution", isExplicitShootout: false };
  }

  if (rawType === "var") {
    if (detail.includes("cancel") || detail.includes("disallow") || comments.includes("disallow")) {
      return { category: "disallowed_goal", label: "Goal Disallowed (VAR)", isExplicitShootout: false };
    }
    return { category: "var", label: event.detail?.trim() ? `VAR · ${event.detail.trim()}` : "VAR Review", isExplicitShootout: false };
  }

  const fallback = [event.type?.trim(), event.detail?.trim()].filter(Boolean).join(" · ") || "Match Event";
  return { category: "other", label: fallback, isExplicitShootout };
}

function classifyEventPeriod(
  elapsed: number | null,
  isExplicitShootout: boolean,
): { period: MatchEventPeriod; derived: boolean } {
  if (isExplicitShootout) return { period: "PEN", derived: false };
  if (elapsed === null || !Number.isFinite(elapsed) || elapsed < 0) return { period: "UNKNOWN", derived: true };
  if (elapsed <= 45) return { period: "1H", derived: true };
  if (elapsed <= 90) return { period: "2H", derived: true };
  if (elapsed <= 120) return { period: "ET", derived: true };
  // Elapsed > 120 without explicit shootout evidence: do NOT fabricate penalty shootout!
  return { period: "UNKNOWN", derived: true };
}

export function formatEventMinute(elapsed: number | null, extra: number | null, period: MatchEventPeriod): string {
  if (period === "PEN") {
    return "PEN";
  }
  if (elapsed === null || !Number.isFinite(elapsed)) return "—";
  if (extra !== null && Number.isFinite(extra) && extra > 0) {
    return `${elapsed}+${extra}'`;
  }
  return `${elapsed}'`;
}

function eventFingerprint(event: FixtureEvent): string {
  return [
    event.time.elapsed ?? "null",
    event.time.extra ?? "null",
    event.team.id ?? (event.team.name ?? "").trim().toLowerCase(),
    event.player.id ?? (event.player.name ?? "").trim().toLowerCase(),
    event.assist.id ?? (event.assist.name ?? "").trim().toLowerCase(),
    (event.type ?? "").trim().toLowerCase(),
    (event.detail ?? "").trim().toLowerCase(),
    (event.comments ?? "").trim().toLowerCase(),
  ].join("|");
}

/**
 * Non-destructive event normalization: preserves every event occurrence supplied by the
 * authoritative provider snapshot (never silently dropping identical same-minute events when
 * no reliable provider event ID exists) and maintains original relative order for equal timestamps.
 */
export function normalizeFixtureEvents(
  events: FixtureEvent[],
  homeTeamId: number | null,
  awayTeamId: number | null,
  fixtureStatus?: string | null,
): NormalizedMatchEvent[] {
  const occurrenceCounts = new Map<string, number>();
  const normalized: Array<NormalizedMatchEvent & { originalIndex: number }> = [];

  for (let index = 0; index < events.length; index += 1) {
    const raw = events[index];
    if (!raw || typeof raw !== "object") continue;

    const fingerprint = eventFingerprint(raw);
    const occurrenceIndex = occurrenceCounts.get(fingerprint) ?? 0;
    occurrenceCounts.set(fingerprint, occurrenceIndex + 1);

    const { category, label, isExplicitShootout } = classifyMatchEvent(raw, fixtureStatus);
    const elapsed = typeof raw.time?.elapsed === "number" && Number.isFinite(raw.time.elapsed) ? raw.time.elapsed : null;
    const extra = typeof raw.time?.extra === "number" && Number.isFinite(raw.time.extra) && raw.time.extra > 0 ? raw.time.extra : null;
    const { period, derived: periodDerived } = classifyEventPeriod(elapsed, isExplicitShootout);
    const teamId = raw.team?.id ?? null;
    const teamSide: "home" | "away" | "neutral" =
      teamId !== null && homeTeamId !== null && teamId === homeTeamId
        ? "home"
        : teamId !== null && awayTeamId !== null && teamId === awayTeamId
          ? "away"
          : "neutral";

    normalized.push({
      key: `${fingerprint}#${occurrenceIndex}`,
      fingerprint,
      occurrenceIndex,
      category,
      categoryLabel: label,
      period,
      periodDerived,
      elapsed,
      extra,
      minuteLabel: formatEventMinute(elapsed, extra, period),
      teamSide,
      team: {
        id: teamId,
        name: raw.team?.name?.trim() || null,
        logo: raw.team?.logo?.trim() || null,
      },
      player: {
        id: raw.player?.id ?? null,
        name: raw.player?.name?.trim() || null,
      },
      assist: {
        id: raw.assist?.id ?? null,
        name: raw.assist?.name?.trim() || null,
      },
      rawType: raw.type?.trim() || null,
      detail: raw.detail?.trim() || null,
      comments: raw.comments?.trim() || null,
      originalIndex: index,
    });
  }

  normalized.sort((a, b) => {
    const periodDelta = PERIOD_SORT_RANK[a.period] - PERIOD_SORT_RANK[b.period];
    if (periodDelta !== 0) return periodDelta;
    const elapsedA = a.elapsed ?? Number.POSITIVE_INFINITY;
    const elapsedB = b.elapsed ?? Number.POSITIVE_INFINITY;
    if (elapsedA !== elapsedB) return elapsedA - elapsedB;
    const extraA = a.extra ?? 0;
    const extraB = b.extra ?? 0;
    if (extraA !== extraB) return extraA - extraB;
    return a.originalIndex - b.originalIndex;
  });

  return normalized.map((entry) => {
    const { originalIndex: _ignored, ...rest } = entry;
    void _ignored;
    return rest;
  });
}

export function reconcileFixtureEvents(
  previousEvents: NormalizedMatchEvent[],
  nextEvents: NormalizedMatchEvent[],
): { events: NormalizedMatchEvent[]; diff: EventCorrectionDiff } {
  const prevCounts = new Map<string, number>();
  const nextCounts = new Map<string, number>();
  for (const e of previousEvents) prevCounts.set(e.fingerprint, (prevCounts.get(e.fingerprint) ?? 0) + 1);
  for (const e of nextEvents) nextCounts.set(e.fingerprint, (nextCounts.get(e.fingerprint) ?? 0) + 1);

  const allKeys = new Set([...prevCounts.keys(), ...nextCounts.keys()]);
  let added = 0;
  let removed = 0;
  for (const fp of allKeys) {
    const prev = prevCounts.get(fp) ?? 0;
    const next = nextCounts.get(fp) ?? 0;
    if (next > prev) added += next - prev;
    if (prev > next) removed += prev - next;
  }
  return {
    events: nextEvents,
    diff: { added, removed, changed: added > 0 || removed > 0 },
  };
}

/* -------------------------------------------------------------------------- */
/* 2. Match Statistics Normalization                                          */
/* -------------------------------------------------------------------------- */

const CANONICAL_STAT_ORDER: ReadonlyArray<{ match: string[]; label: string; isPercentage?: boolean }> = [
  { match: ["ball possession"], label: "Ball Possession", isPercentage: true },
  { match: ["expected_goals", "expected goals", "xg"], label: "Expected Goals (xG)" },
  { match: ["total shots"], label: "Total Shots" },
  { match: ["shots on goal", "shots on target"], label: "Shots on Target" },
  { match: ["shots off goal", "shots off target"], label: "Shots off Target" },
  { match: ["blocked shots"], label: "Blocked Shots" },
  { match: ["shots insidebox", "shots inside box"], label: "Shots Inside Box" },
  { match: ["shots outsidebox", "shots outside box"], label: "Shots Outside Box" },
  { match: ["corner kicks"], label: "Corner Kicks" },
  { match: ["fouls"], label: "Fouls" },
  { match: ["offsides"], label: "Offsides" },
  { match: ["yellow cards"], label: "Yellow Cards" },
  { match: ["red cards"], label: "Red Cards" },
  { match: ["goalkeeper saves"], label: "Goalkeeper Saves" },
  { match: ["total passes"], label: "Total Passes" },
  { match: ["passes accurate", "accurate passes"], label: "Accurate Passes" },
  { match: ["passes %", "pass accuracy"], label: "Pass Accuracy", isPercentage: true },
];

export type NormalizedStatRow = {
  key: string;
  label: string;
  homeDisplay: string;
  awayDisplay: string;
  homeNumeric: number | null;
  awayNumeric: number | null;
  homeBarPercent: number | null;
  awayBarPercent: number | null;
  comparable: boolean;
};

export type NormalizedTeamStatsResult = {
  homeTeamName: string;
  awayTeamName: string;
  rows: NormalizedStatRow[];
  hasAnyValue: boolean;
};

export function parseStatNumeric(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed === "-" || trimmed === "—") return null;
  const withoutPercent = trimmed.endsWith("%") ? trimmed.slice(0, -1).trim() : trimmed;
  if (!/^-?\d+(?:\.\d+)?$/.test(withoutPercent)) return null;
  const numeric = Number(withoutPercent);
  return Number.isFinite(numeric) ? numeric : null;
}

function formatStatDisplay(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "—";
  const trimmed = value.trim();
  return trimmed === "" ? "—" : trimmed;
}

function canonicalStatMeta(rawType: string): { key: string; label: string; rank: number } {
  const lowered = rawType.trim().toLowerCase();
  for (let i = 0; i < CANONICAL_STAT_ORDER.length; i += 1) {
    if (CANONICAL_STAT_ORDER[i].match.includes(lowered)) {
      return { key: CANONICAL_STAT_ORDER[i].match[0], label: CANONICAL_STAT_ORDER[i].label, rank: i };
    }
  }
  return { key: lowered, label: rawType.trim() || "Statistic", rank: CANONICAL_STAT_ORDER.length + 100 };
}

export function normalizeMatchStatistics(
  statistics: FixtureTeamStatistics[],
  home: { id: number; name: string },
  away: { id: number; name: string },
): NormalizedTeamStatsResult {
  const homeBlock =
    statistics.find((s) => s.team.id !== null && s.team.id === home.id)
    ?? statistics.find((s) => s.team.name?.toLowerCase() === home.name.toLowerCase())
    ?? statistics[0];
  const awayBlock =
    statistics.find((s) => s.team.id !== null && s.team.id === away.id)
    ?? statistics.find((s) => s !== homeBlock && s.team.name?.toLowerCase() === away.name.toLowerCase())
    ?? statistics.find((s) => s !== homeBlock);

  const byKey = new Map<
    string,
    {
      key: string;
      label: string;
      rank: number;
      order: number;
      homeRaw: string | number | null;
      awayRaw: string | number | null;
    }
  >();

  let seq = 0;
  for (const stat of homeBlock?.statistics ?? []) {
    const meta = canonicalStatMeta(stat.type);
    const existing = byKey.get(meta.key);
    if (existing) {
      existing.homeRaw = stat.value;
    } else {
      byKey.set(meta.key, {
        key: meta.key,
        label: meta.label,
        rank: meta.rank,
        order: seq++,
        homeRaw: stat.value,
        awayRaw: null,
      });
    }
  }
  for (const stat of awayBlock?.statistics ?? []) {
    const meta = canonicalStatMeta(stat.type);
    const existing = byKey.get(meta.key);
    if (existing) {
      existing.awayRaw = stat.value;
    } else {
      byKey.set(meta.key, {
        key: meta.key,
        label: meta.label,
        rank: meta.rank,
        order: seq++,
        homeRaw: null,
        awayRaw: stat.value,
      });
    }
  }

  const rows: NormalizedStatRow[] = [...byKey.values()]
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.order - b.order))
    .map((entry) => {
      const homeNumeric = parseStatNumeric(entry.homeRaw);
      const awayNumeric = parseStatNumeric(entry.awayRaw);
      const comparable = homeNumeric !== null && awayNumeric !== null && homeNumeric >= 0 && awayNumeric >= 0;
      let homeBarPercent: number | null = null;
      let awayBarPercent: number | null = null;
      if (comparable) {
        const sum = homeNumeric + awayNumeric;
        if (sum === 0) {
          homeBarPercent = 50;
          awayBarPercent = 50;
        } else {
          homeBarPercent = Math.round((homeNumeric / sum) * 100);
          awayBarPercent = 100 - homeBarPercent;
        }
      }
      return {
        key: entry.key,
        label: entry.label,
        homeDisplay: formatStatDisplay(entry.homeRaw),
        awayDisplay: formatStatDisplay(entry.awayRaw),
        homeNumeric,
        awayNumeric,
        homeBarPercent,
        awayBarPercent,
        comparable,
      };
    });

  return {
    homeTeamName: homeBlock?.team.name ?? home.name,
    awayTeamName: awayBlock?.team.name ?? away.name,
    rows,
    hasAnyValue: rows.some((r) => r.homeDisplay !== "—" || r.awayDisplay !== "—"),
  };
}

/* -------------------------------------------------------------------------- */
/* 3. Lineups, Formations & Pitch Grid Parser                                 */
/* -------------------------------------------------------------------------- */

export type SectionAvailabilityState =
  | "available"
  | "not_announced"
  | "not_published"
  | "not_covered"
  | "coverage_unknown"
  | "malformed"
  | "unavailable";

export type PitchPlayerNode = FixtureLineupPlayer & {
  row: number;
  col: number;
  photo: string | null;
  captain: boolean;
};

export type PitchRow = {
  row: number;
  players: PitchPlayerNode[];
};

export type NormalizedTeamLineup = {
  team: { id: number | null; name: string | null; logo: string | null };
  formation: string | null;
  coach: { id: number | null; name: string | null; photo: string | null };
  confirmed: boolean;
  pitchMode: "pitch" | "list-fallback";
  pitchFallbackReason: string | null;
  pitchRows: PitchRow[];
  startXI: Array<FixtureLineupPlayer & { photo: string | null; captain: boolean }>;
  substitutes: Array<FixtureLineupPlayer & { photo: string | null; captain: boolean }>;
};

export function parseGridCoordinate(grid: string | null | undefined): { row: number; col: number } | null {
  if (typeof grid !== "string") return null;
  const match = grid.trim().match(/^([1-8]):([1-8])$/);
  if (!match) return null;
  return { row: Number(match[1]), col: Number(match[2]) };
}

export function buildPlayerMetadataLookup(players: FixturePlayerStatistics[]): Map<number, { photo: string | null; captain: boolean }> {
  const lookup = new Map<number, { photo: string | null; captain: boolean }>();
  for (const team of players) {
    for (const entry of team.players) {
      if (entry.player.id !== null) {
        lookup.set(entry.player.id, {
          photo: entry.player.photo ?? null,
          captain: entry.games.captain === true,
        });
      }
    }
  }
  return lookup;
}

export function normalizeTeamLineup(
  lineup: FixtureLineup,
  playerLookup: Map<number, { photo: string | null; captain: boolean }> = new Map(),
): NormalizedTeamLineup {
  const enrich = (p: FixtureLineupPlayer) => {
    const meta = p.id !== null ? playerLookup.get(p.id) : undefined;
    return {
      ...p,
      photo: meta?.photo ?? null,
      captain: meta?.captain ?? false,
    };
  };

  const startXI = lineup.startXI.map(enrich);
  const substitutes = lineup.substitutes.map(enrich);
  const confirmed = startXI.length >= 11 && startXI.every((p) => Boolean(p.name?.trim()));

  // Validate grid coordinates for pitch rendering (formation-agnostic)
  const usedCoords = new Set<string>();
  const rowMap = new Map<number, PitchPlayerNode[]>();
  let fallbackReason: string | null = null;

  if (startXI.length < 11) {
    fallbackReason = "Incomplete starting XI; displaying accessible list view.";
  } else {
    for (const player of startXI) {
      const coord = parseGridCoordinate(player.grid);
      if (!coord) {
        fallbackReason = "Formation grid coordinates are incomplete or malformed; displaying accessible list view.";
        break;
      }
      const coordKey = `${coord.row}:${coord.col}`;
      if (usedCoords.has(coordKey)) {
        fallbackReason = "Duplicate formation grid positions detected; displaying accessible list view.";
        break;
      }
      usedCoords.add(coordKey);
      const list = rowMap.get(coord.row) ?? [];
      list.push({ ...player, row: coord.row, col: coord.col });
      rowMap.set(coord.row, list);
    }
    if (!fallbackReason && rowMap.size < 2) {
      fallbackReason = "Insufficient formation rows for pitch layout; displaying accessible list view.";
    }
  }

  const pitchRows: PitchRow[] = fallbackReason
    ? []
    : [...rowMap.entries()]
        .sort(([a], [b]) => a - b)
        .map(([row, players]) => ({
          row,
          players: players.sort((a, b) => a.col - b.col),
        }));

  return {
    team: lineup.team,
    formation: lineup.formation?.trim() || null,
    coach: lineup.coach,
    confirmed,
    pitchMode: fallbackReason ? "list-fallback" : "pitch",
    pitchFallbackReason: fallbackReason,
    pitchRows,
    startXI,
    substitutes,
  };
}

export function resolveSectionAvailability(args: {
  section: "events" | "statistics" | "lineups" | "players";
  fixtureStatus: string;
  hasData: boolean;
  coverage: LeagueCoverage | null;
  coverageStatus?: "known" | "unknown";
  bundledState?: BundledFieldState;
  hasError?: boolean;
}): SectionAvailabilityState {
  if (args.hasError) return "unavailable";
  if (args.hasData) return "available";
  if (args.bundledState === "malformed") return "malformed";

  const coverageKnown = args.coverageStatus ? args.coverageStatus === "known" && Boolean(args.coverage) : Boolean(args.coverage);
  const coverageFlag = coverageKnown && args.coverage
    ? args.section === "events"
      ? args.coverage.fixtures.events
      : args.section === "lineups"
        ? args.coverage.fixtures.lineups
        : args.section === "statistics"
          ? args.coverage.fixtures.statistics_fixtures
          : args.coverage.fixtures.statistics_players
    : null;

  if (coverageFlag === false) return "not_covered";

  const status = describeFixtureStatus(args.fixtureStatus);
  if (args.section === "lineups" && status.category === "upcoming") {
    return "not_announced";
  }
  if (args.coverageStatus === "unknown" && status.category !== "upcoming") {
    return "coverage_unknown";
  }
  if (!coverageKnown && args.bundledState === "absent") {
    return "coverage_unknown";
  }
  if (status.category === "upcoming" || status.category === "disrupted") {
    return "not_published";
  }
  return "not_published";
}

/* -------------------------------------------------------------------------- */
/* 4. Player Match Statistics Normalization                                   */
/* -------------------------------------------------------------------------- */

export type NormalizedPlayerTeamGroup = {
  team: { id: number | null; name: string | null; logo: string | null };
  players: FixturePlayerPerformance[];
};

export function normalizePlayerStatistics(
  players: FixturePlayerStatistics[],
  homeId: number,
  awayId: number,
): NormalizedPlayerTeamGroup[] {
  const ordered = [...players].sort((a, b) => {
    if (a.team.id === homeId && b.team.id !== homeId) return -1;
    if (b.team.id === homeId && a.team.id !== homeId) return 1;
    if (a.team.id === awayId && b.team.id !== awayId) return -1;
    if (b.team.id === awayId && a.team.id !== awayId) return 1;
    return 0;
  });

  return ordered.map((group) => ({
    team: group.team,
    players: [...group.players]
      .filter((entry) => Boolean(entry.player.name?.trim()))
      .sort((a, b) => {
        const subA = a.games.substitute ? 1 : 0;
        const subB = b.games.substitute ? 1 : 0;
        if (subA !== subB) return subA - subB;
        const minA = a.games.minutes ?? -1;
        const minB = b.games.minutes ?? -1;
        if (minA !== minB) return minB - minA;
        return (a.games.number ?? 999) - (b.games.number ?? 999);
      }),
  }));
}

/* -------------------------------------------------------------------------- */
/* 5. Head-to-Head Sample Normalization                                       */
/* -------------------------------------------------------------------------- */

export type HeadToHeadMeeting = {
  fixtureId: number;
  date: string;
  status: string;
  statusLabel: string;
  completed: boolean;
  competitionName: string;
  competitionLogo: string;
  season: number;
  round: string | null;
  home: { id: number; name: string; logo: string; goals: number | null };
  away: { id: number; name: string; logo: string; goals: number | null };
  outcomeForFocusHome: "win" | "draw" | "loss" | "unplayed";
};

export type NormalizedHeadToHead = {
  focusHomeTeamId: number;
  focusAwayTeamId: number;
  limit: number;
  totalMeetingsDisplayed: number;
  completedSampleSize: number;
  unplayedExcludedCount: number;
  focusHomeWins: number;
  draws: number;
  focusAwayWins: number;
  meetings: HeadToHeadMeeting[];
};

const COMPLETED_H2H_STATUSES = new Set(["FT", "AET", "PEN", "AWD", "WO"]);

export function normalizeHeadToHead(
  fixtures: Fixture[],
  focusHomeTeamId: number,
  focusAwayTeamId: number,
  options: { excludeFixtureId?: number; limit?: number } = {},
): NormalizedHeadToHead {
  const limit = Math.max(1, Math.min(H2H_MAX_LIMIT, options.limit ?? H2H_DEFAULT_LIMIT));

  const deduplicated = new Map<number, Fixture>();
  for (const fixture of fixtures) {
    if (options.excludeFixtureId !== undefined && fixture.id === options.excludeFixtureId) continue;
    // Only include fixtures genuinely involving this team pair
    const pairMatch =
      (fixture.home.id === focusHomeTeamId && fixture.away.id === focusAwayTeamId)
      || (fixture.home.id === focusAwayTeamId && fixture.away.id === focusHomeTeamId);
    if (!pairMatch) continue;
    if (!deduplicated.has(fixture.id)) {
      deduplicated.set(fixture.id, fixture);
    }
  }

  const sorted = [...deduplicated.values()]
    .sort((a, b) => Date.parse(b.date || "1970-01-01T00:00:00Z") - Date.parse(a.date || "1970-01-01T00:00:00Z"))
    .slice(0, limit);

  let focusHomeWins = 0;
  let draws = 0;
  let focusAwayWins = 0;
  let completedSampleSize = 0;
  let unplayedExcludedCount = 0;

  const meetings: HeadToHeadMeeting[] = sorted.map((fixture) => {
    const statusInfo = describeFixtureStatus(fixture.status, { statusLong: fixture.statusLong });
    const isCompletedStatus = COMPLETED_H2H_STATUSES.has(statusInfo.code);
    const hasScores = fixture.home.goals !== null && fixture.away.goals !== null;
    const completed = isCompletedStatus && hasScores;

    let outcomeForFocusHome: "win" | "draw" | "loss" | "unplayed" = "unplayed";
    if (completed) {
      completedSampleSize += 1;
      const focusHomePlayedHome = fixture.home.id === focusHomeTeamId;
      const focusHomeGoals = focusHomePlayedHome ? fixture.home.goals! : fixture.away.goals!;
      const focusAwayGoals = focusHomePlayedHome ? fixture.away.goals! : fixture.home.goals!;

      // Handle penalty shootout winner when regulation/ET goals are level
      if (focusHomeGoals > focusAwayGoals) {
        outcomeForFocusHome = "win";
        focusHomeWins += 1;
      } else if (focusHomeGoals < focusAwayGoals) {
        outcomeForFocusHome = "loss";
        focusAwayWins += 1;
      } else if (statusInfo.code === "PEN") {
        const focusHomePen = focusHomePlayedHome ? fixture.scoreBreakdown.penalty.home : fixture.scoreBreakdown.penalty.away;
        const focusAwayPen = focusHomePlayedHome ? fixture.scoreBreakdown.penalty.away : fixture.scoreBreakdown.penalty.home;
        if (focusHomePen !== null && focusAwayPen !== null && focusHomePen !== focusAwayPen) {
          if (focusHomePen > focusAwayPen) {
            outcomeForFocusHome = "win";
            focusHomeWins += 1;
          } else {
            outcomeForFocusHome = "loss";
            focusAwayWins += 1;
          }
        } else {
          outcomeForFocusHome = "draw";
          draws += 1;
        }
      } else {
        outcomeForFocusHome = "draw";
        draws += 1;
      }
    } else {
      unplayedExcludedCount += 1;
    }

    return {
      fixtureId: fixture.id,
      date: fixture.date,
      status: statusInfo.code,
      statusLabel: statusInfo.label,
      completed,
      competitionName: fixture.league.name,
      competitionLogo: fixture.league.logo,
      season: fixture.league.season,
      round: fixture.league.round,
      home: { id: fixture.home.id, name: fixture.home.name, logo: fixture.home.logo, goals: fixture.home.goals },
      away: { id: fixture.away.id, name: fixture.away.name, logo: fixture.away.logo, goals: fixture.away.goals },
      outcomeForFocusHome,
    };
  });

  return {
    focusHomeTeamId,
    focusAwayTeamId,
    limit,
    totalMeetingsDisplayed: meetings.length,
    completedSampleSize,
    unplayedExcludedCount,
    focusHomeWins,
    draws,
    focusAwayWins,
    meetings,
  };
}

/* -------------------------------------------------------------------------- */
/* 6. Live Refresh Schedule & Freshness Policy Engine                         */
/* -------------------------------------------------------------------------- */

export type MatchRefreshPhase =
  | "live_active"
  | "halftime_break"
  | "extra_time_penalties"
  | "approaching_kickoff"
  | "upcoming"
  | "recently_completed"
  | "historical_terminal"
  | "cancelled_or_postponed";

export type MatchRefreshPolicy = {
  phase: MatchRefreshPhase;
  enabled: boolean;
  baseIntervalMs: number | null;
  effectiveIntervalMs: number | null;
  serverCacheTtlSeconds: number;
  pausedForHiddenTab: boolean;
  stoppedForFailures: boolean;
  maxPostMatchChecks: number;
  reason: string;
};

export const MAX_CONSECUTIVE_POLL_FAILURES = 4;
export const MAX_POST_MATCH_CORRECTION_CHECKS = 3;
export const MAX_RETRY_BACKOFF_MS = 300_000;

export function computeMatchRefreshPolicy(input: {
  status: string;
  kickoffIso: string | null;
  nowMs?: number;
  hidden?: boolean;
  consecutiveFailures?: number;
  postMatchChecksDone?: number;
  planMode?: "current" | "free";
}): MatchRefreshPolicy {
  const nowMs = input.nowMs ?? Date.now();
  const hidden = Boolean(input.hidden);
  const failures = Math.max(0, input.consecutiveFailures ?? 0);
  const postMatchDone = Math.max(0, input.postMatchChecksDone ?? 0);
  const planMode = input.planMode ?? "current";
  const serverCacheTtlSeconds = planMode === "current" ? 60 : 900;
  const code = input.status.trim().toUpperCase();
  const kickoffMs = input.kickoffIso ? Date.parse(input.kickoffIso) : Number.NaN;

  let phase: MatchRefreshPhase;
  let baseIntervalMs: number | null = null;
  let reason = "";

  if (["1H", "2H", "LIVE"].includes(code)) {
    phase = "live_active";
    baseIntervalMs = planMode === "current" ? 60_000 : 900_000;
    reason = "Active live match aligned with server cache TTL.";
  } else if (["ET", "BT", "P"].includes(code)) {
    phase = "extra_time_penalties";
    baseIntervalMs = planMode === "current" ? 60_000 : 900_000;
    reason = "Extra time or penalty shootout aligned with server cache TTL.";
  } else if (["HT", "SUSP", "INT"].includes(code)) {
    phase = "halftime_break";
    baseIntervalMs = planMode === "current" ? 90_000 : 900_000;
    reason = "Half-time or temporary match interruption.";
  } else if (["PST", "CANC", "ABD"].includes(code)) {
    phase = "cancelled_or_postponed";
    baseIntervalMs = null;
    reason = "Postponed, cancelled, or abandoned match; automatic live polling stopped.";
  } else if (["AWD", "WO"].includes(code)) {
    phase = "historical_terminal";
    baseIntervalMs = null;
    reason = "Terminal awarded/walkover result; automatic live polling stopped.";
  } else if (["FT", "AET", "PEN"].includes(code)) {
    // Allow bounded post-match correction polling only within 3 hours of kickoff (approx <= 60m after full time)
    const withinCorrectionWindow = Number.isFinite(kickoffMs) && nowMs >= kickoffMs && nowMs - kickoffMs <= 180 * 60_000;
    if (withinCorrectionWindow && postMatchDone < MAX_POST_MATCH_CORRECTION_CHECKS) {
      phase = "recently_completed";
      baseIntervalMs = planMode === "current" ? 180_000 : 900_000;
      reason = "Recently completed match within bounded post-match correction window.";
    } else {
      phase = "historical_terminal";
      baseIntervalMs = null;
      reason = "Completed terminal match; automatic live polling stopped.";
    }
  } else if (["NS", "TBD"].includes(code)) {
    const msUntilKickoff = Number.isFinite(kickoffMs) ? kickoffMs - nowMs : Number.POSITIVE_INFINITY;
    if (code === "NS" && msUntilKickoff <= 75 * 60_000 && msUntilKickoff >= -30 * 60_000) {
      phase = "approaching_kickoff";
      baseIntervalMs = planMode === "current" ? 120_000 : 900_000;
      reason = "Approaching kickoff window for lineup announcement and kickoff transition.";
    } else {
      phase = "upcoming";
      baseIntervalMs = null;
      reason = "Scheduled future fixture; automatic polling starts within 75 minutes of kickoff.";
    }
  } else {
    // Unknown provider status: never assume active live polling
    phase = "upcoming";
    baseIntervalMs = null;
    reason = "Unknown provider status; automatic polling disabled fail-safe.";
  }

  if (baseIntervalMs === null) {
    return {
      phase,
      enabled: false,
      baseIntervalMs: null,
      effectiveIntervalMs: null,
      serverCacheTtlSeconds,
      pausedForHiddenTab: false,
      stoppedForFailures: false,
      maxPostMatchChecks: MAX_POST_MATCH_CORRECTION_CHECKS,
      reason,
    };
  }

  // Enforce invariant: client polling never polls faster than server cache TTL
  const safeBaseMs = Math.max(baseIntervalMs, serverCacheTtlSeconds * 1000);

  if (failures >= MAX_CONSECUTIVE_POLL_FAILURES) {
    return {
      phase,
      enabled: false,
      baseIntervalMs: safeBaseMs,
      effectiveIntervalMs: null,
      serverCacheTtlSeconds,
      pausedForHiddenTab: false,
      stoppedForFailures: true,
      maxPostMatchChecks: MAX_POST_MATCH_CORRECTION_CHECKS,
      reason: "Automatic refresh paused after bounded retry failures; manual retry available.",
    };
  }

  if (hidden) {
    return {
      phase,
      enabled: false,
      baseIntervalMs: safeBaseMs,
      effectiveIntervalMs: null,
      serverCacheTtlSeconds,
      pausedForHiddenTab: true,
      stoppedForFailures: false,
      maxPostMatchChecks: MAX_POST_MATCH_CORRECTION_CHECKS,
      reason: "Automatic refresh paused while browser tab is hidden.",
    };
  }

  const backoffMultiplier = failures > 0 ? Math.min(8, 2 ** failures) : 1;
  // Never allow retry backoff cap to become more aggressive than the applicable minimum refresh interval (e.g. 900s in free mode)
  const effectiveBackoffCapMs = Math.max(MAX_RETRY_BACKOFF_MS, safeBaseMs * 4);
  const effectiveIntervalMs = Math.max(
    safeBaseMs,
    Math.min(effectiveBackoffCapMs, safeBaseMs * backoffMultiplier),
  );

  return {
    phase,
    enabled: true,
    baseIntervalMs: safeBaseMs,
    effectiveIntervalMs,
    serverCacheTtlSeconds,
    pausedForHiddenTab: false,
    stoppedForFailures: false,
    maxPostMatchChecks: MAX_POST_MATCH_CORRECTION_CHECKS,
    reason,
  };
}

/* -------------------------------------------------------------------------- */
/* 7. Quota & Request-Consumption Economic Model                              */
/* -------------------------------------------------------------------------- */

export type QuotaScenarioEstimate = {
  simultaneousLiveFixtures: number;
  concurrentVisitorsPerFixture: number;
  observationWindowMinutes: number;
  includesInitialColdFetch: boolean;
  totalBrowserRequestsPerWindow: number;
  cacheHits: number;
  initialColdDetailDispatches: number;
  windowRefreshDetailDispatches: number;
  upstreamFixtureDetailDispatches: number;
  upstreamSharedLiveSnapshotDispatches: number;
  upstreamH2hDispatches: number;
  upstreamGranularFallbackDispatches: number;
  upstreamUnknownDiscoveryDispatches: number;
  upstreamRetryDispatches: number;
  totalUpstreamDispatches: number;
  peakUpstreamPerMinute: number;
  cacheHitRatioPercent: number;
  configuredDailyLimit: number;
  configuredDailyReserve: number;
  configuredMinuteLimit: number;
  configuredMinuteReserve: number;
  fitsConfiguredDailyLimit: boolean;
  fitsConfiguredMinuteLimit: boolean;
  assumptions: string[];
};

export function estimateMatchCentreQuotaModel(params: {
  simultaneousLiveFixtures: number;
  concurrentVisitorsPerFixture: number;
  matchDurationMinutes?: number;
  fixtureDetailTtlSeconds?: number;
  sharedLiveTtlSeconds?: number;
  includeH2hTabOpened?: boolean;
  granularFallbacksPerFixture?: number;
  unknownDiscoveryRequests?: number;
  retryAllowanceRatio?: number;
  includeInitialColdFetch?: boolean;
  configuredDailyLimit?: number;
  configuredDailyReserve?: number;
  configuredMinuteLimit?: number;
  configuredMinuteReserve?: number;
}): QuotaScenarioEstimate {
  const fixtures = Math.max(1, Math.floor(params.simultaneousLiveFixtures));
  const visitors = Math.max(1, Math.floor(params.concurrentVisitorsPerFixture));
  const durationMin = params.matchDurationMinutes ?? 120;
  const detailTtl = params.fixtureDetailTtlSeconds ?? 60;
  const liveTtl = params.sharedLiveTtlSeconds ?? 20;
  const includeInitialCold = params.includeInitialColdFetch ?? true;
  const granularPerFixture = Math.max(0, params.granularFallbacksPerFixture ?? 0);
  const unknownDiscovery = Math.max(0, params.unknownDiscoveryRequests ?? 0);
  const retryRatio = Math.max(0, params.retryAllowanceRatio ?? 0);
  const dailyLimit = params.configuredDailyLimit ?? 100;
  const dailyReserve = params.configuredDailyReserve ?? 10;
  const minuteLimit = params.configuredMinuteLimit ?? 10;
  const minuteReserve = params.configuredMinuteReserve ?? 2;

  const refreshIntervalsInWindow = Math.ceil((durationMin * 60) / detailTtl);
  const browserPollsPerVisitor = (includeInitialCold ? 1 : 0) + refreshIntervalsInWindow;
  const totalBrowserRequests =
    fixtures * visitors * browserPollsPerVisitor
    + (params.includeH2hTabOpened ? fixtures * visitors : 0)
    + fixtures * visitors * granularPerFixture
    + unknownDiscovery;

  // Under healthy persistent cache + distributed leases, N concurrent visitors collapse toward 1 upstream fetch per TTL boundary.
  // Note: lease contention fallbacks, cache eviction, or transient retries can add bounded overhead above the ideal floor.
  const initialColdDetailDispatches = includeInitialCold ? fixtures : 0;
  const windowRefreshDetailDispatches = fixtures * refreshIntervalsInWindow;
  const upstreamFixtureDetailDispatches = initialColdDetailDispatches + windowRefreshDetailDispatches;
  const upstreamSharedLiveSnapshotDispatches = (includeInitialCold ? 1 : 0) + Math.ceil((durationMin * 60) / liveTtl);
  const upstreamH2hDispatches = params.includeH2hTabOpened ? fixtures : 0;
  const upstreamGranularFallbackDispatches = fixtures * granularPerFixture;
  const baseUpstream =
    upstreamFixtureDetailDispatches
    + upstreamH2hDispatches
    + upstreamGranularFallbackDispatches
    + unknownDiscovery;
  const upstreamRetryDispatches = Math.ceil(baseUpstream * retryRatio);
  const totalUpstreamDispatches = baseUpstream + upstreamRetryDispatches;

  // Worst-case 1-minute burst if all fixtures expire within the same minute + initial H2H miss
  const peakUpstreamPerMinute = Math.ceil((fixtures * 60) / detailTtl) + (params.includeH2hTabOpened ? Math.min(fixtures, minuteLimit) : 0);
  const cacheHits = Math.max(0, totalBrowserRequests - totalUpstreamDispatches);
  const cacheHitRatioPercent = totalBrowserRequests > 0
    ? Number(((cacheHits / totalBrowserRequests) * 100).toFixed(2))
    : 0;

  return {
    simultaneousLiveFixtures: fixtures,
    concurrentVisitorsPerFixture: visitors,
    observationWindowMinutes: durationMin,
    includesInitialColdFetch: includeInitialCold,
    totalBrowserRequestsPerWindow: totalBrowserRequests,
    cacheHits,
    initialColdDetailDispatches,
    windowRefreshDetailDispatches,
    upstreamFixtureDetailDispatches,
    upstreamSharedLiveSnapshotDispatches,
    upstreamH2hDispatches,
    upstreamGranularFallbackDispatches,
    upstreamUnknownDiscoveryDispatches: unknownDiscovery,
    upstreamRetryDispatches,
    totalUpstreamDispatches,
    peakUpstreamPerMinute,
    cacheHitRatioPercent,
    configuredDailyLimit: dailyLimit,
    configuredDailyReserve: dailyReserve,
    configuredMinuteLimit: minuteLimit,
    configuredMinuteReserve: minuteReserve,
    fitsConfiguredDailyLimit: totalUpstreamDispatches <= dailyLimit,
    fitsConfiguredMinuteLimit: peakUpstreamPerMinute <= minuteLimit,
    assumptions: [
      `Observation window: ${durationMin} minutes (${includeInitialCold ? "includes" : "excludes"} initial cold fetch at t=0).`,
      `Server fixture-detail TTL=${detailTtl}s, shared live TTL=${liveTtl}s, H2H TTL=21600s.`,
      `Healthy persistent cache and distributed lease deduplication assumed; cache misses at expiry boundaries, lease degradation, or retries (${Math.round(retryRatio * 100)}%) increase upstream calls above the ideal floor.`,
      `Non-essential endpoints (H2H, granular fallbacks, unknown discovery) respect daily reserve (${dailyReserve}) and per-minute reserve (${minuteReserve}).`,
    ],
  };
}

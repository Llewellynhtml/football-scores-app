import { isISODate, parseStrictIsoTimestampMs, shiftDate } from "@/lib/dates";

export type QuotaConfig = {
  enabled: boolean;
  dailyLimit: number;
  reserve: number;
  minuteLimit: number;
  minuteReserve: number;
  cooldownMs: number;
};

function integerEnv(name: string, fallback: number, min: number, max: number) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  if (!/^\d+$/.test(raw.trim())) throw new Error(`${name} must be an integer`);
  const value = Number(raw);
  if (value < min || value > max) throw new Error(`${name} must be between ${min} and ${max}`);
  return value;
}

export function quotaConfig(): QuotaConfig {
  const enabled = (process.env.FOOTBALL_QUOTA_GUARD_ENABLED ?? "true").trim().toLowerCase() === "true";
  const dailyLimit = integerEnv("FOOTBALL_DAILY_REQUEST_LIMIT", 100, 1, 10_000_000);
  const reserve = integerEnv("FOOTBALL_QUOTA_RESERVE", 10, 0, dailyLimit);
  const minuteLimit = integerEnv("FOOTBALL_PER_MINUTE_REQUEST_LIMIT", 10, 1, 10_000);
  const minuteReserve = integerEnv("FOOTBALL_PER_MINUTE_RESERVE", 2, 0, minuteLimit);
  const cooldownMs = integerEnv("FOOTBALL_QUOTA_COOLDOWN_SECONDS", 300, 1, 3600) * 1000;
  return { enabled, dailyLimit, reserve, minuteLimit, minuteReserve, cooldownMs };
}

export type FixtureProvenance = "known_active" | "known_historical" | "known_nonexistent" | "unknown";

const ACTIVE_FIXTURE_STATUSES = new Set(["1H", "HT", "2H", "ET", "BT", "P", "LIVE", "SUSP", "INT"]);
const COMPLETED_FIXTURE_STATUSES = new Set(["FT", "AET", "PEN"]);
const ACTIVE_FIXTURE_EARLY_WINDOW_MS = 3 * 60 * 60_000;
const ACTIVE_FIXTURE_LATE_WINDOW_MS = 6 * 60 * 60_000;

export function isTrustedProvenanceObservation(
  observedAtMs: number,
  nowMs: number,
  maxAgeMs: number,
): boolean {
  return Number.isFinite(observedAtMs)
    && observedAtMs <= nowMs
    && nowMs - observedAtMs <= maxAgeMs;
}

export const parseKickoffMs = parseStrictIsoTimestampMs;

export function classifyFixtureProvenanceFromRecord(record: {
  status: string;
  kickoffIso?: string | null;
  nowMs?: number;
}): "known_active" | "known_historical" {
  const code = (record.status ?? "").trim().toUpperCase();
  const fixedDate = process.env.FOOTBALL_FIXED_DATE_UTC?.trim();
  const effectiveNowMs = record.nowMs !== undefined
    ? record.nowMs
    : fixedDate && isISODate(fixedDate)
      ? Date.parse(`${fixedDate}T12:00:00Z`)
      : Date.now();
  const kickoffMs = parseKickoffMs(record.kickoffIso);

  if (ACTIVE_FIXTURE_STATUSES.has(code)) {
    if (!Number.isFinite(kickoffMs)) return "known_historical";
    return kickoffMs >= effectiveNowMs - ACTIVE_FIXTURE_LATE_WINDOW_MS
      && kickoffMs <= effectiveNowMs + ACTIVE_FIXTURE_EARLY_WINDOW_MS
      ? "known_active"
      : "known_historical";
  }

  if (code === "NS" || code === "TBD") {
    if (!Number.isFinite(kickoffMs)) return "known_historical";
    // Upcoming fixture within [-3h, +36h] of operational reference time is active/imminent
    if (kickoffMs >= effectiveNowMs - 180 * 60_000 && kickoffMs <= effectiveNowMs + 36 * 3600_000) {
      return "known_active";
    }
    return "known_historical";
  }

  if (COMPLETED_FIXTURE_STATUSES.has(code)) {
    // Recently completed within 3h post-kickoff correction window retains active eligibility
    if (Number.isFinite(kickoffMs) && effectiveNowMs >= kickoffMs && effectiveNowMs - kickoffMs <= 180 * 60_000) {
      return "known_active";
    }
    return "known_historical";
  }

  // AWD, WO, PST, CANC, ABD, or unknown status: non-active
  return "known_historical";
}

export function isEssentialRequest(
  pathname: string,
  params: Record<string, string | number | undefined>,
  now = new Date(),
  context: { fixtureProvenance?: FixtureProvenance } = {},
) {
  if (pathname !== "/fixtures") return false;
  if (params.live !== undefined) return true;
  if (params.id !== undefined) {
    const id = Number(params.id);
    if (!Number.isSafeInteger(id) || id < 1 || id > 2_147_483_647) return false;
    // Arbitrary or unknown fixture IDs MUST NEVER consume essential reserve;
    // only independently established server-side active fixtures qualify.
    return context.fixtureProvenance === "known_active";
  }
  if (typeof params.date === "string" && isISODate(params.date)) {
    const fixed = process.env.FOOTBALL_FIXED_DATE_UTC?.trim();
    const anchor = fixed && isISODate(fixed) ? fixed : now.toISOString().slice(0, 10);
    return params.date >= shiftDate(anchor, -2) && params.date <= shiftDate(anchor, 2);
  }
  return false;
}

export function quotaAllowsRequest(used: number, essential: boolean, config = quotaConfig(), usedLastMinute = 0) {
  if (!config.enabled) return true;
  return used < config.dailyLimit - (essential ? 0 : config.reserve)
    && usedLastMinute < config.minuteLimit - (essential ? 0 : config.minuteReserve);
}

export class FootballQuotaUnavailableError extends Error {
  constructor() {
    super("Football data is temporarily unavailable while the provider quota resets.");
    this.name = "FootballQuotaUnavailableError";
  }
}

export type FixtureState =
  | "scheduled"
  | "live"
  | "halftime"
  | "extra_time"
  | "penalties"
  | "completed"
  | "postponed"
  | "cancelled"
  | "suspended"
  | "interrupted"
  | "abandoned"
  | "administrative"
  | "unknown";

export type MatchStatusCategory = "live" | "upcoming" | "finished" | "disrupted" | "unknown";

export type MatchStatusInfo = {
  code: string;
  state: FixtureState;
  category: MatchStatusCategory;
  label: string;
  shortLabel: string;
  isLive: boolean;
  isFinished: boolean;
  isUpcoming: boolean;
  isKnown: boolean;
  liveClock: string | null;
};

type StatusDefinition = {
  state: FixtureState;
  category: MatchStatusCategory;
  label: string;
  shortLabel: string;
  showsClock?: boolean;
};

const STATUS_DEFINITIONS: Record<string, StatusDefinition> = {
  TBD: { state: "scheduled", category: "upcoming", label: "Time to be determined", shortLabel: "TBD" },
  NS: { state: "scheduled", category: "upcoming", label: "Scheduled", shortLabel: "NS" },
  "1H": { state: "live", category: "live", label: "First half", shortLabel: "1H", showsClock: true },
  HT: { state: "halftime", category: "live", label: "Halftime", shortLabel: "HT" },
  "2H": { state: "live", category: "live", label: "Second half", shortLabel: "2H", showsClock: true },
  ET: { state: "extra_time", category: "live", label: "Extra time", shortLabel: "ET", showsClock: true },
  BT: { state: "extra_time", category: "live", label: "Break time", shortLabel: "BT" },
  P: { state: "penalties", category: "live", label: "Penalties", shortLabel: "PEN" },
  SUSP: { state: "suspended", category: "disrupted", label: "Suspended", shortLabel: "SUSP" },
  INT: { state: "interrupted", category: "disrupted", label: "Interrupted", shortLabel: "INT" },
  LIVE: { state: "live", category: "live", label: "Live", shortLabel: "LIVE", showsClock: true },
  FT: { state: "completed", category: "finished", label: "Full time", shortLabel: "FT" },
  AET: { state: "completed", category: "finished", label: "Finished after extra time", shortLabel: "AET" },
  PEN: { state: "completed", category: "finished", label: "Finished after penalties", shortLabel: "PEN" },
  PST: { state: "postponed", category: "disrupted", label: "Postponed", shortLabel: "PST" },
  CANC: { state: "cancelled", category: "finished", label: "Cancelled", shortLabel: "CANC" },
  ABD: { state: "abandoned", category: "finished", label: "Abandoned", shortLabel: "ABD" },
  AWD: { state: "administrative", category: "finished", label: "Technical loss", shortLabel: "AWD" },
  WO: { state: "administrative", category: "finished", label: "Walkover", shortLabel: "WO" },
};

export function classifyFixtureStatus(status: string): FixtureState {
  const normalized = (status ?? "").trim().toUpperCase();
  return STATUS_DEFINITIONS[normalized]?.state ?? "unknown";
}

export function isLiveFixtureStatus(status: string) {
  return ["live", "halftime", "extra_time", "penalties", "suspended", "interrupted"].includes(
    classifyFixtureStatus(status),
  );
}

export function isFinishedFixtureStatus(status: string) {
  return ["completed", "cancelled", "abandoned", "administrative"].includes(
    classifyFixtureStatus(status),
  );
}

export function isUpcomingFixtureStatus(status: string) {
  return classifyFixtureStatus(status) === "scheduled";
}

export function formatLiveClock(elapsed: number | null | undefined, extra?: number | null): string | null {
  if (typeof elapsed !== "number" || !Number.isFinite(elapsed) || elapsed < 0) return null;
  const roundedElapsed = Math.floor(elapsed);
  if (typeof extra === "number" && Number.isFinite(extra) && extra > 0) {
    return `${roundedElapsed}+${Math.floor(extra)}'`;
  }
  return `${roundedElapsed}'`;
}

export function describeFixtureStatus(
  status: string,
  options?: {
    elapsed?: number | null;
    extra?: number | null;
    statusLong?: string | null;
  },
): MatchStatusInfo {
  const normalized = (status ?? "").trim().toUpperCase();
  const definition = STATUS_DEFINITIONS[normalized];

  if (!definition) {
    const safeCode = normalized && /^[A-Z0-9_-]{1,12}$/.test(normalized) ? normalized : "UNK";
    const safeLong = typeof options?.statusLong === "string" && options.statusLong.trim().length > 0
      ? options.statusLong.trim().slice(0, 64)
      : "Status unavailable";

    return {
      code: safeCode,
      state: "unknown",
      category: "unknown",
      label: safeLong,
      shortLabel: safeCode,
      isLive: false,
      isFinished: false,
      isUpcoming: false,
      isKnown: false,
      liveClock: null,
    };
  }

  const liveClock = definition.showsClock ? formatLiveClock(options?.elapsed, options?.extra) : null;
  const shortLabel = liveClock
    ? normalized === "ET"
      ? `ET ${liveClock}`
      : liveClock
    : definition.shortLabel;

  return {
    code: normalized,
    state: definition.state,
    category: definition.category,
    label: definition.label,
    shortLabel,
    isLive: isLiveFixtureStatus(normalized),
    isFinished: isFinishedFixtureStatus(normalized),
    isUpcoming: isUpcomingFixtureStatus(normalized),
    isKnown: true,
    liveClock,
  };
}

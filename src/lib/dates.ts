export function dateInUtc(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function shiftDate(date: string, days: number) {
  const base = new Date(`${date}T12:00:00Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

export function isISODate(value: string | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const STRICT_ISO_TIMESTAMP_PATTERN =
  /^(\d{4}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

/**
 * Authoritative strict timezone-aware ISO-8601 timestamp parser shared by quota
 * classification and fixture-time presentation. Rejects date-only, timezone-less,
 * missing-seconds, space-separated, impossible-calendar, invalid-offset, and
 * non-string inputs without assuming local time or appending a timezone.
 */
export function parseStrictIsoTimestampMs(value: unknown): number {
  if (typeof value !== "string") return Number.NaN;
  const trimmed = value.trim();
  const match = STRICT_ISO_TIMESTAMP_PATTERN.exec(trimmed);
  if (!match) return Number.NaN;
  if (!isISODate(match[1])) return Number.NaN;
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function timeInUtc(value: string) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(parsed);
}

export function prettyDate(value: string) {
  if (!isISODate(value)) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${value}T12:00:00Z`));
}

// Backwards-compatible aliases while remaining callers are migrated.
export const dateInSouthAfrica = dateInUtc;
export const timeInSouthAfrica = timeInUtc;

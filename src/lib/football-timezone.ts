import { isISODate, parseStrictIsoTimestampMs, shiftDate } from "@/lib/dates";

export function isValidIanaTimeZone(timeZone: string | null | undefined): timeZone is string {
  if (typeof timeZone !== "string" || !timeZone.trim()) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: timeZone.trim() }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function normalizeTimeZone(timeZone: string | null | undefined, fallback = "UTC"): string {
  if (isValidIanaTimeZone(timeZone)) return timeZone.trim();
  return fallback;
}

export function parseKickoffInstant(value: string | number | Date | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const ms = Math.abs(value) < 1e12 ? value * 1000 : value;
    const parsed = new Date(ms);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const ms = parseStrictIsoTimestampMs(value);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

export function utcDatesForLocalDay(localDate: string, timeZone: string) {
  if (!isISODate(localDate)) throw new Error("Invalid local calendar date");
  if (!isValidIanaTimeZone(timeZone)) throw new Error("Invalid IANA timezone");

  const center = new Date(`${localDate}T12:00:00Z`);
  const dates = new Set<string>();
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  for (let hours = -36; hours <= 36; hours += 1) {
    const instant = new Date(center.getTime() + hours * 3600000);
    const parts = Object.fromEntries(formatter.formatToParts(instant).map((part) => [part.type, part.value]));
    if (`${parts.year}-${parts.month}-${parts.day}` === localDate) {
      dates.add(instant.toISOString().slice(0, 10));
    }
  }
  if (dates.size === 0) throw new Error("Local calendar day could not be resolved");
  return [...dates].sort();
}

export function dateInTimeZone(value: string | number | Date | null | undefined, timeZone: string): string | null {
  const instant = parseKickoffInstant(value);
  if (!instant || !isValidIanaTimeZone(timeZone)) return null;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = Object.fromEntries(formatter.formatToParts(instant).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function formatKickoffInTimeZone(
  value: string | number | Date | null | undefined,
  timeZone: string,
  locale = "en-GB",
): string {
  const instant = parseKickoffInstant(value);
  if (!instant) return "—";
  const safeZone = normalizeTimeZone(timeZone, "UTC");
  const formatted = new Intl.DateTimeFormat(locale, {
    timeZone: safeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(instant);
  return formatted === "24:00" ? "00:00" : formatted;
}

export function formatCalendarDate(
  isoDate: string,
  locale = "en-GB",
  timeZone = "UTC",
): string {
  if (!isISODate(isoDate)) return "—";
  const safeZone = normalizeTimeZone(timeZone, "UTC");
  return new Intl.DateTimeFormat(locale, {
    timeZone: safeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${isoDate}T12:00:00Z`));
}

export type LocalDateTimeDisplayMode = "time" | "date" | "datetime";

export type LocalDateTimeDisplay = {
  text: string;
  dateTimeAttr: string | undefined;
  isConfirmedInstant: boolean;
};

/**
 * Pure, timezone-deterministic presentation helper shared by LocalDateTime and unit/TZ tests.
 * - Calendar dates (YYYY-MM-DD) are rendered ONLY in `mode === "date"` with a calendar dateTime attr.
 * - Precise fixture times (`mode === "time" | "datetime"`) require a strict timezone-aware instant
 *   (or numeric epoch / Date); incomplete strings fail closed to `fallback` with NO dateTime attr.
 */
export function formatLocalDateTimeDisplay(options: {
  value: string | number | Date | null | undefined;
  mode: LocalDateTimeDisplayMode;
  timeZone: string;
  locale?: string;
  fallback?: string;
}): LocalDateTimeDisplay {
  const { value, mode, timeZone, locale = "en-GB", fallback = "—" } = options;
  if (mode === "date" && typeof value === "string") {
    const trimmed = value.trim();
    if (isISODate(trimmed)) {
      return {
        text: formatCalendarDate(trimmed, locale, "UTC"),
        dateTimeAttr: trimmed,
        isConfirmedInstant: false,
      };
    }
  }

  const instant = parseKickoffInstant(value);
  if (!instant) {
    return {
      text: fallback,
      dateTimeAttr: undefined,
      isConfirmedInstant: false,
    };
  }

  const safeZone = normalizeTimeZone(timeZone, "UTC");
  if (mode === "time") {
    return {
      text: formatKickoffInTimeZone(instant, safeZone, locale),
      dateTimeAttr: instant.toISOString(),
      isConfirmedInstant: true,
    };
  }

  const fmtOptions: Intl.DateTimeFormatOptions =
    mode === "date"
      ? { timeZone: safeZone, weekday: "short", day: "numeric", month: "short", year: "numeric" }
      : { timeZone: safeZone, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false };

  return {
    text: new Intl.DateTimeFormat(locale, fmtOptions).format(instant),
    dateTimeAttr: instant.toISOString(),
    isConfirmedInstant: true,
  };
}

export function dayShiftRelativeToDate(
  kickoffIso: string | number | Date | null | undefined,
  referenceDate: string,
  timeZone: string,
): number {
  if (!isISODate(referenceDate)) return 0;
  const localDate = dateInTimeZone(kickoffIso, timeZone);
  if (!localDate) return 0;
  const refMs = Date.parse(`${referenceDate}T00:00:00Z`);
  const localMs = Date.parse(`${localDate}T00:00:00Z`);
  return Math.round((localMs - refMs) / 86_400_000);
}

export type DailyDateNavigation = {
  selectedDate: string;
  previousDate: string;
  nextDate: string;
  todayDate: string;
  isToday: boolean;
};

export const TIMEZONE_COOKIE_NAME = "football_tz";

export const POPULAR_TIMEZONES = [
  "Africa/Johannesburg",
  "UTC",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Sao_Paulo",
  "Asia/Tokyo",
  "Pacific/Auckland",
] as const;

export type ViewerTimeZoneResolution = {
  timeZone: string;
  source: "query" | "cookie" | "fallback";
  invalidQueryTz: string | null;
};

export function resolveViewerTimeZone(options: {
  queryTz?: string | null;
  cookieTz?: string | null;
}): ViewerTimeZoneResolution {
  const rawQuery = options.queryTz?.trim();
  const rawCookie = options.cookieTz?.trim();

  if (rawQuery) {
    if (isValidIanaTimeZone(rawQuery)) {
      return { timeZone: rawQuery, source: "query", invalidQueryTz: null };
    }
    if (rawCookie && isValidIanaTimeZone(rawCookie)) {
      return { timeZone: rawCookie, source: "cookie", invalidQueryTz: rawQuery };
    }
    return { timeZone: "UTC", source: "fallback", invalidQueryTz: rawQuery };
  }

  if (rawCookie && isValidIanaTimeZone(rawCookie)) {
    return { timeZone: rawCookie, source: "cookie", invalidQueryTz: null };
  }

  return { timeZone: "UTC", source: "fallback", invalidQueryTz: null };
}

export function resolveTodayInTimeZone(
  timeZone: string,
  options: { now?: Date; fixedDateUtc?: string | null } = {},
): string {
  const fixed = options.fixedDateUtc?.trim();
  if (fixed && isISODate(fixed)) return fixed;
  const safeZone = normalizeTimeZone(timeZone, "UTC");
  const instant = options.now ?? new Date();
  return dateInTimeZone(instant, safeZone) ?? instant.toISOString().slice(0, 10);
}

export function resolveDailyDateNavigation(selectedDate: string, todayDate: string): DailyDateNavigation {
  const safeToday = isISODate(todayDate) ? todayDate : new Date().toISOString().slice(0, 10);
  const safeSelected = isISODate(selectedDate) ? selectedDate : safeToday;
  return {
    selectedDate: safeSelected,
    previousDate: shiftDate(safeSelected, -1),
    nextDate: shiftDate(safeSelected, 1),
    todayDate: safeToday,
    isToday: safeSelected === safeToday,
  };
}

export function buildTimezoneCookieString(timeZone: string, isHttps: boolean): string {
  const encoded = encodeURIComponent(timeZone);
  return `${TIMEZONE_COOKIE_NAME}=${encoded}; path=/; max-age=31536000; SameSite=Lax${isHttps ? "; Secure" : ""}`;
}

export function decodeTimezoneCookie(rawCookieValue: string | null | undefined): string | undefined {
  if (!rawCookieValue) return undefined;
  try {
    return decodeURIComponent(rawCookieValue);
  } catch {
    return rawCookieValue;
  }
}

export function appendTimezoneQuery(href: string, explicitTz?: string | null): string {
  if (!explicitTz || !isValidIanaTimeZone(explicitTz)) return href;
  const safeZone = explicitTz.trim();
  const [pathAndQuery, hash] = href.split("#");
  const [pathname, existingQuery] = pathAndQuery.split("?");
  const params = new URLSearchParams(existingQuery ?? "");
  params.set("tz", safeZone);
  const queryString = params.toString();
  const base = queryString ? `${pathname}?${queryString}` : pathname;
  return hash ? `${base}#${hash}` : base;
}

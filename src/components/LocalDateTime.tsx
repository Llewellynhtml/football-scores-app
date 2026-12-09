"use client";

import { useSyncExternalStore } from "react";
import {
  dayShiftRelativeToDate,
  formatCalendarDate,
  formatKickoffInTimeZone,
  isValidIanaTimeZone,
  parseKickoffInstant,
} from "@/lib/football-timezone";

type Mode = "time" | "date" | "datetime";

// The server and hydration render use UTC. After hydration, React reads the
// browser snapshot and formats using the visitor's locale and timezone.
const subscribe = () => () => {};
const getServerSnapshot = () => false;
const getClientSnapshot = () => true;

function resolvedBrowserTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isValidIanaTimeZone(zone) ? zone : "UTC";
  } catch {
    return "UTC";
  }
}

function formatValue(
  value: string | number | null | undefined,
  mode: Mode,
  timeZone: string,
  local: boolean,
): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) && mode === "date") {
    return formatCalendarDate(value.trim(), local ? undefined : "en-GB", "UTC");
  }

  const instant = parseKickoffInstant(value);
  if (!instant) return "—";

  if (mode === "time") {
    return formatKickoffInTimeZone(instant, timeZone, local ? undefined : "en-GB");
  }

  const options: Intl.DateTimeFormatOptions =
    mode === "date"
      ? { timeZone, weekday: "short", day: "numeric", month: "short", year: "numeric" }
      : { timeZone, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false };

  return new Intl.DateTimeFormat(local ? undefined : "en-GB", options).format(instant);
}

export function LocalDateTime({
  value,
  mode = "time",
  referenceDate,
  explicitTimeZone,
}: {
  value: string | number | null | undefined;
  mode?: Mode;
  referenceDate?: string;
  explicitTimeZone?: string;
}) {
  const hydrated = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);
  const hasExplicit = isValidIanaTimeZone(explicitTimeZone);
  const timeZone = hasExplicit
    ? explicitTimeZone
    : hydrated
      ? resolvedBrowserTimeZone()
      : "UTC";

  const instant = parseKickoffInstant(value);
  // Use deterministic en-GB formatting when explicitTimeZone is server-resolved so
  // SSR HTML and initial client hydration always match byte-for-byte.
  const useBrowserLocale = !hasExplicit && hydrated;
  const text = formatValue(value, mode, timeZone, useBrowserLocale);
  const dayShift = (hasExplicit || hydrated) && mode === "time" && referenceDate
    ? dayShiftRelativeToDate(value, referenceDate, timeZone)
    : 0;

  return (
    <time dateTime={instant ? instant.toISOString() : undefined}>
      {text}
      {dayShift !== 0 ? (
        <span className="dayShiftTag" title={`Local date shift relative to ${referenceDate}`}>
          {dayShift > 0 ? `+${dayShift}d` : `${dayShift}d`}
        </span>
      ) : null}
    </time>
  );
}

export function LocalTimezoneLabel({ explicitTimeZone }: { explicitTimeZone?: string }) {
  const hydrated = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);
  const zone = isValidIanaTimeZone(explicitTimeZone)
    ? explicitTimeZone
    : hydrated
      ? resolvedBrowserTimeZone()
      : "UTC";
  return <>{zone}</>;
}

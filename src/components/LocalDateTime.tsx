"use client";

import { useSyncExternalStore } from "react";
import {
  dayShiftRelativeToDate,
  formatLocalDateTimeDisplay,
  isValidIanaTimeZone,
  type LocalDateTimeDisplayMode,
} from "@/lib/football-timezone";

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

export function LocalDateTime({
  value,
  mode = "time",
  referenceDate,
  explicitTimeZone,
  fallback = "—",
}: {
  value: string | number | null | undefined;
  mode?: LocalDateTimeDisplayMode;
  referenceDate?: string;
  explicitTimeZone?: string;
  fallback?: string;
}) {
  const hydrated = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);
  const hasExplicit = isValidIanaTimeZone(explicitTimeZone);
  const timeZone = hasExplicit
    ? explicitTimeZone
    : hydrated
      ? resolvedBrowserTimeZone()
      : "UTC";

  // Use deterministic en-GB formatting when explicitTimeZone is server-resolved so
  // SSR HTML and initial client hydration always match byte-for-byte.
  const locale = !hasExplicit && hydrated ? undefined : "en-GB";
  const display = formatLocalDateTimeDisplay({
    value,
    mode,
    timeZone,
    locale,
    fallback,
  });
  const dayShift = display.isConfirmedInstant && (hasExplicit || hydrated) && mode === "time" && referenceDate
    ? dayShiftRelativeToDate(value, referenceDate, timeZone)
    : 0;

  return (
    <time dateTime={display.dateTimeAttr}>
      {display.text}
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

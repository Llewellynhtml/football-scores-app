"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  buildTimezoneCookieString,
  isValidIanaTimeZone,
  POPULAR_TIMEZONES,
  TIMEZONE_COOKIE_NAME,
} from "@/lib/football-timezone";

const subscribe = () => () => {};
const getServerSnapshot = () => null as string | null;
const getClientSnapshot = () => {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isValidIanaTimeZone(zone) ? zone : null;
  } catch {
    return null;
  }
};

function writeTimezoneCookie(timeZone: string) {
  const isHttps = typeof window !== "undefined" && window.location.protocol === "https:";
  document.cookie = buildTimezoneCookieString(timeZone, isHttps);
}

function hasTimezoneCookie(): boolean {
  return document.cookie.split(";").some((part) => part.trim().startsWith(`${TIMEZONE_COOKIE_NAME}=`));
}

export function TimezoneSelector({
  activeTimeZone,
  source,
  hasExplicitQueryTz,
  variant = "dark",
}: {
  activeTimeZone: string;
  source: "query" | "cookie" | "fallback";
  hasExplicitQueryTz: boolean;
  variant?: "dark" | "light";
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const syncedRef = useRef(false);
  const detectedZone = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);

  // On initial visit with no cookie and no explicit ?tz= param, persist the
  // browser's IANA timezone once and refresh so the server renders local-day fixtures.
  useEffect(() => {
    if (syncedRef.current || source !== "fallback" || hasExplicitQueryTz || !detectedZone) return;
    syncedRef.current = true;
    if (hasTimezoneCookie()) return;
    writeTimezoneCookie(detectedZone);
    if (hasTimezoneCookie() && detectedZone !== activeTimeZone) {
      router.refresh();
    }
  }, [activeTimeZone, detectedZone, hasExplicitQueryTz, router, source]);

  const options: string[] = [...POPULAR_TIMEZONES];
  if (activeTimeZone && !options.includes(activeTimeZone)) {
    options.unshift(activeTimeZone);
  }
  if (detectedZone && !options.includes(detectedZone)) {
    options.unshift(detectedZone);
  }

  return (
    <label className={variant === "light" ? "timezoneSelector timezoneSelectorLight" : "timezoneSelector"}>
      <span className="timezoneSelectorLabel">Timezone</span>
      <select
        className={variant === "light" ? "timezoneSelect timezoneSelectLight" : "timezoneSelect"}
        aria-label="Select display timezone"
        value={activeTimeZone}
        onChange={(event) => {
          const nextZone = event.target.value;
          if (!isValidIanaTimeZone(nextZone)) return;
          writeTimezoneCookie(nextZone);
          if (hasExplicitQueryTz) {
            const params = new URLSearchParams(searchParams.toString());
            params.set("tz", nextZone);
            router.push(`${pathname}?${params.toString()}`);
          } else {
            router.refresh();
          }
        }}
      >
        {options.map((zone) => (
          <option value={zone} key={zone}>
            {zone}{detectedZone === zone ? " (Local)" : ""}
          </option>
        ))}
      </select>
    </label>
  );
}

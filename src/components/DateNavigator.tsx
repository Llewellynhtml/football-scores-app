"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatCalendarDate } from "@/lib/football-timezone";

type DateNavigatorProps = {
  selectedDate: string;
  previousDate: string;
  nextDate: string;
  todayDate: string;
  isToday: boolean;
  activeTimeZone: string;
  explicitTz?: string;
  status?: string;
  country?: string;
  league?: string;
};

function buildDateHref(
  date: string,
  todayDate: string,
  filters: { status?: string; country?: string; league?: string; explicitTz?: string },
) {
  const params = new URLSearchParams();
  if (date !== todayDate) params.set("date", date);
  if (filters.explicitTz) params.set("tz", filters.explicitTz);
  if (filters.country) params.set("country", filters.country);
  if (filters.league) params.set("league", filters.league);
  if (filters.status && filters.status !== "all") params.set("status", filters.status);
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

export function DateNavigator({
  selectedDate,
  previousDate,
  nextDate,
  todayDate,
  isToday,
  activeTimeZone,
  explicitTz,
  status,
  country,
  league,
}: DateNavigatorProps) {
  const router = useRouter();
  const filters = { status, country, league, explicitTz };

  return (
    <nav className="dateNavigator" aria-label="Fixture date navigation">
      <div className="dateNavControls">
        <Link
          className="dateNavButton"
          href={buildDateHref(previousDate, todayDate, filters)}
          aria-label={`Previous day (${previousDate})`}
        >
          <span aria-hidden="true">←</span>
          <span>Prev</span>
        </Link>

        <Link
          className={isToday ? "dateNavButton today active" : "dateNavButton today"}
          href={buildDateHref(todayDate, todayDate, filters)}
          aria-current={isToday ? "date" : undefined}
        >
          Today
        </Link>

        <Link
          className="dateNavButton"
          href={buildDateHref(nextDate, todayDate, filters)}
          aria-label={`Next day (${nextDate})`}
        >
          <span>Next</span>
          <span aria-hidden="true">→</span>
        </Link>
      </div>

      <div className="dateNavIndicator">
        <div className="selectedDateDisplay">
          <strong>{formatCalendarDate(selectedDate, "en-GB", "UTC")}</strong>
          <span className="selectedDateIso">{selectedDate} · {activeTimeZone}</span>
          {isToday ? <span className="todayPill">Today</span> : null}
        </div>

        <label className="datePickerLabel">
          <span className="srOnly">Choose fixture date</span>
          <input
            type="date"
            className="datePickerInput"
            aria-label="Choose fixture date"
            value={selectedDate}
            onChange={(event) => {
              const nextValue = event.target.value;
              if (/^\d{4}-\d{2}-\d{2}$/.test(nextValue)) {
                router.push(buildDateHref(nextValue, todayDate, filters));
              }
            }}
          />
        </label>
      </div>
    </nav>
  );
}

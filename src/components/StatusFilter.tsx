import Link from "next/link";
import type { DailyFixtureCounts, DailyStatusFilterValue } from "@/lib/football-catalogue";

const FILTERS: Array<{ value: DailyStatusFilterValue; label: string }> = [
  { value: "all", label: "All" },
  { value: "live", label: "Live" },
  { value: "upcoming", label: "Upcoming" },
  { value: "finished", label: "Finished" },
];

export function StatusFilter({
  date,
  todayDate,
  explicitTz,
  country,
  league,
  selected = "all",
  counts,
}: {
  date?: string;
  todayDate?: string;
  explicitTz?: string;
  country?: string;
  league?: string;
  selected?: DailyStatusFilterValue | string;
  counts?: DailyFixtureCounts;
}) {
  const normalizedSelected = selected === "scheduled" ? "upcoming" : selected;

  return (
    <div className="statusFilters" role="tablist" aria-label="Match status filter">
      {FILTERS.map((filter) => {
        const params = new URLSearchParams();
        if (date && date !== todayDate) params.set("date", date);
        if (explicitTz) params.set("tz", explicitTz);
        if (country) params.set("country", country);
        if (league) params.set("league", league);
        if (filter.value !== "all") params.set("status", filter.value);
        const query = params.toString();
        const isSelected = normalizedSelected === filter.value;
        const count = counts ? counts[filter.value] : undefined;

        return (
          <Link
            role="tab"
            aria-selected={isSelected}
            className={isSelected ? "statusFilter active" : "statusFilter"}
            href={query ? `/?${query}` : "/"}
            key={filter.value}
          >
            {filter.value === "live" ? <span className="liveDot" aria-hidden="true" /> : null}
            <span>{filter.label}</span>
            {count !== undefined ? <span className="filterCount">{count}</span> : null}
          </Link>
        );
      })}
    </div>
  );
}

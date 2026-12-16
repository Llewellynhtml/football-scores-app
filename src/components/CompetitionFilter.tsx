import Link from "next/link";
import type { FixtureCompetition } from "@/lib/football";

export function CompetitionFilter({
  competitions,
  selected,
  status,
  date,
  todayDate,
  explicitTz,
  country,
  countsByLeagueId,
}: {
  competitions: FixtureCompetition[];
  selected?: string;
  status?: string;
  date?: string;
  todayDate?: string;
  explicitTz?: string;
  country?: string;
  countsByLeagueId?: ReadonlyMap<number, number>;
}) {
  function href(routeKey?: string) {
    const params = new URLSearchParams();
    if (date && date !== todayDate) params.set("date", date);
    if (explicitTz) params.set("tz", explicitTz);
    if (country && !routeKey) params.set("country", country);
    if (routeKey) params.set("league", routeKey);
    if (status && status !== "all") params.set("status", status);
    const query = params.toString();
    return query ? `/?${query}` : "/";
  }

  return (
    <div className="filters" aria-label="Competition filter">
      <Link className={!selected ? "filterChip active" : "filterChip"} href={href()}>
        All competitions
      </Link>
      {competitions.map((competition) => {
        const count = countsByLeagueId?.get(competition.id);
        return (
          <Link
            className={selected === competition.routeKey ? "filterChip active" : "filterChip"}
            href={href(competition.routeKey)}
            key={competition.id}
          >
            <span>{competition.name}</span>
            {count !== undefined ? <span className="filterCount">{count}</span> : null}
          </Link>
        );
      })}
    </div>
  );
}

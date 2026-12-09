import Link from "next/link";
import { SafeLogo } from "@/components/SafeLogo";
import type { CountryNavigationGroup } from "@/lib/football-catalogue";
import { appendTimezoneQuery } from "@/lib/football-timezone";

type FootballSidebarProps = {
  countryGroups?: CountryNavigationGroup[];
  selectedCountry?: string;
  selectedLeague?: string;
  date?: string;
  todayDate?: string;
  explicitTz?: string;
  status?: string;
};

function buildScoreboardHref(options: {
  date?: string;
  todayDate?: string;
  explicitTz?: string;
  status?: string;
  country?: string;
  league?: string;
}) {
  const params = new URLSearchParams();
  if (options.date && options.date !== options.todayDate) params.set("date", options.date);
  if (options.explicitTz) params.set("tz", options.explicitTz);
  if (options.country) params.set("country", options.country);
  if (options.league) params.set("league", options.league);
  if (options.status && options.status !== "all") params.set("status", options.status);
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

function CountryTree({
  countryGroups,
  selectedCountry,
  selectedLeague,
  date,
  todayDate,
  explicitTz,
  status,
}: Required<Pick<FootballSidebarProps, "countryGroups">> & Omit<FootballSidebarProps, "countryGroups">) {
  if (!countryGroups.length) {
    return (
      <p className="sidebarEmpty">
        Countries and competitions appear here automatically as provider data loads.
      </p>
    );
  }

  return (
    <div className="countryNavList">
      {countryGroups.map((group) => {
        const isCountrySelected = selectedCountry === group.country.slug;
        const hasSelectedLeague = group.competitions.some((comp) => comp.routeKey === selectedLeague);
        const shouldOpen = isCountrySelected || hasSelectedLeague || group.liveMatches > 0;

        return (
          <details className="countryNavGroup" key={group.country.slug} open={shouldOpen}>
            <summary className={isCountrySelected ? "countryNavSummary active" : "countryNavSummary"}>
              <span className="countryNavLead">
                <SafeLogo
                  src={group.country.flag}
                  alt={group.country.name}
                  fallbackText={group.country.isInternational ? "INT" : group.country.code ?? group.country.name}
                  size={18}
                />
                <span className="countryNavName">{group.country.name}</span>
              </span>
              <span className="countryNavCounts">
                {group.liveMatches > 0 ? <span className="countryLivePill">{group.liveMatches} live</span> : null}
                <span className="countryCountPill">{group.totalMatches}</span>
              </span>
            </summary>

            <div className="countryNavItems">
              <Link
                className={isCountrySelected && !selectedLeague ? "countryCompLink active" : "countryCompLink"}
                href={buildScoreboardHref({ date, todayDate, explicitTz, status, country: group.country.slug })}
                prefetch={false}
              >
                <span>All {group.country.name} matches</span>
                <small>{group.totalMatches}</small>
              </Link>
              {group.competitions.map((comp) => {
                const isCompSelected = selectedLeague === comp.routeKey;
                const href = comp.matchCount > 0
                  ? buildScoreboardHref({ date, todayDate, explicitTz, status, league: comp.routeKey })
                  : appendTimezoneQuery(`/leagues/${comp.routeKey}`, explicitTz);
                return (
                  <Link
                    className={isCompSelected ? "countryCompLink active" : "countryCompLink"}
                    href={href}
                    key={comp.id}
                    prefetch={false}
                  >
                    <span className="countryCompLabel">
                      {comp.name}
                      {comp.type ? <em className="compTypeHint">{comp.type}</em> : null}
                    </span>
                    <small>{comp.matchCount > 0 ? comp.matchCount : "Info"}</small>
                  </Link>
                );
              })}
            </div>
          </details>
        );
      })}
    </div>
  );
}

export function FootballSidebar({
  countryGroups = [],
  selectedCountry,
  selectedLeague,
  date,
  todayDate,
  explicitTz,
  status,
}: FootballSidebarProps) {
  return (
    <>
      <details className="mobileCountryDrawer">
        <summary className="mobileCountryDrawerSummary">
          <span>Countries &amp; competitions ({countryGroups.length})</span>
          <span className="mobileDrawerAction">Browse</span>
        </summary>
        <div className="mobileCountryDrawerBody">
          <div className="mobileQuickLinks">
            <Link href={buildScoreboardHref({ date, todayDate, explicitTz })} prefetch={false}>All matches</Link>
            <Link href="/leagues" prefetch={false}>Global catalogue</Link>
            <Link href="/teams" prefetch={false}>Teams</Link>
          </div>
          <CountryTree
            countryGroups={countryGroups}
            selectedCountry={selectedCountry}
            selectedLeague={selectedLeague}
            date={date}
            todayDate={todayDate}
            explicitTz={explicitTz}
            status={status}
          />
        </div>
      </details>

      <aside className="scoreSidebar" aria-label="Football navigation">
        <div className="sidebarSection">
          <div className="sidebarLabel">Football</div>
          <Link className={!selectedCountry && !selectedLeague ? "sidebarItem active" : "sidebarItem"} href={buildScoreboardHref({ date, todayDate, explicitTz })} prefetch={false}>
            <span className="sidebarIcon" aria-hidden="true">⚽</span>
            <span>All matches</span>
          </Link>
          <Link className="sidebarItem" href="/leagues" prefetch={false}>
            <span className="sidebarIcon" aria-hidden="true">▦</span>
            <span>Global catalogue</span>
          </Link>
          <Link className="sidebarItem" href="/teams" prefetch={false}>
            <span className="sidebarIcon" aria-hidden="true">♙</span>
            <span>Teams</span>
          </Link>
        </div>

        <div className="sidebarSection sidebarCountriesSection">
          <div className="sidebarLabel">Countries &amp; competitions</div>
          <CountryTree
            countryGroups={countryGroups}
            selectedCountry={selectedCountry}
            selectedLeague={selectedLeague}
            date={date}
            todayDate={todayDate}
            explicitTz={explicitTz}
            status={status}
          />
        </div>
      </aside>
    </>
  );
}

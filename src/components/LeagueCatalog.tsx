"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { SafeLogo } from "@/components/SafeLogo";
import type { CompetitionCategory, CompetitionCoverage } from "@/lib/football-catalogue";

export type LeagueCatalogRow = {
  id: number;
  name: string;
  type: string;
  category: CompetitionCategory;
  logo: string | null;
  country: string;
  countryCode: string | null;
  countryFlag: string | null;
  isInternational: boolean;
  routeKey: string;
  activeSeasonYear: number;
  currentSeason: boolean;
  availableSeasonYears: number[];
  coverage: CompetitionCoverage;
  standings: boolean;
};

type CoverageFilter = "all" | "standings" | "events" | "lineups" | "statistics" | "predictions";

function matchesCoverage(coverage: CompetitionCoverage, filter: CoverageFilter): boolean {
  if (filter === "all") return true;
  if (filter === "standings") return coverage.standings;
  if (filter === "events") return coverage.fixtures.events;
  if (filter === "lineups") return coverage.fixtures.lineups;
  if (filter === "statistics") return coverage.fixtures.statistics_fixtures || coverage.fixtures.statistics_players;
  if (filter === "predictions") return coverage.predictions;
  return true;
}

function categoryLabel(category: CompetitionCategory): string {
  if (category === "international") return "International";
  if (category === "domestic_cup") return "Domestic cup";
  if (category === "domestic_league") return "Domestic league";
  return "Competition";
}

export function LeagueCatalog({
  leagues,
  availableSeasons = [],
  countries: referenceCountries = [],
}: {
  leagues: LeagueCatalogRow[];
  availableSeasons?: number[];
  countries?: Array<{ name: string; code: string | null; isInternational: boolean }>;
}) {
  const [query, setQuery] = useState("");
  const [country, setCountry] = useState("all");
  const [category, setCategory] = useState<"all" | CompetitionCategory>("all");
  const [season, setSeason] = useState("all");
  const [coverageFilter, setCoverageFilter] = useState<CoverageFilter>("all");

  const countries = useMemo(() => {
    const map = new Map<string, { name: string; code: string | null; isInternational: boolean }>();
    for (const ref of referenceCountries) {
      if (!map.has(ref.name)) {
        map.set(ref.name, ref);
      }
    }
    for (const league of leagues) {
      if (!map.has(league.country)) {
        map.set(league.country, {
          name: league.country,
          code: league.countryCode,
          isInternational: league.isInternational,
        });
      }
    }
    return [...map.values()].sort((a, b) => {
      if (a.isInternational !== b.isInternational) return a.isInternational ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  }, [leagues, referenceCountries]);

  const seasonOptions = useMemo(() => {
    const set = new Set<number>(availableSeasons);
    for (const league of leagues) {
      for (const year of league.availableSeasonYears) set.add(year);
    }
    return [...set].sort((a, b) => b - a);
  }, [leagues, availableSeasons]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const targetSeason = season === "all" ? null : Number(season);

    return leagues.filter((league) => {
      const matchesQuery = !needle
        || league.name.toLowerCase().includes(needle)
        || league.country.toLowerCase().includes(needle)
        || (league.countryCode ?? "").toLowerCase().includes(needle);
      const matchesCountry = country === "all" || league.country === country;
      const matchesCategory = category === "all" || league.category === category;
      const matchesSeason = targetSeason === null || league.availableSeasonYears.includes(targetSeason);
      const matchesCap = matchesCoverage(league.coverage, coverageFilter);
      return matchesQuery && matchesCountry && matchesCategory && matchesSeason && matchesCap;
    });
  }, [leagues, query, country, category, season, coverageFilter]);

  return (
    <section className="allLeaguesSection">
      <div className="sectionHeading">
        <div>
          <p className="eyebrow">GLOBAL COMPETITION DIRECTORY</p>
          <h2>All countries, leagues &amp; cups</h2>
        </div>
        <span className="badge">{filtered.length} of {leagues.length}</span>
      </div>

      <div className="leagueCatalogFilters globalCatalogFilters">
        <label className="leagueSearch">
          <span>Search</span>
          <input
            type="search"
            placeholder="Competition, country or ISO code"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>

        <label>
          <span>Country / Scope</span>
          <select value={country} onChange={(event) => setCountry(event.target.value)}>
            <option value="all">All countries ({countries.length})</option>
            {countries.map((item) => (
              <option value={item.name} key={item.name}>
                {item.name}{item.code ? ` (${item.code})` : item.isInternational ? " (International)" : ""}
              </option>
            ))}
          </select>
        </label>

        <label>
          <span>Category</span>
          <select
            value={category}
            onChange={(event) => setCategory(event.target.value as "all" | CompetitionCategory)}
          >
            <option value="all">All categories</option>
            <option value="domestic_league">Domestic leagues</option>
            <option value="domestic_cup">Domestic cups</option>
            <option value="international">International</option>
          </select>
        </label>

        <label>
          <span>Season</span>
          <select value={season} onChange={(event) => setSeason(event.target.value)}>
            <option value="all">All seasons</option>
            {seasonOptions.map((year) => (
              <option value={String(year)} key={year}>{year}</option>
            ))}
          </select>
        </label>

        <label>
          <span>Provider coverage</span>
          <select
            value={coverageFilter}
            onChange={(event) => setCoverageFilter(event.target.value as CoverageFilter)}
          >
            <option value="all">Any coverage</option>
            <option value="standings">Standings</option>
            <option value="events">Match events</option>
            <option value="lineups">Lineups</option>
            <option value="statistics">Statistics</option>
            <option value="predictions">Predictions</option>
          </select>
        </label>
      </div>

      {!filtered.length ? (
        <div className="emptyState" role="status">
          <h3>No competitions found</h3>
          <p>Try broadening your search, country, season, or provider-coverage filter.</p>
        </div>
      ) : (
        <div className="leagueCatalogList">
          {filtered.map((league) => {
            const capabilityBadges = [
              league.coverage.standings ? "Standings" : null,
              league.coverage.fixtures.events ? "Events" : null,
              league.coverage.fixtures.lineups ? "Lineups" : null,
              league.coverage.fixtures.statistics_fixtures ? "Stats" : null,
            ].filter((item): item is string => item !== null);

            return (
              <article className="leagueCatalogRow" key={league.id}>
                <SafeLogo src={league.logo} alt={league.name} fallbackText={league.name} size={38} />
                <div className="leagueCatalogIdentity">
                  <div className="leagueCatalogCountryRow">
                    <SafeLogo
                      src={league.countryFlag}
                      alt={league.country}
                      fallbackText={league.isInternational ? "INT" : league.countryCode ?? league.country}
                      size={14}
                    />
                    <span>
                      {league.country}
                      {league.countryCode ? ` · ${league.countryCode}` : ""}
                      {" · "}{categoryLabel(league.category)}
                    </span>
                  </div>
                  <strong>{league.name}</strong>
                  <div className="leagueCatalogMetaRow">
                    <span className={league.currentSeason ? "seasonPill current" : "seasonPill"}>
                      Season {league.activeSeasonYear}{league.currentSeason ? " · Current" : ""}
                    </span>
                    {league.availableSeasonYears.length > 1 ? (
                      <span className="seasonCountPill">{league.availableSeasonYears.length} seasons</span>
                    ) : null}
                    {capabilityBadges.length ? (
                      capabilityBadges.map((cap) => (
                        <span className="capabilityTag" key={cap}>{cap}</span>
                      ))
                    ) : (
                      <span className="capabilityTag limited">Fixtures only</span>
                    )}
                  </div>
                </div>
                <div className="leagueCatalogActions">
                  <Link href={`/leagues/${league.routeKey}`} prefetch={false}>Fixtures</Link>
                  {league.standings ? (
                    <Link href={`/standings/${league.routeKey}`} prefetch={false}>Standings</Link>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

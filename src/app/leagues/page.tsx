import { Suspense } from "react";
import type { Metadata } from "next";
import { LeagueCatalog, type LeagueCatalogRow } from "@/components/LeagueCatalog";
import { CatalogSkeleton } from "@/components/ScoreboardSkeleton";
import { SiteHeader } from "@/components/SiteHeader";
import { getAvailableSeasons, getCompetitionCatalog, getCountries } from "@/lib/football";
import type { Competition, Country } from "@/lib/football-catalogue";
import { buildPageMetadata, isSyntheticProviderRuntime } from "@/lib/seo";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return buildPageMetadata({
    title: "Global Football Countries, Leagues & Cups | Live Sports",
    description: "Browse global football countries, international tournaments, domestic leagues, domestic cups, seasons, and provider coverage.",
    canonicalPath: "/leagues",
  });
}

async function GlobalCatalogueContent() {
  let competitions: Competition[] = [];
  let countries: Country[] = [];
  let seasons: number[] = [];
  let apiError = false;
  let stale = false;

  const [countriesResult, competitionsResult, seasonsResult] = await Promise.allSettled([
    getCountries(),
    getCompetitionCatalog(),
    getAvailableSeasons(),
  ]);

  if (competitionsResult.status === "fulfilled") {
    competitions = competitionsResult.value.competitions;
    if (competitionsResult.value.freshness?.state === "stale") stale = true;
  } else {
    apiError = true;
  }

  if (countriesResult.status === "fulfilled") {
    countries = countriesResult.value.countries;
    if (countriesResult.value.freshness?.state === "stale") stale = true;
  }

  if (seasonsResult.status === "fulfilled") {
    seasons = seasonsResult.value.seasons;
  }

  const rows: LeagueCatalogRow[] = competitions.map((competition) => ({
    id: competition.id,
    name: competition.name,
    type: competition.type,
    category: competition.category,
    logo: competition.logo,
    country: competition.country.name,
    countryCode: competition.country.code,
    countryFlag: competition.country.flag,
    isInternational: competition.country.isInternational,
    routeKey: competition.routeKey,
    activeSeasonYear: competition.activeSeason.year,
    currentSeason: competition.activeSeason.current,
    availableSeasonYears: competition.availableSeasonYears,
    coverage: competition.activeSeason.coverage,
    standings: competition.activeSeason.coverage.standings,
  }));

  const internationalCount = competitions.filter((item) => item.category === "international").length;
  const domesticCupCount = competitions.filter((item) => item.category === "domestic_cup").length;
  const domesticLeagueCount = competitions.filter((item) => item.category === "domestic_league").length;

  return (
    <>
        {stale ? (
          <div className="notice staleNotice allLeaguesNotice" role="status">
            Displaying cached catalogue metadata while live provider refresh is temporarily unavailable.
          </div>
        ) : null}

        {!apiError && rows.length > 0 ? (
          <div className="catalogSummaryGrid">
            <div className="catalogStatCard">
              <span>Countries &amp; regions</span>
              <strong>{countries.length || new Set(rows.map((row) => row.country)).size}</strong>
            </div>
            <div className="catalogStatCard">
              <span>Domestic leagues</span>
              <strong>{domesticLeagueCount}</strong>
            </div>
            <div className="catalogStatCard">
              <span>Domestic cups</span>
              <strong>{domesticCupCount}</strong>
            </div>
            <div className="catalogStatCard">
              <span>International</span>
              <strong>{internationalCount}</strong>
            </div>
            <div className="catalogStatCard">
              <span>Seasons tracked</span>
              <strong>{seasons.length || new Set(rows.flatMap((row) => row.availableSeasonYears)).size}</strong>
            </div>
          </div>
        ) : null}

        {apiError ? (
          <div className="notice error allLeaguesNotice" role="alert">
            The football competition catalogue could not be loaded right now. Please try again shortly.
          </div>
        ) : rows.length ? (
          <LeagueCatalog
            leagues={rows}
            availableSeasons={seasons}
            countries={countries.map((item) => ({
              name: item.name,
              code: item.code,
              isInternational: item.isInternational,
            }))}
          />
        ) : (
          <div className="notice allLeaguesNotice" role="status">
            No competitions were returned by the football data provider.
          </div>
        )}
    </>
  );
}

export default function LeaguesPage() {
  const syntheticRuntime = isSyntheticProviderRuntime();
  return (
    <main>
      <SiteHeader />
      <section className="content pageTop">
        <p className="eyebrow">GLOBAL FOOTBALL CATALOGUE</p>
        <h1 className="pageTitle">Countries, leagues &amp; cups</h1>
        <p className="muted">
          Reference catalogue normalized dynamically from API-Football&apos;s countries, competitions, and seasons endpoints.
          No competition list is hardcoded, and every feature badge reflects verified provider coverage.
        </p>

        {syntheticRuntime ? (
          <div className="notice syntheticNotice allLeaguesNotice" role="status">
            <strong>Synthetic development dataset active:</strong> Displaying deterministic multi-continent synthetic countries, competitions, and coverage profiles.
          </div>
        ) : null}

        <Suspense fallback={<CatalogSkeleton />}>
          <GlobalCatalogueContent />
        </Suspense>
      </section>
    </main>
  );
}

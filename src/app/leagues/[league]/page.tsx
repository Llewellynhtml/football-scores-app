import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MatchList } from "@/components/MatchList";
import { SafeLogo } from "@/components/SafeLogo";
import { SiteHeader } from "@/components/SiteHeader";
import { TimezoneSelector } from "@/components/TimezoneSelector";
import { prettyDate } from "@/lib/dates";
import {
  getCompetitionByIdOrRoute,
  getCompetitionFixturesForSeason,
  getFixtureRounds,
  type Fixture,
} from "@/lib/football";
import {
  extractAvailableFixtureDates,
  type Competition,
  type CompetitionCoverage,
  type CompetitionRound,
} from "@/lib/football-catalogue";
import { footballDataContext } from "@/lib/football-config";
import {
  appendTimezoneQuery,
  decodeTimezoneCookie,
  resolveViewerTimeZone,
  TIMEZONE_COOKIE_NAME,
} from "@/lib/football-timezone";
import { buildPageMetadata, isSyntheticProviderRuntime } from "@/lib/seo";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ league: string }>;
  searchParams: Promise<{ season?: string; tz?: string }>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { league } = await params;
  const query = await searchParams;

  const competition = await getCompetitionByIdOrRoute(league).catch((error) => {
    console.error("League metadata API error", { league, error });
    return undefined;
  });

  if (competition === null) notFound();
  if (!competition) {
    return buildPageMetadata({
      title: "Competition fixtures | Live Sports",
      description: "Football competition fixtures and results.",
      canonicalPath: "/leagues",
      noindex: true,
    });
  }

  const requestedSeason = query.season && /^\d{4}$/.test(query.season) ? Number(query.season) : null;
  const season = requestedSeason
    ? competition.seasons.find((item) => item.year === requestedSeason) ?? competition.activeSeason
    : competition.activeSeason;

  return buildPageMetadata({
    title: `${competition.name} (${competition.country.name}) — Season ${season.year} Fixtures | Live Sports`,
    description: `${competition.name} (${competition.type}) fixtures, rounds, available dates, and provider coverage for season ${season.year}.`,
    canonicalPath: `/leagues/${competition.routeKey}`,
    noindex: Boolean(query.season || query.tz?.trim()),
  });
}

function coverageItems(coverage: CompetitionCoverage) {
  return [
    ["Events", coverage.fixtures.events],
    ["Lineups", coverage.fixtures.lineups],
    ["Match stats", coverage.fixtures.statistics_fixtures],
    ["Player stats", coverage.fixtures.statistics_players],
    ["Standings", coverage.standings],
    ["Players", coverage.players],
    ["Top scorers", coverage.top_scorers],
    ["Top assists", coverage.top_assists],
    ["Top cards", coverage.top_cards],
    ["Injuries", coverage.injuries],
    ["Predictions", coverage.predictions],
    ["Odds", coverage.odds],
  ] as const;
}

export default async function LeaguePage({ params, searchParams }: Props) {
  const [{ league }, query, cookieStore] = await Promise.all([params, searchParams, cookies()]);
  const tzResolution = resolveViewerTimeZone({
    queryTz: query.tz,
    cookieTz: decodeTimezoneCookie(cookieStore.get(TIMEZONE_COOKIE_NAME)?.value),
  });
  const activeTimeZone = tzResolution.timeZone;
  const explicitQueryTz = tzResolution.source === "query" ? activeTimeZone : undefined;
  const scoresHref = appendTimezoneQuery("/", explicitQueryTz);
  const dataContext = footballDataContext();
  const syntheticRuntime = isSyntheticProviderRuntime();

  let competition: Competition | null = null;
  let fixtures: Fixture[] = [];
  let rounds: CompetitionRound[] = [];
  let apiError = false;
  let fixturesError = false;

  try {
    competition = await getCompetitionByIdOrRoute(league);
  } catch (error) {
    apiError = true;
    console.error("Unable to resolve API-Football league", { league, error });
  }

  if (!competition && !apiError) notFound();

  if (!competition) {
    return (
      <main>
        <SiteHeader explicitTz={explicitQueryTz} />
        <section className="content pageTop" data-active-timezone={activeTimeZone}>
          <div className="notice error" role="alert">
            Competition data could not be loaded from the football provider right now. Please try again later.
          </div>
          <div className="cardActions leaguePageActions">
            <Link href="/leagues">All leagues &amp; cups</Link>
          </div>
        </section>
      </main>
    );
  }

  const requestedSeasonYear = query.season && /^\d{4}$/.test(query.season) ? Number(query.season) : null;
  const selectedSeason = requestedSeasonYear
    ? competition.seasons.find((item) => item.year === requestedSeasonYear) ?? competition.activeSeason
    : competition.activeSeason;

  const [fixturesOutcome, roundsOutcome] = await Promise.allSettled([
    getCompetitionFixturesForSeason(competition.id, selectedSeason.year, {
      isCurrentSeason: selectedSeason.current,
      seasonStart: selectedSeason.start,
      seasonEnd: selectedSeason.end,
    }),
    getFixtureRounds(competition.id, selectedSeason.year, { dates: true }),
  ]);

  if (fixturesOutcome.status === "fulfilled") {
    fixtures = fixturesOutcome.value.fixtures;
  } else {
    fixturesError = true;
    console.error("Unable to load API-Football league fixtures", {
      league: competition.routeKey,
      season: selectedSeason.year,
      error: fixturesOutcome.reason,
    });
  }

  if (roundsOutcome.status === "fulfilled") {
    rounds = roundsOutcome.value.rounds;
  }

  const availableDates = extractAvailableFixtureDates(fixtures, activeTimeZone);
  const competitionLookup = new Map<number, Competition>([[competition.id, competition]]);

  return (
    <main>
      <SiteHeader explicitTz={explicitQueryTz} />
      <section className="content pageTop" data-active-timezone={activeTimeZone}>
        <div className="detailTopBar">
          <nav className="breadcrumbNav" aria-label="Breadcrumb">
            <Link href={scoresHref} prefetch={false}>Scores</Link>
            <span aria-hidden="true">/</span>
            <Link href="/leagues" prefetch={false}>Leagues &amp; cups</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{competition.name}</span>
          </nav>
          <TimezoneSelector
            activeTimeZone={activeTimeZone}
            source={tzResolution.source}
            hasExplicitQueryTz={Boolean(explicitQueryTz)}
            variant="light"
          />
        </div>

        {tzResolution.invalidQueryTz ? (
          <div className="notice staleNotice" role="status">
            <strong>Unrecognized timezone:</strong> &ldquo;{tzResolution.invalidQueryTz}&rdquo; is not a valid IANA timezone. Showing fixture times in <strong>{activeTimeZone}</strong>.
          </div>
        ) : null}

        <div className="leagueHero">
          <SafeLogo src={competition.logo} alt={competition.name} fallbackText={competition.name} size={64} />
          <div>
            <div className="leagueCountryMeta">
              <SafeLogo
                src={competition.country.flag}
                alt={competition.country.name}
                fallbackText={competition.country.isInternational ? "INT" : competition.country.code ?? competition.country.name}
                size={18}
              />
              <p className="eyebrow">
                {competition.country.name}
                {competition.country.code ? ` · ${competition.country.code}` : competition.country.isInternational ? " · International" : ""}
                {" · "}{competition.type}
              </p>
            </div>
            <h1 className="pageTitle">{competition.name}</h1>
            <p className="muted">
              Canonical ID #{competition.id} · Season {selectedSeason.year}. Seasons, rounds, and coverage reflect provider metadata without fabrication.
            </p>
          </div>
        </div>

        {syntheticRuntime ? (
          <div className="notice syntheticNotice" role="status">
            <strong>Synthetic development dataset active:</strong> Displaying deterministic synthetic competition metadata and fixtures.
          </div>
        ) : dataContext.isHistoricalDevelopmentData ? (
          <div className="notice">
            Free-plan development mode is showing API-Football season {selectedSeason.year}. Switch <code>API_FOOTBALL_DATA_MODE</code> to <code>current</code> after upgrading the API plan.
          </div>
        ) : null}

        <div className="leagueSeasonFacts">
          <div>
            <span>Season</span>
            <strong>{selectedSeason.year}</strong>
          </div>
          <div>
            <span>Starts</span>
            <strong>{selectedSeason.start ? prettyDate(selectedSeason.start) : "—"}</strong>
          </div>
          <div>
            <span>Ends</span>
            <strong>{selectedSeason.end ? prettyDate(selectedSeason.end) : "—"}</strong>
          </div>
          <div>
            <span>Current season</span>
            <strong className={selectedSeason.current ? "seasonState current" : "seasonState"}>
              {selectedSeason.current ? "Yes" : "No"}
            </strong>
          </div>
        </div>

        {competition.seasons.length > 1 ? (
          <div className="seasonSelectorBar" aria-label="Available seasons">
            <span className="seasonSelectorLabel">Seasons:</span>
            {competition.seasons.map((seasonOption) => {
              const isSelected = seasonOption.year === selectedSeason.year;
              const baseHref = seasonOption.year === competition.activeSeason.year
                ? `/leagues/${competition.routeKey}`
                : `/leagues/${competition.routeKey}?season=${seasonOption.year}`;
              const href = appendTimezoneQuery(baseHref, explicitQueryTz);
              return (
                <Link
                  className={isSelected ? "filterChip active" : "filterChip"}
                  href={href}
                  key={seasonOption.year}
                  prefetch={false}
                >
                  {seasonOption.year}{seasonOption.current ? " (Current)" : ""}
                </Link>
              );
            })}
          </div>
        ) : null}

        <div className="coverageGrid leagueCoverageCompact" aria-label="Provider data coverage">
          {coverageItems(selectedSeason.coverage).map(([label, available]) => (
            <span className={available ? "coverageChip available" : "coverageChip"} key={label}>
              <span aria-hidden="true">{available ? "✓" : "–"}</span>
              {label}
            </span>
          ))}
        </div>

        {rounds.length > 0 ? (
          <section className="roundsPanel" aria-label="Competition rounds">
            <div className="roundsHeader">
              <p className="eyebrow">ROUNDS ({rounds.length})</p>
              {availableDates.length > 0 ? (
                <span className="badge">{availableDates.length} fixture dates</span>
              ) : null}
            </div>
            <div className="roundsList">
              {rounds.map((round) => (
                <span className="roundChip" key={round.name}>
                  <strong>{round.name}</strong>
                  {round.dates.length > 0 ? <small>{round.dates[0]}</small> : null}
                </span>
              ))}
            </div>
          </section>
        ) : null}

        {availableDates.length > 0 ? (
          <div className="availableDatesStrip" aria-label="Available fixture dates">
            <span className="seasonSelectorLabel">Fixture dates:</span>
            {availableDates.slice(0, 12).map((isoDate) => (
              <Link className="dateChipLink" href={appendTimezoneQuery(`/?date=${isoDate}&league=${competition.routeKey}`, explicitQueryTz)} key={isoDate} prefetch={false}>
                {isoDate}
              </Link>
            ))}
          </div>
        ) : null}

        <div className="sectionHeading">
          <div>
            <p className="eyebrow">FIXTURES</p>
            <h2>Season {selectedSeason.year} schedule &amp; results</h2>
          </div>
          <div className="cardActions leaguePageActions">
            {selectedSeason.coverage.standings ? (
              <Link href={`/standings/${competition.routeKey}${selectedSeason.year === competition.activeSeason.year ? "" : `?season=${selectedSeason.year}`}`} prefetch={false}>Standings &amp; player stats</Link>
            ) : null}
            <Link href="/leagues" prefetch={false}>All leagues</Link>
          </div>
        </div>

        {fixturesError ? (
          <div className="notice error" role="alert">
            Fixtures for this competition could not be loaded right now. The competition overview remains available.
          </div>
        ) : (
          <MatchList
            fixtures={fixtures}
            competitionLookup={competitionLookup}
            timeZone={activeTimeZone}
            explicitTz={explicitQueryTz}
            emptyTitle="No fixtures scheduled"
            emptyDescription={`No fixtures were returned for ${competition.name} in season ${selectedSeason.year}.`}
          />
        )}
      </section>
    </main>
  );
}

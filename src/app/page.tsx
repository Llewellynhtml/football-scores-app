import { Suspense } from "react";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { CompetitionFilter } from "@/components/CompetitionFilter";
import { DateNavigator } from "@/components/DateNavigator";
import { FootballSidebar } from "@/components/FootballSidebar";
import { LocalDateTime, LocalTimezoneLabel } from "@/components/LocalDateTime";
import { MatchList } from "@/components/MatchList";
import { ScoreboardSkeleton } from "@/components/ScoreboardSkeleton";
import { SiteHeader } from "@/components/SiteHeader";
import { StatusFilter } from "@/components/StatusFilter";
import { TimezoneSelector } from "@/components/TimezoneSelector";
import { isISODate } from "@/lib/dates";
import {
  competitionsFromFixtures,
  getCompetitionCatalog,
  getDailyFixturesResult,
  getFixturesForLocalDay,
  type Fixture,
} from "@/lib/football";
import {
  countDailyFixtureStatuses,
  filterDailyFixtures,
  groupFixturesByCompetition,
  groupNavigationByCountry,
  normalizeDailyStatusFilter,
  type Competition,
} from "@/lib/football-catalogue";
import { fixtureDateAllowed, footballDataContext } from "@/lib/football-config";
import {
  decodeTimezoneCookie,
  resolveDailyDateNavigation,
  resolveTodayInTimeZone,
  resolveViewerTimeZone,
  TIMEZONE_COOKIE_NAME,
  type ViewerTimeZoneResolution,
} from "@/lib/football-timezone";
import { buildPageMetadata, isSyntheticProviderRuntime } from "@/lib/seo";
import { slugify } from "@/lib/slug";

type PageQuery = {
  date?: string;
  tz?: string;
  league?: string;
  country?: string;
  status?: string;
};

type PageProps = {
  searchParams: Promise<PageQuery>;
};

export async function generateMetadata({ searchParams }: PageProps): Promise<Metadata> {
  const query = await searchParams;
  const hasFilters = Boolean(
    query.date
    || query.tz
    || query.league
    || query.country
    || (query.status && query.status !== "all"),
  );
  const dateLabel = query.date && isISODate(query.date) ? ` (${query.date})` : "";

  return buildPageMetadata({
    title: `Football Scores & Daily Fixtures${dateLabel} | Live Sports`,
    description: "Global football live scores, daily fixture schedules, countries, domestic leagues, cups, and international competitions.",
    canonicalPath: "/",
    noindex: hasFilters,
  });
}

async function ScoreboardContent({
  query,
  tzResolution,
}: {
  query: PageQuery;
  tzResolution: ViewerTimeZoneResolution;
}) {
  const activeTimeZone = tzResolution.timeZone;
  const explicitQueryTz = tzResolution.source === "query" ? activeTimeZone : undefined;
  const todayDate = resolveTodayInTimeZone(activeTimeZone, {
    fixedDateUtc: process.env.FOOTBALL_FIXED_DATE_UTC,
  });
  const rawDate = query.date?.trim();
  const invalidDateRequested = Boolean(rawDate && !isISODate(rawDate));
  const dateOutOfWindow = Boolean(rawDate && isISODate(rawDate) && !fixtureDateAllowed(rawDate));
  const dateNav = resolveDailyDateNavigation(rawDate ?? todayDate, todayDate);
  const status = normalizeDailyStatusFilter(query.status);
  const dataContext = footballDataContext();
  const syntheticRuntime = isSyntheticProviderRuntime();
  const configured = Boolean(process.env.API_FOOTBALL_KEY || process.env.API_SPORTS_KEY);

  let dayFixtures: Fixture[] = [];
  let catalogCompetitions: Competition[] = [];
  let apiError: string | null = null;
  let freshnessState: "fresh" | "stale" | null = null;

  if (configured && !invalidDateRequested && !dateOutOfWindow) {
    const fixturesPromise = activeTimeZone === "UTC"
      ? getDailyFixturesResult(dateNav.selectedDate)
      : getFixturesForLocalDay(dateNav.selectedDate, activeTimeZone);

    const [fixturesOutcome, catalogOutcome] = await Promise.allSettled([
      fixturesPromise,
      getCompetitionCatalog(),
    ]);

    if (fixturesOutcome.status === "fulfilled") {
      dayFixtures = fixturesOutcome.value.fixtures;
      freshnessState = fixturesOutcome.value.freshness?.state ?? null;
    } else {
      apiError = fixturesOutcome.reason instanceof Error
        ? fixturesOutcome.reason.message
        : "Football data request failed";
      console.error("Unable to load football fixtures", fixturesOutcome.reason);
    }

    if (catalogOutcome.status === "fulfilled") {
      catalogCompetitions = catalogOutcome.value.competitions;
    }
  }

  const competitionLookup = new Map<number, Competition>(
    catalogCompetitions.map((competition) => [competition.id, competition]),
  );

  const allGroups = groupFixturesByCompetition(dayFixtures, competitionLookup);
  const countryGroups = groupNavigationByCountry(allGroups, catalogCompetitions);
  const competitions = competitionsFromFixtures(dayFixtures);
  const countsByLeagueId = new Map<number, number>(allGroups.map((group) => [group.id, group.fixtures.length]));

  const selectedCountryGroup = query.country
    ? countryGroups.find((group) => group.country.slug === slugify(query.country!))
    : undefined;

  const selectedCompetition = query.league
    ? competitions.find(
        (competition) =>
          competition.routeKey === query.league
          || String(competition.id) === query.league
          || slugify(competition.name) === query.league,
      )
    : undefined;

  const scopedBeforeStatus = filterDailyFixtures(dayFixtures, {
    country: selectedCountryGroup?.country.slug,
    league: selectedCompetition?.routeKey,
  });

  const statusCounts = countDailyFixtureStatuses(scopedBeforeStatus);

  const fixtures = filterDailyFixtures(scopedBeforeStatus, { status });

  const hasActiveFilters = Boolean(selectedCompetition || selectedCountryGroup || status !== "all");
  const headingTitle = selectedCompetition
    ? selectedCompetition.name
    : selectedCountryGroup
      ? `${selectedCountryGroup.country.name} competitions`
      : "All global competitions";

  const emptyTitle = dayFixtures.length === 0
    ? `No matches scheduled for ${dateNav.selectedDate}`
    : "No matches match your filter";

  const emptyDescription = dayFixtures.length === 0
    ? "Try navigating to the previous or next day, or browse the global competition catalogue."
    : "Try clearing the active status, country, or competition filter to view all fixtures for this date.";

  const resetParams = new URLSearchParams();
  if (!dateNav.isToday) resetParams.set("date", dateNav.selectedDate);
  if (explicitQueryTz) resetParams.set("tz", explicitQueryTz);
  const resetHref = resetParams.toString() ? `/?${resetParams.toString()}` : "/";

  return (
    <div
      className="scoreboardShell"
      data-active-timezone={activeTimeZone}
      data-selected-date={dateNav.selectedDate}
    >
      <FootballSidebar
        countryGroups={countryGroups}
        selectedCountry={selectedCountryGroup?.country.slug}
        selectedLeague={selectedCompetition?.routeKey}
        date={dateNav.selectedDate}
        todayDate={dateNav.todayDate}
        explicitTz={explicitQueryTz}
        status={status}
      />

      <div className="scoreMain">
        <section className="scoreboardIntro">
          <div>
            <p className="eyebrow">GLOBAL FOOTBALL</p>
            <h1>Scores &amp; daily fixtures</h1>
            <p>
              <LocalDateTime value={dateNav.selectedDate} mode="date" explicitTimeZone={activeTimeZone} /> · Local calendar &amp; kick-offs in{" "}
              <strong><LocalTimezoneLabel explicitTimeZone={activeTimeZone} /></strong>
            </p>
          </div>
          <div className="scoreboardIntroRight">
            <TimezoneSelector
              activeTimeZone={activeTimeZone}
              source={tzResolution.source}
              hasExplicitQueryTz={Boolean(explicitQueryTz)}
            />
            <div className="scoreboardMetrics">
              <div className="scoreboardMetric">
                <span>{apiError || invalidDateRequested ? "—" : fixtures.length}</span>
                <small>matches</small>
              </div>
              <div className="scoreboardMetric liveMetric">
                <span>{apiError || invalidDateRequested ? "—" : statusCounts.live}</span>
                <small>live</small>
              </div>
            </div>
          </div>
        </section>

        <section className="scorePanel">
          {syntheticRuntime ? (
            <div className="notice syntheticNotice" role="status">
              <strong>Synthetic development dataset active:</strong> Displaying deterministic synthetic clubs, competitions, and scores for local testing. No real API-Football quota is used.
            </div>
          ) : dataContext.isHistoricalDevelopmentData ? (
            <div className="notice">
              Free-plan development mode uses provider league metadata{dataContext.freeSeason ? ` with configured season ${dataContext.freeSeason}` : " to select an available season"}. Visitor times are shown in each viewer&apos;s selected timezone.
            </div>
          ) : null}

          {tzResolution.invalidQueryTz ? (
            <div className="notice staleNotice" role="status">
              <strong>Unrecognized timezone:</strong> &ldquo;{tzResolution.invalidQueryTz}&rdquo; is not a valid IANA timezone. Showing calendar and kick-offs in <strong>{activeTimeZone}</strong>.
            </div>
          ) : null}

          <DateNavigator
            selectedDate={dateNav.selectedDate}
            previousDate={dateNav.previousDate}
            nextDate={dateNav.nextDate}
            todayDate={dateNav.todayDate}
            isToday={dateNav.isToday}
            activeTimeZone={activeTimeZone}
            explicitTz={explicitQueryTz}
            status={status}
            country={selectedCountryGroup?.country.slug}
            league={selectedCompetition?.routeKey}
          />

          {invalidDateRequested ? (
            <div className="notice error" role="alert">
              <strong>Invalid date requested:</strong> &ldquo;{rawDate}&rdquo; is not a valid calendar date (expected <code>YYYY-MM-DD</code>).{" "}
              <Link className="inlineResetLink" href={explicitQueryTz ? `/?tz=${encodeURIComponent(explicitQueryTz)}` : "/"}>
                Return to today&apos;s fixtures
              </Link>
            </div>
          ) : dateOutOfWindow ? (
            <div className="notice error" role="alert">
              <strong>Date outside operational window:</strong> &ldquo;{rawDate}&rdquo; is outside the supported schedule range.{" "}
              <Link className="inlineResetLink" href={explicitQueryTz ? `/?tz=${encodeURIComponent(explicitQueryTz)}` : "/"}>
                Return to today&apos;s fixtures
              </Link>
            </div>
          ) : !configured ? (
            <div className="notice">
              API integration is ready. Configure a provider key (or synthetic loopback provider in development) to load football fixtures.
            </div>
          ) : apiError ? (
            <div className="notice error" role="alert">
              <strong>Provider temporarily unavailable:</strong> Football fixture data could not be loaded for {dateNav.selectedDate}. This is usually caused by a temporary rate limit, daily quota limit, or upstream outage.
            </div>
          ) : (
            <>
              {freshnessState === "stale" ? (
                <div className="notice staleNotice" role="status">
                  Live provider refresh is temporarily unavailable. Displaying cached fixtures from persistent storage.
                </div>
              ) : null}

              <StatusFilter
                date={dateNav.selectedDate}
                todayDate={dateNav.todayDate}
                explicitTz={explicitQueryTz}
                country={selectedCountryGroup?.country.slug}
                league={selectedCompetition?.routeKey}
                selected={status}
                counts={statusCounts}
              />

              {competitions.length > 0 ? (
                <CompetitionFilter
                  competitions={competitions}
                  selected={selectedCompetition?.routeKey}
                  status={status}
                  date={dateNav.selectedDate}
                  todayDate={dateNav.todayDate}
                  explicitTz={explicitQueryTz}
                  country={selectedCountryGroup?.country.slug}
                  countsByLeagueId={countsByLeagueId}
                />
              ) : null}

              <div className="sectionHeading compactScoreHeading">
                <div>
                  {selectedCompetition?.country ? (
                    <p className="eyebrow">{selectedCompetition.country}</p>
                  ) : selectedCountryGroup ? (
                    <p className="eyebrow">COUNTRY FILTER</p>
                  ) : (
                    <p className="eyebrow">DAILY SCHEDULE · {allGroups.length} COMPETITIONS</p>
                  )}
                  <h2>{headingTitle}</h2>
                </div>
                <div className="headingActions">
                  {hasActiveFilters ? (
                    <Link className="clearFilterLink" href={resetHref}>
                      Reset filters
                    </Link>
                  ) : null}
                  <span className="badge">{fixtures.length} fixtures</span>
                </div>
              </div>

              <MatchList
                fixtures={fixtures}
                competitionLookup={competitionLookup}
                selectedDate={dateNav.selectedDate}
                timeZone={activeTimeZone}
                explicitTz={explicitQueryTz}
                emptyTitle={emptyTitle}
                emptyDescription={emptyDescription}
              />
            </>
          )}
        </section>
      </div>
    </div>
  );
}

export default async function Home({ searchParams }: PageProps) {
  const [query, cookieStore] = await Promise.all([searchParams, cookies()]);
  const tzResolution = resolveViewerTimeZone({
    queryTz: query.tz,
    cookieTz: decodeTimezoneCookie(cookieStore.get(TIMEZONE_COOKIE_NAME)?.value),
  });
  const explicitQueryTz = tzResolution.source === "query" ? tzResolution.timeZone : undefined;
  const todayDate = resolveTodayInTimeZone(tzResolution.timeZone, {
    fixedDateUtc: process.env.FOOTBALL_FIXED_DATE_UTC,
  });
  const dateNav = resolveDailyDateNavigation(query.date?.trim() ?? todayDate, todayDate);

  return (
    <main>
      <SiteHeader date={dateNav.selectedDate} explicitTz={explicitQueryTz} />
      <Suspense fallback={<ScoreboardSkeleton />}>
        <ScoreboardContent query={query} tzResolution={tzResolution} />
      </Suspense>
    </main>
  );
}

import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MatchCentreDetails } from "@/components/MatchCentreDetails";
import { SiteHeader } from "@/components/SiteHeader";
import { TimezoneSelector } from "@/components/TimezoneSelector";
import { getCompetitionCoverageForLeague, getFixtureById } from "@/lib/football";
import { FOOTBALL_DATA_MODE } from "@/lib/football-config";
import { buildMatchDataFreshness, parseMatchCentreTab } from "@/lib/football-match-centre";
import {
  appendTimezoneQuery,
  decodeTimezoneCookie,
  resolveViewerTimeZone,
  TIMEZONE_COOKIE_NAME,
} from "@/lib/football-timezone";
import { buildPageMetadata, isSyntheticProviderRuntime } from "@/lib/seo";
import { fixtureIdFromSlug, slugify } from "@/lib/slug";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tz?: string; tab?: string }>;
};

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const id = fixtureIdFromSlug(slug);
  if (!id) notFound();

  const match = await getFixtureById(id).catch((error) => {
    console.error("Match metadata API error", { id, error });
    return undefined;
  });

  if (match === null) notFound();
  if (!match) {
    return buildPageMetadata({
      title: "Football match | Live Sports",
      description: "Football match details.",
      canonicalPath: `/matches/${slug}`,
      noindex: true,
    });
  }

  return buildPageMetadata({
    title: `${match.home.name} vs ${match.away.name} — ${match.league.name} | Live Sports`,
    description: `${match.home.name} vs ${match.away.name} live score, timeline, match statistics, lineups, player stats, and head-to-head in ${match.league.name}.`,
    canonicalPath: `/matches/${slug}`,
    noindex: Boolean(query.tz?.trim() || query.tab?.trim()),
  });
}

export default async function MatchPage({ params, searchParams }: Props) {
  const [{ slug }, query, cookieStore] = await Promise.all([params, searchParams, cookies()]);
  const id = fixtureIdFromSlug(slug);
  if (!id) notFound();

  const tzResolution = resolveViewerTimeZone({
    queryTz: query.tz,
    cookieTz: decodeTimezoneCookie(cookieStore.get(TIMEZONE_COOKIE_NAME)?.value),
  });
  const activeTimeZone = tzResolution.timeZone;
  const explicitQueryTz = tzResolution.source === "query" ? activeTimeZone : undefined;
  const initialTab = parseMatchCentreTab(query.tab);
  const scoresHref = appendTimezoneQuery("/", explicitQueryTz);

  const syntheticRuntime = isSyntheticProviderRuntime();
  let match: Awaited<ReturnType<typeof getFixtureById>> = null;
  let apiError = false;

  try {
    match = await getFixtureById(id);
  } catch (error) {
    apiError = true;
    console.error("Unable to load API-Football match", { id, error });
  }

  if (!match && !apiError) notFound();

  if (!match) {
    return (
      <main>
        <SiteHeader explicitTz={explicitQueryTz} />
        <section className="content pageTop" data-active-timezone={activeTimeZone}>
          <div className="notice error" role="alert">
            Match data could not be loaded right now. Please try again later.
          </div>
          <Link className="button secondary" href={scoresHref} prefetch={false}>Back to scores</Link>
        </section>
      </main>
    );
  }

  const coverageResult = await getCompetitionCoverageForLeague(match.league.id, match.league.season);
  const leagueRouteKey = `${slugify(match.league.name)}-${match.league.id}`;
  const leagueHref = appendTimezoneQuery(`/leagues/${leagueRouteKey}`, explicitQueryTz);
  const planMode = FOOTBALL_DATA_MODE === "current" ? "current" : "free";
  const initialFreshness = buildMatchDataFreshness(match.freshness, null);

  return (
    <main>
      <SiteHeader explicitTz={explicitQueryTz} />
      <section className="content pageTop" data-active-timezone={activeTimeZone}>
        <div className="detailTopBar">
          <nav className="breadcrumbNav" aria-label="Breadcrumb">
            <Link href={scoresHref} prefetch={false}>Scores</Link>
            <span aria-hidden="true">/</span>
            <Link href={leagueHref} prefetch={false}>{match.league.name}</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{match.home.name} vs {match.away.name}</span>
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
            <strong>Unrecognized timezone:</strong> &ldquo;{tzResolution.invalidQueryTz}&rdquo; is not a valid IANA timezone. Showing match times in <strong>{activeTimeZone}</strong>.
          </div>
        ) : null}

        <MatchCentreDetails
          initialFixture={match}
          coverage={coverageResult.coverage}
          coverageStatus={coverageResult.status}
          activeTimeZone={activeTimeZone}
          initialTab={initialTab}
          initialFreshness={initialFreshness}
          planMode={planMode}
          explicitQueryTz={explicitQueryTz}
          leagueHref={leagueHref}
          syntheticRuntime={syntheticRuntime}
        />
      </section>
    </main>
  );
}

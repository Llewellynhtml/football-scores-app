import type { Metadata } from "next";
import { cookies } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LocalDateTime, LocalTimezoneLabel } from "@/components/LocalDateTime";
import { MatchCentreDetails } from "@/components/MatchCentreDetails";
import { SafeLogo } from "@/components/SafeLogo";
import { SiteHeader } from "@/components/SiteHeader";
import { TimezoneSelector } from "@/components/TimezoneSelector";
import { getFixtureById } from "@/lib/football";
import { formatScorePair, formatScoreValue, normalizeMatchScore } from "@/lib/football-catalogue";
import { describeFixtureStatus } from "@/lib/football-status";
import {
  appendTimezoneQuery,
  decodeTimezoneCookie,
  resolveViewerTimeZone,
  TIMEZONE_COOKIE_NAME,
} from "@/lib/football-timezone";
import { buildPageMetadata, isSyntheticProviderRuntime } from "@/lib/seo";
import { fixtureIdFromSlug, slugify, teamUrl } from "@/lib/slug";

export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ tz?: string }>;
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
    description: `${match.home.name} vs ${match.away.name} live score, match status, score breakdown, and venue details in ${match.league.name}.`,
    canonicalPath: `/matches/${slug}`,
    noindex: Boolean(query.tz?.trim()),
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

  const statusInfo = describeFixtureStatus(match.status, {
    elapsed: match.elapsed,
    extra: match.extra,
    statusLong: match.statusLong,
  });
  const score = normalizeMatchScore(match);
  const leagueRouteKey = `${slugify(match.league.name)}-${match.league.id}`;
  const leagueHref = appendTimezoneQuery(`/leagues/${leagueRouteKey}`, explicitQueryTz);

  const scoreParts = [
    { label: "Half-time", short: "HT", score: score.halftime },
    { label: "Full-time", short: "FT", score: score.fulltime },
    { label: "Extra-time", short: "ET", score: score.extratime },
    { label: "Penalties", short: "PEN", score: score.penalty },
  ].filter(({ score: part }) => part.available);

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

        {syntheticRuntime ? (
          <div className="notice syntheticNotice" role="status">
            <strong>Synthetic development match:</strong> Displaying deterministic synthetic fixture data.
          </div>
        ) : null}

        {tzResolution.invalidQueryTz ? (
          <div className="notice staleNotice" role="status">
            <strong>Unrecognized timezone:</strong> &ldquo;{tzResolution.invalidQueryTz}&rdquo; is not a valid IANA timezone. Showing match times in <strong>{activeTimeZone}</strong>.
          </div>
        ) : null}

        {match.freshness?.state === "stale" ? (
          <div className="notice staleNotice" role="status">
            Showing cached match data while live provider refresh is temporarily unavailable.
          </div>
        ) : null}

        <div className="matchLeagueEyebrow">
          <SafeLogo src={match.league.flag} alt={match.league.country} fallbackText={match.league.country} size={16} />
          <p className="eyebrow">{match.league.country} · {match.league.name}</p>
        </div>

        <div className="matchHero">
          <Link className="matchTeamHero" href={teamUrl(match.home.name)} prefetch={false}>
            <SafeLogo src={match.home.logo} alt={match.home.name} fallbackText={match.home.name} size={74} />
            <h1>{match.home.name}</h1>
            {match.home.winner ? <span className="winnerIndicator heroWinner">Winner</span> : null}
          </Link>
          <div className="heroScore">
            <span className={statusInfo.isLive ? "statusBadge live" : "statusBadge"}>
              {statusInfo.liveClock ? `${statusInfo.label} · ${statusInfo.liveClock}` : statusInfo.label}
            </span>
            <div>
              <strong>{formatScoreValue(score.total.home)}</strong>
              <span aria-hidden="true">:</span>
              <strong>{formatScoreValue(score.total.away)}</strong>
            </div>
          </div>
          <Link className="matchTeamHero" href={teamUrl(match.away.name)} prefetch={false}>
            <SafeLogo src={match.away.logo} alt={match.away.name} fallbackText={match.away.name} size={74} />
            <h2>{match.away.name}</h2>
            {match.away.winner ? <span className="winnerIndicator heroWinner">Winner</span> : null}
          </Link>
        </div>

        <section className="scoreBreakdownPanel" aria-label="Score breakdown">
          <div className="scoreBreakdownHeading">
            <div>
              <p className="eyebrow">SCORE BREAKDOWN</p>
              <h2>Match score by stage</h2>
            </div>
          </div>
          <div className="scoreBreakdownGrid">
            <div className="scoreBreakdownItem total">
              <span>Total</span>
              <strong>{formatScorePair(score.total)}</strong>
            </div>
            {scoreParts.map(({ label, short, score: part }) => (
              <div className="scoreBreakdownItem" key={short}>
                <span>{label}</span>
                <strong>{formatScorePair(part)}</strong>
                <small>{short}</small>
              </div>
            ))}
          </div>
        </section>

        <div className="matchFacts">
          <div><span>Date</span><strong><LocalDateTime value={match.date} mode="date" explicitTimeZone={activeTimeZone} /></strong></div>
          <div><span>Kick-off</span><strong><LocalDateTime value={match.date} mode="time" explicitTimeZone={activeTimeZone} /></strong></div>
          <div><span>Status code</span><strong>{statusInfo.code} ({statusInfo.label})</strong></div>
          <div><span>Venue</span><strong>{match.venue.name ?? "—"}</strong></div>
          <div><span>City</span><strong>{match.venue.city ?? "—"}</strong></div>
          <div><span>Referee</span><strong>{match.referee ?? "—"}</strong></div>
          <div><span>Season</span><strong>{match.league.season}</strong></div>
          <div><span>Round</span><strong>{match.league.round ?? "—"}</strong></div>
          <div><span>Added time</span><strong>{match.extra ? `${match.extra} min` : "—"}</strong></div>
          <div><span>Your timezone</span><strong><LocalTimezoneLabel explicitTimeZone={activeTimeZone} /></strong></div>
          <div><span>Source timezone</span><strong>{match.timezone ?? "UTC"}</strong></div>
          <div><span>First period</span><strong>{match.periods.first ? <LocalDateTime value={match.periods.first} mode="time" explicitTimeZone={activeTimeZone} /> : "—"}</strong></div>
          <div><span>Second period</span><strong>{match.periods.second ? <LocalDateTime value={match.periods.second} mode="time" explicitTimeZone={activeTimeZone} /> : "—"}</strong></div>
        </div>

        <MatchCentreDetails fixture={match} />
      </section>
    </main>
  );
}

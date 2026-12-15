import Link from "next/link";
import { SafeLogo } from "@/components/SafeLogo";
import { LocalDateTime } from "@/components/LocalDateTime";
import type { Fixture } from "@/lib/football";
import {
  formatScorePair,
  formatScoreValue,
  groupFixturesByCompetition,
  normalizeMatchScore,
  type Competition,
} from "@/lib/football-catalogue";
import { describeFixtureStatus } from "@/lib/football-status";
import { appendTimezoneQuery, parseKickoffInstant } from "@/lib/football-timezone";
import { matchUrl, teamUrl } from "@/lib/slug";

type MatchListProps = {
  fixtures: Fixture[];
  competitionLookup?: ReadonlyMap<number, Competition>;
  selectedDate?: string;
  timeZone?: string;
  explicitTz?: string;
  emptyTitle?: string;
  emptyDescription?: string;
};

function statusRowClass(category: string, isLive: boolean): string {
  if (isLive) return "matchRow liveRow";
  if (category === "finished") return "matchRow finishedRow";
  if (category === "disrupted") return "matchRow disruptedRow";
  if (category === "unknown") return "matchRow unknownRow";
  return "matchRow upcomingRow";
}

function statusMetaClass(category: string, isLive: boolean): string {
  if (isLive) return "matchMeta liveMeta";
  if (category === "finished") return "matchMeta finishedMeta";
  if (category === "disrupted") return "matchMeta disruptedMeta";
  if (category === "unknown") return "matchMeta unknownMeta";
  return "matchMeta upcomingMeta";
}

export function MatchList({
  fixtures,
  competitionLookup,
  selectedDate,
  timeZone,
  explicitTz,
  emptyTitle = "No matches found",
  emptyDescription = "No fixtures were returned for the selected date, competition, or match-status filter.",
}: MatchListProps) {
  const groups = groupFixturesByCompetition(fixtures, competitionLookup);
  const hasStaleFixtures = fixtures.some((fixture) => fixture.freshness?.state === "stale");

  if (!groups.length) {
    return (
      <div className="emptyState" role="status">
        <div className="emptyIcon" aria-hidden="true">⌁</div>
        <h3>{emptyTitle}</h3>
        <p>{emptyDescription}</p>
      </div>
    );
  }

  return (
    <div className="leagueList">
      {hasStaleFixtures ? (
        <div className="notice staleNotice" role="status">
          Showing cached snapshot data while live provider refresh is temporarily unavailable.
        </div>
      ) : null}

      {groups.map((group) => (
        <details className="leagueCard" key={group.id} open>
          <summary className="leagueTitle">
            <div className="leagueIdentity">
              <span className="leagueChevron" aria-hidden="true">▾</span>
              <SafeLogo
                src={group.logo}
                alt={group.name}
                fallbackText={group.name}
                size={24}
              />
              <div className="leagueTitleText">
                <div className="leagueCountryLine">
                  <SafeLogo
                    src={group.flag}
                    alt={group.country}
                    fallbackText={group.countryCode ?? group.country}
                    size={14}
                  />
                  <small>
                    {group.country}
                    {group.countryCode ? ` · ${group.countryCode}` : ""}
                    {group.type ? ` · ${group.type}` : ""}
                  </small>
                </div>
                <h3>{group.name}</h3>
              </div>
            </div>

            <div className="leagueHeaderRight">
              {group.liveCount > 0 ? (
                <span className="leagueLivePill">
                  <span className="liveDot" aria-hidden="true" />
                  {group.liveCount} live
                </span>
              ) : null}
              <span className="leagueCount" aria-label={`${group.fixtures.length} fixtures`}>
                {group.fixtures.length}
              </span>
              <Link className="leagueAction" href={appendTimezoneQuery(`/leagues/${group.routeKey}`, explicitTz)} prefetch={false}>
                Competition
              </Link>
            </div>
          </summary>

          <div className="leagueMatches">
            {group.fixtures.map((match) => {
              const statusInfo = describeFixtureStatus(match.status, {
                elapsed: match.elapsed,
                extra: match.extra,
                statusLong: match.statusLong,
              });
              const score = normalizeMatchScore(match);
              const detailHref = appendTimezoneQuery(matchUrl(match.home.name, match.away.name, match.id), explicitTz);
              const isScheduledNs = match.status.toUpperCase() === "NS";
              const hasConfirmedKickoff = parseKickoffInstant(match.date) !== null;
              const showKickoffTime = isScheduledNs && hasConfirmedKickoff;
              const primaryStatusText = isScheduledNs && !hasConfirmedKickoff ? "TBD" : statusInfo.shortLabel;
              const subStatusText = isScheduledNs && !hasConfirmedKickoff
                ? "Time not confirmed"
                : !showKickoffTime && statusInfo.label !== statusInfo.shortLabel
                  ? statusInfo.label
                  : null;

              return (
                <article
                  className={statusRowClass(statusInfo.category, statusInfo.isLive)}
                  data-fixture-id={match.id}
                  key={match.id}
                >
                  <div
                    className={statusMetaClass(statusInfo.category, statusInfo.isLive)}
                    title={isScheduledNs && !hasConfirmedKickoff ? "Kick-off time not confirmed" : statusInfo.label}
                  >
                    {statusInfo.isLive ? <span className="liveDot" aria-hidden="true" /> : null}
                    <span className="matchStatusPrimary">
                      {showKickoffTime ? (
                        <LocalDateTime
                          value={match.date}
                          mode="time"
                          referenceDate={selectedDate}
                          explicitTimeZone={timeZone}
                        />
                      ) : (
                        primaryStatusText
                      )}
                    </span>
                    {subStatusText ? (
                      <span className="matchStatusSub">{subStatusText}</span>
                    ) : null}
                    {match.freshness?.state === "stale" ? (
                      <span className="staleBadge" title="Served from stale cache during provider issue">
                        Cached
                      </span>
                    ) : null}
                  </div>

                  <Link
                    className={match.home.winner ? "team winnerTeam" : "team"}
                    href={teamUrl(match.home.name, match.home.id)}
                    prefetch={false}
                  >
                    <SafeLogo src={match.home.logo} alt={match.home.name} fallbackText={match.home.name} size={22} />
                    <span>{match.home.name}</span>
                    {match.home.winner ? <span className="winnerIndicator">W</span> : null}
                  </Link>

                  <Link
                    className={statusInfo.isLive ? "score liveScore" : statusInfo.isFinished ? "score finishedScore" : "score"}
                    href={detailHref}
                    prefetch={false}
                    aria-label={`${match.home.name} ${formatScoreValue(score.total.home)} to ${formatScoreValue(score.total.away)} ${match.away.name}, ${statusInfo.label}`}
                  >
                    <strong>{formatScoreValue(score.total.home)}</strong>
                    <span aria-hidden="true">:</span>
                    <strong>{formatScoreValue(score.total.away)}</strong>
                  </Link>

                  <Link
                    className={match.away.winner ? "team away winnerTeam" : "team away"}
                    href={teamUrl(match.away.name, match.away.id)}
                    prefetch={false}
                  >
                    {match.away.winner ? <span className="winnerIndicator">W</span> : null}
                    <span>{match.away.name}</span>
                    <SafeLogo src={match.away.logo} alt={match.away.name} fallbackText={match.away.name} size={22} />
                  </Link>

                  {(score.halftime.available || score.fulltime.available || score.extratime.available || score.penalty.available || match.league.round || match.venue.name) ? (
                    <div className="matchSubRow">
                      <div className="scoreBreakdownCompact">
                        {score.halftime.available ? (
                          <span><strong>HT</strong> {formatScorePair(score.halftime)}</span>
                        ) : null}
                        {score.fulltime.available ? (
                          <span><strong>FT</strong> {formatScorePair(score.fulltime)}</span>
                        ) : null}
                        {score.extratime.available ? (
                          <span><strong>ET</strong> {formatScorePair(score.extratime)}</span>
                        ) : null}
                        {score.penalty.available ? (
                          <span><strong>PEN</strong> {formatScorePair(score.penalty)}</span>
                        ) : null}
                      </div>

                      <div className="matchSecondaryMeta">
                        {match.league.round ? <span>{match.league.round}</span> : null}
                        {match.venue.name ? (
                          <span>{match.venue.city ? `${match.venue.name}, ${match.venue.city}` : match.venue.name}</span>
                        ) : null}
                        <Link className="matchDetailLink" href={detailHref} prefetch={false}>
                          Match centre →
                        </Link>
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        </details>
      ))}
    </div>
  );
}

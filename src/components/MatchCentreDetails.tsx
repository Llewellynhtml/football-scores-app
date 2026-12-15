"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LocalDateTime, LocalTimezoneLabel } from "@/components/LocalDateTime";
import { SafeLogo } from "@/components/SafeLogo";
import type {
  Fixture,
  LeagueCoverage,
} from "@/lib/football";
import { formatScorePair, formatScoreValue, normalizeMatchScore } from "@/lib/football-catalogue";
import {
  buildPlayerMetadataLookup,
  MATCH_CENTRE_TABS,
  normalizeFixtureEvents,
  normalizeMatchStatistics,
  normalizePlayerStatistics,
  normalizeTeamLineup,
  resolveSectionAvailability,
  type MatchCentreTabId,
  type MatchDataFreshness,
  type MatchEventCategory,
  type NormalizedMatchEvent,
  type NormalizedTeamLineup,
  type SectionAvailabilityState,
} from "@/lib/football-match-centre";
import {
  MatchCentreLifecycleController,
  type MatchCentreLifecycleState,
  type MatchSectionSlot,
} from "@/lib/match-centre-lifecycle";
import { describeFixtureStatus } from "@/lib/football-status";
import { appendTimezoneQuery } from "@/lib/football-timezone";
import { teamUrl } from "@/lib/slug";

type Props = {
  initialFixture: Fixture;
  coverage: LeagueCoverage | null;
  coverageStatus: "known" | "unknown";
  activeTimeZone: string;
  initialTab: MatchCentreTabId;
  initialFreshness: MatchDataFreshness;
  planMode: "current" | "free";
  explicitQueryTz?: string;
  leagueHref: string;
  syntheticRuntime: boolean;
};

const TAB_LABELS: Record<MatchCentreTabId, string> = {
  summary: "Summary",
  statistics: "Statistics",
  lineups: "Lineups",
  players: "Player Stats",
  h2h: "Head-to-Head",
};

const EVENT_BADGE_CLASS: Record<MatchEventCategory, string> = {
  goal: "eventBadge goal",
  own_goal: "eventBadge ownGoal",
  penalty_goal: "eventBadge goal",
  missed_penalty: "eventBadge missedPen",
  yellow_card: "eventBadge yellowCard",
  second_yellow_card: "eventBadge redCard",
  red_card: "eventBadge redCard",
  substitution: "eventBadge sub",
  var: "eventBadge var",
  disallowed_goal: "eventBadge disallowed",
  penalty_shootout: "eventBadge shootout",
  other: "eventBadge other",
};

const PERIOD_HEADINGS: Record<string, string> = {
  "1H": "First Half (0–45')",
  "2H": "Second Half (46–90')",
  ET: "Extra Time (91–120')",
  PEN: "Penalty Shootout",
  UNKNOWN: "Other / Unspecified Period",
};

function compactPair(a: number | null, b: number | null) {
  if (a === null && b === null) return "—";
  return `${a ?? "—"}/${b ?? "—"}`;
}

function AvailabilityNotice({
  state,
  sectionLabel,
  errorMessage,
  onRetry,
}: {
  state: SectionAvailabilityState;
  sectionLabel: string;
  errorMessage?: string | null;
  onRetry?: () => void;
}) {
  if (state === "unavailable") {
    return (
      <div className="matchCentreStateBox error" role="alert">
        <p>{errorMessage || `${sectionLabel} are temporarily unavailable from the provider.`}</p>
        {onRetry ? (
          <button type="button" className="button secondary smallBtn" onClick={onRetry}>
            Retry
          </button>
        ) : null}
      </div>
    );
  }
  if (state === "malformed") {
    return (
      <div className="matchCentreStateBox error" role="alert">
        <p>{sectionLabel} returned by the provider could not be validated.</p>
        {onRetry ? (
          <button type="button" className="button secondary smallBtn" onClick={onRetry}>
            Retry
          </button>
        ) : null}
      </div>
    );
  }
  if (state === "not_covered") {
    return (
      <div className="matchCentreStateBox" role="status">
        <p>{sectionLabel} are not covered by the football data provider for this competition and season.</p>
      </div>
    );
  }
  if (state === "coverage_unknown") {
    return (
      <div className="matchCentreStateBox" role="status">
        <p>Competition coverage metadata for this season is unknown, and {sectionLabel.toLowerCase()} were not supplied for this match.</p>
      </div>
    );
  }
  if (state === "not_announced") {
    return (
      <div className="matchCentreStateBox" role="status">
        <p>Lineups have not been announced yet. Confirmed lineups typically appear 30–60 minutes before kick-off.</p>
      </div>
    );
  }
  return (
    <div className="matchCentreStateBox" role="status">
      <p>{sectionLabel} have not been published for this match yet.</p>
    </div>
  );
}

function PitchFormationView({ lineup, side }: { lineup: NormalizedTeamLineup; side: "home" | "away" }) {
  const orderedRows = side === "away" ? [...lineup.pitchRows].reverse() : lineup.pitchRows;
  return (
    <div className={`pitchCanvas ${side}`} aria-label={`${lineup.team.name ?? "Team"} ${lineup.formation ?? ""} formation pitch`}>
      <div className="pitchHeader">
        <SafeLogo
          src={lineup.team.logo}
          alt={lineup.team.name ?? "Team"}
          fallbackText={lineup.team.name ?? "Team"}
          size={24}
        />
        <strong>{lineup.team.name ?? "Team"}</strong>
        <span className="formationPill">{lineup.formation ?? "Confirmed XI"}</span>
      </div>
      <div className="pitchField" role="list" aria-label={`${lineup.team.name ?? "Team"} starting XI formation`}>
        {orderedRows.map((row) => (
          <div className="pitchRow" key={`${side}-row-${row.row}`}>
            {row.players.map((player, index) => (
              <div className="pitchPlayerNode" role="listitem" key={player.id ?? `${row.row}-${index}`}>
                <span className="pitchShirt">
                  {player.number ?? "—"}
                  {player.captain ? <em className="captainBadge" title="Captain">C</em> : null}
                </span>
                <span className="pitchPlayerName">{player.name ?? "—"}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function TeamLineupCard({ lineup }: { lineup: NormalizedTeamLineup }) {
  return (
    <section className="lineupTeamCard">
      <div className="matchCentreTeamHeader">
        <SafeLogo
          src={lineup.team.logo}
          alt={lineup.team.name ?? "Team"}
          fallbackText={lineup.team.name ?? "Team"}
          size={34}
        />
        <div>
          <strong>{lineup.team.name ?? "Team"}</strong>
          <span>
            {lineup.formation ? `Formation ${lineup.formation}` : "Formation unavailable"}
            {lineup.confirmed ? " · Confirmed" : " · Incomplete lineup"}
          </span>
        </div>
      </div>

      {lineup.coach.name ? (
        <div className="coachRow">
          <SafeLogo
            src={lineup.coach.photo}
            alt={lineup.coach.name}
            fallbackText={lineup.coach.name}
            size={30}
          />
          <div><span>Coach</span><strong>{lineup.coach.name}</strong></div>
        </div>
      ) : null}

      {lineup.pitchMode === "list-fallback" && lineup.pitchFallbackReason ? (
        <p className="lineupFallbackNotice" role="status">{lineup.pitchFallbackReason}</p>
      ) : null}

      <div className="lineupListBlock">
        <h3>Starting XI</h3>
        {lineup.startXI.length ? (
          <div className="lineupPlayers">
            {lineup.startXI.map((player, index) => (
              <div className="lineupPlayer" key={player.id ?? `start-${index}`}>
                <span className="shirtNumber">{player.number ?? "—"}</span>
                <div className="lineupPlayerMeta">
                  <strong>
                    {player.name ?? "—"}
                    {player.captain ? <span className="captainInline">C</span> : null}
                  </strong>
                  <small>{[player.pos, player.grid].filter(Boolean).join(" · ") || "—"}</small>
                </div>
              </div>
            ))}
          </div>
        ) : <p className="matchCentreEmpty">Starting XI not supplied by provider.</p>}
      </div>

      <div className="lineupListBlock">
        <h3>Substitutes</h3>
        {lineup.substitutes.length ? (
          <div className="lineupPlayers">
            {lineup.substitutes.map((player, index) => (
              <div className="lineupPlayer" key={player.id ?? `sub-${index}`}>
                <span className="shirtNumber">{player.number ?? "—"}</span>
                <div className="lineupPlayerMeta">
                  <strong>{player.name ?? "—"}</strong>
                  <small>{player.pos ?? "—"}</small>
                </div>
              </div>
            ))}
          </div>
        ) : <p className="matchCentreEmpty">Substitutes not supplied by provider.</p>}
      </div>
    </section>
  );
}

export function MatchCentreDetails({
  initialFixture,
  coverage: initialCoverage,
  coverageStatus: initialCoverageStatus,
  activeTimeZone,
  initialTab,
  initialFreshness,
  planMode,
  explicitQueryTz,
  leagueHref,
  syntheticRuntime,
}: Props) {
  const [activeTab, setActiveTab] = useState<MatchCentreTabId>(initialTab);
  const tabButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const controllerRef = useRef<MatchCentreLifecycleController | null>(null);
  const lastInitialFixtureRef = useRef<Fixture>(initialFixture);

  const [lifecycleState, setLifecycleState] = useState<MatchCentreLifecycleState>(() => {
    const temp = new MatchCentreLifecycleController({
      fixture: initialFixture,
      coverage: initialCoverage,
      coverageStatus: initialCoverageStatus,
      initialFreshness,
      planMode,
    });
    const snapshot = temp.getState();
    temp.dispose();
    return snapshot;
  });

  // Mount lifecycle controller, visibility listener, and guaranteed unmount cleanup
  useEffect(() => {
    const controller = new MatchCentreLifecycleController(
      {
        fixture: initialFixture,
        coverage: initialCoverage,
        coverageStatus: initialCoverageStatus,
        initialFreshness,
        planMode,
        hidden: typeof document !== "undefined" ? document.visibilityState === "hidden" : false,
      },
      {
        onStateChange: (nextState) => setLifecycleState(nextState),
      },
    );
    controllerRef.current = controller;
    lastInitialFixtureRef.current = initialFixture;
    controller.startScheduling();

    const onVisibilityChange = () => {
      controller.setHidden(document.visibilityState === "hidden");
    };
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      controller.dispose();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
    // Controller is intentionally created once per mounted instance; fixture changes
    // are explicitly handled via resetForFixture() below so generation IDs advance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reset generation, abort all in-flight requests, and clear timers on route fixture change
  useEffect(() => {
    if (lastInitialFixtureRef.current === initialFixture) return;
    lastInitialFixtureRef.current = initialFixture;
    setActiveTab(initialTab);
    controllerRef.current?.resetForFixture({
      fixture: initialFixture,
      coverage: initialCoverage,
      coverageStatus: initialCoverageStatus,
      initialFreshness,
      planMode,
    });
  }, [initialFixture, initialCoverage, initialCoverageStatus, initialTab, initialFreshness, planMode]);

  const {
    fixture,
    coverage,
    coverageStatus,
    overviewFreshness,
    browserLastCheckedAt,
    isRefreshing,
    refreshError,
    eventDiff,
    sectionState,
    h2hData,
    h2hLoaded,
    refreshPolicy,
  } = lifecycleState;

  const refreshOverview = useCallback(async () => {
    await controllerRef.current?.refreshOverview();
  }, []);

  const loadSectionOnDemand = useCallback(async (section: MatchSectionSlot, force = false) => {
    await controllerRef.current?.loadSection(section, force);
  }, []);

  // Trigger lazy H2H fetch ONLY when user selects H2H tab (or directly opens ?tab=h2h)
  useEffect(() => {
    if (activeTab === "h2h" && !h2hLoaded) {
      void loadSectionOnDemand("h2h");
      return;
    }
    // For granular tabs (statistics, lineups, players, events): ONLY trigger on-demand fetch
    // if bundled field is genuinely "absent" or "malformed" AND not explicitly not_covered!
    // A valid empty bundled array ("present_empty") MUST NOT trigger any granular fetch.
    const sectionForTab: Exclude<MatchSectionSlot, "h2h"> | null =
      activeTab === "statistics"
        ? "statistics"
        : activeTab === "lineups"
          ? "lineups"
          : activeTab === "players"
            ? "players"
            : activeTab === "summary"
              ? "events"
              : null;
    if (!sectionForTab) return;
    const bundledState = fixture.bundledPresence?.[sectionForTab] ?? "present_empty";
    if (bundledState !== "absent" && bundledState !== "malformed") return;
    const isExplicitlyNotCovered = coverageStatus === "known" && coverage !== null && (
      (sectionForTab === "events" && coverage.fixtures.events === false)
      || (sectionForTab === "statistics" && coverage.fixtures.statistics_fixtures === false)
      || (sectionForTab === "lineups" && coverage.fixtures.lineups === false)
      || (sectionForTab === "players" && coverage.fixtures.statistics_players === false)
    );
    if (isExplicitlyNotCovered) return;
    void loadSectionOnDemand(sectionForTab);
  }, [activeTab, h2hLoaded, fixture.id, fixture.bundledPresence, coverage, coverageStatus, loadSectionOnDemand]);

  const selectTab = useCallback((nextTab: MatchCentreTabId) => {
    setActiveTab(nextTab);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (nextTab === "summary") url.searchParams.delete("tab");
      else url.searchParams.set("tab", nextTab);
      window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    }
  }, []);

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    let targetIndex: number | null = null;
    if (event.key === "ArrowRight") targetIndex = (currentIndex + 1) % MATCH_CENTRE_TABS.length;
    else if (event.key === "ArrowLeft") targetIndex = (currentIndex - 1 + MATCH_CENTRE_TABS.length) % MATCH_CENTRE_TABS.length;
    else if (event.key === "Home") targetIndex = 0;
    else if (event.key === "End") targetIndex = MATCH_CENTRE_TABS.length - 1;
    if (targetIndex !== null) {
      event.preventDefault();
      const targetTab = MATCH_CENTRE_TABS[targetIndex];
      selectTab(targetTab);
      tabButtonRefs.current[targetIndex]?.focus();
    }
  };

  // Normalized view models
  const statusInfo = useMemo(
    () => describeFixtureStatus(fixture.status, {
      elapsed: fixture.elapsed,
      extra: fixture.extra,
      statusLong: fixture.statusLong,
    }),
    [fixture.status, fixture.elapsed, fixture.extra, fixture.statusLong],
  );
  const score = useMemo(() => normalizeMatchScore(fixture), [fixture]);
  const isStale = overviewFreshness.state === "stale" || Boolean(refreshError);
  const showActiveLiveStyle = statusInfo.isLive && !isStale;

  const scoreParts = useMemo(
    () => [
      { label: "Half-time", short: "HT", score: score.halftime },
      { label: "Full-time", short: "FT", score: score.fulltime },
      { label: "Extra-time", short: "ET", score: score.extratime },
      { label: "Penalties", short: "PEN", score: score.penalty },
    ].filter(({ score: part }) => part.available),
    [score],
  );

  const normalizedEvents = useMemo(
    () => normalizeFixtureEvents(fixture.events, fixture.home.id, fixture.away.id, fixture.status),
    [fixture.events, fixture.home.id, fixture.away.id, fixture.status],
  );

  const eventsByPeriod = useMemo(() => {
    const groups: Array<{ period: string; items: NormalizedMatchEvent[] }> = [];
    for (const item of normalizedEvents) {
      const last = groups[groups.length - 1];
      if (last && last.period === item.period) last.items.push(item);
      else groups.push({ period: item.period, items: [item] });
    }
    return groups;
  }, [normalizedEvents]);

  const normalizedStats = useMemo(
    () => normalizeMatchStatistics(fixture.statistics, fixture.home, fixture.away),
    [fixture.statistics, fixture.home, fixture.away],
  );

  const playerLookup = useMemo(() => buildPlayerMetadataLookup(fixture.players), [fixture.players]);
  const normalizedLineups = useMemo(
    () => fixture.lineups.map((l) => normalizeTeamLineup(l, playerLookup)),
    [fixture.lineups, playerLookup],
  );
  const homeLineup = useMemo(
    () => normalizedLineups.find((l) => l.team.id === fixture.home.id) ?? normalizedLineups[0] ?? null,
    [normalizedLineups, fixture.home.id],
  );
  const awayLineup = useMemo(
    () => normalizedLineups.find((l) => l.team.id === fixture.away.id) ?? normalizedLineups.find((l) => l !== homeLineup) ?? null,
    [normalizedLineups, fixture.away.id, homeLineup],
  );

  const normalizedPlayers = useMemo(
    () => normalizePlayerStatistics(fixture.players, fixture.home.id, fixture.away.id),
    [fixture.players, fixture.home.id, fixture.away.id],
  );

  const eventsAvailability = sectionState.events?.availabilityOverride ?? resolveSectionAvailability({
    section: "events",
    fixtureStatus: fixture.status,
    hasData: normalizedEvents.length > 0,
    coverage,
    coverageStatus,
    bundledState: fixture.bundledPresence?.events,
    hasError: Boolean(sectionState.events?.error),
  });
  const statsAvailability = sectionState.statistics?.availabilityOverride ?? resolveSectionAvailability({
    section: "statistics",
    fixtureStatus: fixture.status,
    hasData: normalizedStats.rows.length > 0 && normalizedStats.hasAnyValue,
    coverage,
    coverageStatus,
    bundledState: fixture.bundledPresence?.statistics,
    hasError: Boolean(sectionState.statistics?.error),
  });
  const lineupsAvailability = sectionState.lineups?.availabilityOverride ?? resolveSectionAvailability({
    section: "lineups",
    fixtureStatus: fixture.status,
    hasData: normalizedLineups.length > 0,
    coverage,
    coverageStatus,
    bundledState: fixture.bundledPresence?.lineups,
    hasError: Boolean(sectionState.lineups?.error),
  });
  const playersAvailability = sectionState.players?.availabilityOverride ?? resolveSectionAvailability({
    section: "players",
    fixtureStatus: fixture.status,
    hasData: normalizedPlayers.some((g) => g.players.length > 0),
    coverage,
    coverageStatus,
    bundledState: fixture.bundledPresence?.players,
    hasError: Boolean(sectionState.players?.error),
  });

  return (
    <div
      className="matchCentreRoot"
      data-fixture-id={fixture.id}
      data-match-status={statusInfo.code}
      data-refresh-phase={refreshPolicy.phase}
      data-freshness-state={overviewFreshness.state}
      data-fetched-at={overviewFreshness.dataFetchedAt ?? ""}
      data-last-checked-at={browserLastCheckedAt ?? ""}
    >
      {syntheticRuntime ? (
        <div className="notice syntheticNotice" role="status">
          <strong>Synthetic development match:</strong> Displaying deterministic synthetic fixture data.
        </div>
      ) : null}

      {overviewFreshness.state === "stale" ? (
        <div className="notice staleNotice" role="status">
          <strong>Data may be outdated:</strong> Showing cached match data while live provider refresh is temporarily unavailable. Live indicators are paused until fresh data is confirmed.
        </div>
      ) : null}

      {refreshError ? (
        <div className="notice staleNotice" role="status">
          <strong>Refresh notice:</strong> {refreshError}
        </div>
      ) : null}

      {eventDiff?.changed ? (
        <div className="notice infoNotice" role="status">
          Match timeline updated with provider correction ({eventDiff.added} added, {eventDiff.removed} removed).
        </div>
      ) : null}

      <div className="matchHeaderMetaBar">
        <div className="matchLeagueEyebrow">
          <SafeLogo src={fixture.league.logo || fixture.league.flag} alt={fixture.league.name} fallbackText={fixture.league.country} size={18} />
          <p className="eyebrow">
            <Link href={leagueHref} prefetch={false}>{fixture.league.country} · {fixture.league.name}</Link>
            {fixture.league.round ? ` · ${fixture.league.round}` : ""}
            {` · ${fixture.league.season}`}
          </p>
        </div>

        <div className="freshnessBar" aria-live="polite">
          <span className="freshnessTimestamp" data-testid="overview-data-fetched">
            {overviewFreshness.dataFetchedAt ? (
              <>
                Data fetched{" "}
                <LocalDateTime value={overviewFreshness.dataFetchedAt} mode="time" explicitTimeZone={activeTimeZone} />
              </>
            ) : (
              "Data fetch time unavailable"
            )}
            {overviewFreshness.state === "stale"
              ? " · Data may be outdated"
              : overviewFreshness.source === "persistent-cache"
                ? " · Cached data"
                : ""}
          </span>
          {browserLastCheckedAt ? (
            <span className="freshnessTimestamp" data-testid="overview-last-checked">
              Last checked{" "}
              <LocalDateTime value={browserLastCheckedAt} mode="time" explicitTimeZone={activeTimeZone} />
            </span>
          ) : null}
          {refreshPolicy.pausedForHiddenTab ? (
            <span className="freshnessPill muted">Paused (tab hidden)</span>
          ) : refreshPolicy.stoppedForFailures ? (
            <span className="freshnessPill warn">Auto-refresh paused</span>
          ) : refreshPolicy.enabled && refreshPolicy.effectiveIntervalMs ? (
            <span className="freshnessPill active">Auto-refresh {Math.round(refreshPolicy.effectiveIntervalMs / 1000)}s</span>
          ) : (
            <span className="freshnessPill muted">Polling stopped</span>
          )}
          <button
            type="button"
            className="refreshButton"
            onClick={() => void refreshOverview()}
            disabled={isRefreshing}
          >
            {isRefreshing ? "Refreshing…" : "Refresh"}
          </button>
        </div>
      </div>

      <div className="matchHero">
        <Link className="matchTeamHero" href={teamUrl(fixture.home.name, fixture.home.id)} prefetch={false}>
          <SafeLogo src={fixture.home.logo} alt={fixture.home.name} fallbackText={fixture.home.name} size={74} />
          <h1>{fixture.home.name}</h1>
          {fixture.home.winner ? <span className="winnerIndicator heroWinner">Winner</span> : null}
        </Link>
        <div className="heroScore">
          <span className={showActiveLiveStyle ? "statusBadge live" : "statusBadge"}>
            {statusInfo.liveClock ? `${statusInfo.label} · ${statusInfo.liveClock}` : statusInfo.label}
          </span>
          <div>
            <strong>{formatScoreValue(score.total.home)}</strong>
            <span aria-hidden="true">:</span>
            <strong>{formatScoreValue(score.total.away)}</strong>
          </div>
          {score.penalty.available ? (
            <span className="heroSubScore">Penalties {formatScorePair(score.penalty)}</span>
          ) : score.halftime.available && statusInfo.code !== "NS" ? (
            <span className="heroSubScore">HT {formatScorePair(score.halftime)}</span>
          ) : null}
        </div>
        <Link className="matchTeamHero" href={teamUrl(fixture.away.name, fixture.away.id)} prefetch={false}>
          <SafeLogo src={fixture.away.logo} alt={fixture.away.name} fallbackText={fixture.away.name} size={74} />
          <h2>{fixture.away.name}</h2>
          {fixture.away.winner ? <span className="winnerIndicator heroWinner">Winner</span> : null}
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
        <div><span>Date</span><strong><LocalDateTime value={fixture.date} mode="date" explicitTimeZone={activeTimeZone} fallback="TBD" /></strong></div>
        <div><span>Kick-off</span><strong><LocalDateTime value={fixture.date} mode="time" explicitTimeZone={activeTimeZone} fallback="Time not confirmed" /></strong></div>
        <div><span>Status code</span><strong>{statusInfo.code} ({statusInfo.label})</strong></div>
        <div><span>Venue</span><strong>{fixture.venue.name ?? "—"}</strong></div>
        <div><span>City</span><strong>{fixture.venue.city ?? "—"}</strong></div>
        <div><span>Referee</span><strong>{fixture.referee ?? "—"}</strong></div>
        <div><span>Season</span><strong>{fixture.league.season}</strong></div>
        <div><span>Round</span><strong>{fixture.league.round ?? "—"}</strong></div>
        <div><span>Added time</span><strong>{fixture.extra ? `${fixture.extra} min` : "—"}</strong></div>
        <div><span>Your timezone</span><strong><LocalTimezoneLabel explicitTimeZone={activeTimeZone} /></strong></div>
        <div><span>Source timezone</span><strong>{fixture.timezone ?? "UTC"}</strong></div>
        <div><span>First period</span><strong>{fixture.periods.first ? <LocalDateTime value={fixture.periods.first} mode="time" explicitTimeZone={activeTimeZone} /> : "—"}</strong></div>
        <div><span>Second period</span><strong>{fixture.periods.second ? <LocalDateTime value={fixture.periods.second} mode="time" explicitTimeZone={activeTimeZone} /> : "—"}</strong></div>
      </div>

      {/* Interactive Accessible 5-Tab Match Centre */}
      <section className="matchCentre matchCentreTabbed" aria-label="Match Centre">
        <div className="matchCentreTabBar" role="tablist" aria-label="Match centre sections">
          {MATCH_CENTRE_TABS.map((tabId, idx) => {
            const selected = activeTab === tabId;
            return (
              <button
                key={tabId}
                ref={(el) => { tabButtonRefs.current[idx] = el; }}
                id={`match-tab-${tabId}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`match-panel-${tabId}`}
                tabIndex={selected ? 0 : -1}
                className={selected ? "matchTabButton active" : "matchTabButton"}
                onClick={() => selectTab(tabId)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
              >
                {TAB_LABELS[tabId]}
              </button>
            );
          })}
        </div>

        {/* TAB A: Summary / Timeline */}
        <div
          id="match-panel-summary"
          role="tabpanel"
          aria-labelledby="match-tab-summary"
          tabIndex={0}
          hidden={activeTab !== "summary"}
          className="matchCentreSection"
        >
          <div className="matchCentreHeading">
            <p className="eyebrow">SUMMARY &amp; TIMELINE</p>
            <h2>Match events</h2>
          </div>

          {normalizedEvents.length > 0 ? (
            <div className="timelineGroups">
              {eventsByPeriod.map((group) => (
                <div className="timelinePeriodGroup" key={group.period}>
                  <h3 className="timelinePeriodTitle">{PERIOD_HEADINGS[group.period] ?? group.period}</h3>
                  <div className="eventTimeline">
                    {group.items.map((event) => (
                      <div className={`eventTimelineRow side-${event.teamSide}`} key={event.key}>
                        <span className="eventMinute">{event.minuteLabel}</span>
                        <SafeLogo
                          src={event.team.logo}
                          alt={event.team.name ?? "Team"}
                          fallbackText={event.team.name ?? "Team"}
                          size={24}
                        />
                        <div className="eventTimelineText">
                          <div className="eventTitleLine">
                            <span className={EVENT_BADGE_CLASS[event.category]}>{event.categoryLabel}</span>
                            <strong>{event.player.name ?? event.team.name ?? event.categoryLabel}</strong>
                          </div>
                          <span>
                            {[
                              event.team.name,
                              event.assist.name ? (event.category === "substitution" ? `Off: ${event.assist.name}` : `Assist: ${event.assist.name}`) : null,
                              event.detail && event.detail.toLowerCase() !== event.categoryLabel.toLowerCase() ? event.detail : null,
                              event.comments,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <AvailabilityNotice
              state={eventsAvailability}
              sectionLabel="Match events"
              errorMessage={sectionState.events?.error}
            />
          )}
        </div>

        {/* TAB B: Match Statistics */}
        <div
          id="match-panel-statistics"
          role="tabpanel"
          aria-labelledby="match-tab-statistics"
          tabIndex={0}
          hidden={activeTab !== "statistics"}
          className="matchCentreSection"
        >
          <div className="matchCentreHeading">
            <p className="eyebrow">MATCH STATISTICS</p>
            <h2>Team comparison</h2>
          </div>

          {sectionState.statistics?.loading ? (
            <div className="h2hSkeleton" role="status" aria-label="Loading match statistics">
              <div className="skeletonLine" />
              <div className="skeletonLine" />
            </div>
          ) : normalizedStats.rows.length > 0 && normalizedStats.hasAnyValue ? (
            <div className="teamStatsCompare">
              {sectionState.statistics?.freshness ? (
                <p className="freshnessTimestamp" data-testid="statistics-freshness">
                  {sectionState.statistics.freshness.dataFetchedAt ? (
                    <>
                      Statistics data fetched{" "}
                      <LocalDateTime value={sectionState.statistics.freshness.dataFetchedAt} mode="time" explicitTimeZone={activeTimeZone} />
                      {sectionState.statistics.freshness.source === "persistent-cache" ? " · Cached data" : ""}
                    </>
                  ) : "Statistics fetch time unavailable"}
                </p>
              ) : null}
              <div className="teamStatsCompareHeader">
                <strong>{normalizedStats.homeTeamName}</strong>
                <span>Statistic</span>
                <strong>{normalizedStats.awayTeamName}</strong>
              </div>
              {normalizedStats.rows.map((row) => (
                <div className="statCompareRow" key={row.key}>
                  <div className="statCompareValues">
                    <strong>{row.homeDisplay}</strong>
                    <span className="statCompareLabel">{row.label}</span>
                    <strong>{row.awayDisplay}</strong>
                  </div>
                  {row.comparable && row.homeBarPercent !== null && row.awayBarPercent !== null ? (
                    <div className="statCompareBars" aria-hidden="true">
                      <div className="statBarTrack home">
                        <div className="statBarFill home" style={{ width: `${row.homeBarPercent}%` }} />
                      </div>
                      <div className="statBarTrack away">
                        <div className="statBarFill away" style={{ width: `${row.awayBarPercent}%` }} />
                      </div>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <AvailabilityNotice
              state={statsAvailability}
              sectionLabel="Match statistics"
              errorMessage={sectionState.statistics?.error}
            />
          )}
        </div>

        {/* TAB C: Lineups & Formations */}
        <div
          id="match-panel-lineups"
          role="tabpanel"
          aria-labelledby="match-tab-lineups"
          tabIndex={0}
          hidden={activeTab !== "lineups"}
          className="matchCentreSection"
        >
          <div className="matchCentreHeading">
            <p className="eyebrow">LINEUPS &amp; FORMATIONS</p>
            <h2>Starting XI and substitutes</h2>
          </div>

          {normalizedLineups.length > 0 ? (
            <div className="lineupsTabBody">
              {(homeLineup?.pitchMode === "pitch" || awayLineup?.pitchMode === "pitch") ? (
                <div className="pitchPairGrid">
                  {homeLineup?.pitchMode === "pitch" ? <PitchFormationView lineup={homeLineup} side="home" /> : null}
                  {awayLineup?.pitchMode === "pitch" ? <PitchFormationView lineup={awayLineup} side="away" /> : null}
                </div>
              ) : null}

              <div className="lineupsGrid">
                {normalizedLineups.map((lineup, index) => (
                  <TeamLineupCard lineup={lineup} key={lineup.team.id ?? `lineup-${index}`} />
                ))}
              </div>
            </div>
          ) : (
            <AvailabilityNotice
              state={lineupsAvailability}
              sectionLabel="Lineups"
              errorMessage={sectionState.lineups?.error}
            />
          )}
        </div>

        {/* TAB D: Player Match Statistics */}
        <div
          id="match-panel-players"
          role="tabpanel"
          aria-labelledby="match-tab-players"
          tabIndex={0}
          hidden={activeTab !== "players"}
          className="matchCentreSection"
        >
          <div className="matchCentreHeading">
            <p className="eyebrow">PLAYER MATCH STATISTICS</p>
            <h2>Individual performances</h2>
          </div>

          {normalizedPlayers.some((g) => g.players.length > 0) ? (
            <div className="playerStatsTeams">
              {normalizedPlayers.map((group) => (
                <section className="playerStatsTeam" key={group.team.id ?? group.team.name ?? "team"}>
                  <div className="matchCentreTeamHeader">
                    <SafeLogo
                      src={group.team.logo}
                      alt={group.team.name ?? "Team"}
                      fallbackText={group.team.name ?? "Team"}
                      size={32}
                    />
                    <strong>{group.team.name ?? "Team"}</strong>
                  </div>
                  {group.players.length ? (
                    <div className="playerStatsTableWrap">
                      <table className="playerStatsTable">
                        <thead>
                          <tr>
                            <th>Player</th><th>Min</th><th>Pos</th><th>Rating</th><th>G</th><th>A</th>
                            <th>Shots</th><th>Passes</th><th>Key</th><th>Acc</th><th>Tkl</th><th>Int</th>
                            <th>Duels</th><th>Drib</th><th>Fouls</th><th>Y/R</th><th>Saves</th><th>Off</th><th>Pen</th>
                          </tr>
                        </thead>
                        <tbody>
                          {group.players.map((entry, index) => (
                            <tr key={entry.player.id ?? `${entry.player.name}-${index}`}>
                              <td>
                                <div className="playerIdentity">
                                  <SafeLogo
                                    src={entry.player.photo}
                                    alt={entry.player.name ?? "Player"}
                                    fallbackText={entry.player.name ?? "Player"}
                                    size={26}
                                  />
                                  <span>
                                    <strong>{entry.player.name ?? "—"}</strong>
                                    {entry.games.captain ? <small>Captain</small> : entry.games.substitute ? <small>Sub</small> : null}
                                  </span>
                                </div>
                              </td>
                              <td>{entry.games.minutes ?? "—"}</td>
                              <td>{entry.games.position ?? "—"}</td>
                              <td>{entry.games.rating ?? "—"}</td>
                              <td>{entry.goals.total ?? "—"}</td>
                              <td>{entry.goals.assists ?? "—"}</td>
                              <td>{compactPair(entry.shots.on, entry.shots.total)}</td>
                              <td>{entry.passes.total ?? "—"}</td>
                              <td>{entry.passes.key ?? "—"}</td>
                              <td>{entry.passes.accuracy ?? "—"}</td>
                              <td>{entry.tackles.total ?? "—"}</td>
                              <td>{entry.tackles.interceptions ?? "—"}</td>
                              <td>{compactPair(entry.duels.won, entry.duels.total)}</td>
                              <td>{compactPair(entry.dribbles.success, entry.dribbles.attempts)}</td>
                              <td>{compactPair(entry.fouls.drawn, entry.fouls.committed)}</td>
                              <td>{compactPair(entry.cards.yellow, entry.cards.red)}</td>
                              <td>{entry.goals.saves ?? "—"}</td>
                              <td>{entry.offsides ?? "—"}</td>
                              <td>{compactPair(entry.penalty.scored, entry.penalty.missed)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : <p className="matchCentreEmpty">No player statistics supplied for this team.</p>}
                </section>
              ))}
            </div>
          ) : (
            <AvailabilityNotice
              state={playersAvailability}
              sectionLabel="Player match statistics"
              errorMessage={sectionState.players?.error}
            />
          )}
        </div>

        {/* TAB E: Head-to-Head (Lazy-loaded on demand ONLY) */}
        <div
          id="match-panel-h2h"
          role="tabpanel"
          aria-labelledby="match-tab-h2h"
          tabIndex={0}
          hidden={activeTab !== "h2h"}
          className="matchCentreSection"
        >
          <div className="matchCentreHeading">
            <p className="eyebrow">HEAD-TO-HEAD</p>
            <h2>Recent meetings</h2>
          </div>

          {sectionState.h2h?.freshness ? (
            <p className="freshnessTimestamp" data-testid="h2h-freshness" data-h2h-fetched-at={sectionState.h2h.freshness.dataFetchedAt ?? ""}>
              {sectionState.h2h.freshness.dataFetchedAt ? (
                <>
                  H2H data fetched{" "}
                  <LocalDateTime value={sectionState.h2h.freshness.dataFetchedAt} mode="time" explicitTimeZone={activeTimeZone} />
                  {sectionState.h2h.freshness.state === "stale"
                    ? " · Data may be outdated"
                    : sectionState.h2h.freshness.source === "persistent-cache"
                      ? " · Cached data"
                      : ""}
                </>
              ) : "H2H data fetch time unavailable"}
            </p>
          ) : null}

          {sectionState.h2h?.loading ? (
            <div className="h2hSkeleton" role="status" aria-label="Loading head-to-head history">
              <div className="skeletonLine" />
              <div className="skeletonLine" />
              <div className="skeletonLine" />
            </div>
          ) : sectionState.h2h?.error ? (
            <AvailabilityNotice
              state="unavailable"
              sectionLabel="Head-to-head history"
              errorMessage={sectionState.h2h.error}
              onRetry={() => void loadSectionOnDemand("h2h", true)}
            />
          ) : h2hData && h2hData.totalMeetingsDisplayed > 0 ? (
            <div className="h2hContainer">
              <div className="h2hSummaryGrid">
                <div className="h2hSummaryCard">
                  <span>{fixture.home.name} wins</span>
                  <strong>{h2hData.focusHomeWins}</strong>
                </div>
                <div className="h2hSummaryCard">
                  <span>Draws</span>
                  <strong>{h2hData.draws}</strong>
                </div>
                <div className="h2hSummaryCard">
                  <span>{fixture.away.name} wins</span>
                  <strong>{h2hData.focusAwayWins}</strong>
                </div>
              </div>
              <p className="h2hSampleNote">
                Record calculated from {h2hData.completedSampleSize} completed recent meeting{h2hData.completedSampleSize === 1 ? "" : "s"}
                {` (max sample ${h2hData.limit})`}
                {h2hData.unplayedExcludedCount > 0
                  ? ` · ${h2hData.unplayedExcludedCount} unplayed/scheduled fixture${h2hData.unplayedExcludedCount === 1 ? "" : "s"} excluded from W/D/L tally`
                  : ""}.
              </p>

              <div className="h2hList">
                {h2hData.meetings.map((meeting) => (
                  <div className="h2hRow" key={meeting.fixtureId}>
                    <div className="h2hMeta">
                      <span><LocalDateTime value={meeting.date} mode="date" explicitTimeZone={activeTimeZone} /></span>
                      <span className="h2hComp">{meeting.competitionName}</span>
                      <span className="h2hStatusPill">{meeting.statusLabel}</span>
                    </div>
                    <div className="h2hScoreLine">
                      <span className="h2hTeam home">{meeting.home.name}</span>
                      <strong className="h2hScore">
                        {formatScoreValue(meeting.home.goals)} - {formatScoreValue(meeting.away.goals)}
                      </strong>
                      <span className="h2hTeam away">{meeting.away.name}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : h2hLoaded ? (
            <div className="matchCentreStateBox" role="status">
              <p>No recent head-to-head meetings were returned for these two teams.</p>
            </div>
          ) : (
            <div className="matchCentreStateBox" role="status">
              <p>Select Head-to-Head to load recent meetings between {fixture.home.name} and {fixture.away.name}.</p>
            </div>
          )}
        </div>
      </section>

      <div className="matchCentreBackRow">
        <Link className="button secondary" href={appendTimezoneQuery("/", explicitQueryTz)} prefetch={false}>
          Back to daily scores
        </Link>
        <Link className="button secondary" href={leagueHref} prefetch={false}>
          View {fixture.league.name}
        </Link>
      </div>
    </div>
  );
}

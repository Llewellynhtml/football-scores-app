import type {
  Fixture,
  FixtureEvent,
  FixtureLineup,
  FixturePlayerStatistics,
  FixtureTeamStatistics,
  LeagueCoverage,
} from "@/lib/football";
import {
  buildMatchDataFreshness,
  computeMatchRefreshPolicy,
  normalizeFixtureEvents,
  reconcileFixtureEvents,
  type EventCorrectionDiff,
  type MatchDataFreshness,
  type MatchRefreshPolicy,
  type NormalizedHeadToHead,
  type NormalizedMatchEvent,
  type SectionAvailabilityState,
} from "@/lib/football-match-centre";

export type MatchSectionSlot = "events" | "statistics" | "lineups" | "players" | "h2h";
export type RequestSlot = "overview" | MatchSectionSlot;

export type SectionLoadState = {
  loading: boolean;
  error: string | null;
  availabilityOverride?: SectionAvailabilityState;
  freshness?: MatchDataFreshness | null;
  lastCheckedAt?: string | null;
};

export type MatchCentreLifecycleState = {
  generation: number;
  fixture: Fixture;
  coverage: LeagueCoverage | null;
  coverageStatus: "known" | "unknown";
  overviewFreshness: MatchDataFreshness;
  browserLastCheckedAt: string | null;
  isRefreshing: boolean;
  refreshError: string | null;
  consecutiveFailures: number;
  postMatchChecksDone: number;
  isTabHidden: boolean;
  pollCycleToken: number;
  eventDiff: EventCorrectionDiff | null;
  sectionState: Partial<Record<MatchSectionSlot, SectionLoadState>>;
  h2hData: NormalizedHeadToHead | null;
  h2hLoaded: boolean;
  refreshPolicy: MatchRefreshPolicy;
};

export type LifecycleDependencies = {
  fetchFn?: typeof fetch;
  setTimeoutFn?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (handle: ReturnType<typeof setTimeout>) => void;
  nowFn?: () => number;
  onStateChange?: (state: MatchCentreLifecycleState) => void;
};

export type LifecycleInitInput = {
  fixture: Fixture;
  coverage: LeagueCoverage | null;
  coverageStatus: "known" | "unknown";
  initialFreshness: MatchDataFreshness;
  planMode: "current" | "free";
  hidden?: boolean;
};

type ActiveRequestEntry = {
  generation: number;
  seq: number;
  controller: AbortController;
};

const POST_MATCH_STATUSES = new Set(["FT", "AET", "PEN"]);

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof DOMException && error.name === "AbortError") return true;
  if (error instanceof Error && error.name === "AbortError") return true;
  return false;
}

export class MatchCentreLifecycleController {
  private readonly fetchFn: typeof fetch;
  private readonly setTimeoutFn: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimeoutFn: (handle: ReturnType<typeof setTimeout>) => void;
  private readonly nowFn: () => number;
  private readonly onStateChange?: (state: MatchCentreLifecycleState) => void;

  private planMode: "current" | "free";
  private disposed = false;
  private generation = 1;
  private slotSeq: Record<RequestSlot, number> = {
    overview: 0,
    events: 0,
    statistics: 0,
    lineups: 0,
    players: 0,
    h2h: 0,
  };
  private activeRequests = new Map<RequestSlot, ActiveRequestEntry>();
  private fetchedSections = new Set<MatchSectionSlot>();
  private prevNormalizedEvents: NormalizedMatchEvent[];
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private state: MatchCentreLifecycleState;

  constructor(init: LifecycleInitInput, deps: LifecycleDependencies = {}) {
    this.fetchFn = deps.fetchFn ?? ((...args) => fetch(...args));
    this.setTimeoutFn = deps.setTimeoutFn ?? ((cb, ms) => globalThis.setTimeout(cb, ms));
    this.clearTimeoutFn = deps.clearTimeoutFn ?? ((handle) => globalThis.clearTimeout(handle));
    this.nowFn = deps.nowFn ?? (() => Date.now());
    this.onStateChange = deps.onStateChange;
    this.planMode = init.planMode;
    this.prevNormalizedEvents = normalizeFixtureEvents(
      init.fixture.events,
      init.fixture.home.id,
      init.fixture.away.id,
      init.fixture.status,
    );
    const hidden = Boolean(init.hidden);
    this.state = {
      generation: this.generation,
      fixture: init.fixture,
      coverage: init.coverage,
      coverageStatus: init.coverageStatus,
      overviewFreshness: init.initialFreshness,
      browserLastCheckedAt: null,
      isRefreshing: false,
      refreshError: null,
      consecutiveFailures: 0,
      postMatchChecksDone: 0,
      isTabHidden: hidden,
      pollCycleToken: 0,
      eventDiff: null,
      sectionState: {},
      h2hData: null,
      h2hLoaded: false,
      refreshPolicy: this.computePolicy(init.fixture, hidden, 0, 0),
    };
  }

  private computePolicy(
    fixture: Fixture,
    hidden: boolean,
    consecutiveFailures: number,
    postMatchChecksDone: number,
  ): MatchRefreshPolicy {
    return computeMatchRefreshPolicy({
      status: fixture.status,
      kickoffIso: fixture.date || null,
      nowMs: this.nowFn(),
      hidden,
      consecutiveFailures,
      postMatchChecksDone,
      planMode: this.planMode,
    });
  }

  private emit() {
    if (this.disposed) return;
    this.onStateChange?.({ ...this.state });
  }

  private updateState(partial: Partial<MatchCentreLifecycleState>) {
    const nextFixture = partial.fixture ?? this.state.fixture;
    const nextHidden = partial.isTabHidden ?? this.state.isTabHidden;
    const nextFailures = partial.consecutiveFailures ?? this.state.consecutiveFailures;
    const nextPostChecks = partial.postMatchChecksDone ?? this.state.postMatchChecksDone;
    this.state = {
      ...this.state,
      ...partial,
      refreshPolicy: this.computePolicy(nextFixture, nextHidden, nextFailures, nextPostChecks),
    };
    this.emit();
  }

  private clearPollTimer() {
    if (this.pollTimer !== null) {
      this.clearTimeoutFn(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private abortAllActiveRequests() {
    for (const entry of this.activeRequests.values()) {
      try {
        entry.controller.abort();
      } catch {
        // Ignore controller abort errors
      }
    }
    this.activeRequests.clear();
  }

  private isCurrentRequest(generation: number, slot: RequestSlot, seq: number): boolean {
    if (this.disposed) return false;
    if (generation !== this.generation) return false;
    if (this.slotSeq[slot] !== seq) return false;
    return true;
  }

  public getState(): MatchCentreLifecycleState {
    return { ...this.state };
  }

  public hasActiveTimer(): boolean {
    return this.pollTimer !== null;
  }

  public activeRequestCount(): number {
    return this.activeRequests.size;
  }

  public startScheduling() {
    if (this.disposed) return;
    this.reschedulePolling();
  }

  private reschedulePolling() {
    this.clearPollTimer();
    if (this.disposed) return;
    const policy = this.state.refreshPolicy;
    if (!policy.enabled || policy.effectiveIntervalMs === null) return;
    // Do not schedule an overlapping timer while an overview refresh is already in-flight;
    // the refresh completion handler will schedule the next cycle cleanly.
    if (this.activeRequests.has("overview")) return;
    const scheduledGeneration = this.generation;
    this.pollTimer = this.setTimeoutFn(() => {
      this.pollTimer = null;
      if (this.disposed || scheduledGeneration !== this.generation) return;
      void this.refreshOverview();
    }, policy.effectiveIntervalMs);
  }

  public resetForFixture(init: LifecycleInitInput) {
    if (this.disposed) return;
    this.clearPollTimer();
    this.abortAllActiveRequests();
    this.generation += 1;
    this.planMode = init.planMode;
    this.fetchedSections.clear();
    this.prevNormalizedEvents = normalizeFixtureEvents(
      init.fixture.events,
      init.fixture.home.id,
      init.fixture.away.id,
      init.fixture.status,
    );
    const hidden = init.hidden ?? this.state.isTabHidden;
    this.state = {
      generation: this.generation,
      fixture: init.fixture,
      coverage: init.coverage,
      coverageStatus: init.coverageStatus,
      overviewFreshness: init.initialFreshness,
      browserLastCheckedAt: null,
      isRefreshing: false,
      refreshError: null,
      consecutiveFailures: 0,
      postMatchChecksDone: 0,
      isTabHidden: hidden,
      pollCycleToken: 0,
      eventDiff: null,
      sectionState: {},
      h2hData: null,
      h2hLoaded: false,
      refreshPolicy: this.computePolicy(init.fixture, hidden, 0, 0),
    };
    this.emit();
    this.reschedulePolling();
  }

  public setHidden(hidden: boolean) {
    if (this.disposed) return;
    if (this.state.isTabHidden === hidden) return;
    this.updateState({ isTabHidden: hidden });
    if (hidden) {
      this.clearPollTimer();
    } else {
      this.reschedulePolling();
    }
  }

  public async refreshOverview(): Promise<boolean> {
    if (this.disposed) return false;
    // Non-overlapping overview refresh lock for current generation
    if (this.activeRequests.has("overview")) return false;

    this.clearPollTimer();
    const requestGeneration = this.generation;
    const requestFixtureId = this.state.fixture.id;
    const seq = ++this.slotSeq.overview;
    const controller = new AbortController();
    this.activeRequests.set("overview", { generation: requestGeneration, seq, controller });
    this.updateState({ isRefreshing: true });

    try {
      const response = await this.fetchFn(`/api/matches/${requestFixtureId}?section=overview`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = await response.json();

      // Guard against fixture change, unmount, or superseded request even if promise resolved after abort
      if (!this.isCurrentRequest(requestGeneration, "overview", seq)) {
        return false;
      }

      if (!response.ok || !payload?.ok || !payload?.fixture) {
        throw new Error(payload?.error || "Live match update temporarily unavailable.");
      }

      const nextFixture = payload.fixture as Fixture;
      // Extra defensive fixture-identity check so mismatched server payloads can never cross-contaminate
      if (nextFixture.id !== requestFixtureId) {
        return false;
      }

      const nextEvents = normalizeFixtureEvents(nextFixture.events, nextFixture.home.id, nextFixture.away.id, nextFixture.status);
      const { diff } = reconcileFixtureEvents(this.prevNormalizedEvents, nextEvents);
      this.prevNormalizedEvents = nextEvents;

      const checkedAt = new Date(this.nowFn()).toISOString();
      const nextFreshness: MatchDataFreshness = payload.freshness
        ? (payload.freshness as MatchDataFreshness)
        : buildMatchDataFreshness(nextFixture.freshness, payload.apiRespondedAt ?? null);

      const nextPostChecks = POST_MATCH_STATUSES.has(nextFixture.status.trim().toUpperCase())
        ? this.state.postMatchChecksDone + 1
        : this.state.postMatchChecksDone;

      this.updateState({
        fixture: nextFixture,
        coverage: payload.coverage !== undefined ? payload.coverage : this.state.coverage,
        coverageStatus: payload.coverageStatus === "known" || payload.coverageStatus === "unknown"
          ? payload.coverageStatus
          : this.state.coverageStatus,
        overviewFreshness: nextFreshness,
        browserLastCheckedAt: checkedAt,
        refreshError: null,
        consecutiveFailures: 0,
        postMatchChecksDone: nextPostChecks,
        pollCycleToken: this.state.pollCycleToken + 1,
        eventDiff: diff.changed ? diff : this.state.eventDiff,
      });
      return true;
    } catch (error) {
      if (!this.isCurrentRequest(requestGeneration, "overview", seq)) {
        return false;
      }
      if (isAbortError(error, controller.signal)) {
        // Intentional abort (navigation/unmount) MUST NOT count as a refresh failure
        return false;
      }
      this.updateState({
        consecutiveFailures: this.state.consecutiveFailures + 1,
        refreshError: error instanceof Error ? error.message : "Live match update temporarily unavailable.",
        pollCycleToken: this.state.pollCycleToken + 1,
      });
      return false;
    } finally {
      const currentEntry = this.activeRequests.get("overview");
      if (currentEntry && currentEntry.generation === requestGeneration && currentEntry.seq === seq) {
        this.activeRequests.delete("overview");
        if (!this.disposed && requestGeneration === this.generation) {
          this.updateState({ isRefreshing: false });
          this.reschedulePolling();
        }
      }
    }
  }

  public async loadSection(section: MatchSectionSlot, force = false): Promise<boolean> {
    if (this.disposed) return false;
    if (!force && this.fetchedSections.has(section)) return false;

    const existing = this.activeRequests.get(section);
    if (existing) {
      if (!force) return false;
      try {
        existing.controller.abort();
      } catch {
        // Ignore abort errors
      }
      this.activeRequests.delete(section);
    }

    const requestGeneration = this.generation;
    const requestFixtureId = this.state.fixture.id;
    const seq = ++this.slotSeq[section];
    const controller = new AbortController();
    this.activeRequests.set(section, { generation: requestGeneration, seq, controller });
    this.fetchedSections.add(section);

    this.updateState({
      sectionState: {
        ...this.state.sectionState,
        [section]: {
          ...(this.state.sectionState[section] ?? { loading: false, error: null }),
          loading: true,
          error: null,
        },
      },
    });

    try {
      const response = await this.fetchFn(`/api/matches/${requestFixtureId}?section=${section}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const payload = await response.json();

      if (!this.isCurrentRequest(requestGeneration, section, seq)) {
        return false;
      }
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || `Unable to load ${section} data right now.`);
      }

      const checkedAt = new Date(this.nowFn()).toISOString();
      const sectionFreshness = (payload.freshness as MatchDataFreshness | null | undefined) ?? null;

      // Updating a section or H2H MUST NEVER mutate overviewFreshness!
      const nextSectionState: Partial<Record<MatchSectionSlot, SectionLoadState>> = {
        ...this.state.sectionState,
        [section]: {
          loading: false,
          error: null,
          availabilityOverride: payload.availability as SectionAvailabilityState | undefined,
          freshness: sectionFreshness,
          lastCheckedAt: checkedAt,
        },
      };

      if (section === "h2h") {
        this.updateState({
          h2hData: (payload.h2h as NormalizedHeadToHead) ?? null,
          h2hLoaded: true,
          sectionState: nextSectionState,
        });
      } else {
        const currentFixture = this.state.fixture;
        const updatedFixture: Fixture = {
          ...currentFixture,
          events: section === "events" ? (payload.events as FixtureEvent[]) : currentFixture.events,
          statistics: section === "statistics" ? (payload.statistics as FixtureTeamStatistics[]) : currentFixture.statistics,
          lineups: section === "lineups" ? (payload.lineups as FixtureLineup[]) : currentFixture.lineups,
          players: section === "players" ? (payload.players as FixturePlayerStatistics[]) : currentFixture.players,
          bundledPresence: {
            ...currentFixture.bundledPresence,
            [section]:
              Array.isArray(payload[section]) && payload[section].length > 0
                ? "present_populated"
                : "present_empty",
          },
        };
        if (section === "events") {
          this.prevNormalizedEvents = normalizeFixtureEvents(
            updatedFixture.events,
            updatedFixture.home.id,
            updatedFixture.away.id,
            updatedFixture.status,
          );
        }
        this.updateState({
          fixture: updatedFixture,
          sectionState: nextSectionState,
        });
      }
      return true;
    } catch (error) {
      if (!this.isCurrentRequest(requestGeneration, section, seq)) {
        return false;
      }
      if (isAbortError(error, controller.signal)) {
        return false;
      }
      this.fetchedSections.delete(section);
      this.updateState({
        sectionState: {
          ...this.state.sectionState,
          [section]: {
            loading: false,
            error: error instanceof Error ? error.message : "Data temporarily unavailable.",
            availabilityOverride: "unavailable",
            freshness: this.state.sectionState[section]?.freshness ?? null,
            lastCheckedAt: new Date(this.nowFn()).toISOString(),
          },
        },
      });
      return false;
    } finally {
      const currentEntry = this.activeRequests.get(section);
      if (currentEntry && currentEntry.generation === requestGeneration && currentEntry.seq === seq) {
        this.activeRequests.delete(section);
      }
    }
  }

  public dispose() {
    this.disposed = true;
    this.clearPollTimer();
    this.abortAllActiveRequests();
  }
}

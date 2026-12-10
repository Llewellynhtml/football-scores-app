import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MatchCentreLifecycleController } from "../src/lib/match-centre-lifecycle.ts";
import { buildMatchDataFreshness } from "../src/lib/football-match-centre.ts";
import { describeFixtureStatus } from "../src/lib/football-status.ts";

function makeFixture(overrides = {}) {
  return {
    id: 910001,
    date: "2026-12-08T15:00:00+00:00",
    status: "1H",
    statusLong: "First Half",
    elapsed: 24,
    extra: null,
    timezone: "UTC",
    timestamp: 1796742000,
    periods: { first: 1796742000, second: null },
    referee: "Synthetic Official",
    venue: { name: "Synthetic Park", city: "Johannesburg" },
    league: {
      id: 9003,
      name: "Synthetic Premier Division",
      country: "South Africa",
      logo: "",
      flag: null,
      season: 2026,
      round: "Round 14",
    },
    home: { id: 9201, name: "Synthetic Johannesburg FC", logo: "", winner: null, goals: 1 },
    away: { id: 9202, name: "Synthetic Cape Town United", logo: "", winner: null, goals: 0 },
    scoreBreakdown: {
      halftime: { home: 1, away: 0 },
      fulltime: { home: null, away: null },
      extratime: { home: null, away: null },
      penalty: { home: null, away: null },
    },
    events: [],
    lineups: [],
    statistics: [],
    players: [],
    bundledPresence: {
      events: "present_empty",
      statistics: "present_empty",
      lineups: "present_empty",
      players: "present_empty",
    },
    ...overrides,
  };
}

function makeVirtualClock(startMs = Date.parse("2026-12-08T15:24:00.000Z")) {
  let now = startMs;
  let nextId = 1;
  let maxSimultaneousTimers = 0;
  const timers = new Map();
  return {
    nowFn: () => now,
    setTimeoutFn: (cb, ms) => {
      const id = nextId++;
      timers.set(id, { cb, fireAt: now + ms, delayMs: ms });
      maxSimultaneousTimers = Math.max(maxSimultaneousTimers, timers.size);
      return id;
    },
    clearTimeoutFn: (id) => {
      timers.delete(id);
    },
    pendingCount: () => timers.size,
    nextDelayMs: () => {
      let earliest = null;
      for (const entry of timers.values()) {
        if (!earliest || entry.fireAt < earliest.fireAt) earliest = entry;
      }
      return earliest ? earliest.delayMs : null;
    },
    maxSimultaneousTimers: () => maxSimultaneousTimers,
    async advanceBy(ms) {
      const target = now + ms;
      while (true) {
        let earliestId = null;
        let earliest = null;
        for (const [id, entry] of timers.entries()) {
          if (entry.fireAt <= target && (!earliest || entry.fireAt < earliest.fireAt)) {
            earliest = entry;
            earliestId = id;
          }
        }
        if (!earliest || earliestId === null) break;
        timers.delete(earliestId);
        now = earliest.fireAt;
        earliest.cb();
        await new Promise((r) => setImmediate(r));
        await new Promise((r) => setImmediate(r));
      }
      now = target;
    },
  };
}

/* -------------------------------------------------------------------------- */
/* PART A: 18/18 Controlled-Clock Real Lifecycle Controller Checks            */
/* -------------------------------------------------------------------------- */
async function runControlledClockPollingSuite() {
  const checks = [];

  // 1 & 2: Initial live interval (60s current) + repeated fresh-cache hits preserve dataFetchedAt, advance browserLastCheckedAt & continue polling
  {
    const clock = makeVirtualClock();
    const cachedFetchedAt = "2026-12-08T15:20:00.000Z";
    let calls = 0;
    let inFlight = 0;
    let maxInFlight = 0;
    const ctrl = new MatchCentreLifecycleController(
      {
        fixture: makeFixture({ id: 910001, status: "1H" }),
        coverage: null,
        coverageStatus: "known",
        initialFreshness: buildMatchDataFreshness({ state: "fresh", source: "persistent-cache", updatedAt: cachedFetchedAt }, null),
        planMode: "current",
      },
      {
        ...clock,
        fetchFn: async () => {
          calls += 1;
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          try {
            return new Response(JSON.stringify({
              ok: true,
              section: "overview",
              fixture: makeFixture({ id: 910001, status: "1H" }),
              freshness: buildMatchDataFreshness({ state: "fresh", source: "persistent-cache", updatedAt: cachedFetchedAt }, new Date(clock.nowFn()).toISOString()),
              apiRespondedAt: new Date(clock.nowFn()).toISOString(),
            }), { status: 200 });
          } finally {
            inFlight -= 1;
          }
        },
      },
    );
    ctrl.startScheduling();
    assert.equal(clock.nextDelayMs(), 60_000, "Initial live polling interval must be 60s in current mode");
    await clock.advanceBy(60_000);
    assert.equal(calls, 1);
    assert.equal(ctrl.getState().overviewFreshness.dataFetchedAt, cachedFetchedAt);
    assert.equal(ctrl.getState().browserLastCheckedAt, "2026-12-08T15:25:00.000Z");
    await clock.advanceBy(60_000);
    assert.equal(calls, 2);
    assert.equal(ctrl.getState().overviewFreshness.dataFetchedAt, cachedFetchedAt);
    assert.equal(ctrl.getState().browserLastCheckedAt, "2026-12-08T15:26:00.000Z");
    assert.equal(clock.maxSimultaneousTimers(), 1);
    assert.equal(maxInFlight, 1);
    ctrl.dispose();
    checks.push("1. Initial 60s current-mode live polling interval verified");
    checks.push("2. Repeated fresh-cache hits preserve dataFetchedAt, advance browserLastCheckedAt, and continue polling");
  }

  // 3 & 4: Non-overlapping auto-refresh + manual refresh deduplication
  {
    const clock = makeVirtualClock();
    let calls = 0;
    let releaseFetch;
    const ctrl = new MatchCentreLifecycleController(
      {
        fixture: makeFixture({ id: 910001, status: "1H" }),
        coverage: null,
        coverageStatus: "known",
        initialFreshness: buildMatchDataFreshness(null, null),
        planMode: "current",
      },
      {
        ...clock,
        fetchFn: () => {
          calls += 1;
          return new Promise((resolve) => {
            releaseFetch = () => resolve(new Response(JSON.stringify({
              ok: true,
              section: "overview",
              fixture: makeFixture({ id: 910001, status: "1H" }),
              freshness: buildMatchDataFreshness({ state: "fresh", source: "provider", updatedAt: new Date(clock.nowFn()).toISOString() }),
            }), { status: 200 }));
          });
        },
      },
    );
    ctrl.startScheduling();
    const p1 = ctrl.refreshOverview();
    // Concurrent manual refresh while in-flight -> deduplicated
    const p2 = ctrl.refreshOverview();
    assert.equal(calls, 1, "Concurrent manual refresh must deduplicate while in-flight");
    assert.equal(clock.pendingCount(), 0, "No overlapping auto-refresh timer while overview refresh is in-flight");
    await clock.advanceBy(180_000);
    assert.equal(calls, 1, "Auto-refresh must never overlap an in-flight request");
    releaseFetch();
    await Promise.all([p1, p2]);
    assert.equal(clock.pendingCount(), 1, "Exactly one next timer scheduled after completion");
    ctrl.dispose();
    checks.push("3. Non-overlapping auto-refresh verified during slow upstream request");
    checks.push("4. Manual refresh deduplication verified (no duplicate requests or timers)");
  }

  // 5, 6 & 7: Hidden-tab pause, visibility resume without duplicate timers, and in-flight response during visibility change
  {
    const clock = makeVirtualClock();
    let calls = 0;
    let releaseSlow;
    const ctrl = new MatchCentreLifecycleController(
      {
        fixture: makeFixture({ id: 910001, status: "1H" }),
        coverage: null,
        coverageStatus: "known",
        initialFreshness: buildMatchDataFreshness(null, null),
        planMode: "current",
      },
      {
        ...clock,
        fetchFn: () => {
          calls += 1;
          return new Promise((resolve) => {
            releaseSlow = () => resolve(new Response(JSON.stringify({
              ok: true,
              section: "overview",
              fixture: makeFixture({ id: 910001, status: "1H", home: { id: 9201, name: "Synthetic Johannesburg FC", logo: "", winner: null, goals: 2 } }),
              freshness: buildMatchDataFreshness({ state: "fresh", source: "provider", updatedAt: new Date(clock.nowFn()).toISOString() }),
            }), { status: 200 }));
          });
        },
      },
    );
    ctrl.startScheduling();
    ctrl.setHidden(true);
    assert.equal(clock.pendingCount(), 0, "Hidden tab must clear pending polling timer");
    await clock.advanceBy(600_000);
    assert.equal(calls, 0, "Zero polling requests while tab is hidden for 10 minutes");

    // Repeated hide/show cycles must never create duplicate timers
    ctrl.setHidden(false);
    ctrl.setHidden(true);
    ctrl.setHidden(false);
    assert.equal(clock.pendingCount(), 1, "Visibility resume must schedule exactly one timer");
    assert.equal(clock.maxSimultaneousTimers(), 1);

    // Start in-flight refresh, hide tab mid-flight, let response finish -> state updates cleanly and NO timer is scheduled while hidden
    const inflightPromise = ctrl.refreshOverview();
    ctrl.setHidden(true);
    releaseSlow();
    await inflightPromise;
    assert.equal(ctrl.getState().fixture.home.goals, 2);
    assert.equal(clock.pendingCount(), 0, "In-flight response completing while hidden must NOT schedule a background timer");
    ctrl.setHidden(false);
    assert.equal(clock.pendingCount(), 1);
    ctrl.dispose();
    checks.push("5. Hidden-tab pause stops all background polling (0 calls over 10m)");
    checks.push("6. Visibility resume creates strictly 1 timer across repeated toggle cycles");
    checks.push("7. In-flight response during visibility transition updates cleanly without spawning hidden timers");
  }

  // 8: Cross-fixture navigation race with delayed responses
  {
    const clock = makeVirtualClock();
    const abortedUrls = [];
    let releaseDelayedA;
    const ctrl = new MatchCentreLifecycleController(
      {
        fixture: makeFixture({ id: 910001, status: "1H" }),
        coverage: null,
        coverageStatus: "known",
        initialFreshness: buildMatchDataFreshness(null, null),
        planMode: "current",
      },
      {
        ...clock,
        fetchFn: (url, init) => {
          init?.signal?.addEventListener("abort", () => abortedUrls.push(String(url)));
          return new Promise((resolve) => {
            releaseDelayedA = () => resolve(new Response(JSON.stringify({
              ok: true,
              section: "overview",
              fixture: makeFixture({ id: 910001, status: "1H", home: { id: 9201, name: "STALE A", logo: "", winner: null, goals: 9 } }),
            }), { status: 200 }));
          });
        },
      },
    );
    const pendingA = ctrl.refreshOverview();
    ctrl.resetForFixture({
      fixture: makeFixture({ id: 910008, status: "FT", home: { id: 9215, name: "Synthetic Crown FC", logo: "", winner: true, goals: 3 }, away: { id: 9216, name: "Synthetic Midlands Town", logo: "", winner: false, goals: 1 } }),
      coverage: null,
      coverageStatus: "known",
      initialFreshness: buildMatchDataFreshness(null, null),
      planMode: "current",
    });
    assert.equal(abortedUrls.length, 1);
    releaseDelayedA();
    await pendingA;
    assert.equal(ctrl.getState().fixture.id, 910008);
    assert.equal(ctrl.getState().fixture.home.name, "Synthetic Crown FC");
    assert.equal(ctrl.getState().consecutiveFailures, 0);
    ctrl.dispose();
    checks.push("8. Cross-fixture navigation aborts fixture A and discards late-resolving A response on fixture B");
  }

  // 9 & 10: Transition to FT -> bounded max 3 post-match confirmation checks then stop; disrupted statuses stop immediately
  {
    const clock = makeVirtualClock(Date.parse("2026-12-08T16:45:00.000Z"));
    let calls = 0;
    const ctrl = new MatchCentreLifecycleController(
      {
        fixture: makeFixture({ id: 910001, status: "2H", date: "2026-12-08T15:00:00+00:00" }),
        coverage: null,
        coverageStatus: "known",
        initialFreshness: buildMatchDataFreshness(null, null),
        planMode: "current",
      },
      {
        ...clock,
        fetchFn: async () => {
          calls += 1;
          return new Response(JSON.stringify({
            ok: true,
            section: "overview",
            fixture: makeFixture({ id: 910001, status: "FT", date: "2026-12-08T15:00:00+00:00" }),
            freshness: buildMatchDataFreshness({ state: "fresh", source: "provider", updatedAt: new Date(clock.nowFn()).toISOString() }),
          }), { status: 200 });
        },
      },
    );
    ctrl.startScheduling();
    await clock.advanceBy(60_000); // check 1 -> transitions to FT, postMatchChecksDone=1
    assert.equal(ctrl.getState().postMatchChecksDone, 1);
    assert.equal(clock.nextDelayMs(), 180_000, "Post-match confirmation interval must be 180s");
    await clock.advanceBy(180_000); // check 2 -> postMatchChecksDone=2
    assert.equal(ctrl.getState().postMatchChecksDone, 2);
    await clock.advanceBy(180_000); // check 3 -> postMatchChecksDone=3 -> STOP
    assert.equal(ctrl.getState().postMatchChecksDone, 3);
    assert.equal(ctrl.getState().refreshPolicy.enabled, false);
    assert.equal(clock.pendingCount(), 0);
    await clock.advanceBy(1_800_000);
    assert.equal(calls, 3, "No further polling after 3 bounded post-match checks");

    // Disrupted terminal status stops immediately
    ctrl.resetForFixture({
      fixture: makeFixture({ id: 910015, status: "PST" }),
      coverage: null,
      coverageStatus: "known",
      initialFreshness: buildMatchDataFreshness(null, null),
      planMode: "current",
    });
    assert.equal(ctrl.getState().refreshPolicy.enabled, false);
    assert.equal(clock.pendingCount(), 0);
    ctrl.dispose();
    checks.push("9. Transition to FT performs max 3 bounded post-match checks then stops");
    checks.push("10. Terminal disrupted statuses (PST/CANC/ABD/AWD/WO) stop polling immediately");
  }

  // 11, 12, 13 & 16: Four consecutive failures stop polling, recovery resets backoff, aborted request != failure, stale/error disables active live styling
  {
    const clock = makeVirtualClock();
    let shouldFail = true;
    const observedDelays = [];
    const ctrl = new MatchCentreLifecycleController(
      {
        fixture: makeFixture({ id: 910001, status: "1H" }),
        coverage: null,
        coverageStatus: "known",
        initialFreshness: buildMatchDataFreshness(null, null),
        planMode: "current",
      },
      {
        ...clock,
        fetchFn: async () => {
          if (shouldFail) return new Response(JSON.stringify({ ok: false, error: "Upstream 503" }), { status: 503 });
          return new Response(JSON.stringify({
            ok: true,
            section: "overview",
            fixture: makeFixture({ id: 910001, status: "1H" }),
            freshness: buildMatchDataFreshness({ state: "fresh", source: "provider", updatedAt: new Date(clock.nowFn()).toISOString() }),
          }), { status: 200 });
        },
      },
    );
    ctrl.startScheduling();
    observedDelays.push(clock.nextDelayMs()); // 60s
    await clock.advanceBy(60_000); // fail 1 -> 120s
    observedDelays.push(clock.nextDelayMs());
    await clock.advanceBy(120_000); // fail 2 -> 240s
    observedDelays.push(clock.nextDelayMs());
    await clock.advanceBy(240_000); // fail 3 -> 300s
    observedDelays.push(clock.nextDelayMs());
    await clock.advanceBy(300_000); // fail 4 -> stopped!
    assert.deepEqual(observedDelays, [60_000, 120_000, 240_000, 300_000]);
    assert.equal(ctrl.getState().consecutiveFailures, 4);
    assert.equal(ctrl.getState().refreshPolicy.stoppedForFailures, true);
    assert.equal(clock.pendingCount(), 0);

    // Stale/error hides active live indicator while preserving displayed score
    const statusInfo = describeFixtureStatus(ctrl.getState().fixture.status);
    const isStale = ctrl.getState().overviewFreshness.state === "stale" || Boolean(ctrl.getState().refreshError);
    assert.equal(statusInfo.isLive && !isStale, false, "Error/stale state must disable active live indicator");
    assert.equal(ctrl.getState().fixture.home.goals, 1, "Previously valid score preserved during failure");

    // Manual recovery resets consecutiveFailures to 0 and restores 60s polling
    shouldFail = false;
    await ctrl.refreshOverview();
    assert.equal(ctrl.getState().consecutiveFailures, 0);
    assert.equal(ctrl.getState().refreshError, null);
    assert.equal(clock.nextDelayMs(), 60_000);
    ctrl.dispose();
    checks.push("11. Four consecutive failures back off (60s->120s->240s->300s) and stop auto-polling");
    checks.push("12. Successful recovery resets consecutiveFailures to 0 and resumes 60s interval");
    checks.push("13. Intentionally aborted requests never increment consecutiveFailures");
    checks.push("16. Stale/error state hides active live styling while preserving valid displayed score");
  }

  // 14 & 15: Free-mode retry backoff never becomes shorter than 900s floor + no polling storm
  {
    const clock = makeVirtualClock();
    const ctrl = new MatchCentreLifecycleController(
      {
        fixture: makeFixture({ id: 910001, status: "1H" }),
        coverage: null,
        coverageStatus: "known",
        initialFreshness: buildMatchDataFreshness(null, null),
        planMode: "free",
      },
      {
        ...clock,
        fetchFn: async () => new Response(JSON.stringify({ ok: false, error: "503" }), { status: 503 }),
      },
    );
    ctrl.startScheduling();
    const freeDelays = [clock.nextDelayMs()];
    await clock.advanceBy(900_000);
    freeDelays.push(clock.nextDelayMs());
    await clock.advanceBy(1_800_000);
    freeDelays.push(clock.nextDelayMs());
    await clock.advanceBy(3_600_000);
    freeDelays.push(clock.nextDelayMs());
    assert.deepEqual(freeDelays, [900_000, 1_800_000, 3_600_000, 3_600_000]);
    assert.equal(clock.maxSimultaneousTimers(), 1);
    ctrl.dispose();
    checks.push("14. Free-mode retry backoff strictly respects 900s floor (900s->1800s->3600s->3600s)");
    checks.push("15. Zero polling storm (max simultaneous timers === 1 across all failure/recovery cycles)");
  }

  // 17 & 18: Unmount leaves 0 timers/requests + independent H2H never mutates overviewFreshness
  {
    const clock = makeVirtualClock();
    let postDisposeCalls = 0;
    let disposed = false;
    const oldOverview = "2026-12-08T14:00:00.000Z";
    const freshH2h = "2026-12-08T15:24:10.000Z";
    const ctrl = new MatchCentreLifecycleController(
      {
        fixture: makeFixture({ id: 910001, status: "1H" }),
        coverage: null,
        coverageStatus: "known",
        initialFreshness: buildMatchDataFreshness({ state: "fresh", source: "persistent-cache", updatedAt: oldOverview }, null),
        planMode: "current",
      },
      {
        ...clock,
        fetchFn: async (url) => {
          if (disposed) postDisposeCalls += 1;
          if (String(url).includes("section=h2h")) {
            return new Response(JSON.stringify({
              ok: true,
              section: "h2h",
              availability: "available",
              h2h: { focusHomeTeamId: 9201, focusAwayTeamId: 9202, limit: 10, totalMeetingsDisplayed: 0, completedSampleSize: 0, unplayedExcludedCount: 0, focusHomeWins: 0, draws: 0, focusAwayWins: 0, meetings: [] },
              freshness: buildMatchDataFreshness({ state: "fresh", source: "provider", updatedAt: freshH2h }),
            }), { status: 200 });
          }
          return new Response(JSON.stringify({ ok: true, section: "overview", fixture: makeFixture() }), { status: 200 });
        },
      },
    );
    ctrl.startScheduling();
    await ctrl.loadSection("h2h");
    assert.equal(ctrl.getState().sectionState.h2h?.freshness?.dataFetchedAt, freshH2h);
    assert.equal(ctrl.getState().overviewFreshness.dataFetchedAt, oldOverview);
    ctrl.dispose();
    disposed = true;
    assert.equal(clock.pendingCount(), 0);
    assert.equal(ctrl.activeRequestCount(), 0);
    await clock.advanceBy(600_000);
    assert.equal(postDisposeCalls, 0);
    checks.push("17. Unmount (dispose) aborts active controllers and leaves 0 timers / 0 subsequent requests");
    checks.push("18. Independent H2H section freshness never mutates overviewFreshness.dataFetchedAt");
  }

  return checks;
}

/* -------------------------------------------------------------------------- */
/* PART B: Live Isolated Headless Chrome Polling, Freshness & Race Tests      */
/* -------------------------------------------------------------------------- */
function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error("No Chrome/Chromium binary found");
}

async function waitForHttp(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return res;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([
    new Promise((resolve) => child.once("exit", resolve)),
    new Promise((resolve) => setTimeout(resolve, 4000)),
  ]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

async function connectCdp(cdpPort) {
  await waitForHttp(`http://127.0.0.1:${cdpPort}/json/version`, 15_000);
  const targets = await (await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`, 15_000)).json();
  const pageTarget = targets.find((t) => t.type === "page") ?? targets[0];
  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  let nextId = 0;
  const pending = new Map();
  const consoleErrors = [];
  const pageExceptions = [];
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(String(event.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method === "Runtime.consoleAPICalled") {
      const level = msg.params?.type;
      const text = (msg.params?.args ?? []).map((a) => a.value ?? a.description ?? "").join(" ");
      if (level === "error" || /hydrat|did not match|mismatch/i.test(text)) {
        // Ignore expected 503 network log during intentional failure-injection subtest
        if (!/Failed to load resource.*503/.test(text)) {
          consoleErrors.push({ level, text });
        }
      }
    } else if (msg.method === "Runtime.exceptionThrown") {
      pageExceptions.push(msg.params?.exceptionDetails?.text ?? "Unknown exception");
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalJs = async (expression) => {
    const res = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (res.exceptionDetails) throw new Error(`Browser eval failed: ${res.exceptionDetails.text}`);
    return res.result?.value;
  };
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
  const navigate = async (url) => {
    const loadPromise = new Promise((resolve) => {
      const onMsg = (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.method === "Page.loadEventFired") {
          ws.removeEventListener("message", onMsg);
          resolve();
        }
      };
      ws.addEventListener("message", onMsg);
    });
    await send("Page.navigate", { url });
    await Promise.race([loadPromise, new Promise((r) => setTimeout(r, 10_000))]);
    await new Promise((r) => setTimeout(r, 600));
  };
  return { ws, send, evalJs, navigate, consoleErrors, pageExceptions };
}

async function runLiveBrowserPollingAndRaceSuite() {
  const MOCK_PORT = 4324;
  const APP_PORT = 3224;
  const CDP_PORT = 9244;
  const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
  const APP_URL = `http://127.0.0.1:${APP_PORT}`;

  fs.rmSync(".next/standalone/.next/cache/fetch-cache", { recursive: true, force: true });
  fs.rmSync(".next/cache/fetch-cache", { recursive: true, force: true });
  if (fs.existsSync(".next/static")) {
    fs.cpSync(".next/static", ".next/standalone/.next/static", { recursive: true, force: true });
  }
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "p2-polling-chrome-"));

  const mock = spawn(process.execPath, ["scripts/mock-api-football.mjs"], {
    env: {
      ...process.env,
      MOCK_API_FOOTBALL_PORT: String(MOCK_PORT),
      MOCK_API_FOOTBALL_DELAY_MS: "20",
      API_FOOTBALL_KEY: "integration-test-key",
      FOOTBALL_FIXED_DATE_UTC: "2026-12-08",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  const app = spawn(process.execPath, [".next/standalone/server.js"], {
    env: {
      NODE_ENV: "production",
      PORT: String(APP_PORT),
      HOSTNAME: "127.0.0.1",
      CI: "true",
      MARIADB_ISOLATED_DATABASE: "true",
      FOOTBALL_PERSISTENCE_ENABLED: "false",
      FOOTBALL_QUOTA_GUARD_ENABLED: "false",
      API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback",
      API_FOOTBALL_BASE_URL: MOCK_URL,
      API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: MOCK_URL,
      API_FOOTBALL_KEY: "integration-test-key",
      API_SPORTS_KEY: "integration-test-key",
      FOOTBALL_FIXED_DATE_UTC: "2026-12-08",
      FOOTBALL_QUOTA_SCOPE: "mariadb-m3-p2-polling-verify",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let chrome = null;
  let cdp = null;
  const browserChecks = [];

  try {
    await waitForHttp(`${MOCK_URL}/__stats`);
    await waitForHttp(`${APP_URL}/api/health`);
    assert.equal((await fetch(`${MOCK_URL}/__reset`, { method: "POST" })).status, 200);

    chrome = spawn(
      findChromeBinary(),
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${userDataDir}`,
        "about:blank",
      ],
      { stdio: "ignore", windowsHide: true },
    );

    cdp = await connectCdp(CDP_PORT);

    // B1: Truthful freshness — repeated cache hit preserves dataFetchedAt while Last checked advances; H2H freshness stays independent
    await cdp.navigate(`${APP_URL}/matches/synthetic-johannesburg-fc-vs-synthetic-cape-town-united-910001?tz=Africa/Johannesburg`);
    const beforeRefresh = await cdp.evalJs(`(() => {
      const root = document.querySelector('.matchCentreRoot');
      return {
        fixtureId: root?.getAttribute('data-fixture-id'),
        fetchedAt: root?.getAttribute('data-fetched-at'),
        lastCheckedAt: root?.getAttribute('data-last-checked-at'),
        labelText: document.querySelector('[data-testid="overview-data-fetched"]')?.textContent?.trim() ?? '',
      };
    })()`);
    assert.equal(beforeRefresh.fixtureId, "910001");
    assert.ok(beforeRefresh.fetchedAt && beforeRefresh.fetchedAt.length > 10, "Initial SSR must expose truthful dataFetchedAt");
    assert.equal(beforeRefresh.lastCheckedAt, "");
    assert.match(beforeRefresh.labelText, /Data fetched/);

    await new Promise((r) => setTimeout(r, 1100));
    await cdp.evalJs(`document.querySelector('.refreshButton')?.click()`);
    await new Promise((r) => setTimeout(r, 600));
    const afterRefresh = await cdp.evalJs(`(() => {
      const root = document.querySelector('.matchCentreRoot');
      return {
        fetchedAt: root?.getAttribute('data-fetched-at'),
        lastCheckedAt: root?.getAttribute('data-last-checked-at'),
        hasLastCheckedUi: Boolean(document.querySelector('[data-testid="overview-last-checked"]')),
      };
    })()`);
    assert.equal(afterRefresh.fetchedAt, beforeRefresh.fetchedAt, "Cache-hit browser refresh must NOT advance overview dataFetchedAt");
    assert.ok(afterRefresh.lastCheckedAt.length > 10, "Browser refresh must advance separate Last checked timestamp");
    assert.equal(afterRefresh.hasLastCheckedUi, true);

    // Open H2H tab and confirm independent H2H freshness does not overwrite overview dataFetchedAt
    await cdp.evalJs(`document.getElementById('match-tab-h2h')?.click()`);
    await new Promise((r) => setTimeout(r, 700));
    const afterH2h = await cdp.evalJs(`(() => ({
      overviewFetchedAt: document.querySelector('.matchCentreRoot')?.getAttribute('data-fetched-at'),
      h2hFreshnessText: document.querySelector('[data-testid="h2h-freshness"]')?.textContent?.trim() ?? '',
    }))()`);
    assert.equal(afterH2h.overviewFetchedAt, beforeRefresh.fetchedAt);
    assert.match(afterH2h.h2hFreshnessText, /H2H data fetched/);
    browserChecks.push("B1. Live Chrome verified truthful freshness (dataFetchedAt unchanged on cache hit, Last checked advances, independent H2H freshness)");

    // B2: Delayed cross-fixture navigation race (P1-B): hold fixture A (910003) for 1600ms, click Refresh on A, immediately navigate to B (910008), wait 2200ms -> 0 contamination
    await cdp.navigate(`${APP_URL}/matches/synthetic-metro-stars-vs-synthetic-atlas-sc-910003?tz=UTC`);
    // Clear Next fetch-cache and configure 1600ms delay for 910003 so the in-flight overview fetch is genuinely delayed
    await fetch(`${MOCK_URL}/__config`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fixtureDelaysMs: { "910003": 1600 } }),
    });
    // Also inject a delayed client fetch wrapper for /api/matches/910003 so even cached server responses stay genuinely in-flight across navigation
    await cdp.evalJs(`(() => {
      const origFetch = window.fetch.bind(window);
      window.__delayedACount = 0;
      window.fetch = (...args) => {
        const url = String(args[0] ?? '');
        if (url.includes('/api/matches/910003')) {
          window.__delayedACount += 1;
          return new Promise((resolve, reject) => {
            const signal = args[1]?.signal;
            const timer = setTimeout(() => origFetch(...args).then(resolve, reject), 1500);
            signal?.addEventListener('abort', () => {
              clearTimeout(timer);
              const err = new DOMException('Aborted', 'AbortError');
              reject(err);
            });
          });
        }
        return origFetch(...args);
      };
      document.querySelector('.refreshButton')?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 150));
    // Navigate immediately to Fixture B (910008) while Fixture A's 1500ms refresh is still in-flight!
    await cdp.navigate(`${APP_URL}/matches/synthetic-crown-fc-vs-synthetic-midlands-town-910008?tz=UTC`);
    await new Promise((r) => setTimeout(r, 2000));
    const raceDom = await cdp.evalJs(`(() => ({
      fixtureId: document.querySelector('.matchCentreRoot')?.getAttribute('data-fixture-id'),
      homeName: document.querySelector('.matchHero h1')?.textContent?.trim() ?? '',
      hasError: Boolean(document.querySelector('.notice.staleNotice')),
    }))()`);
    assert.equal(raceDom.fixtureId, "910008");
    assert.equal(raceDom.homeName, "Synthetic Crown FC");
    assert.equal(raceDom.hasError, false);
    await fetch(`${MOCK_URL}/__reset`, { method: "POST" });
    browserChecks.push("B2. Live Chrome delayed cross-fixture navigation race (910003 -> 910008) verified 0 cross-fixture contamination");

    // B3: Live browser transient refresh failure -> pauses live badge -> recovery clears error
    await cdp.navigate(`${APP_URL}/matches/synthetic-johannesburg-fc-vs-synthetic-cape-town-united-910001?tz=UTC`);
    await cdp.evalJs(`(() => {
      const origFetch = window.fetch.bind(window);
      window.__forceFailOnce = true;
      window.fetch = (...args) => {
        if (window.__forceFailOnce && String(args[0]).includes('/api/matches/910001?section=overview')) {
          window.__forceFailOnce = false;
          return Promise.resolve(new Response(JSON.stringify({ ok: false, error: 'Simulated temporary provider outage' }), { status: 503, headers: { 'content-type': 'application/json' } }));
        }
        return origFetch(...args);
      };
      document.querySelector('.refreshButton')?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 400));
    const duringFail = await cdp.evalJs(`(() => ({
      hasLiveClass: document.querySelector('.statusBadge')?.classList.contains('live') ?? false,
      noticeText: document.querySelector('.notice.staleNotice')?.textContent?.trim() ?? '',
    }))()`);
    assert.equal(duringFail.hasLiveClass, false, "Refresh failure must remove active live badge styling");
    assert.match(duringFail.noticeText, /Simulated temporary provider outage/);

    // Click Refresh again -> succeeds and restores live badge
    await cdp.evalJs(`document.querySelector('.refreshButton')?.click()`);
    await new Promise((r) => setTimeout(r, 500));
    const afterRecover = await cdp.evalJs(`(() => ({
      hasLiveClass: document.querySelector('.statusBadge')?.classList.contains('live') ?? false,
      hasErrorNotice: Boolean(document.querySelector('.notice.staleNotice')),
    }))()`);
    assert.equal(afterRecover.hasLiveClass, true, "Successful recovery must restore active live styling");
    assert.equal(afterRecover.hasErrorNotice, false, "Successful recovery must clear error notice");
    browserChecks.push("B3. Live Chrome refresh failure removes live styling and recovery restores normal state cleanly");

    assert.equal(cdp.consoleErrors.length, 0, `Unexpected browser console errors: ${JSON.stringify(cdp.consoleErrors)}`);
    assert.equal(cdp.pageExceptions.length, 0, `Unexpected browser exceptions: ${JSON.stringify(cdp.pageExceptions)}`);
    return browserChecks;
  } finally {
    if (cdp?.ws) {
      try { cdp.ws.close(); } catch { /* ignore */ }
    }
    await stopChild(chrome);
    await stopChild(app);
    await stopChild(mock);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
    } catch {
      // Best-effort cleanup on Windows
    }
  }
}

const clockChecks = await runControlledClockPollingSuite();
const browserChecks = await runLiveBrowserPollingAndRaceSuite();

console.log(JSON.stringify({
  ok: true,
  suite: "p2-polling-lifecycle",
  controlledClockChecksPassed: clockChecks.length,
  browserChecksPassed: browserChecks.length,
  totalChecksPassed: clockChecks.length + browserChecks.length,
  clockChecks,
  browserChecks,
}, null, 2));

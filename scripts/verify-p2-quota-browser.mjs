import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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
        if (!/Failed to load resource.*(404|503)/.test(text)) {
          consoleErrors.push({ level, text });
        }
      }
    } else if (msg.method === "Runtime.exceptionThrown") {
      pageExceptions.push(
        msg.params?.exceptionDetails?.exception?.description
        ?? msg.params?.exceptionDetails?.text
        ?? "Unknown exception",
      );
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

function sumCounts(requests) {
  return Object.values(requests ?? {}).reduce((acc, n) => acc + Number(n), 0);
}

/* -------------------------------------------------------------------------- */
/* RUNTIME 1: Ordinary Quota-Enabled Navigation (10 req/min, ZERO HTTP 429)   */
/* Scenarios A, B, C, D, E, F, H, I, K                                        */
/* -------------------------------------------------------------------------- */
async function runOrdinaryNavigationLane() {
  const MOCK_PORT = 4325;
  const APP_PORT = 3225;
  const CDP_PORT = 9245;
  const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
  const APP_URL = `http://127.0.0.1:${APP_PORT}`;

  fs.rmSync(".next/standalone/.next/cache/fetch-cache", { recursive: true, force: true });
  fs.rmSync(".next/cache/fetch-cache", { recursive: true, force: true });
  if (fs.existsSync(".next/static")) {
    fs.cpSync(".next/static", ".next/standalone/.next/static", { recursive: true, force: true });
  }
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "p2-quota-nav-chrome-"));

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
      TZ: "UTC",
      PORT: String(APP_PORT),
      HOSTNAME: "127.0.0.1",
      CI: "true",
      MARIADB_ISOLATED_DATABASE: "true",
      FOOTBALL_PERSISTENCE_ENABLED: "false",
      FOOTBALL_QUOTA_GUARD_ENABLED: "true",
      FOOTBALL_DAILY_REQUEST_LIMIT: "100",
      FOOTBALL_QUOTA_RESERVE: "10",
      FOOTBALL_PER_MINUTE_REQUEST_LIMIT: "10",
      FOOTBALL_PER_MINUTE_RESERVE: "2",
      API_FOOTBALL_DATA_MODE: "current",
      API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback",
      API_FOOTBALL_BASE_URL: MOCK_URL,
      API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: MOCK_URL,
      API_FOOTBALL_KEY: "integration-test-key",
      API_SPORTS_KEY: "integration-test-key",
      FOOTBALL_FIXED_DATE_UTC: "2026-12-08",
      FOOTBALL_QUOTA_SCOPE: "mariadb-m3-p2-quota-browser-nav",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let chrome = null;
  let cdp = null;
  const scenarios = [];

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

    // Scenario A: Homepage -> Match Centre 910001 (known_active!) -> exact 1 fixture detail call, 0 H2H, 0 granular
    await cdp.navigate(`${APP_URL}/?date=2026-12-08&tz=UTC`);
    const statsAfterHome = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.equal(statsAfterHome["/fixtures?date=2026-12-08&timezone=UTC"], 1);
    assert.equal(statsAfterHome["/leagues?"], 1);

    await cdp.navigate(`${APP_URL}/matches/synthetic-johannesburg-fc-vs-synthetic-cape-town-united-910001?tz=UTC`);
    const statsAfterMatchA = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.equal(statsAfterMatchA["/fixtures?id=910001"], 1);
    assert.equal(statsAfterMatchA["/fixtures/headtohead?h2h=9201-9202&last=10"], undefined);
    assert.equal(statsAfterMatchA["/fixtures/events?fixture=910001"], undefined);
    assert.equal(statsAfterMatchA["/fixtures/statistics?fixture=910001"], undefined);
    assert.equal(statsAfterMatchA["/fixtures/lineups?fixture=910001"], undefined);
    assert.equal(statsAfterMatchA["/fixtures/players?fixture=910001"], undefined);
    scenarios.push("Scenario A: Homepage -> Match 910001 (known_active) issued exact 1 /fixtures?id=910001 call, 0 H2H, 0 granular");

    // Scenario B: Switch through Summary, Statistics, Lineups, Player Stats tabs -> ZERO extra upstream calls
    for (const tabId of ["match-tab-statistics", "match-tab-lineups", "match-tab-players", "match-tab-summary"]) {
      await cdp.evalJs(`document.getElementById('${tabId}')?.click()`);
      await new Promise((r) => setTimeout(r, 180));
    }
    const statsAfterTabsB = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.deepEqual(statsAfterTabsB, statsAfterMatchA, "Switching bundled tabs must add 0 upstream calls");
    scenarios.push("Scenario B: Switching Summary/Statistics/Lineups/Players on 910001 issued 0 extra upstream calls");

    // Scenario C: Open H2H tab -> exact 1 H2H call; toggle away & back -> 0 extra calls
    await cdp.evalJs(`document.getElementById('match-tab-h2h')?.click()`);
    await new Promise((r) => setTimeout(r, 700));
    const statsAfterH2hC1 = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.equal(statsAfterH2hC1["/fixtures/headtohead?h2h=9201-9202&last=10"], 1);
    await cdp.evalJs(`document.getElementById('match-tab-summary')?.click()`);
    await new Promise((r) => setTimeout(r, 150));
    await cdp.evalJs(`document.getElementById('match-tab-h2h')?.click()`);
    await new Promise((r) => setTimeout(r, 300));
    const statsAfterH2hC2 = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.deepEqual(statsAfterH2hC2, statsAfterH2hC1, "Re-opening H2H tab must not re-fetch upstream");
    scenarios.push("Scenario C: Lazy H2H tab issued exact 1 upstream call; revisiting H2H issued 0 extra calls");

    // Scenario D: Minimal-coverage match 910018 -> 0 granular sub-endpoint calls across all non-H2H tabs
    await cdp.navigate(`${APP_URL}/matches/synthetic-auckland-harbour-vs-synthetic-wellington-winds-910018?tz=UTC`);
    for (const tabId of ["match-tab-statistics", "match-tab-lineups", "match-tab-players", "match-tab-summary"]) {
      await cdp.evalJs(`document.getElementById('${tabId}')?.click()`);
      await new Promise((r) => setTimeout(r, 180));
    }
    const statsAfterMinD = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.equal(statsAfterMinD["/fixtures?id=910018"], 1);
    assert.equal(statsAfterMinD["/fixtures/events?fixture=910018"], undefined);
    assert.equal(statsAfterMinD["/fixtures/statistics?fixture=910018"], undefined);
    assert.equal(statsAfterMinD["/fixtures/lineups?fixture=910018"], undefined);
    assert.equal(statsAfterMinD["/fixtures/players?fixture=910018"], undefined);
    scenarios.push("Scenario D: Minimal-coverage match 910018 issued 0 granular endpoint calls across all tabs");

    // Scenario E: Valid empty bundled events array on 910002 (HT) -> 0 /fixtures/events calls
    await cdp.navigate(`${APP_URL}/matches/synthetic-durban-rovers-vs-synthetic-pretoria-athletic-910002?tz=UTC`);
    const statsAfterEmptyE = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.equal(statsAfterEmptyE["/fixtures?id=910002"], 1);
    assert.equal(statsAfterEmptyE["/fixtures/events?fixture=910002"], undefined);
    scenarios.push("Scenario E: Valid empty bundled events on 910002 issued 0 /fixtures/events calls");

    // Scenario F: Genuinely absent statistics on 919004 (FULL_COVERAGE) -> 0 on initial summary, exact 1 on clicking Statistics tab!
    await cdp.navigate(`${APP_URL}/matches/synthetic-missing-stats-fc-vs-synthetic-fallback-united-919004?tz=UTC`);
    const statsBeforeStatsTabF = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.equal(statsBeforeStatsTabF["/fixtures?id=919004"], 1, `Expected /fixtures?id=919004 === 1; observed requests=${JSON.stringify(statsBeforeStatsTabF)}`);
    assert.equal(statsBeforeStatsTabF["/fixtures/statistics?fixture=919004"], undefined, "Absent statistics must not fetch until Statistics tab opened");
    await cdp.evalJs(`document.getElementById('match-tab-statistics')?.click()`);
    await new Promise((r) => setTimeout(r, 700));
    const statsAfterStatsTabF = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.equal(statsAfterStatsTabF["/fixtures/statistics?fixture=919004"], 1, "Opening Statistics tab on absent bundled field triggers exact 1 granular fetch");
    const statsRenderedF = await cdp.evalJs(`document.querySelectorAll('#match-panel-statistics .statCompareRow').length`);
    assert.ok(statsRenderedF >= 10, `Expected granular statistics rows rendered; got ${statsRenderedF}`);
    scenarios.push("Scenario F: Absent bundled statistics on 919004 fetched on-demand ONCE when Statistics tab opened");

    // Scenario H: Invalid inputs -> HTTP 400 with ZERO upstream calls
    const beforeInvalidH = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    for (const bad of ["/api/matches/0", "/api/matches/910001?section=bogus", "/api/matches/910001?section=h2h&bad=1"]) {
      assert.equal((await fetch(`${APP_URL}${bad}`)).status, 400);
    }
    assert.deepEqual((await (await fetch(`${MOCK_URL}/__stats`)).json()).requests, beforeInvalidH);
    scenarios.push("Scenario H: Invalid match API inputs returned HTTP 400 with 0 upstream calls");

    // Scenario I1: At 8/10 minute calls (only 2-call essential minute reserve left), unknown ID 999888 is rejected (503 quota_unavailable) with 0 reserve consumed!
    const beforeReserveCheck = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.equal(sumCounts(beforeReserveCheck), 8, "Scenarios A-F should consume exactly 8 upstream calls");
    const blockedAtMinuteReserve = await fetch(`${APP_URL}/api/matches/999888`);
    assert.equal(blockedAtMinuteReserve.status, 503, "Unknown ID must be blocked when only per-minute essential reserve remains");
    assert.equal((await blockedAtMinuteReserve.json()).code, "quota_unavailable");
    assert.deepEqual((await (await fetch(`${MOCK_URL}/__stats`)).json()).requests, beforeReserveCheck, "Per-minute reserve must not be consumed by unknown ID");
    scenarios.push("Scenario I (per-minute reserve): At 8/10 calls, unknown ID 999888 rejected (503 quota_unavailable, 0 minute reserve consumed)");

    // Scenario K: Total upstream dispatches stayed within 10 req/min normal ceiling with ZERO HTTP 429 and ZERO console errors
    const totalDispatches = sumCounts(beforeReserveCheck);
    assert.equal(totalDispatches, 8);
    assert.equal(cdp.consoleErrors.length, 0, `Console errors: ${JSON.stringify(cdp.consoleErrors)}`);
    assert.equal(cdp.pageExceptions.length, 0, `Page exceptions: ${JSON.stringify(cdp.pageExceptions)}`);
    scenarios.push(`Scenario K: Entire quota-enabled normal journey completed in ${totalDispatches} upstream calls (<= 10/min ceiling, 0 HTTP 429, 0 console/hydration errors)`);

    return { scenarios, upstreamRequests: beforeReserveCheck, totalDispatches };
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
      // Best-effort cleanup
    }
  }
}

/* -------------------------------------------------------------------------- */
/* RUNTIME 2: Deliberate Exhaustion & Essential Reserve Protection            */
/* Scenarios G, J, L                                                          */
/* -------------------------------------------------------------------------- */
async function runQuotaExhaustionReserveLane() {
  const MOCK_PORT = 4326;
  const APP_PORT = 3226;
  const CDP_PORT = 9246;
  const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
  const APP_URL = `http://127.0.0.1:${APP_PORT}`;

  fs.rmSync(".next/standalone/.next/cache/fetch-cache", { recursive: true, force: true });
  fs.rmSync(".next/cache/fetch-cache", { recursive: true, force: true });
  if (fs.existsSync(".next/static")) {
    fs.cpSync(".next/static", ".next/standalone/.next/static", { recursive: true, force: true });
  }
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "p2-quota-reserve-chrome-"));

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

  // Deliberately tight quota: dailyLimit=10, reserve=6 (non-essential ceiling=4), minuteLimit=10, minuteReserve=6
  const app = spawn(process.execPath, [".next/standalone/server.js"], {
    env: {
      NODE_ENV: "production",
      TZ: "UTC",
      PORT: String(APP_PORT),
      HOSTNAME: "127.0.0.1",
      CI: "true",
      MARIADB_ISOLATED_DATABASE: "true",
      FOOTBALL_PERSISTENCE_ENABLED: "false",
      FOOTBALL_QUOTA_GUARD_ENABLED: "true",
      FOOTBALL_DAILY_REQUEST_LIMIT: "10",
      FOOTBALL_QUOTA_RESERVE: "6",
      FOOTBALL_PER_MINUTE_REQUEST_LIMIT: "10",
      FOOTBALL_PER_MINUTE_RESERVE: "6",
      FOOTBALL_UNKNOWN_DISCOVERY_PER_MINUTE: "5",
      API_FOOTBALL_DATA_MODE: "current",
      API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback",
      API_FOOTBALL_BASE_URL: MOCK_URL,
      API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: MOCK_URL,
      API_FOOTBALL_KEY: "integration-test-key",
      API_SPORTS_KEY: "integration-test-key",
      FOOTBALL_FIXED_DATE_UTC: "2026-12-08",
      FOOTBALL_QUOTA_SCOPE: "mariadb-m3-p2-quota-reserve",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let chrome = null;
  let cdp = null;
  const scenarios = [];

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

    // 0. Configure loopback mock for P2.3.3 reserve-boundary incomplete-kickoff cases:
    //    - 910014: trusted TBD with missing kickoff (date: null)
    //    - 910015: trusted NS with date-only kickoff ("2026-12-08")
    //    - 910019: trusted NS with timezone-less kickoff ("2026-12-08T14:00:00")
    assert.equal(
      (await fetch(`${MOCK_URL}/__config`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fixtureStatusOverrides: {
            "910015": { short: "NS", long: "Not Started" },
            "910019": { short: "NS", long: "Not Started" },
          },
          fixtureDateOverrides: {
            "910014": null,
            "910015": "2026-12-08",
            "910019": "2026-12-08T14:00:00",
          },
        }),
      })).status,
      200,
    );

    // 1. Seed trusted server-side provenance via homepage (consumes 2 calls: /fixtures?date=2026-12-08 + /leagues?)
    // This establishes trusted provenance for 910014 (TBD, null), 910015 (NS, date-only), 910019 (NS, tz-less),
    // 910003 (2H, 14:00Z), 910012 (NS, 22:45Z), and 910002/910004/910005/910006/910013 while leaving ALL
    // individual /fixtures?id= entries cold (uncached).
    await cdp.navigate(`${APP_URL}/?date=2026-12-08&tz=UTC`);
    // 2. Consume remaining 2 non-essential slots (2 -> 4, hitting the non-essential ceiling 10 - 6 = 4)
    // Also prove bounded negative cache: repeated lookup of nonexistent 88888001 costs 0 extra upstream calls!
    assert.equal((await fetch(`${APP_URL}/api/matches/88888001`)).status, 404);
    assert.equal((await fetch(`${APP_URL}/api/matches/88888001`)).status, 404);
    const afterNegCheck = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.equal(afterNegCheck["/fixtures?id=88888001"], 1, "Bounded negative cache must absorb repeat 404 lookup with 0 extra upstream calls");
    scenarios.push("Scenario I (negative cache): Repeated nonexistent ID 88888001 returned 404 twice with exact 1 upstream call");
    assert.equal((await fetch(`${APP_URL}/api/matches/88888002`)).status, 404);

    // P2.3.3 Reserve-boundary regressions: trusted incomplete-kickoff fixtures (cold, NOT cached) MUST be rejected at reserve!
    const statsBeforeIncompleteKickoffs = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    const incompleteKickoffCases = [
      { id: 910014, label: "A. Trusted TBD fixture with missing kickoff (null)" },
      { id: 910015, label: "B. Trusted NS fixture with date-only kickoff (2026-12-08)" },
      { id: 910019, label: "C. Trusted NS fixture with timezone-less kickoff (2026-12-08T14:00:00)" },
    ];
    const incompleteKickoffEvidence = [];
    for (const testCase of incompleteKickoffCases) {
      const res = await fetch(`${APP_URL}/api/matches/${testCase.id}?section=overview`);
      assert.equal(res.status, 503, `${testCase.label} must be rejected with HTTP 503 at reserve`);
      const json = await res.json();
      assert.equal(json.code, "quota_unavailable", `${testCase.label} must report quota_unavailable`);
      const statsNow = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
      assert.deepEqual(
        statsNow,
        statsBeforeIncompleteKickoffs,
        `${testCase.label} rejection must trigger 0 additional upstream dispatches and consume 0 essential reserve`,
      );
      assert.equal(statsNow[`/fixtures?id=${testCase.id}`], undefined);
      incompleteKickoffEvidence.push({
        case: testCase.label,
        fixtureId: testCase.id,
        httpStatus: res.status,
        code: json.code,
      });
    }
    const statsAfterIncompleteKickoffs = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    scenarios.push("Scenario P2.3.3 (incomplete kickoffs at reserve): Missing (910014), date-only (910015), and timezone-less (910019) all rejected with 503 quota_unavailable, 0 upstream dispatches, 0 reserve consumed");

    // Scenario G: Arbitrary unknown fixture IDs MUST also be blocked (503 quota_unavailable) and add ZERO upstream calls!
    for (const arbitraryId of [88888003, 88888004, 88888005, 88888006]) {
      const res = await fetch(`${APP_URL}/api/matches/${arbitraryId}`);
      assert.equal(res.status, 503, `Arbitrary unknown ID ${arbitraryId} must be rejected at reserve`);
      const json = await res.json();
      assert.equal(json.code, "quota_unavailable");
    }
    const statsAfterArbitrary = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.deepEqual(statsAfterArbitrary, statsBeforeIncompleteKickoffs, "Arbitrary unknown IDs must consume 0 essential reserve");
    scenarios.push("Scenario G: Arbitrary unknown fixture IDs (88888003..88888006) blocked at reserve (503 quota_unavailable, 0 reserve consumed)");

    // Scenario J: Valid active fixture 910003 (2H, 14:00Z) and valid imminent fixture 910012 (NS, 22:45Z) SUCCEED cold via essential reserve while non-essential H2H is BLOCKED!
    const liveOverview = await fetch(`${APP_URL}/api/matches/910003?section=overview`);
    assert.equal(liveOverview.status, 200, "Server-verified valid active fixture 910003 must succeed cold via essential reserve");
    const imminentOverview = await fetch(`${APP_URL}/api/matches/910012?section=overview`);
    assert.equal(imminentOverview.status, 200, "Server-verified valid imminent NS fixture 910012 must succeed cold via essential reserve");
    const liveH2h = await fetch(`${APP_URL}/api/matches/910003?section=h2h`);
    assert.equal(liveH2h.status, 503, "Non-essential H2H must be blocked to protect essential reserve");
    assert.equal((await liveH2h.json()).code, "quota_unavailable");
    const statsAfterReserveUse = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.equal(statsAfterReserveUse["/fixtures?id=910003"], 1);
    assert.equal(statsAfterReserveUse["/fixtures?id=910012"], 1);
    assert.equal(statsAfterReserveUse["/fixtures/headtohead?h2h=9205-9206&last=10"], undefined);
    scenarios.push("Scenario J: Valid active 910003 & imminent NS 910012 allowed cold via essential reserve (200) while non-essential H2H blocked (503 quota_unavailable)");

    // Scenario L: Browser renders 910003 cleanly and degrades gracefully with Retry UI when H2H hits quota reserve
    await cdp.navigate(`${APP_URL}/matches/synthetic-metro-stars-vs-synthetic-atlas-sc-910003?tz=UTC`);
    await cdp.evalJs(`document.getElementById('match-tab-h2h')?.click()`);
    await new Promise((r) => setTimeout(r, 600));
    const degradedH2h = await cdp.evalJs(`(() => ({
      alertText: document.querySelector('#match-panel-h2h .matchCentreStateBox.error')?.textContent?.trim() ?? '',
      hasRetryBtn: Boolean(document.querySelector('#match-panel-h2h button')),
      homeScore: document.querySelector('.heroScore strong')?.textContent?.trim() ?? '',
    }))()`);
    assert.match(degradedH2h.alertText, /quota resets|temporarily unavailable/i);
    assert.equal(degradedH2h.hasRetryBtn, true);
    assert.equal(degradedH2h.homeScore, "2");
    assert.equal(cdp.consoleErrors.length, 0, `Console errors: ${JSON.stringify(cdp.consoleErrors)}`);
    assert.equal(cdp.pageExceptions.length, 0, `Page exceptions: ${JSON.stringify(cdp.pageExceptions)}`);
    scenarios.push("Scenario L: Live Chrome renders match 910003 cleanly and degrades gracefully on H2H quota exhaustion with Retry UI and 0 hydration/console errors");

    // Hard-limit preservation: consume remaining 4 essential reserve slots (6 -> 10/10), then verify 11th request is rejected
    for (const activeId of [910002, 910004, 910005, 910006]) {
      const r = await fetch(`${APP_URL}/api/matches/${activeId}?section=overview`);
      assert.equal(r.status, 200, `Valid active fixture ${activeId} should consume remaining essential reserve`);
    }
    const statsAtHardLimit = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.equal(sumCounts(statsAtHardLimit), 10, "Exact 10/10 hard quota ceiling reached");
    const overHardLimit = await fetch(`${APP_URL}/api/matches/910013?section=overview`);
    assert.equal(overHardLimit.status, 503, "Hard limit (10/10) must reject even valid imminent essential fixture 910013");
    assert.equal((await overHardLimit.json()).code, "quota_unavailable");
    const statsAfterHardLimit = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.deepEqual(statsAfterHardLimit, statsAtHardLimit, "Hard-limit rejection must issue 0 upstream dispatches");
    scenarios.push("Hard-limit control: At 10/10 ceiling, valid imminent essential fixture 910013 rejected (503 quota_unavailable, 0 extra dispatches)");

    return {
      scenarios,
      incompleteKickoffReserveEvidence: {
        cases: incompleteKickoffEvidence,
        providerCountersBefore: statsBeforeIncompleteKickoffs,
        providerCountersAfter: statsAfterIncompleteKickoffs,
      },
      positiveControlEvidence: {
        activeFixtureId: 910003,
        imminentFixtureId: 910012,
        providerCountersAfterPositiveControl: statsAfterReserveUse,
      },
      upstreamRequestsFinal: statsAfterHardLimit,
    };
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
      // Best-effort cleanup
    }
  }
}

const navLane = await runOrdinaryNavigationLane();
const reserveLane = await runQuotaExhaustionReserveLane();

console.log(JSON.stringify({
  ok: true,
  suite: "p2-quota-browser",
  normalNavigation: navLane,
  reserveExhaustion: reserveLane,
}, null, 2));

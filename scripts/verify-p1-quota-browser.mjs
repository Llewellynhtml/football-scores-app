import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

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
  throw new Error("No Chrome/Chromium binary found (set CHROME_PATH if installed elsewhere)");
}

async function waitForHttp(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return res;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function connectCdp(cdpPort) {
  await waitForHttp(`http://127.0.0.1:${cdpPort}/json/version`, 15_000);
  const listRes = await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`, 15_000);
  const targets = await listRes.json();
  const pageTarget = targets.find((t) => t.type === "page") ?? targets[0];
  if (!pageTarget?.webSocketDebuggerUrl) throw new Error("No DevTools page target available");

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });

  let nextId = 0;
  const pending = new Map();
  const consoleErrors = [];
  const pageExceptions = [];
  const http429Urls = [];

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
        consoleErrors.push({ level, text });
      }
    } else if (msg.method === "Runtime.exceptionThrown") {
      pageExceptions.push(msg.params?.exceptionDetails?.text ?? "Unknown exception");
    } else if (msg.method === "Network.responseReceived") {
      if (msg.params?.response?.status === 429) {
        http429Urls.push(msg.params.response.url);
      }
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

  const navigate = async (url) => {
    const loaded = new Promise((resolve) => {
      const handler = (event) => {
        const msg = JSON.parse(String(event.data));
        if (msg.method === "Page.loadEventFired") {
          ws.removeEventListener("message", handler);
          resolve();
        }
      };
      ws.addEventListener("message", handler);
    });
    await send("Page.navigate", { url });
    await loaded;
    await new Promise((r) => setTimeout(r, 350));
  };

  const setViewport = async (width, height, mobile = false) => {
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: mobile ? 2 : 1,
      mobile,
    });
    await new Promise((r) => setTimeout(r, 150));
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });

  return { ws, send, evalJs, navigate, setViewport, consoleErrors, pageExceptions, http429Urls };
}

function sumProviderDispatches(statsJson) {
  return Object.values(statsJson.requests ?? {}).reduce((sum, n) => sum + Number(n), 0);
}

async function fetchMockStats(mockBase) {
  const res = await fetch(`${mockBase}/__stats`, { signal: AbortSignal.timeout(5000) });
  assert.equal(res.status, 200);
  return res.json();
}

function cleanStandaloneCache(standaloneDir) {
  const fetchCacheDir = path.join(standaloneDir, ".next", "cache");
  if (fs.existsSync(fetchCacheDir)) fs.rmSync(fetchCacheDir, { recursive: true, force: true });
  const standaloneStatic = path.join(standaloneDir, ".next", "static");
  if (!fs.existsSync(standaloneStatic)) {
    fs.mkdirSync(path.join(standaloneDir, ".next"), { recursive: true });
    fs.cpSync(path.join(repoRoot, ".next", "static"), standaloneStatic, { recursive: true });
  }
}

/**
 * Scenario 1: Quota-enabled normal browser navigation & background-prefetch acceptance.
 * Runs with FOOTBALL_QUOTA_GUARD_ENABLED=true and mock limit 10 req/min.
 */
async function runQuotaEnabledBrowserScenario({ chromeBinary, standaloneDir, standaloneServer, mockBase }) {
  cleanStandaloneCache(standaloneDir);
  const resetRes = await fetch(`${mockBase}/__reset`, { method: "POST" });
  assert.equal(resetRes.status, 200);

  const baselineStats = await fetchMockStats(mockBase);
  assert.deepEqual(baselineStats.requests, {}, "Mock provider counter baseline must start empty");

  const appPort = 3220;
  const cdpPort = 9232;
  const appBase = `http://127.0.0.1:${appPort}`;
  const cronSecret = "p141-quota-browser-diagnostics";
  const tmpProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), "football-p141-quota-chrome-"));

  const appEnv = {
    PATH: process.env.PATH,
    Path: process.env.Path,
    SystemRoot: process.env.SystemRoot,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    HOSTNAME: "127.0.0.1",
    PORT: String(appPort),
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback",
    MARIADB_ISOLATED_DATABASE: "true",
    API_FOOTBALL_BASE_URL: mockBase,
    API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: mockBase,
    API_FOOTBALL_KEY: "integration-test-key",
    API_SPORTS_KEY: "integration-test-key",
    FOOTBALL_QUOTA_SCOPE: "mariadb-m3-p141-quota-browser",
    FOOTBALL_PERSISTENCE_ENABLED: "false",
    FOOTBALL_FIXED_DATE_UTC: "2026-12-08",
    FOOTBALL_QUOTA_GUARD_ENABLED: "true",
    FOOTBALL_DAILY_REQUEST_LIMIT: "100",
    FOOTBALL_QUOTA_RESERVE: "10",
    FOOTBALL_PER_MINUTE_REQUEST_LIMIT: "10",
    FOOTBALL_PER_MINUTE_RESERVE: "2",
    CRON_SECRET: cronSecret,
  };

  let appStderr = "";
  const appProc = spawn(process.execPath, [standaloneServer], {
    cwd: standaloneDir,
    env: appEnv,
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
  });
  appProc.stderr?.on("data", (chunk) => { appStderr += String(chunk); });

  let chromeProc = null;
  let cdp = null;

  try {
    await waitForHttp(`${appBase}/api/health`, 20_000);

    // Verify application diagnostics before browser navigation (0 provider calls)
    const usageBeforeRes = await fetch(`${appBase}/api/usage`, {
      headers: { authorization: `Bearer ${cronSecret}` },
    });
    assert.equal(usageBeforeRes.status, 200);
    const usageBefore = await usageBeforeRes.json();
    assert.equal(usageBefore.providerFetchInvocations, 0);

    chromeProc = spawn(
      chromeBinary,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        `--user-data-dir=${tmpProfileDir}`,
        `--remote-debugging-port=${cdpPort}`,
        "about:blank",
      ],
      { stdio: "ignore", windowsHide: true },
    );
    cdp = await connectCdp(cdpPort);

    // Step 5-6: Open homepage at 1440px and assert exact cold-load upstream endpoint counts
    await cdp.setViewport(1440, 900, false);
    await cdp.navigate(`${appBase}/?date=2026-12-08&tz=UTC`);
    const homeLoaded = await cdp.evalJs(`({
      fixtures: document.querySelectorAll('[data-fixture-id]').length,
      hasQuotaError: document.body.innerText.includes('temporarily unavailable'),
    })`);
    assert.equal(homeLoaded.fixtures, 22);
    assert.equal(homeLoaded.hasQuotaError, false);

    const statsAfterHome = await fetchMockStats(mockBase);
    const expectedColdHomeRequests = {
      "/fixtures?date=2026-12-08&timezone=UTC": 1,
      "/leagues?": 1,
    };
    assert.deepEqual(
      statsAfterHome.requests,
      expectedColdHomeRequests,
      `Homepage cold load must dispatch ONLY /fixtures and /leagues (observed ${JSON.stringify(statsAfterHome.requests)})`,
    );

    const usageAfterHome = await (await fetch(`${appBase}/api/usage`, {
      headers: { authorization: `Bearer ${cronSecret}` },
    })).json();
    assert.equal(usageAfterHome.providerMinuteLimit, 10, "App must observe mock 10 req/min provider limit");
    assert.equal(usageAfterHome.providerFetchInvocations, 2);

    // Step 7-8: Bounded idle wait (2500ms) sufficient to trigger Next.js viewport link prefetching
    await new Promise((r) => setTimeout(r, 2500));
    const statsAfterIdle = await fetchMockStats(mockBase);
    assert.deepEqual(
      statsAfterIdle.requests,
      expectedColdHomeRequests,
      `Idle window triggered unintended background prefetching: ${JSON.stringify(statsAfterIdle.requests)}`,
    );

    // Step 9-12: Resize to tablet (768px) and mobile (390px / 360px), open & close drawer, scroll through links
    await cdp.setViewport(768, 1024, true);
    await new Promise((r) => setTimeout(r, 300));
    await cdp.setViewport(390, 844, true);
    await new Promise((r) => setTimeout(r, 300));
    await cdp.setViewport(360, 800, true);
    await cdp.evalJs(`(() => {
      const d = document.querySelector('.mobileCountryDrawer');
      d?.querySelector('summary')?.click();
    })()`);
    await new Promise((r) => setTimeout(r, 500));
    await cdp.evalJs(`(() => {
      const d = document.querySelector('.mobileCountryDrawer');
      d?.querySelector('summary')?.click();
      window.scrollTo(0, document.body.scrollHeight / 2);
    })()`);
    await new Promise((r) => setTimeout(r, 500));
    await cdp.evalJs(`window.scrollTo(0, document.body.scrollHeight)`);
    await new Promise((r) => setTimeout(r, 500));
    await cdp.evalJs(`window.scrollTo(0, 0)`);
    await new Promise((r) => setTimeout(r, 500));

    const statsAfterViewportAndScroll = await fetchMockStats(mockBase);
    assert.deepEqual(
      statsAfterViewportAndScroll.requests,
      expectedColdHomeRequests,
      `Viewport resize, drawer toggle, or link scrolling triggered unintended prefetching: ${JSON.stringify(statsAfterViewportAndScroll.requests)}`,
    );

    // Step 13-17: Intentionally select ONE match-centre link and verify exact +1 fixture dispatch only
    await cdp.setViewport(1440, 900, false);
    await cdp.evalJs(`document.querySelector('[data-fixture-id="910001"] a.matchDetailLink').click()`);
    const deadline = Date.now() + 10_000;
    let matchReady = null;
    while (Date.now() < deadline) {
      matchReady = await cdp.evalJs(`({
        pathname: location.pathname,
        titleText: document.querySelector('h1')?.textContent?.trim() ?? null,
        hasFacts: Boolean(document.querySelector('.matchFacts')),
        hasQuotaError: document.body.innerText.includes('could not be loaded right now'),
      })`);
      if (matchReady.pathname.endsWith("-910001") && matchReady.hasFacts) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(matchReady?.hasFacts, true, "Selected match detail page must render match facts");
    assert.equal(matchReady?.titleText, "Synthetic Johannesburg FC");
    assert.equal(matchReady?.hasQuotaError, false);

    // Idle settle on match detail page to confirm zero background prefetches to /teams/* or /leagues/*
    await new Promise((r) => setTimeout(r, 1500));
    const statsAfterMatchClick = await fetchMockStats(mockBase);
    const expectedAfterMatchClick = {
      "/fixtures?date=2026-12-08&timezone=UTC": 1,
      "/leagues?": 1,
      "/fixtures?id=910001": 1,
    };
    assert.deepEqual(
      statsAfterMatchClick.requests,
      expectedAfterMatchClick,
      `Match click must add ONLY /fixtures?id=910001 with zero background /teams or /leagues prefetches (observed ${JSON.stringify(statsAfterMatchClick.requests)})`,
    );

    assert.equal(cdp.http429Urls.length, 0, `Unexpected HTTP 429 responses: ${JSON.stringify(cdp.http429Urls)}`);
    assert.equal(cdp.consoleErrors.length, 0, `Console/hydration errors: ${JSON.stringify(cdp.consoleErrors)}`);
    assert.equal(cdp.pageExceptions.length, 0, `Page exceptions: ${JSON.stringify(cdp.pageExceptions)}`);

    return {
      ok: true,
      quotaGuardEnabled: true,
      persistenceEnabled: false,
      mockProviderMinuteLimit: 10,
      baselineRequests: baselineStats.requests,
      afterColdHomeLoad: statsAfterHome.requests,
      after2500msIdle: statsAfterIdle.requests,
      afterViewportDrawerScroll: statsAfterViewportAndScroll.requests,
      afterIntentionalMatchClick: statsAfterMatchClick.requests,
      totalFootballDataDispatches: sumProviderDispatches(statsAfterMatchClick),
      http429Count: cdp.http429Urls.length,
      consoleErrors: cdp.consoleErrors,
      pageExceptions: cdp.pageExceptions,
    };
  } catch (error) {
    if (appStderr.trim()) {
      console.error("--- QUOTA BROWSER APP STDERR ---\n" + appStderr.slice(-2000));
    }
    throw error;
  } finally {
    try { cdp?.ws?.close(); } catch {}
    if (chromeProc && !chromeProc.killed) chromeProc.kill();
    if (!appProc.killed) appProc.kill();
    await new Promise((r) => setTimeout(r, 300));
    try { fs.rmSync(tmpProfileDir, { recursive: true, force: true }); } catch {}
  }
}

/**
 * Scenario 2: Positive Quota Control.
 * Separate clean instance with FOOTBALL_QUOTA_GUARD_ENABLED=true and tight per-minute limit (4, reserve 1).
 * Proves that non-essential requests are blocked at the reserve boundary (3/4), essential slot #4 succeeds,
 * and over-limit request #5 is rejected WITHOUT dispatching an upstream provider call.
 */
async function runPositiveQuotaControlScenario({ standaloneDir, standaloneServer, mockBase }) {
  cleanStandaloneCache(standaloneDir);
  const resetRes = await fetch(`${mockBase}/__reset`, { method: "POST" });
  assert.equal(resetRes.status, 200);

  const appPort = 3221;
  const appBase = `http://127.0.0.1:${appPort}`;
  const appEnv = {
    PATH: process.env.PATH,
    Path: process.env.Path,
    SystemRoot: process.env.SystemRoot,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    HOSTNAME: "127.0.0.1",
    PORT: String(appPort),
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback",
    MARIADB_ISOLATED_DATABASE: "true",
    API_FOOTBALL_BASE_URL: mockBase,
    API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: mockBase,
    API_FOOTBALL_KEY: "integration-test-key",
    API_SPORTS_KEY: "integration-test-key",
    FOOTBALL_QUOTA_SCOPE: "mariadb-m3-p141-positive-quota",
    FOOTBALL_PERSISTENCE_ENABLED: "false",
    FOOTBALL_FIXED_DATE_UTC: "2026-12-08",
    FOOTBALL_QUOTA_GUARD_ENABLED: "true",
    FOOTBALL_DAILY_REQUEST_LIMIT: "10",
    FOOTBALL_QUOTA_RESERVE: "2",
    FOOTBALL_PER_MINUTE_REQUEST_LIMIT: "4",
    FOOTBALL_PER_MINUTE_RESERVE: "1",
  };

  const appProc = spawn(process.execPath, [standaloneServer], {
    cwd: standaloneDir,
    env: appEnv,
    stdio: "ignore",
    windowsHide: true,
  });

  try {
    await waitForHttp(`${appBase}/api/health`, 20_000);

    // 1-3: Consume 3 essential slots (reaches non-essential reserve threshold: 4 - 1 = 3)
    const r1 = await fetch(`${appBase}/api/fixtures?date=2026-12-06`);
    const r2 = await fetch(`${appBase}/api/fixtures?date=2026-12-07`);
    const r3 = await fetch(`${appBase}/api/fixtures?date=2026-12-08`);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 200);
    const statsAt3 = await fetchMockStats(mockBase);
    assert.equal(sumProviderDispatches(statsAt3), 3);

    // 4: Non-essential /api/catalogue MUST be rejected by per-minute reserve with 0 upstream dispatches
    const rNonEssential = await fetch(`${appBase}/api/catalogue`);
    assert.equal(rNonEssential.status, 503, "Non-essential catalogue must be rejected at reserve boundary (3/4)");
    const statsAfterReserveReject = await fetchMockStats(mockBase);
    assert.equal(
      sumProviderDispatches(statsAfterReserveReject),
      3,
      "Rejected non-essential request must dispatch ZERO upstream provider calls",
    );

    // 5: Essential request #4 MUST still succeed using the reserved slot
    const r4Essential = await fetch(`${appBase}/api/fixtures?date=2026-12-09`);
    assert.equal(r4Essential.status, 200, "Essential fixture request must succeed in reserved slot 4/4");
    const statsAt4 = await fetchMockStats(mockBase);
    assert.equal(sumProviderDispatches(statsAt4), 4);

    // 6: Over-limit essential request #5 MUST be rejected with ZERO upstream dispatches
    const r5OverLimit = await fetch(`${appBase}/api/fixtures?date=2026-12-10`);
    assert.equal(r5OverLimit.status, 503, "Over-limit request #5 must be rejected by active quota guard");
    const statsAfterOverLimit = await fetchMockStats(mockBase);
    assert.equal(
      sumProviderDispatches(statsAfterOverLimit),
      4,
      "Rejected over-limit request must dispatch ZERO upstream provider calls",
    );

    return {
      ok: true,
      configuredMinuteLimit: 4,
      configuredMinuteReserve: 1,
      essentialAllowedStatuses: [r1.status, r2.status, r3.status, r4Essential.status],
      nonEssentialAtReserveStatus: rNonEssential.status,
      overLimitEssentialStatus: r5OverLimit.status,
      upstreamDispatchesCappedAt: sumProviderDispatches(statsAfterOverLimit),
      providerRequests: statsAfterOverLimit.requests,
    };
  } finally {
    if (!appProc.killed) appProc.kill();
    await new Promise((r) => setTimeout(r, 300));
  }
}

async function main() {
  const chromeBinary = findChromeBinary();
  const standaloneDir = path.join(repoRoot, ".next", "standalone");
  const standaloneServer = path.join(standaloneDir, "server.js");
  if (!fs.existsSync(standaloneServer)) {
    throw new Error("Missing .next/standalone/server.js — run standalone synthetic build before quota browser acceptance");
  }

  const mockPort = 4320;
  const mockBase = `http://127.0.0.1:${mockPort}`;
  const mockProc = spawn(process.execPath, [path.join(repoRoot, "scripts", "mock-api-football.mjs")], {
    cwd: repoRoot,
    env: {
      PATH: process.env.PATH,
      Path: process.env.Path,
      SystemRoot: process.env.SystemRoot,
      MOCK_API_FOOTBALL_HOST: "127.0.0.1",
      MOCK_API_FOOTBALL_PORT: String(mockPort),
      MOCK_API_FOOTBALL_DELAY_MS: "0",
      API_FOOTBALL_KEY: "integration-test-key",
    },
    stdio: "ignore",
    windowsHide: true,
  });

  try {
    await waitForHttp(`${mockBase}/__health`, 15_000);
    const normalNavigation = await runQuotaEnabledBrowserScenario({
      chromeBinary,
      standaloneDir,
      standaloneServer,
      mockBase,
    });
    const positiveQuotaControl = await runPositiveQuotaControlScenario({
      standaloneDir,
      standaloneServer,
      mockBase,
    });

    console.log(JSON.stringify({
      ok: true,
      lane: "quota-enabled-synthetic-browser-acceptance",
      normalNavigation,
      positiveQuotaControl,
    }, null, 2));
  } finally {
    if (!mockProc.killed) mockProc.kill();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}

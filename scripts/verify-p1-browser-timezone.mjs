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

function parseScreenshotsDir(argv = process.argv.slice(2)) {
  const flag = argv.find((arg) => arg.startsWith("--screenshots-dir="));
  return flag ? flag.slice("--screenshots-dir=".length) : null;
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
  const versionRes = await waitForHttp(`http://127.0.0.1:${cdpPort}/json/version`, 15_000);
  await versionRes.json();
  const listRes = await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`, 15_000);
  const targets = await listRes.json();
  const pageTarget = targets.find((t) => t.type === "page") ?? targets[0];
  if (!pageTarget?.webSocketDebuggerUrl) {
    throw new Error("No DevTools page target available");
  }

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
        consoleErrors.push({ level, text });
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
    if (res.exceptionDetails) {
      throw new Error(`Browser eval failed: ${res.exceptionDetails.text}`);
    }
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
    await new Promise((r) => setTimeout(r, 450));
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

  const setCookie = async (url, name, value) => {
    await send("Network.clearBrowserCookies");
    if (value !== null) {
      await send("Network.setCookie", {
        url,
        name,
        value,
        path: "/",
        sameSite: "Lax",
      });
    }
  };

  const capturePng = async (filePath) => {
    const shot = await send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(filePath, Buffer.from(shot.data, "base64"));
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  // Force browser timezone to UTC so every non-UTC preference proves genuine preference honoring
  await send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });

  return {
    ws,
    send,
    evalJs,
    navigate,
    setViewport,
    setCookie,
    capturePng,
    consoleErrors,
    pageExceptions,
  };
}

async function main() {
  const chromeBinary = findChromeBinary();
  const screenshotsDir = parseScreenshotsDir();
  if (screenshotsDir) fs.mkdirSync(screenshotsDir, { recursive: true });

  const standaloneDir = path.join(repoRoot, ".next", "standalone");
  const standaloneServer = path.join(standaloneDir, "server.js");
  if (!fs.existsSync(standaloneServer)) {
    throw new Error("Missing .next/standalone/server.js — run standalone synthetic build before browser verification");
  }

  const fetchCacheDir = path.join(standaloneDir, ".next", "cache");
  if (fs.existsSync(fetchCacheDir)) fs.rmSync(fetchCacheDir, { recursive: true, force: true });
  const standaloneStatic = path.join(standaloneDir, ".next", "static");
  if (!fs.existsSync(standaloneStatic)) {
    fs.mkdirSync(path.join(standaloneDir, ".next"), { recursive: true });
    fs.cpSync(path.join(repoRoot, ".next", "static"), standaloneStatic, { recursive: true });
  }

  const mockPort = 4318;
  const appPort = 3218;
  const cdpPort = 9230;
  const mockBase = `http://127.0.0.1:${mockPort}`;
  const appBase = `http://127.0.0.1:${appPort}`;
  const midnightSlug = "synthetic-soweto-chiefs-vs-synthetic-bloemfontein-celtic-910012";
  const periodsSlug = "synthetic-metro-stars-vs-synthetic-atlas-sc-910003";
  const tmpProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), "football-p13-chrome-"));

  const mockEnv = {
    ...process.env,
    MOCK_API_FOOTBALL_HOST: "127.0.0.1",
    MOCK_API_FOOTBALL_PORT: String(mockPort),
    MOCK_API_FOOTBALL_DELAY_MS: "0",
    API_FOOTBALL_KEY: "integration-test-key",
  };
  const appEnv = {
    ...process.env,
    HOSTNAME: "127.0.0.1",
    PORT: String(appPort),
    NODE_ENV: "production",
    API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback",
    MARIADB_ISOLATED_DATABASE: "true",
    API_FOOTBALL_BASE_URL: mockBase,
    API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: mockBase,
    API_FOOTBALL_KEY: "integration-test-key",
    API_SPORTS_KEY: "integration-test-key",
    FOOTBALL_QUOTA_SCOPE: "mariadb-m3-p13-browser",
    FOOTBALL_PERSISTENCE_ENABLED: "false",
    FOOTBALL_FIXED_DATE_UTC: "2026-12-08",
    FOOTBALL_QUOTA_GUARD_ENABLED: "false",
  };

  const mockProc = spawn(process.execPath, [path.join(repoRoot, "scripts", "mock-api-football.mjs")], {
    cwd: repoRoot,
    env: mockEnv,
    stdio: "ignore",
    windowsHide: true,
  });
  let appProc = null;
  let appStderr = "";
  let chromeProc = null;
  let cdp = null;

  const waitForCondition = async (expr, timeoutMs = 8000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await cdp.evalJs(expr)) return;
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`Timed out waiting for browser condition: ${expr}`);
  };

  const waitForMatchNavigationReady = async ({
    expectedPathname,
    expectedActiveTz,
    expectedCanonical,
    expectedRobotsPattern = /noindex/i,
    expectedDate,
    expectedKickoff,
    timeoutMs = 10_000,
  }) => {
    const deadline = Date.now() + timeoutMs;
    let lastObserved = null;
    while (Date.now() < deadline) {
      const state = await readMatchFacts();
      lastObserved = state;
      const pathnameOk = state.url.split("?")[0] === expectedPathname;
      const tzOk = state.activeTz === expectedActiveTz;
      const canonicalOk = state.canonical === expectedCanonical;
      const robotsOk = Boolean(state.robots && expectedRobotsPattern.test(state.robots));
      const dateOk = !expectedDate || state.facts["Date"] === expectedDate;
      const kickoffOk = !expectedKickoff || state.facts["Kick-off"] === expectedKickoff;
      if (pathnameOk && tzOk && canonicalOk && robotsOk && dateOk && kickoffOk) {
        return state;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    const diagnostics = {
      currentPathname: lastObserved?.url ?? null,
      expectedPathname,
      expectedCanonical,
      observedCanonical: lastObserved?.canonical ?? null,
      expectedRobotsPattern: String(expectedRobotsPattern),
      observedRobots: lastObserved?.robots ?? null,
      expectedActiveTz,
      observedActiveTz: lastObserved?.activeTz ?? null,
      observedDate: lastObserved?.facts?.["Date"] ?? null,
      observedKickoff: lastObserved?.facts?.["Kick-off"] ?? null,
      consoleErrors: cdp.consoleErrors,
      pageExceptions: cdp.pageExceptions,
    };
    throw new Error(
      `Timed out waiting for match navigation metadata synchronization after ${timeoutMs}ms: ${JSON.stringify(diagnostics)}`,
    );
  };

  const waitForLeagueNavigationReady = async ({
    expectedActiveTz,
    expectedCanonical,
    expectedRobotsPattern = /noindex/i,
    timeoutMs = 10_000,
  }) => {
    const deadline = Date.now() + timeoutMs;
    let lastObserved = null;
    while (Date.now() < deadline) {
      const state = await cdp.evalJs(`({
        pathname: location.pathname + location.search,
        activeTz: document.querySelector('[data-active-timezone]')?.getAttribute('data-active-timezone') ?? null,
        detailHref: document.querySelector('a.matchDetailLink')?.getAttribute('href') ?? null,
        canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null,
        robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null,
      })`);
      lastObserved = state;
      if (
        state.activeTz === expectedActiveTz
        && state.canonical === expectedCanonical
        && state.robots
        && expectedRobotsPattern.test(state.robots)
        && state.detailHref
      ) {
        return state;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(
      `Timed out waiting for league metadata synchronization after ${timeoutMs}ms: ${JSON.stringify({
        expectedActiveTz,
        expectedCanonical,
        observed: lastObserved,
        consoleErrors: cdp.consoleErrors,
        pageExceptions: cdp.pageExceptions,
      })}`,
    );
  };

  const readMatchFacts = async () => cdp.evalJs(`(() => {
    const facts = {};
    for (const row of document.querySelectorAll('.matchFacts > div')) {
      const label = row.querySelector('span')?.textContent?.trim();
      const val = row.querySelector('strong')?.textContent?.trim();
      if (label) facts[label] = val;
    }
    const section = document.querySelector('[data-active-timezone]');
    const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null;
    const robots = document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null;
    const notice = document.querySelector('.staleNotice')?.textContent?.trim() ?? null;
    const backHref = document.querySelector('.breadcrumbNav a')?.getAttribute('href') ?? null;
    return {
      url: location.pathname + location.search,
      browserTz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      activeTz: section?.getAttribute('data-active-timezone') ?? null,
      facts,
      canonical,
      robots,
      notice,
      backHref,
    };
  })()`);

  try {
    await waitForHttp(`${mockBase}/__health`, 15_000);
    appProc = spawn(process.execPath, [standaloneServer], {
      cwd: standaloneDir,
      env: appEnv,
      stdio: ["ignore", "ignore", "pipe"],
      windowsHide: true,
    });
    appProc.stderr?.on("data", (chunk) => { appStderr += String(chunk); });
    await waitForHttp(`${appBase}/api/health`, 20_000);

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
    await cdp.setViewport(1440, 900, false);

    const timezoneChecks = [];

    // 1. Browser UTC + football_tz=Africa/Johannesburg cookie -> direct match detail + single provider dispatch
    await fetch(`${mockBase}/__reset`, { method: "POST" });
    await cdp.setCookie(appBase, "football_tz", encodeURIComponent("Africa/Johannesburg"));
    await cdp.navigate(`${appBase}/matches/${midnightSlug}`);
    const cookieDirect = await readMatchFacts();
    assert.equal(cookieDirect.browserTz, "UTC", "Browser timezone override must be UTC");
    assert.equal(cookieDirect.activeTz, "Africa/Johannesburg");
    assert.equal(cookieDirect.facts["Date"], "Wed, 9 Dec 2026");
    assert.equal(cookieDirect.facts["Kick-off"], "00:45");
    assert.equal(cookieDirect.facts["Your timezone"], "Africa/Johannesburg");
    const statsAfterCookieDirect = await (await fetch(`${mockBase}/__stats`)).json();
    const initialFixtureDispatches = statsAfterCookieDirect.requests["/fixtures?id=910012"] ?? 0;
    assert.equal(
      initialFixtureDispatches,
      1,
      `Direct match detail with saved cookie must trigger exactly 1 provider dispatch (no refresh loop); observed ${initialFixtureDispatches}`,
    );
    timezoneChecks.push(`UTC browser + football_tz=Africa/Johannesburg cookie -> direct match detail shows Wed, 9 Dec 2026 00:45 (${initialFixtureDispatches} upstream dispatch)`);

    // 2. Browser UTC + explicit ?tz=Africa/Johannesburg (no cookie): homepage -> match detail -> back navigation
    await cdp.setCookie(appBase, "football_tz", null);
    await cdp.navigate(`${appBase}/?date=2026-12-09&tz=Africa/Johannesburg`);
    const homeRow = await cdp.evalJs(`(() => {
      const row = document.querySelector('[data-fixture-id="910012"]');
      const kickoff = row?.querySelector('.matchStatusPrimary')?.textContent?.trim() ?? null;
      const link = row?.querySelector('a.matchDetailLink')?.getAttribute('href') ?? null;
      const activeTz = document.querySelector('.scoreboardShell')?.getAttribute('data-active-timezone') ?? null;
      return { found: Boolean(row), kickoff, link, activeTz };
    })()`);
    assert.equal(homeRow.found, true, "Fixture 910012 (22:45 UTC on 8 Dec) must appear on 2026-12-09 in Africa/Johannesburg");
    assert.equal(homeRow.kickoff, "00:45");
    assert.equal(homeRow.activeTz, "Africa/Johannesburg");
    assert.equal(homeRow.link, `/matches/${midnightSlug}?tz=Africa%2FJohannesburg`);

    // Click homepage match-detail link and wait deterministically for pathname, facts, timezone, canonical, and robots metadata
    await cdp.evalJs(`document.querySelector('[data-fixture-id="910012"] a.matchDetailLink').click()`);
    const navigatedMatch = await waitForMatchNavigationReady({
      expectedPathname: `/matches/${midnightSlug}`,
      expectedActiveTz: "Africa/Johannesburg",
      expectedCanonical: `http://localhost:3000/matches/${midnightSlug}`,
      expectedRobotsPattern: /noindex/i,
      expectedDate: "Wed, 9 Dec 2026",
      expectedKickoff: "00:45",
    });
    assert.equal(navigatedMatch.url, `/matches/${midnightSlug}?tz=Africa%2FJohannesburg`);
    assert.equal(navigatedMatch.activeTz, "Africa/Johannesburg");
    assert.equal(navigatedMatch.facts["Date"], "Wed, 9 Dec 2026");
    assert.equal(navigatedMatch.facts["Kick-off"], "00:45");
    assert.equal(navigatedMatch.facts["Your timezone"], "Africa/Johannesburg");
    assert.equal(navigatedMatch.canonical, `http://localhost:3000/matches/${midnightSlug}`);
    assert.match(navigatedMatch.robots ?? "", /noindex/i);
    assert.equal(navigatedMatch.backHref, "/?tz=Africa%2FJohannesburg");
    if (screenshotsDir) await cdp.capturePng(path.join(screenshotsDir, "match-detail-za-1440.png"));

    // Navigate back via breadcrumb Scores link and confirm timezone preservation
    await cdp.evalJs(`document.querySelector('.breadcrumbNav a').click()`);
    await waitForCondition(`location.pathname === '/' && Boolean(document.querySelector('.scoreboardShell[data-active-timezone]'))`);
    const afterBack = await cdp.evalJs(`({
      url: location.pathname + location.search,
      activeTz: document.querySelector('.scoreboardShell')?.getAttribute('data-active-timezone') ?? null,
    })`);
    assert.equal(afterBack.activeTz, "Africa/Johannesburg");
    assert.equal(afterBack.url, "/?tz=Africa%2FJohannesburg");
    timezoneChecks.push("UTC browser + ?tz=Africa/Johannesburg -> homepage (00:45 on 9 Dec) -> match detail (00:45 on 9 Dec, clean canonical, noindex) -> back nav preserved");

    // 3. Explicit valid query overriding a different valid cookie
    await cdp.setCookie(appBase, "football_tz", encodeURIComponent("Europe/London"));
    await cdp.navigate(`${appBase}/matches/${midnightSlug}?tz=Asia/Tokyo`);
    const queryOverridesCookie = await readMatchFacts();
    assert.equal(queryOverridesCookie.activeTz, "Asia/Tokyo");
    assert.equal(queryOverridesCookie.facts["Date"], "Wed, 9 Dec 2026");
    assert.equal(queryOverridesCookie.facts["Kick-off"], "07:45");
    assert.equal(queryOverridesCookie.facts["Your timezone"], "Asia/Tokyo");
    timezoneChecks.push("Valid ?tz=Asia/Tokyo overrides valid football_tz=Europe/London cookie -> Wed, 9 Dec 2026 07:45");

    // 4. Invalid query with valid saved cookie -> preserves saved cookie (never falls back to UTC!)
    await cdp.setCookie(appBase, "football_tz", encodeURIComponent("Africa/Johannesburg"));
    await cdp.navigate(`${appBase}/matches/${midnightSlug}?tz=Mars/Olympus`);
    const invalidQueryValidCookie = await readMatchFacts();
    assert.equal(invalidQueryValidCookie.activeTz, "Africa/Johannesburg");
    assert.equal(invalidQueryValidCookie.facts["Date"], "Wed, 9 Dec 2026");
    assert.equal(invalidQueryValidCookie.facts["Kick-off"], "00:45");
    assert.match(invalidQueryValidCookie.notice ?? "", /Unrecognized timezone/);
    timezoneChecks.push("Invalid ?tz=Mars/Olympus + valid football_tz=Africa/Johannesburg -> preserves Africa/Johannesburg (00:45)");

    // 5. Invalid cookie with no valid query -> deterministic UTC fallback
    await cdp.setCookie(appBase, "football_tz", encodeURIComponent("Invalid/Zone"));
    await cdp.navigate(`${appBase}/matches/${midnightSlug}`);
    const invalidCookieFallback = await readMatchFacts();
    assert.equal(invalidCookieFallback.activeTz, "UTC");
    assert.equal(invalidCookieFallback.facts["Date"], "Tue, 8 Dec 2026");
    assert.equal(invalidCookieFallback.facts["Kick-off"], "22:45");
    assert.equal(invalidCookieFallback.facts["Your timezone"], "UTC");
    timezoneChecks.push("Invalid cookie + no valid query -> deterministic UTC fallback (Tue, 8 Dec 2026 22:45)");

    // 6. Additional representative international timezones (America/New_York & Pacific/Auckland)
    await cdp.setCookie(appBase, "football_tz", null);
    await cdp.navigate(`${appBase}/matches/${midnightSlug}?tz=America/New_York`);
    const nyFacts = await readMatchFacts();
    assert.equal(nyFacts.activeTz, "America/New_York");
    assert.equal(nyFacts.facts["Date"], "Tue, 8 Dec 2026");
    assert.equal(nyFacts.facts["Kick-off"], "17:45");

    await cdp.navigate(`${appBase}/matches/${midnightSlug}?tz=Pacific/Auckland`);
    const nzFacts = await readMatchFacts();
    assert.equal(nzFacts.activeTz, "Pacific/Auckland");
    assert.equal(nzFacts.facts["Date"], "Wed, 9 Dec 2026");
    assert.equal(nzFacts.facts["Kick-off"], "11:45");
    const statsAfterMultiTz = await (await fetch(`${mockBase}/__stats`)).json();
    const multiTzDispatches = statsAfterMultiTz.requests["/fixtures?id=910012"] ?? 0;
    assert.equal(
      multiTzDispatches,
      initialFixtureDispatches,
      `Viewing fixture 910012 across 6 timezone scenarios must trigger 0 extra upstream dispatches (before=${initialFixtureDispatches}, after=${multiTzDispatches})`,
    );
    timezoneChecks.push("International timezones verified: America/New_York (Tue, 8 Dec 2026 17:45) & Pacific/Auckland (Wed, 9 Dec 2026 11:45) with 0 extra provider dispatches");

    // 7. Period timestamps & timezone label on live fixture 910003 (14:00Z / 15:00Z -> 16:00 / 17:00 SAST)
    await cdp.navigate(`${appBase}/matches/${periodsSlug}?tz=Africa/Johannesburg`);
    const periodFacts = await readMatchFacts();
    assert.equal(periodFacts.activeTz, "Africa/Johannesburg");
    assert.equal(periodFacts.facts["Kick-off"], "16:00");
    assert.equal(periodFacts.facts["First period"], "16:00");
    assert.equal(periodFacts.facts["Second period"], "17:00");
    assert.equal(periodFacts.facts["Your timezone"], "Africa/Johannesburg");
    timezoneChecks.push("Period timestamps verified on 910003 in Africa/Johannesburg: Kick-off 16:00, First period 16:00, Second period 17:00");

    // 8. Competition detail /leagues/[league] respects timezone & propagates ?tz= to match detail links
    await cdp.navigate(`${appBase}/leagues/synthetic-continental-champions-cup-9001?tz=Africa/Johannesburg`);
    const leagueCheck = await waitForLeagueNavigationReady({
      expectedActiveTz: "Africa/Johannesburg",
      expectedCanonical: "http://localhost:3000/leagues/synthetic-continental-champions-cup-9001",
      expectedRobotsPattern: /noindex/i,
    });
    assert.equal(leagueCheck.activeTz, "Africa/Johannesburg");
    assert.match(leagueCheck.detailHref ?? "", /\?tz=Africa%2FJohannesburg$/);
    assert.equal(leagueCheck.canonical, "http://localhost:3000/leagues/synthetic-continental-champions-cup-9001");
    assert.match(leagueCheck.robots ?? "", /noindex/i);
    timezoneChecks.push("Competition detail /leagues/9001 respects ?tz=Africa/Johannesburg & propagates ?tz= to match-centre links");

    // 9. Multi-viewport responsive, mobile drawer, and keyboard traversal checks
    const viewports = [
      { name: "desktop-1440", width: 1440, height: 900, mobile: false },
      { name: "laptop-1280", width: 1280, height: 800, mobile: false },
      { name: "tablet-768", width: 768, height: 1024, mobile: true },
      { name: "mobile-390", width: 390, height: 844, mobile: true },
      { name: "small-mobile-360", width: 360, height: 800, mobile: true },
    ];
    const viewportResults = [];
    for (const vp of viewports) {
      await cdp.setViewport(vp.width, vp.height, vp.mobile);
      await cdp.navigate(`${appBase}/?date=2026-12-08&tz=Africa/Johannesburg`);
      const metrics = await cdp.evalJs(`(() => {
        const overflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
        const sidebar = document.querySelector('.scoreSidebar');
        const drawer = document.querySelector('.mobileCountryDrawer');
        return {
          innerWidth: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          overflowPx,
          sidebarVisible: Boolean(sidebar && getComputedStyle(sidebar).display !== 'none'),
          drawerVisible: Boolean(drawer && getComputedStyle(drawer).display !== 'none'),
          fixtureCount: document.querySelectorAll('[data-fixture-id]').length,
        };
      })()`);
      assert.equal(metrics.overflowPx, 0, `Horizontal overflow on ${vp.name}: ${metrics.overflowPx}px`);
      assert.equal(metrics.fixtureCount, 22);
      if (screenshotsDir) await cdp.capturePng(path.join(screenshotsDir, `p13-home-${vp.name}.png`));
      viewportResults.push({ viewport: vp.name, ...metrics });
    }

    // Mobile drawer open + link navigation check at 360px
    await cdp.setViewport(360, 800, true);
    await cdp.navigate(`${appBase}/?date=2026-12-08&tz=Africa/Johannesburg`);
    const drawerResult = await cdp.evalJs(`(() => {
      const drawer = document.querySelector('.mobileCountryDrawer');
      drawer.querySelector('summary').click();
      return {
        openAfterClick: drawer.open,
        overflowPx: Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
        quickLinkCount: drawer.querySelectorAll('.mobileQuickLinks a').length,
      };
    })()`);
    assert.equal(drawerResult.openAfterClick, true);
    assert.equal(drawerResult.overflowPx, 0);
    assert.ok(drawerResult.quickLinkCount >= 3);

    // Match detail at 360px small mobile -> 0 overflow
    await cdp.navigate(`${appBase}/matches/${midnightSlug}?tz=Africa/Johannesburg`);
    const matchMobileOverflow = await cdp.evalJs(`Math.max(0, document.documentElement.scrollWidth - window.innerWidth)`);
    assert.equal(matchMobileOverflow, 0, `Match detail overflow on 360px: ${matchMobileOverflow}px`);
    if (screenshotsDir) await cdp.capturePng(path.join(screenshotsDir, "match-detail-za-360.png"));

    // Keyboard traversal (Tab key) on 1280px laptop homepage
    await cdp.setViewport(1280, 800, false);
    await cdp.navigate(`${appBase}/?date=2026-12-08&tz=Africa/Johannesburg`);
    const focusedTags = [];
    for (let i = 0; i < 12; i += 1) {
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      const active = await cdp.evalJs(`document.activeElement ? document.activeElement.tagName + ':' + (document.activeElement.getAttribute('aria-label') || document.activeElement.textContent?.trim().slice(0, 24) || '') : null`);
      if (active) focusedTags.push(active);
    }
    assert.ok(focusedTags.length >= 8, "Keyboard Tab traversal must reach interactive header, navigation, and control elements");
    assert.ok(focusedTags.some((item) => item.startsWith("A:") || item.startsWith("SELECT:") || item.startsWith("BUTTON:")));

    assert.equal(cdp.consoleErrors.length, 0, `Console/hydration errors detected: ${JSON.stringify(cdp.consoleErrors)}`);
    assert.equal(cdp.pageExceptions.length, 0, `Uncaught page exceptions detected: ${JSON.stringify(cdp.pageExceptions)}`);

    console.log(JSON.stringify({
      ok: true,
      lane: "rendering-and-timezone-navigation",
      persistenceEnabled: false,
      quotaGuardEnabled: false,
      browserTimezoneOverride: "UTC",
      timezoneChecksCount: timezoneChecks.length,
      timezoneChecks,
      viewportResults,
      mobileDrawer: drawerResult,
      matchDetailMobile360OverflowPx: matchMobileOverflow,
      keyboardTraversalSamples: focusedTags.slice(0, 8),
      consoleErrors: cdp.consoleErrors,
      pageExceptions: cdp.pageExceptions,
    }, null, 2));
  } catch (error) {
    if (appStderr.trim()) {
      console.error("--- STANDALONE SERVER STDERR ---\n" + appStderr.slice(-3000));
    }
    throw error;
  } finally {
    try { cdp?.ws?.close(); } catch {}
    if (chromeProc && !chromeProc.killed) chromeProc.kill();
    if (appProc && !appProc.killed) appProc.kill();
    if (!mockProc.killed) mockProc.kill();
    await new Promise((r) => setTimeout(r, 300));
    try { fs.rmSync(tmpProfileDir, { recursive: true, force: true }); } catch {}
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}

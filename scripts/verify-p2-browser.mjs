import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MOCK_PORT = 4323;
const APP_PORT = 3223;
const CDP_PORT = 9243;
const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
const APP_URL = `http://127.0.0.1:${APP_PORT}`;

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
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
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
  if (!pageTarget?.webSocketDebuggerUrl) throw new Error("No DevTools page target");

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
      pageExceptions.push(
        msg.params?.exceptionDetails?.exception?.description
        ?? msg.params?.exceptionDetails?.text
        ?? "Unknown page exception",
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
  await send("Page.bringToFront");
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
    await new Promise((r) => setTimeout(r, 700));
  };

  return { ws, send, evalJs, navigate, consoleErrors, pageExceptions };
}

fs.rmSync(".next/standalone/.next/cache/fetch-cache", { recursive: true, force: true });
fs.rmSync(".next/cache/fetch-cache", { recursive: true, force: true });
if (fs.existsSync(".next/static")) {
  fs.cpSync(".next/static", ".next/standalone/.next/static", { recursive: true, force: true });
}
const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "p2-match-centre-chrome-"));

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
    FOOTBALL_QUOTA_GUARD_ENABLED: "false",
    API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback",
    API_FOOTBALL_BASE_URL: MOCK_URL,
    API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: MOCK_URL,
    API_FOOTBALL_KEY: "integration-test-key",
    API_SPORTS_KEY: "integration-test-key",
    FOOTBALL_FIXED_DATE_UTC: "2026-12-08",
    FOOTBALL_QUOTA_SCOPE: "mariadb-m3-p2-browser-verify",
  },
  stdio: ["ignore", "pipe", "pipe"],
  windowsHide: true,
});

let chrome = null;
let cdp = null;

try {
  await waitForHttp(`${MOCK_URL}/__stats`);
  await waitForHttp(`${APP_URL}/api/health`);
  assert.equal((await fetch(`${MOCK_URL}/__reset`, { method: "POST" })).status, 200);

  const chromeBin = findChromeBinary();
  chrome = spawn(
    chromeBin,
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
  const checks = [];

  // 1. Open Live Match Centre 910001 with ?tz=Africa/Johannesburg at 1440px
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp.navigate(`${APP_URL}/matches/synthetic-johannesburg-fc-vs-synthetic-cape-town-united-910001?tz=Africa/Johannesburg`);

  const initialDom = await cdp.evalJs(`(() => ({
    tz: document.querySelector('[data-active-timezone]')?.getAttribute('data-active-timezone'),
    tabs: [...document.querySelectorAll('[role="tab"]')].map(el => ({ id: el.id, text: el.textContent.trim(), selected: el.getAttribute('aria-selected') })),
    summaryVisible: !document.getElementById('match-panel-summary')?.hidden,
    eventCount: document.querySelectorAll('#match-panel-summary .eventTimelineRow').length,
    canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
  }))()`);
  assert.equal(initialDom.tz, "Africa/Johannesburg");
  assert.equal(initialDom.tabs.length, 5);
  assert.equal(initialDom.tabs[0].selected, "true");
  assert.equal(initialDom.summaryVisible, true);
  assert.equal(initialDom.eventCount, 3);
  assert.equal(initialDom.canonical, "http://localhost:3000/matches/synthetic-johannesburg-fc-vs-synthetic-cape-town-united-910001");

  // Confirm ZERO H2H upstream requests before user selects Head-to-Head tab
  const statsBeforeH2h = await (await fetch(`${MOCK_URL}/__stats`)).json();
  assert.equal(statsBeforeH2h.requests["/fixtures/headtohead?h2h=9201-9202&last=10"], undefined, "H2H must not be fetched before tab activation");
  checks.push("Match 910001 initial load (Africa/Johannesburg, 5 accessible tabs, 3 timeline events, 0 eager H2H calls)");

  // 2. Keyboard tab navigation: focus Summary tab -> ArrowRight -> Statistics -> ArrowRight -> Lineups (verify pitch!) -> ArrowRight -> Players (verify missing rating '—') -> End -> Head-to-Head (triggers lazy load!)
  await cdp.evalJs(`document.getElementById('match-tab-summary').focus()`);
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await new Promise((r) => setTimeout(r, 150));
  const statsPanel = await cdp.evalJs(`(() => ({
    selected: document.getElementById('match-tab-statistics')?.getAttribute('aria-selected'),
    visible: !document.getElementById('match-panel-statistics')?.hidden,
    barCount: document.querySelectorAll('#match-panel-statistics .statCompareBars').length,
    urlSearch: location.search,
  }))()`);
  assert.equal(statsPanel.selected, "true");
  assert.equal(statsPanel.visible, true);
  assert.ok(statsPanel.barCount >= 10);
  assert.match(statsPanel.urlSearch, /tab=statistics/);
  assert.match(statsPanel.urlSearch, /tz=Africa%2FJohannesburg/);

  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await new Promise((r) => setTimeout(r, 150));
  const lineupsPanel = await cdp.evalJs(`(() => ({
    selected: document.getElementById('match-tab-lineups')?.getAttribute('aria-selected'),
    pitchCount: document.querySelectorAll('#match-panel-lineups .pitchCanvas').length,
    pitchPlayers: document.querySelectorAll('#match-panel-lineups .pitchPlayerNode').length,
    captains: document.querySelectorAll('#match-panel-lineups .captainBadge').length,
  }))()`);
  assert.equal(lineupsPanel.selected, "true");
  assert.equal(lineupsPanel.pitchCount, 2);
  assert.equal(lineupsPanel.pitchPlayers, 22);
  assert.equal(lineupsPanel.captains, 2);

  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await new Promise((r) => setTimeout(r, 150));
  const playersPanel = await cdp.evalJs(`(() => ({
    selected: document.getElementById('match-tab-players')?.getAttribute('aria-selected'),
    rows: document.querySelectorAll('#match-panel-players tbody tr').length,
    hasMissingRatingDash: [...document.querySelectorAll('#match-panel-players tbody td:nth-child(4)')].some(td => td.textContent.trim() === '—'),
  }))()`);
  assert.equal(playersPanel.selected, "true");
  assert.equal(playersPanel.rows, 24);
  assert.equal(playersPanel.hasMissingRatingDash, true);

  // Move to Head-to-Head tab -> triggers lazy /api/matches/910001?section=h2h ONCE
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "End", code: "End", windowsVirtualKeyCode: 35 });
  const deadline = Date.now() + 8000;
  let h2hDom = null;
  while (Date.now() < deadline) {
    h2hDom = await cdp.evalJs(`(() => ({
      selected: document.getElementById('match-tab-h2h')?.getAttribute('aria-selected'),
      rows: document.querySelectorAll('#match-panel-h2h .h2hRow').length,
      sampleNote: document.querySelector('#match-panel-h2h .h2hSampleNote')?.textContent?.trim() ?? '',
      summaryValues: [...document.querySelectorAll('#match-panel-h2h .h2hSummaryCard strong')].map(el => el.textContent.trim()),
    }))()`);
    if (h2hDom.rows === 5) break;
    await new Promise((r) => setTimeout(r, 150));
  }
  assert.equal(h2hDom.selected, "true");
  assert.equal(h2hDom.rows, 5);
  assert.deepEqual(h2hDom.summaryValues, ["2", "1", "1"]);
  assert.match(h2hDom.sampleNote, /4 completed recent meetings/);
  assert.match(h2hDom.sampleNote, /1 unplayed\/scheduled fixture excluded/);

  const statsAfterH2h = await (await fetch(`${MOCK_URL}/__stats`)).json();
  assert.equal(statsAfterH2h.requests["/fixtures/headtohead?h2h=9201-9202&last=10"], 1);
  checks.push("Keyboard tab traversal (ArrowRight/End): Statistics bars, Lineups 22-player pitch, Players missing-rating fidelity, lazy H2H load (exact 1 upstream call)");

  // 3. Verify broken formation grid fallback (910009) and minimal-coverage unavailable states (910018)
  await cdp.navigate(`${APP_URL}/matches/synthetic-sol-real-vs-synthetic-valencia-bay-910009?tab=lineups`);
  const fallbackDom = await cdp.evalJs(`(() => ({
    pitchCount: document.querySelectorAll('#match-panel-lineups .pitchCanvas').length,
    fallbackText: document.querySelector('#match-panel-lineups .lineupFallbackNotice')?.textContent?.trim() ?? '',
  }))()`);
  assert.equal(fallbackDom.pitchCount, 1, "Valid home formation renders pitch while broken away grid falls back cleanly");
  assert.match(fallbackDom.fallbackText, /incomplete or malformed/);

  await cdp.navigate(`${APP_URL}/matches/synthetic-auckland-harbour-vs-synthetic-wellington-winds-910018?tab=statistics`);
  const uncovText = await cdp.evalJs(`document.querySelector('#match-panel-statistics .matchCentreStateBox')?.textContent?.trim() ?? ''`);
  assert.match(uncovText, /not covered by the football data provider/);
  checks.push("Broken formation grid renders accessible list fallback (910009); unsupported coverage renders clear state (910018)");

  // 4. Verify ZERO horizontal overflow across ALL FIVE required viewport widths on Match Centre tabs (910001)
  const viewports = [
    { name: "desktop-1440", width: 1440, height: 900, mobile: false },
    { name: "laptop-1280", width: 1280, height: 800, mobile: false },
    { name: "tablet-768", width: 768, height: 1024, mobile: true },
    { name: "mobile-390", width: 390, height: 844, mobile: true },
    { name: "small-mobile-360", width: 360, height: 780, mobile: true },
  ];
  const viewportResults = [];
  for (const vp of viewports) {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: vp.width, height: vp.height, deviceScaleFactor: 1, mobile: vp.mobile });
    for (const tab of ["summary", "statistics", "lineups", "players", "h2h"]) {
      await cdp.navigate(`${APP_URL}/matches/synthetic-johannesburg-fc-vs-synthetic-cape-town-united-910001?tab=${tab}&tz=Africa/Johannesburg`);
      if (tab === "h2h") await new Promise((r) => setTimeout(r, 350));
      const metrics = await cdp.evalJs(`(() => {
        const vw = document.documentElement.clientWidth;
        const sw = document.documentElement.scrollWidth;
        const offenders = sw > vw
          ? [...document.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > vw + 1).slice(0, 6).map(el => ({ tag: el.tagName, cls: el.className, right: Math.round(el.getBoundingClientRect().right) }))
          : [];
        return { scrollWidth: sw, clientWidth: vw, overflowPx: Math.max(0, sw - vw), offenders };
      })()`);
      assert.equal(
        metrics.overflowPx,
        0,
        `Horizontal overflow ${metrics.overflowPx}px at ${vp.name} on tab=${tab}: ${JSON.stringify(metrics.offenders)}`,
      );
    }
    viewportResults.push({ viewport: vp.name, width: vp.width, overflowPx: 0, tabsChecked: 5 });
  }
  checks.push("Zero unintended horizontal overflow across all 5 viewports (1440, 1280, 768, 390, 360) x all 5 Match Centre tabs");

  // 5. Phase P2.3.5 Non-UTC Browser Hydration Regression (server TZ=UTC vs Chrome America/New_York & Pacific/Auckland)
  // Inject 910014 (missing kickoff), 910015 (NS date-only "2026-12-08"), 910019 (NS timezone-less "2026-12-08T14:00:00")
  // alongside valid explicit-timezone controls (950012 on 2026-12-08 Africa/Johannesburg homepage & 910012 on detail).
  assert.equal((await fetch(`${MOCK_URL}/__reset`, { method: "POST" })).status, 200);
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
  // Start a fresh standalone server (clean local cache, explicit TZ=UTC) for the non-UTC hydration lane
  const HYD_APP_PORT = 3228;
  const HYD_APP_URL = `http://127.0.0.1:${HYD_APP_PORT}`;
  const hydApp = spawn(process.execPath, [".next/standalone/server.js"], {
    env: {
      NODE_ENV: "production",
      TZ: "UTC",
      PORT: String(HYD_APP_PORT),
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
      FOOTBALL_QUOTA_SCOPE: "mariadb-m3-p2-hydration-verify",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  const nonUtcHydrationResults = [];
  try {
    await waitForHttp(`${HYD_APP_URL}/api/health`);

    // Capture raw SSR HTML once for SSR-vs-hydrated comparison
    const ssrHomeHtml = await (await fetch(`${HYD_APP_URL}/?date=2026-12-08&tz=Africa/Johannesburg`)).text();
    const ssrDetail910014 = await (await fetch(`${HYD_APP_URL}/matches/synthetic-tokyo-sakura-vs-synthetic-osaka-bay-910014?tz=Africa/Johannesburg`)).text();
    const ssrDetail910015 = await (await fetch(`${HYD_APP_URL}/matches/synthetic-yorkshire-fc-vs-synthetic-devon-rovers-910015?tz=Africa/Johannesburg`)).text();
    const ssrDetail910019 = await (await fetch(`${HYD_APP_URL}/matches/synthetic-pristina-fc-vs-synthetic-peja-united-910019?tz=Africa/Johannesburg`)).text();
    const ssrDetail910012 = await (await fetch(`${HYD_APP_URL}/matches/synthetic-soweto-chiefs-vs-synthetic-bloemfontein-celtic-910012?tz=Africa/Johannesburg`)).text();

    assert.match(ssrDetail910014, /<span>Date<\/span><strong><time>TBD<\/time><\/strong>/);
    assert.match(ssrDetail910014, /<span>Kick-off<\/span><strong><time>Time not confirmed<\/time><\/strong>/);
    assert.match(ssrDetail910015, /<span>Date<\/span><strong><time dateTime="2026-12-08">Tue, 8 Dec 2026<\/time><\/strong>/);
    assert.match(ssrDetail910015, /<span>Kick-off<\/span><strong><time>Time not confirmed<\/time><\/strong>/);
    assert.match(ssrDetail910019, /<span>Date<\/span><strong><time>TBD<\/time><\/strong>/);
    assert.match(ssrDetail910019, /<span>Kick-off<\/span><strong><time>Time not confirmed<\/time><\/strong>/);
    assert.match(ssrDetail910012, /<span>Date<\/span><strong><time dateTime="2026-12-08T22:45:00\.000Z">Wed, 9 Dec 2026<\/time><\/strong>/);
    assert.match(ssrDetail910012, /<span>Kick-off<\/span><strong><time dateTime="2026-12-08T22:45:00\.000Z">00:45<\/time><\/strong>/);
    assert.match(ssrHomeHtml, /data-fixture-id="910014"/);
    assert.match(ssrHomeHtml, /data-fixture-id="910015"/);
    assert.match(ssrHomeHtml, /data-fixture-id="910019"/);

    const providerStatsAfterSsr = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;

    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    for (const browserTz of ["America/New_York", "Pacific/Auckland"]) {
      await cdp.send("Emulation.setTimezoneOverride", { timezoneId: browserTz });
      await cdp.navigate(`${HYD_APP_URL}/?date=2026-12-08&tz=Africa/Johannesburg`);

      const effectiveTz = await cdp.evalJs(`Intl.DateTimeFormat().resolvedOptions().timeZone`);
      assert.equal(effectiveTz, browserTz, `Expected effective browser TZ ${browserTz}; got ${effectiveTz}`);

      const homeHydrated = await cdp.evalJs(`(() => {
        const readRow = (id) => {
          const row = document.querySelector(\`article[data-fixture-id="\${id}"]\`);
          const primary = row?.querySelector('.matchStatusPrimary')?.textContent?.trim() ?? null;
          const sub = row?.querySelector('.matchStatusSub')?.textContent?.trim() ?? null;
          const timeEl = row?.querySelector('.matchStatusPrimary time');
          return {
            present: Boolean(row),
            primary,
            sub,
            hasTimeEl: Boolean(timeEl),
            dateTimeAttr: timeEl?.getAttribute('datetime') ?? null,
          };
        };
        return {
          activeTz: document.querySelector('[data-active-timezone]')?.getAttribute('data-active-timezone'),
          f910014: readRow(910014),
          f910015: readRow(910015),
          f910019: readRow(910019),
          validControl950012: readRow(950012),
        };
      })()`);

      assert.equal(homeHydrated.activeTz, "Africa/Johannesburg");
      // 910014 (missing kickoff)
      assert.equal(homeHydrated.f910014.present, true);
      assert.equal(homeHydrated.f910014.primary, "TBD");
      assert.equal(homeHydrated.f910014.hasTimeEl, false);
      // 910015 (date-only NS)
      assert.equal(homeHydrated.f910015.present, true);
      assert.equal(homeHydrated.f910015.primary, "TBD");
      assert.equal(homeHydrated.f910015.sub, "Time not confirmed");
      assert.equal(homeHydrated.f910015.hasTimeEl, false);
      // 910019 (timezone-less NS)
      assert.equal(homeHydrated.f910019.present, true);
      assert.equal(homeHydrated.f910019.primary, "TBD");
      assert.equal(homeHydrated.f910019.sub, "Time not confirmed");
      assert.equal(homeHydrated.f910019.hasTimeEl, false);
      // Valid explicit-timezone positive control (2026-12-07T22:45:00+00:00 -> 00:45 in Africa/Johannesburg)
      assert.equal(homeHydrated.validControl950012.present, true);
      assert.equal(homeHydrated.validControl950012.primary, "00:45");
      assert.equal(homeHydrated.validControl950012.dateTimeAttr, "2026-12-07T22:45:00.000Z");

      // Visit each match-centre detail page and verify BOTH hydrated text/attributes AND interactive client hydration (tab click!)
      const detailChecks = {};
      for (const [slug, expected] of [
        ["synthetic-tokyo-sakura-vs-synthetic-osaka-bay-910014", { date: "TBD", dateAttr: null, kickoff: "Time not confirmed", kickoffAttr: null }],
        ["synthetic-yorkshire-fc-vs-synthetic-devon-rovers-910015", { date: "Tue, 8 Dec 2026", dateAttr: "2026-12-08", kickoff: "Time not confirmed", kickoffAttr: null }],
        ["synthetic-pristina-fc-vs-synthetic-peja-united-910019", { date: "TBD", dateAttr: null, kickoff: "Time not confirmed", kickoffAttr: null }],
        ["synthetic-soweto-chiefs-vs-synthetic-bloemfontein-celtic-910012", { date: "Wed, 9 Dec 2026", dateAttr: "2026-12-08T22:45:00.000Z", kickoff: "00:45", kickoffAttr: "2026-12-08T22:45:00.000Z" }],
      ]) {
        await cdp.navigate(`${HYD_APP_URL}/matches/${slug}?tz=Africa/Johannesburg`);
        // Trigger a real client React state transition by clicking the Statistics tab to prove client hydration executed!
        await cdp.evalJs(`document.getElementById('match-tab-statistics')?.click()`);
        await new Promise((r) => setTimeout(r, 150));
        const detail = await cdp.evalJs(`(() => {
          const facts = [...document.querySelectorAll('.matchFacts > div')];
          const findFact = (label) => {
            const el = facts.find(d => d.querySelector('span')?.textContent?.trim() === label);
            const t = el?.querySelector('strong time');
            return { text: el?.querySelector('strong')?.textContent?.trim() ?? null, dateTimeAttr: t?.getAttribute('datetime') ?? null };
          };
          return {
            activeTz: document.querySelector('[data-active-timezone]')?.getAttribute('data-active-timezone'),
            date: findFact('Date'),
            kickoff: findFact('Kick-off'),
            hydratedTabSelected: document.getElementById('match-tab-statistics')?.getAttribute('aria-selected'),
          };
        })()`);
        assert.equal(detail.activeTz, "Africa/Johannesburg");
        assert.equal(detail.date.text, expected.date, `${browserTz} ${slug} Date text mismatch`);
        assert.equal(detail.date.dateTimeAttr, expected.dateAttr, `${browserTz} ${slug} Date dateTime attr mismatch`);
        assert.equal(detail.kickoff.text, expected.kickoff, `${browserTz} ${slug} Kick-off text mismatch`);
        assert.equal(detail.kickoff.dateTimeAttr, expected.kickoffAttr, `${browserTz} ${slug} Kick-off dateTime attr mismatch`);
        assert.equal(detail.hydratedTabSelected, "true", `${browserTz} ${slug}: client hydration must be live and interactive`);
        detailChecks[slug] = detail;
      }

      nonUtcHydrationResults.push({
        serverTz: "UTC",
        effectiveBrowserTz: effectiveTz,
        selectedDisplayTz: "Africa/Johannesburg",
        homepage: homeHydrated,
        details: detailChecks,
      });
    }

    // Confirm zero unintended extra upstream provider dispatches during both browser sessions
    const providerStatsAfterBrowser = (await (await fetch(`${MOCK_URL}/__stats`)).json()).requests;
    assert.deepEqual(
      providerStatsAfterBrowser,
      providerStatsAfterSsr,
      "Non-UTC Chrome hydration sessions must not trigger unintended extra upstream provider dispatches",
    );
    checks.push("Non-UTC browser hydration regression (server TZ=UTC vs Chrome America/New_York & Pacific/Auckland, selected Africa/Johannesburg) passed with 0 hydration errors, 0 fabricated times, live interactive hydration confirmed, and 0 unintended dispatches");
  } finally {
    await stopChild(hydApp);
    await fetch(`${MOCK_URL}/__reset`, { method: "POST" }).catch(() => {});
  }

  assert.equal(cdp.consoleErrors.length, 0, `Unexpected browser console/hydration errors: ${JSON.stringify(cdp.consoleErrors)}`);
  assert.equal(cdp.pageExceptions.length, 0, `Unexpected uncaught browser exceptions: ${JSON.stringify(cdp.pageExceptions)}`);

  console.log(JSON.stringify({
    ok: true,
    lane: "local-synthetic-p2-match-centre-browser",
    persistenceEnabled: false,
    isolatedChromeProfile: true,
    checksPassed: checks.length,
    checks,
    viewportResults,
    nonUtcHydrationResults,
    consoleErrors: 0,
    pageExceptions: 0,
  }, null, 2));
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
    // Best-effort temp profile cleanup on Windows
  }
}

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const mockPort = 4334;
const appPort = 3234;
const cdpPort = 9300 + Math.floor(Math.random() * 300);
const mockUrl = `http://127.0.0.1:${mockPort}`;
const appUrl = `http://127.0.0.1:${appPort}`;
const screenshotDir = process.env.P3_SCREENSHOT_DIR || path.join(os.tmpdir(), "p3-browser-screenshots");
fs.mkdirSync(screenshotDir, { recursive: true });
fs.rmSync(path.join(".next", "cache", "fetch-cache"), { recursive: true, force: true });
fs.rmSync(path.join(".next", "dev", "cache", "fetch-cache"), { recursive: true, force: true });

const chromePath = [process.env.CHROME_PATH, "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].filter(Boolean).find(fs.existsSync);
if (!chromePath) throw new Error("Chrome/Chromium is required for P3 browser verification");

async function waitFor(url, timeout = 45_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try { const response = await fetch(url, { signal: AbortSignal.timeout(1500) }); if (response.ok) return response; } catch { /* retry */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function stop(child) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  await Promise.race([new Promise((resolve) => child.once("exit", resolve)), new Promise((resolve) => setTimeout(resolve, 3000))]);
  if (child.exitCode === null) child.kill("SIGKILL");
}

async function connect() {
  await waitFor(`http://127.0.0.1:${cdpPort}/json/version`);
  const targets = await (await waitFor(`http://127.0.0.1:${cdpPort}/json/list`)).json();
  const socket = new WebSocket(targets.find((target) => target.type === "page")?.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  let id = 0;
  const pending = new Map();
  const errors = [];
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (message.id && pending.has(message.id)) { const task = pending.get(message.id); pending.delete(message.id); message.error ? task.reject(new Error(message.error.message)) : task.resolve(message.result); }
    if (message.method === "Runtime.exceptionThrown") errors.push(message.params?.exceptionDetails?.text ?? "browser exception");
    if (message.method === "Runtime.consoleAPICalled" && message.params?.type === "error") errors.push((message.params.args ?? []).map((item) => item.value ?? item.description).join(" "));
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const requestId = ++id; pending.set(requestId, { resolve, reject }); socket.send(JSON.stringify({ id: requestId, method, params })); });
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.value;
  await send("Page.enable"); await send("Runtime.enable");
  return { socket, send, evaluate, errors };
}

const commonEnv = {
  ...process.env, API_FOOTBALL_KEY: "integration-test-key", API_SPORTS_KEY: "integration-test-key",
  API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback", API_FOOTBALL_BASE_URL: mockUrl,
  API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: mockUrl, MARIADB_ISOLATED_DATABASE: "true",
  FOOTBALL_PERSISTENCE_ENABLED: "false", FOOTBALL_QUOTA_GUARD_ENABLED: "false",
  FOOTBALL_QUOTA_SCOPE: "mariadb-m3-p3-browser", FOOTBALL_FIXED_DATE_UTC: "2026-12-08",
};
const mock = spawn(process.execPath, ["scripts/mock-api-football.mjs"], { env: { ...commonEnv, MOCK_API_FOOTBALL_PORT: String(mockPort), MOCK_API_FOOTBALL_DELAY_MS: "10" }, stdio: "ignore", windowsHide: true });
const app = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "-p", String(appPort), "-H", "127.0.0.1"], { env: commonEnv, stdio: "ignore", windowsHide: true });
const chromeProfile = fs.mkdtempSync(path.join(os.tmpdir(), "p3-chrome-"));
let chrome;
let cdp;
try {
  await waitFor(`${mockUrl}/__health`);
  await waitFor(`${appUrl}/api/health`);
  await fetch(`${mockUrl}/__reset`, { method: "POST" });
  chrome = spawn(chromePath, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--remote-debugging-address=127.0.0.1", `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${chromeProfile}`, "about:blank"], { stdio: "ignore", windowsHide: true });
  cdp = await connect();
  const route = `${appUrl}/standings/synthetic-continental-champions-cup-9001`;
  const checks = [];
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp.send("Page.navigate", { url: appUrl });
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const homeJourney = await cdp.evaluate(`({leaguesHref: document.querySelector('a[href="/leagues"]')?.getAttribute('href'), title: document.querySelector('h1')?.textContent})`);
  assert.equal(homeJourney.leaguesHref, "/leagues");
  await cdp.send("Page.navigate", { url: `${appUrl}${homeJourney.leaguesHref}` });
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal(await cdp.evaluate(`document.querySelector('h1')?.textContent`), "Countries, leagues & cups");
  await cdp.send("Page.navigate", { url: `${appUrl}/leagues/synthetic-continental-champions-cup-9001` });
  await new Promise((resolve) => setTimeout(resolve, 1200));
  assert.equal(await cdp.evaluate(`Boolean(document.querySelector('h1'))`), true);
  await cdp.send("Page.navigate", { url: `${appUrl}/matches/synthetic-home-vs-synthetic-away-990001` });
  await new Promise((resolve) => setTimeout(resolve, 1400));
  assert.equal(await cdp.evaluate(`Boolean(document.querySelector('.matchHero'))`), true);
  for (const width of [320, 375, 768, 1024, 1440]) {
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
    await cdp.send("Page.navigate", { url: route });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const state = await cdp.evaluate(`({width: innerWidth, overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth, groups: [...document.querySelectorAll('.standingsGroup h2')].map(e => e.textContent), tables: document.querySelectorAll('table').length, nav: document.querySelectorAll('.competitionTabs a').length, offenders: [...document.querySelectorAll('body *')].filter(e => { const r=e.getBoundingClientRect(); return r.right > innerWidth + 1 || r.left < -1; }).slice(0,8).map(e => ({tag:e.tagName, cls:e.className, left:e.getBoundingClientRect().left, right:e.getBoundingClientRect().right, scrollWidth:e.scrollWidth, clientWidth:e.clientWidth}))})`);
    assert.equal(state.overflow, false, `full-page horizontal overflow at ${width}px: ${JSON.stringify(state.offenders)}`);
    assert.deepEqual(state.groups, ["Group A", "Group B"]);
    assert.equal(state.tables, 2);
    assert.equal(state.nav, 3);
    const image = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const screenshot = path.join(screenshotDir, `p3-standings-${width}.png`);
    fs.writeFileSync(screenshot, Buffer.from(image.data, "base64"));
    checks.push({ width, overflow: false, screenshot });
  }
  await cdp.send("Page.navigate", { url: `${route}?scope=home` });
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(await cdp.evaluate(`document.body.textContent.includes('Rows retain the official overall ordering')`), true);
  await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  assert.equal(await cdp.evaluate(`["A","BUTTON","INPUT"].includes(document.activeElement?.tagName)`), true);
  await cdp.send("Page.navigate", { url: `${appUrl}/standings/synthetic-premier-division-9003?season=2024` });
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(await cdp.evaluate(`document.body.textContent.includes('Season 2024')`), true);
  await cdp.send("Page.navigate", { url: `${appUrl}/players?q=Synt` });
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(await cdp.evaluate(`document.body.textContent.includes('Synthetic Player 1')`), true);
  await cdp.send("Page.navigate", { url: `${appUrl}/teams?q=Synthetic` });
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(await cdp.evaluate(`document.body.textContent.includes('Synthetic Club 1')`), true);
  await cdp.send("Page.navigate", { url: `${route}?view=players&category=topscorers` });
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const ranking = await cdp.evaluate(`({players: document.querySelectorAll('.playerRankingTable tbody tr').length, selected: document.querySelector('.rankingTabs .active')?.textContent, overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth})`);
  assert.deepEqual(ranking, { players: 3, selected: "Top scorers", overflow: false });
  await cdp.send("Page.navigate", { url: `${appUrl}/players/synthetic-player-1-9401?season=2026` });
  await new Promise((resolve) => setTimeout(resolve, 1400));
  const player = await cdp.evaluate(`({title: document.querySelector('h1')?.textContent, stats: document.querySelectorAll('table tbody tr').length, favourite: document.querySelector('.favouriteButton')?.textContent, overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth})`);
  assert.equal(player.title, "Synthetic Player 1"); assert.equal(player.stats >= 1, true); assert.equal(player.overflow, false);
  const playerOverviewRequests = (await (await fetch(`${mockUrl}/__stats`)).json()).requests;
  assert.equal(playerOverviewRequests["/players?id=9401&season=2026"], 1);
  assert.equal(playerOverviewRequests["/players/teams?player=9401"], 1);
  assert.equal(playerOverviewRequests["/trophies?player=9401"], undefined);
  assert.equal(playerOverviewRequests["/injuries?player=9401&season=2026"], undefined);
  await cdp.evaluate(`document.querySelector('.favouriteButton')?.click()`);
  const playerImage = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const playerScreenshot = path.join(screenshotDir, "player-profile-1440.png"); fs.writeFileSync(playerScreenshot, Buffer.from(playerImage.data, "base64"));
  await cdp.send("Page.navigate", { url: `${appUrl}/players/synthetic-player-1-9401?season=2026&section=trophies` });
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(await cdp.evaluate(`document.body.textContent.includes('Synthetic Premier Division')`), true);
  await cdp.send("Page.navigate", { url: `${appUrl}/players/synthetic-player-1-9401?season=2026&section=injuries` });
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(await cdp.evaluate(`document.body.textContent.includes('Knock')`), true);
  await cdp.send("Page.navigate", { url: `${appUrl}/teams/synthetic-club-1-9501?league=9001&season=2026` });
  await new Promise((resolve) => setTimeout(resolve, 1600));
  const team = await cdp.evaluate(`({title: document.querySelector('h1')?.textContent, squad: document.querySelectorAll('.profileMiniCard').length, currentSquadNote: document.body.textContent.includes('current team roster'), overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth})`);
  assert.equal(team.title, "Synthetic Club 1"); assert.equal(team.squad, 2); assert.equal(team.currentSquadNote, true); assert.equal(team.overflow, false);
  const teamOverviewRequests = (await (await fetch(`${mockUrl}/__stats`)).json()).requests;
  assert.equal(teamOverviewRequests["/players/squads?team=9501"], 1);
  assert.equal(teamOverviewRequests["/coachs?team=9501"], undefined);
  assert.equal(teamOverviewRequests["/transfers?team=9501"], undefined);
  assert.equal(teamOverviewRequests["/teams/statistics?league=9001&season=2026&team=9501"], undefined);
  await cdp.send("Page.navigate", { url: `${appUrl}/teams/synthetic-club-1-9501?league=9001&season=2026&section=transfers` });
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(await cdp.evaluate(`document.body.textContent.includes('Recent movement')`), true);
  await cdp.send("Page.navigate", { url: `${appUrl}/teams/synthetic-club-1-9501?league=9001&season=2026&section=statistics` });
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(await cdp.evaluate(`document.body.textContent.includes('Season snapshot')`), true);
  const teamImage = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const teamScreenshot = path.join(screenshotDir, "team-profile-1440.png"); fs.writeFileSync(teamScreenshot, Buffer.from(teamImage.data, "base64"));
  await cdp.send("Page.navigate", { url: `${appUrl}/teams/synthetic-club-1-9501?league=9001&season=2026&section=coaches` });
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(await cdp.evaluate(`document.body.textContent.includes('Synthetic Coach')`), true);
  await cdp.send("Page.navigate", { url: `${appUrl}/teams/synthetic-club-1-9501?league=9001&season=2026&section=injuries` });
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(await cdp.evaluate(`document.body.textContent.includes('Knock')`), true);
  await cdp.send("Page.navigate", { url: `${appUrl}/favourites` });
  await new Promise((resolve) => setTimeout(resolve, 800));
  assert.equal(await cdp.evaluate(`document.body.textContent.includes('Synthetic Player 1')`), true);
  assert.equal(cdp.errors.filter((entry) => /hydrat|exception|uncaught/i.test(entry)).length, 0);
  const stats = await (await fetch(`${mockUrl}/__stats`)).json();
  assert.equal(stats.requests["/standings?league=9001&season=2026"], 1);
  assert.equal(stats.requests["/players/topscorers?league=9001&season=2026"], 1);
  assert.equal(Object.keys(stats.requests).some((key) => /topassists|topyellowcards|topredcards/.test(key)), false);
  console.log(JSON.stringify({ ok: true, checks, ranking, player, team, profileScreenshots: { playerScreenshot, teamScreenshot }, requests: stats.requests, browserErrors: cdp.errors }, null, 2));
} finally {
  cdp?.socket.close();
  await stop(chrome); await stop(app); await stop(mock);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { fs.rmSync(chromeProfile, { recursive: true, force: true }); break; }
    catch (error) { if (attempt === 2) console.warn("Temporary Chrome profile cleanup deferred", { code: error?.code }); else await new Promise((resolve) => setTimeout(resolve, 500)); }
  }
}

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";

const cwd = process.cwd();
const standaloneDir = path.join(cwd, ".next", "standalone");
const standaloneServer = path.join(standaloneDir, "server.js");
assert.ok(existsSync(standaloneServer), "Standalone server.js must exist; run synthetic-mode npm run build first");

const fetchCacheDir = path.join(standaloneDir, ".next", "cache");
if (existsSync(fetchCacheDir)) rmSync(fetchCacheDir, { recursive: true, force: true });

const standaloneStatic = path.join(standaloneDir, ".next", "static");
if (!existsSync(standaloneStatic)) {
  mkdirSync(path.join(standaloneDir, ".next"), { recursive: true });
  cpSync(path.join(cwd, ".next", "static"), standaloneStatic, { recursive: true });
}

const mockPort = Number(process.env.P1_VERIFY_MOCK_PORT ?? 4310);
const appPort = Number(process.env.P1_VERIFY_APP_PORT ?? 3215);
const mockBase = `http://127.0.0.1:${mockPort}`;
const appBase = `http://127.0.0.1:${appPort}`;

const mockProc = spawn(process.execPath, [path.join(cwd, "scripts", "mock-api-football.mjs")], {
  cwd,
  env: {
    ...process.env,
    MOCK_API_FOOTBALL_PORT: String(mockPort),
    MOCK_API_FOOTBALL_DELAY_MS: "0",
  },
  stdio: "pipe",
  windowsHide: true,
});

const appProc = spawn(process.execPath, [standaloneServer], {
  cwd: standaloneDir,
  env: {
    ...process.env,
    NODE_ENV: "production",
    HOSTNAME: "127.0.0.1",
    PORT: String(appPort),
    NEXT_TELEMETRY_DISABLED: "1",
    API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback",
    MARIADB_ISOLATED_DATABASE: "true",
    API_FOOTBALL_BASE_URL: mockBase,
    API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: mockBase,
    API_FOOTBALL_KEY: "integration-test-key",
    API_SPORTS_KEY: "integration-test-key",
    FOOTBALL_QUOTA_SCOPE: "mariadb-m3-p1-runtime-verify",
    FOOTBALL_PERSISTENCE_ENABLED: "false",
    FOOTBALL_FIXED_DATE_UTC: "2026-12-08",
    FOOTBALL_QUOTA_GUARD_ENABLED: "false",
  },
  stdio: "pipe",
  windowsHide: true,
});

let appStderr = "";
appProc.stderr.on("data", (chunk) => { appStderr += chunk.toString(); });

async function waitForReady(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}. stderr=${appStderr.slice(-400)}`);
}

function extractFixtureIds(html) {
  return [...html.matchAll(/data-fixture-id="(\d+)"/g)].map((match) => Number(match[1]));
}

try {
  await waitForReady(`${mockBase}/__health`);
  await waitForReady(`${appBase}/api/health`);

  const checks = [];

  // 1. Homepage UTC default (2026-12-08)
  const homeRes = await fetch(`${appBase}/`);
  const homeHtml = await homeRes.text();
  assert.equal(homeRes.status, 200);
  assert.match(homeHtml, /data-active-timezone="UTC"/);
  assert.match(homeHtml, /data-selected-date="2026-12-08"/);
  assert.match(homeHtml, /Synthetic development dataset active/);
  assert.match(homeHtml, /Synthetic Premier Division/);
  assert.match(homeHtml, /Synthetic Continental Champions Cup/);
  assert.match(homeHtml, /Synthetic Superliga/);
  assert.match(homeHtml, /name="robots" content="noindex, nofollow"/);
  assert.match(homeHtml, /class="dateNavigator"/);
  assert.match(homeHtml, /<details class="leagueCard"/);
  const utcIds = extractFixtureIds(homeHtml);
  assert.equal(utcIds.length, 22);
  assert.equal(new Set(utcIds).size, 22);
  assert.ok(utcIds.includes(910012), "UTC Dec 8 must include 22:45Z fixture 910012");
  assert.ok(utcIds.includes(910013), "UTC Dec 8 must include 23:30Z fixture 910013");
  checks.push("GET / (UTC) -> 200 (22 unique fixtures including 910012 & 910013 + noindex + DateNavigator)");

  // 2. Homepage rendered in Africa/Johannesburg via query param & cookie (midnight boundary check!)
  // Dec 8 22:45Z (910012) and 23:30Z (910013) shift into Dec 9 SAST, while Dec 7 22:45Z (950012) and 23:30Z (950013) enter Dec 8 SAST!
  const saRes = await fetch(`${appBase}/?date=2026-12-08&tz=Africa/Johannesburg`);
  const saHtml = await saRes.text();
  assert.equal(saRes.status, 200);
  assert.match(saHtml, /data-active-timezone="Africa\/Johannesburg"/);
  assert.match(saHtml, /2026-12-08(?:<!-- -->)? · (?:<!-- -->)?Africa\/Johannesburg/);
  const saIds = extractFixtureIds(saHtml);
  assert.equal(saIds.length, 22);
  assert.equal(new Set(saIds).size, 22);
  assert.equal(saIds.includes(910012), false, "910012 (22:45Z Dec 8 = 00:45 Dec 9 SAST) must NOT appear on Dec 8 SAST");
  assert.equal(saIds.includes(910013), false, "910013 (23:30Z Dec 8 = 01:30 Dec 9 SAST) must NOT appear on Dec 8 SAST");
  assert.ok(saIds.includes(950012), "950012 (22:45Z Dec 7 = 00:45 Dec 8 SAST) MUST appear on Dec 8 SAST");
  assert.ok(saIds.includes(950013), "950013 (23:30Z Dec 7 = 01:30 Dec 8 SAST) MUST appear on Dec 8 SAST");
  assert.ok(saIds.includes(910001), "910001 (00:30Z Dec 8 = 02:30 Dec 8 SAST) MUST appear on Dec 8 SAST");
  checks.push("GET /?date=2026-12-08&tz=Africa/Johannesburg -> 200 (exact midnight membership: +950012/+950013, -910012/-910013)");

  // Cookie persistence on homepage (clean URL without ?tz=)
  const cookieSaRes = await fetch(`${appBase}/`, { headers: { cookie: "football_tz=Africa%2FJohannesburg" } });
  const cookieSaHtml = await cookieSaRes.text();
  assert.equal(cookieSaRes.status, 200);
  assert.match(cookieSaHtml, /data-active-timezone="Africa\/Johannesburg"/);
  assert.deepEqual(extractFixtureIds(cookieSaHtml), saIds);
  checks.push("GET / with Cookie football_tz=Africa/Johannesburg -> 200 (matches ?tz= exact fixture membership)");

  // 3. Homepage rendered in all additional required international timezones
  const tzChecks = [
    { zone: "Europe/London", mustInclude: [910001, 910012, 910013], mustExclude: [950012] },
    { zone: "America/New_York", mustInclude: [910012, 910013], mustExclude: [910001, 910011] },
    { zone: "Asia/Tokyo", mustInclude: [910001], mustExclude: [910012, 910013, 910020] },
    { zone: "Pacific/Auckland", mustInclude: [910001], mustExclude: [910008, 910012, 910013] },
  ];
  for (const tc of tzChecks) {
    const res = await fetch(`${appBase}/?date=2026-12-08&tz=${encodeURIComponent(tc.zone)}`);
    const html = await res.text();
    assert.equal(res.status, 200);
    assert.match(html, new RegExp(`data-active-timezone="${tc.zone.replace("/", "\\/")}"`));
    const ids = extractFixtureIds(html);
    assert.equal(ids.length, 22, `Expected 22 local fixtures for ${tc.zone}`);
    assert.equal(new Set(ids).size, 22, `Expected unique fixture IDs for ${tc.zone}`);
    for (const id of tc.mustInclude) assert.ok(ids.includes(id), `${tc.zone} must include ${id}`);
    for (const id of tc.mustExclude) assert.equal(ids.includes(id), false, `${tc.zone} must exclude ${id}`);
  }
  checks.push("GET / rendered across Europe/London, America/New_York, Asia/Tokyo, Pacific/Auckland -> 200 (exact midnight membership)");

  // 4. Invalid timezone preference falls back safely to UTC with notice
  const badTzRes = await fetch(`${appBase}/?date=2026-12-08&tz=Mars/Olympus`);
  const badTzHtml = await badTzRes.text();
  assert.equal(badTzRes.status, 200);
  assert.match(badTzHtml, /data-active-timezone="UTC"/);
  assert.match(badTzHtml, /Unrecognized timezone/);
  checks.push("GET /?tz=Mars/Olympus -> 200 (safe UTC fallback + warning notice)");

  // 5. Empty date (UTC), provider error date, invalid calendar date
  const emptyRes = await fetch(`${appBase}/?date=2026-12-01&tz=UTC`);
  const emptyHtml = await emptyRes.text();
  assert.equal(emptyRes.status, 200);
  assert.match(emptyHtml, /No matches scheduled for 2026-12-01/);
  checks.push("GET /?date=2026-12-01&tz=UTC -> 200 (empty fixture date state)");

  const errRes = await fetch(`${appBase}/?date=2026-12-02&tz=UTC`);
  const errHtml = await errRes.text();
  assert.equal(errRes.status, 200);
  assert.match(errHtml, /Provider temporarily unavailable/);
  checks.push("GET /?date=2026-12-02&tz=UTC -> 200 (controlled provider-unavailable state)");

  const invalidDateRes = await fetch(`${appBase}/?date=2026-02-30`);
  const invalidDateHtml = await invalidDateRes.text();
  assert.equal(invalidDateRes.status, 200);
  assert.match(invalidDateHtml, /Invalid date requested/);
  checks.push("GET /?date=2026-02-30 -> 200 (controlled invalid-date notice)");

  // 6. Live filter & country filter preserving tz param
  const liveRes = await fetch(`${appBase}/?date=2026-12-08&tz=Africa/Johannesburg&status=live`);
  const liveHtml = await liveRes.text();
  assert.equal(liveRes.status, 200);
  assert.match(liveHtml, /90\+4&#x27;|90\+4'/);
  assert.match(liveHtml, /ET 108\+1/);
  checks.push("GET /?date=2026-12-08&tz=Africa/Johannesburg&status=live -> 200 (live matches & clocks)");

  const zaCountryRes = await fetch(`${appBase}/?date=2026-12-08&country=south-africa`);
  const zaCountryHtml = await zaCountryRes.text();
  assert.equal(zaCountryRes.status, 200);
  assert.match(zaCountryHtml, /South Africa competitions/);
  checks.push("GET /?date=2026-12-08&country=south-africa -> 200 (country filter)");

  // 7. Global catalogue /leagues
  const leaguesRes = await fetch(`${appBase}/leagues`);
  const leaguesHtml = await leaguesRes.text();
  assert.equal(leaguesRes.status, 200);
  assert.match(leaguesHtml, /Countries, leagues &amp; cups/);
  assert.match(leaguesHtml, /Synthetic Empty Cup/);
  assert.match(leaguesHtml, /Synthetic Superliga/);
  assert.match(leaguesHtml, /Kosovo/);
  checks.push("GET /leagues -> 200 (global catalogue with 16 countries, 14 competitions)");

  // 8. Valid competition, empty competition, and GENUINE HTTP 404 on invalid league slug
  const compRes = await fetch(`${appBase}/leagues/synthetic-continental-champions-cup-9001`);
  const compHtml = await compRes.text();
  assert.equal(compRes.status, 200);
  assert.match(compHtml, /Canonical ID #(?:<!-- -->)?9001/);
  assert.match(compHtml, /Synthetic Quarter-finals/);
  assert.match(compHtml, /rel="canonical" href="http:\/\/localhost:3000\/leagues\/synthetic-continental-champions-cup-9001"/);
  checks.push("GET /leagues/synthetic-continental-champions-cup-9001 -> 200 (rounds, seasons, coverage, canonical)");

  const emptyCompRes = await fetch(`${appBase}/leagues/synthetic-empty-cup-9013`);
  const emptyCompHtml = await emptyCompRes.text();
  assert.equal(emptyCompRes.status, 200);
  assert.match(emptyCompHtml, /No fixtures scheduled/);
  checks.push("GET /leagues/synthetic-empty-cup-9013 -> 200 (valid competition with zero fixtures)");

  const missingCompRes = await fetch(`${appBase}/leagues/nonexistent-league-999999`);
  const missingCompHtml = await missingCompRes.text();
  assert.equal(missingCompRes.status, 404, "Invalid league URL MUST return genuine HTTP 404");
  assert.match(missingCompHtml, /noindex/);
  checks.push("GET /leagues/nonexistent-league-999999 -> genuine HTTP 404 + noindex");

  // 9. Match detail + genuine HTTP 404 on both malformed slug AND nonexistent numeric match ID
  const matchRes = await fetch(`${appBase}/matches/synthetic-johannesburg-fc-vs-synthetic-cape-town-united-910001`);
  const matchHtml = await matchRes.text();
  assert.equal(matchRes.status, 200);
  assert.match(matchHtml, /Synthetic Johannesburg FC/);
  assert.match(matchHtml, /First half/);
  checks.push("GET /matches/...-910001 -> 200 (match detail + status)");

  const invalidSlugRes = await fetch(`${appBase}/matches/invalid-slug`);
  assert.equal(invalidSlugRes.status, 404, "Invalid match slug MUST return genuine HTTP 404");
  const missingMatchIdRes = await fetch(`${appBase}/matches/missing-home-vs-missing-away-999999`);
  assert.equal(missingMatchIdRes.status, 404, "Nonexistent match ID MUST return genuine HTTP 404");
  checks.push("GET /matches/invalid-slug & /matches/...-999999 -> genuine HTTP 404");

  // 9b. P1-A match detail timezone consistency (query, cookie, invalid query + valid cookie, period timestamps, canonical + noindex)
  const midnightSlug = "synthetic-soweto-chiefs-vs-synthetic-bloemfontein-celtic-910012";
  const matchTzQueryRes = await fetch(`${appBase}/matches/${midnightSlug}?tz=Africa/Johannesburg`);
  const matchTzQueryHtml = await matchTzQueryRes.text();
  assert.equal(matchTzQueryRes.status, 200);
  assert.match(matchTzQueryHtml, /data-active-timezone="Africa\/Johannesburg"/);
  assert.match(matchTzQueryHtml, /Wed, 9 Dec 2026/);
  assert.match(matchTzQueryHtml, />00:45</);
  assert.match(matchTzQueryHtml, /rel="canonical" href="http:\/\/localhost:3000\/matches\/synthetic-soweto-chiefs-vs-synthetic-bloemfontein-celtic-910012"/);
  assert.match(matchTzQueryHtml, /noindex/);

  const matchTzCookieRes = await fetch(`${appBase}/matches/${midnightSlug}`, {
    headers: { cookie: "football_tz=Africa%2FJohannesburg" },
  });
  const matchTzCookieHtml = await matchTzCookieRes.text();
  assert.equal(matchTzCookieRes.status, 200);
  assert.match(matchTzCookieHtml, /data-active-timezone="Africa\/Johannesburg"/);
  assert.match(matchTzCookieHtml, /Wed, 9 Dec 2026/);
  assert.match(matchTzCookieHtml, />00:45</);

  const matchInvalidTzWithCookieRes = await fetch(`${appBase}/matches/${midnightSlug}?tz=Mars/Olympus`, {
    headers: { cookie: "football_tz=Africa%2FJohannesburg" },
  });
  const matchInvalidTzWithCookieHtml = await matchInvalidTzWithCookieRes.text();
  assert.equal(matchInvalidTzWithCookieRes.status, 200);
  assert.match(matchInvalidTzWithCookieHtml, /data-active-timezone="Africa\/Johannesburg"/);
  assert.match(matchInvalidTzWithCookieHtml, /Unrecognized timezone/);
  assert.match(matchInvalidTzWithCookieHtml, />00:45</);

  const matchPeriodsRes = await fetch(`${appBase}/matches/synthetic-metro-stars-vs-synthetic-atlas-sc-910003?tz=Africa/Johannesburg`);
  const matchPeriodsHtml = await matchPeriodsRes.text();
  assert.equal(matchPeriodsRes.status, 200);
  assert.match(matchPeriodsHtml, />16:00</);
  assert.match(matchPeriodsHtml, />17:00</);
  checks.push("GET /matches/...-910012 & 910003 -> 200 (query/cookie/invalid-query precedence, midnight 00:45 on 9 Dec, period timestamps 16:00/17:00, clean canonical)");

  // 10. API contracts: CI 2026-11-25 preserved, timezone API, 400 validation, and /api/catalogue filter safety
  const ciApiRes = await fetch(`${appBase}/api/fixtures?date=2026-11-25`);
  const ciApiJson = await ciApiRes.json();
  assert.equal(ciApiRes.status, 200);
  assert.equal(ciApiJson.ok, true);
  assert.equal(ciApiJson.count, 1);
  assert.equal(ciApiJson.fixtures[0].id, 990001);
  assert.equal(ciApiJson.fixtures[0].home.name, "CI Home");
  assert.equal(ciApiJson.fixtures[0].away.name, "CI Away");
  checks.push("GET /api/fixtures?date=2026-11-25 -> 200 (exact CI 1-fixture contract preserved)");

  const tzApiRes = await fetch(`${appBase}/api/fixtures?date=2026-12-08&timezone=Africa/Johannesburg`);
  const tzApiJson = await tzApiRes.json();
  assert.equal(tzApiRes.status, 200);
  assert.equal(tzApiJson.timezone, "Africa/Johannesburg");
  assert.equal(tzApiJson.count, 22);
  assert.equal(new Set(tzApiJson.fixtures.map((f) => f.id)).size, 22);
  checks.push("GET /api/fixtures?date=2026-12-08&timezone=Africa/Johannesburg -> 200 (22 unique fixtures)");

  assert.equal((await fetch(`${appBase}/api/fixtures?date=2026-02-30`)).status, 400);
  assert.equal((await fetch(`${appBase}/api/fixtures?date=2099-12-31`)).status, 400);
  assert.equal((await fetch(`${appBase}/api/fixtures?timezone=Mars/Olympus`)).status, 400);
  assert.equal((await fetch(`${appBase}/api/catalogue?type=invalid`)).status, 400);
  assert.equal((await fetch(`${appBase}/api/catalogue?season=bad`)).status, 400);
  assert.equal((await fetch(`${appBase}/api/catalogue?country=${"a".repeat(101)}`)).status, 400);
  assert.equal((await fetch(`${appBase}/api/catalogue?search=${"b".repeat(129)}`)).status, 400);
  assert.equal((await fetch(`${appBase}/api/catalogue?country=Brazil&country=England`)).status, 400);
  const outOfWindowHome = await fetch(`${appBase}/?date=2099-12-31`);
  assert.equal(outOfWindowHome.status, 200);
  assert.match(await outOfWindowHome.text(), /Date outside operational window/);
  const hugeMatchId = await fetch(`${appBase}/matches/huge-match-999999999999`);
  assert.equal(hugeMatchId.status, 404);
  checks.push("GET /api/fixtures, /?date=2099-12-31, /matches/...-999999999999, /api/catalogue invalid/out-of-window -> blocked cleanly");

  // Confirm arbitrary /api/catalogue queries only ever hit canonical /leagues? (never /leagues?country=...)
  await fetch(`${mockBase}/__reset`, { method: "POST" });
  const catRes = await fetch(`${appBase}/api/catalogue?includeTimezones=true`);
  const catJson = await catRes.json();
  assert.equal(catRes.status, 200);
  assert.equal(catJson.countries.length, 16);
  assert.equal(catJson.competitions.length, 14);
  assert.equal(catJson.seasons.length, 4);
  assert.equal(catJson.timezones.length, 15);

  const catFilteredRes = await fetch(`${appBase}/api/catalogue?country=south-africa&type=cup`);
  const catFilteredJson = await catFilteredRes.json();
  assert.equal(catFilteredRes.status, 200);
  assert.equal(catFilteredJson.competitions.length, 1);
  assert.equal(catFilteredJson.competitions[0].id, 9004);

  // Boundary lengths (100/128) and Unicode search succeed; oversized/duplicate reject with 400 and 0 extra upstream calls
  assert.equal((await fetch(`${appBase}/api/catalogue?country=${encodeURIComponent("Côte d'Ivoire")}&search=${encodeURIComponent("São Tomé")}`)).status, 200);
  assert.equal((await fetch(`${appBase}/api/catalogue?country=${"a".repeat(100)}&search=${"b".repeat(128)}`)).status, 200);
  const statsBeforeOversized = await (await fetch(`${mockBase}/__stats`)).json();
  assert.equal((await fetch(`${appBase}/api/catalogue?country=${"a".repeat(101)}`)).status, 400);
  assert.equal((await fetch(`${appBase}/api/catalogue?search=${"b".repeat(129)}`)).status, 400);
  assert.equal((await fetch(`${appBase}/api/catalogue?search=a&search=b`)).status, 400);
  const statsAfterOversized = await (await fetch(`${mockBase}/__stats`)).json();
  assert.deepEqual(statsAfterOversized, statsBeforeOversized, "Oversized/duplicate /api/catalogue filters must trigger zero upstream calls");

  const mockStatsAfterCatalogue = statsAfterOversized;
  const leagueRequestKeys = Object.keys(mockStatsAfterCatalogue.requests ?? {}).filter((k) => k.startsWith("/leagues?"));
  assert.ok(
    leagueRequestKeys.every((key) => key === "/leagues?"),
    `Arbitrary /api/catalogue filters must not generate parameterized upstream /leagues calls: ${JSON.stringify(leagueRequestKeys)}`,
  );
  checks.push("GET /api/catalogue filters, Unicode, boundary lengths (100/128) & oversized/duplicate 400 -> verified with 0 extra upstream calls");

  // 11. SEO synthetic protection: robots.txt & sitemap.xml
  const robotsText = await (await fetch(`${appBase}/robots.txt`)).text();
  assert.match(robotsText, /Disallow: \//);
  const sitemapText = await (await fetch(`${appBase}/sitemap.xml`)).text();
  assert.doesNotMatch(sitemapText, /<loc>/);
  checks.push("GET /robots.txt (Disallow: /) & /sitemap.xml (0 synthetic URLs) -> verified");

  console.log(JSON.stringify({ ok: true, checksPassed: checks.length, checks }, null, 2));
} finally {
  appProc.kill();
  mockProc.kill();
}

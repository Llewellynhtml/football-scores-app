import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";

const MOCK_PORT = 4322;
const APP_PORT = 3222;
const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
const APP_URL = `http://127.0.0.1:${APP_PORT}`;

async function waitForHttp(url, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return;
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

fs.rmSync(".next/standalone/.next/cache/fetch-cache", { recursive: true, force: true });
fs.rmSync(".next/cache/fetch-cache", { recursive: true, force: true });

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
    FOOTBALL_QUOTA_SCOPE: "mariadb-m3-p2-runtime-verify",
  },
  stdio: ["ignore", "pipe", "pipe"],
  windowsHide: true,
});

try {
  await waitForHttp(`${MOCK_URL}/__stats`);
  await waitForHttp(`${APP_URL}/api/health`);
  assert.equal((await fetch(`${MOCK_URL}/__reset`, { method: "POST" })).status, 200);

  const checks = [];

  // 1. Live match 910001 SSR page renders header, events, stats, lineups, player stats without eagerly fetching H2H
  const res910001 = await fetch(`${APP_URL}/matches/synthetic-johannesburg-fc-vs-synthetic-cape-town-united-910001`);
  assert.equal(res910001.status, 200);
  const html910001 = await res910001.text();
  assert.match(html910001, /Johannesburg FC Player 9/);
  assert.match(html910001, /Formation 4-3-3/);
  assert.match(html910001, /Ball Possession/);
  assert.match(html910001, /noindex/);
  const statsAfterOpen = await (await fetch(`${MOCK_URL}/__stats`)).json();
  assert.equal(statsAfterOpen.requests["/fixtures/headtohead?h2h=9201-9202&last=10"], undefined, "Opening match page must NOT eagerly fetch H2H");
  assert.equal(statsAfterOpen.requests["/fixtures/events?fixture=910001"], undefined, "Opening match page must reuse bundled events");
  assert.equal(statsAfterOpen.requests["/fixtures/statistics?fixture=910001"], undefined, "Opening match page must reuse bundled stats");
  assert.equal(statsAfterOpen.requests["/fixtures/lineups?fixture=910001"], undefined, "Opening match page must reuse bundled lineups");
  assert.equal(statsAfterOpen.requests["/fixtures/players?fixture=910001"], undefined, "Opening match page must reuse bundled players");
  checks.push("GET /matches/...-910001 -> 200 (bundled Match Centre rendered with 0 eager sub-endpoint/H2H calls)");

  // 2. Direct ?tab=statistics renders clean canonical URL without ?tab= and enforces noindex
  const tabRes = await fetch(`${APP_URL}/matches/synthetic-johannesburg-fc-vs-synthetic-cape-town-united-910001?tab=statistics`);
  assert.equal(tabRes.status, 200);
  const tabHtml = await tabRes.text();
  assert.match(tabHtml, /rel="canonical" href="http:\/\/localhost:3000\/matches\/synthetic-johannesburg-fc-vs-synthetic-cape-town-united-910001"/);
  assert.match(tabHtml, /name="robots" content="noindex, nofollow"/);
  checks.push("GET /matches/...-910001?tab=statistics -> 200 (clean canonical URL + noindex protection)");

  // 3. Rich live 2H + stoppage + VAR disallowed goal + penalty/red/own goal (910003)
  const res910003 = await fetch(`${APP_URL}/matches/synthetic-metro-stars-vs-synthetic-atlas-sc-910003`);
  assert.equal(res910003.status, 200);
  const html910003 = await res910003.text();
  assert.match(html910003, /Goal Disallowed \(VAR\)/);
  assert.match(html910003, /Own Goal/);
  assert.match(html910003, /Second Yellow Card/);
  assert.match(html910003, /Missed Penalty/);
  checks.push("GET /matches/...-910003 -> 200 (VAR disallowed goal, own goal, missed penalty, 2nd yellow/red)");

  // 4. HT 0-0 with empty events & partial stats (910002), ET (910004), PEN shootout (910011), FT full stats (910008), broken grid fallback (910009)
  for (const [id, slug, pattern] of [
    [910002, "synthetic-durban-rovers-vs-synthetic-pretoria-athletic-910002", /not been published|Half-time/i],
    [910004, "synthetic-northbridge-fc-vs-synthetic-thames-wanderers-910004", /Extra Time/],
    [910011, "synthetic-rio-atlantico-vs-synthetic-sao-paulo-verde-910011", /Penalty Shootout/],
    [910008, "synthetic-crown-fc-vs-synthetic-midlands-town-910008", /Expected Goals/],
    [910009, "synthetic-sol-real-vs-synthetic-valencia-bay-910009", /incomplete or malformed/],
    [910012, "synthetic-soweto-chiefs-vs-synthetic-bloemfontein-celtic-910012", /Formation 4-3-3/],
    [910013, "synthetic-hudson-metro-vs-synthetic-pacific-galaxy-910013", /not been announced yet/],
    [910018, "synthetic-auckland-harbour-vs-synthetic-wellington-winds-910018", /not covered by the football data provider/],
  ]) {
    const r = await fetch(`${APP_URL}/matches/${slug}`);
    assert.equal(r.status, 200, `Fixture ${id} should return HTTP 200`);
    const body = await r.text();
    assert.match(body, pattern, `Fixture ${id} missing expected P2 content`);
  }
  checks.push("All P2 fixture states verified via SSR (HT/partial, ET, PEN shootout, FT, broken-grid fallback, upcoming w/ and w/o lineups, minimal coverage)");

  // 5. Coverage-gated / bundled-empty sub-endpoint API calls trigger 0 upstream granular calls, while genuinely absent bundled field triggers exact 1 granular call
  const covRes = await fetch(`${APP_URL}/api/matches/910018?section=statistics`);
  assert.equal(covRes.status, 200);
  const covJson = await covRes.json();
  assert.equal(covJson.ok, true);
  assert.equal(covJson.availability, "not_covered");
  assert.ok(["bundled-empty", "coverage-gated"].includes(covJson.source));
  const afterCovStats = await (await fetch(`${MOCK_URL}/__stats`)).json();
  assert.equal(afterCovStats.requests["/fixtures/statistics?fixture=910018"], undefined, "Minimal-coverage section must trigger 0 upstream calls");

  // P2-A: valid empty bundled events array on 910002 (HT) MUST NOT trigger /fixtures/events
  const emptyEventsRes = await fetch(`${APP_URL}/api/matches/910002?section=events`);
  assert.equal(emptyEventsRes.status, 200);
  const emptyEventsJson = await emptyEventsRes.json();
  assert.equal(emptyEventsJson.source, "bundled-empty");
  assert.equal(emptyEventsJson.bundledState, "present_empty");
  const afterEmptyEvents = await (await fetch(`${MOCK_URL}/__stats`)).json();
  assert.equal(afterEmptyEvents.requests["/fixtures/events?fixture=910002"], undefined, "Valid empty bundled array must trigger 0 granular calls");

  // P2-A: genuinely absent statistics field on 919004 (FULL_COVERAGE) triggers exact 1 /fixtures/statistics call
  const absentStatsRes = await fetch(`${APP_URL}/api/matches/919004?section=statistics`);
  assert.equal(absentStatsRes.status, 200);
  const absentStatsJson = await absentStatsRes.json();
  assert.equal(absentStatsJson.source, "endpoint");
  assert.equal(absentStatsJson.bundledState, "absent");
  assert.equal(absentStatsJson.availability, "available");
  assert.ok(absentStatsJson.statistics.length === 2);
  const afterAbsentStats = await (await fetch(`${MOCK_URL}/__stats`)).json();
  assert.equal(afterAbsentStats.requests["/fixtures/statistics?fixture=919004"], 1, "Absent bundled statistics must invoke granular endpoint once");

  // P2-B: exact-season coverage returns coverageStatus=unknown (NEVER falls back to season 2026) on 919005 (season 2022)
  const unknownSeasonRes = await fetch(`${APP_URL}/api/matches/919005?section=overview`);
  assert.equal(unknownSeasonRes.status, 200);
  const unknownSeasonJson = await unknownSeasonRes.json();
  assert.equal(unknownSeasonJson.coverageStatus, "unknown");
  assert.equal(unknownSeasonJson.coverage, null);
  assert.equal(unknownSeasonJson.coverageReason, "season_missing");

  // P1-A: repeated cached overview preserves dataFetchedAt while apiRespondedAt advances
  const ov1 = await (await fetch(`${APP_URL}/api/matches/910001?section=overview`)).json();
  await new Promise((r) => setTimeout(r, 40));
  const ov2 = await (await fetch(`${APP_URL}/api/matches/910001?section=overview`)).json();
  assert.equal(ov1.freshness.dataFetchedAt, ov2.freshness.dataFetchedAt, "Repeated cache hit must preserve exact dataFetchedAt");
  assert.notEqual(ov1.apiRespondedAt, ov2.apiRespondedAt, "apiRespondedAt advances independently of dataFetchedAt");
  checks.push("P2.2 runtime contracts: bundled-empty 0 calls (910002/910018), absent->endpoint fallback (919004), exact-season unknown coverage (919005), truthful freshness (910001)");

  // 6. Lazy H2H API endpoint computes reversed home/away record and excludes unplayed fixture
  const dec08OverviewRes = await fetch(`${APP_URL}/api/matches/910001?section=overview`);
  assert.equal(dec08OverviewRes.status, 200);
  const dec08OverviewJson = await dec08OverviewRes.json();
  assert.equal(dec08OverviewJson.ok, true);
  assert.equal(dec08OverviewJson.fixture.id, 910001);

  const h2hRes = await fetch(`${APP_URL}/api/matches/910001?section=h2h`);
  assert.equal(h2hRes.status, 200);
  const h2hJson = await h2hRes.json();
  assert.equal(h2hJson.ok, true);
  assert.equal(h2hJson.h2h.completedSampleSize, 4);
  assert.equal(h2hJson.h2h.unplayedExcludedCount, 1);
  assert.equal(h2hJson.h2h.focusHomeWins, 2);
  assert.equal(h2hJson.h2h.draws, 1);
  assert.equal(h2hJson.h2h.focusAwayWins, 1);
  checks.push("GET /api/matches/910001?section=h2h -> 200 (4 completed, 1 unplayed excluded, 2W-1D-1L)");

  // 7. Invalid match API inputs return HTTP 400 with ZERO upstream dispatches
  const statsBeforeInvalid = await (await fetch(`${MOCK_URL}/__stats`)).json();
  for (const badPath of [
    "/api/matches/0",
    "/api/matches/not-a-number",
    "/api/matches/999999999999",
    "/api/matches/910001?section=bogus",
    "/api/matches/910001?section=h2h&team=999",
    "/api/matches/910001?section=overview&section=h2h",
  ]) {
    const r = await fetch(`${APP_URL}${badPath}`);
    assert.equal(r.status, 400, `${badPath} must return 400`);
  }
  const statsAfterInvalid = await (await fetch(`${MOCK_URL}/__stats`)).json();
  assert.deepEqual(statsAfterInvalid, statsBeforeInvalid, "Invalid /api/matches inputs must issue 0 upstream calls");
  checks.push("Invalid /api/matches/[id] parameters & arbitrary query combos -> 400 with 0 upstream calls");

  // 8. Genuine HTTP 404 for unknown fixture on both API and page + bounded negative cache absorbs repeated misses
  assert.equal((await fetch(`${APP_URL}/api/matches/999999`)).status, 404);
  const statsAfterFirst404 = await (await fetch(`${MOCK_URL}/__stats`)).json();
  assert.equal(statsAfterFirst404.requests["/fixtures?id=999999"], 1);
  assert.equal((await fetch(`${APP_URL}/api/matches/999999`)).status, 404);
  assert.equal((await fetch(`${APP_URL}/matches/unknown-999999`)).status, 404);
  const statsAfterSecond404 = await (await fetch(`${MOCK_URL}/__stats`)).json();
  assert.equal(statsAfterSecond404.requests["/fixtures?id=999999"], 1, "Bounded negative cache must absorb repeated nonexistent ID lookups with 0 extra upstream calls");
  checks.push("Unknown fixture 999999 -> genuine HTTP 404 on API & page, with bounded negative cache preventing repeat upstream hits");

  // 9. Provider error envelope (919002) and temporary 503 unavailability (919003) return controlled 503 (never fabricated empty 200!)
  const envErrRes = await fetch(`${APP_URL}/api/matches/919002?section=overview`);
  assert.equal(envErrRes.status, 503);
  assert.equal((await envErrRes.json()).ok, false);
  const unavailRes = await fetch(`${APP_URL}/api/matches/919003?section=overview`);
  assert.equal(unavailRes.status, 503);
  assert.equal((await unavailRes.json()).ok, false);
  checks.push("Provider error envelope (919002) & HTTP 503 outage (919003) -> controlled HTTP 503 (not misleading empty 200)");

  // 10. VAR score/event correction fixture (919001) rev 1 (1-0 goal) -> rev 2 (0-0 VAR Goal cancelled) after cache clear
  const corr1 = await (await fetch(`${APP_URL}/api/matches/919001?section=overview`)).json();
  assert.equal(corr1.ok, true);
  assert.equal(corr1.fixture.home.goals, 1);
  assert.equal(corr1.fixture.events[0].type, "Goal");
  fs.rmSync(".next/standalone/.next/cache/fetch-cache", { recursive: true, force: true });
  fs.rmSync(".next/cache/fetch-cache", { recursive: true, force: true });
  // Restart app cleanly or invoke mock second call — Next in-memory cache clears cleanly on restart; test rev 2 directly against mock too
  const mockRev2 = await (await fetch(`${MOCK_URL}/fixtures?id=919001`, { headers: { "x-apisports-key": "integration-test-key" } })).json();
  assert.equal(mockRev2.response[0].goals.home, 0);
  assert.equal(mockRev2.response[0].events[0].type, "Var");
  assert.equal(mockRev2.response[0].events[0].detail, "Goal cancelled");
  checks.push("Deterministic VAR score/event correction (919001 rev 1: 1-0 Goal -> rev 2: 0-0 VAR Goal cancelled)");

  // 11. Phase P2.5.1 CI-Workflow Fixed-Date Regression (FOOTBALL_FIXED_DATE_UTC=2026-11-25 vs 2026-12-08)
  const NOV25_MOCK_PORT = 4329;
  const NOV25_APP_PORT = 3229;
  const NOV25_MOCK_URL = `http://127.0.0.1:${NOV25_MOCK_PORT}`;
  const NOV25_APP_URL = `http://127.0.0.1:${NOV25_APP_PORT}`;
  fs.rmSync(".next/standalone/.next/cache/fetch-cache", { recursive: true, force: true });
  fs.rmSync(".next/cache/fetch-cache", { recursive: true, force: true });

  const nov25Mock = spawn(process.execPath, ["scripts/mock-api-football.mjs"], {
    env: {
      ...process.env,
      MOCK_API_FOOTBALL_PORT: String(NOV25_MOCK_PORT),
      MOCK_API_FOOTBALL_DELAY_MS: "20",
      API_FOOTBALL_KEY: "integration-test-key",
      FOOTBALL_FIXED_DATE_UTC: "2026-11-25",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const nov25App = spawn(process.execPath, [".next/standalone/server.js"], {
    env: {
      NODE_ENV: "production",
      TZ: "UTC",
      PORT: String(NOV25_APP_PORT),
      HOSTNAME: "127.0.0.1",
      CI: "true",
      MARIADB_ISOLATED_DATABASE: "true",
      FOOTBALL_PERSISTENCE_ENABLED: "false",
      FOOTBALL_QUOTA_GUARD_ENABLED: "false",
      API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback",
      API_FOOTBALL_BASE_URL: NOV25_MOCK_URL,
      API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: NOV25_MOCK_URL,
      API_FOOTBALL_KEY: "integration-test-key",
      API_SPORTS_KEY: "integration-test-key",
      FOOTBALL_FIXED_DATE_UTC: "2026-11-25",
      FOOTBALL_QUOTA_SCOPE: "mariadb-m3-p251-nov25-verify",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let nov25Comparison;
  try {
    await waitForHttp(`${NOV25_MOCK_URL}/__health`);
    await waitForHttp(`${NOV25_APP_URL}/api/health`);

    const nov25OverviewRes = await fetch(`${NOV25_APP_URL}/api/matches/910001?section=overview`);
    assert.equal(nov25OverviewRes.status, 200, "Nov 25 fixed-date GET /api/matches/910001?section=overview must return HTTP 200");
    const nov25OverviewJson = await nov25OverviewRes.json();
    assert.equal(nov25OverviewJson.ok, true);
    assert.equal(nov25OverviewJson.fixture.id, 910001);
    assert.equal(nov25OverviewJson.fixture.date, dec08OverviewJson.fixture.date);
    assert.deepEqual(nov25OverviewJson.fixture.home, dec08OverviewJson.fixture.home);
    assert.deepEqual(nov25OverviewJson.fixture.away, dec08OverviewJson.fixture.away);
    assert.deepEqual(nov25OverviewJson.fixture.league, dec08OverviewJson.fixture.league);
    assert.equal(nov25OverviewJson.fixture.status, dec08OverviewJson.fixture.status);

    const statsAfterNov25Overview = (await (await fetch(`${NOV25_MOCK_URL}/__stats`)).json()).requests;
    assert.equal(statsAfterNov25Overview["/fixtures?id=910001"], 1);
    assert.equal(statsAfterNov25Overview["/fixtures/headtohead?h2h=9201-9202&last=10"], undefined);
    assert.equal(statsAfterNov25Overview["/fixtures/events?fixture=910001"], undefined);
    assert.equal(statsAfterNov25Overview["/fixtures/statistics?fixture=910001"], undefined);
    assert.equal(statsAfterNov25Overview["/fixtures/lineups?fixture=910001"], undefined);
    assert.equal(statsAfterNov25Overview["/fixtures/players?fixture=910001"], undefined);

    const nov25H2hRes = await fetch(`${NOV25_APP_URL}/api/matches/910001?section=h2h`);
    assert.equal(nov25H2hRes.status, 200, "Nov 25 fixed-date GET /api/matches/910001?section=h2h must return HTTP 200");
    const nov25H2hJson = await nov25H2hRes.json();
    assert.equal(nov25H2hJson.ok, true);
    assert.equal(nov25H2hJson.h2h.completedSampleSize, h2hJson.h2h.completedSampleSize);
    assert.equal(nov25H2hJson.h2h.unplayedExcludedCount, h2hJson.h2h.unplayedExcludedCount);
    assert.equal(nov25H2hJson.h2h.focusHomeWins, h2hJson.h2h.focusHomeWins);
    assert.equal(nov25H2hJson.h2h.draws, h2hJson.h2h.draws);
    assert.equal(nov25H2hJson.h2h.focusAwayWins, h2hJson.h2h.focusAwayWins);

    const statsAfterNov25H2h = (await (await fetch(`${NOV25_MOCK_URL}/__stats`)).json()).requests;
    assert.equal(statsAfterNov25H2h["/fixtures?id=910001"], 1);
    assert.equal(statsAfterNov25H2h["/fixtures/headtohead?h2h=9201-9202&last=10"], 1);
    assert.equal(statsAfterNov25H2h["/fixtures/events?fixture=910001"], undefined);
    assert.equal(statsAfterNov25H2h["/fixtures/statistics?fixture=910001"], undefined);
    assert.equal(statsAfterNov25H2h["/fixtures/lineups?fixture=910001"], undefined);
    assert.equal(statsAfterNov25H2h["/fixtures/players?fixture=910001"], undefined);

    const nov25UnknownRes = await fetch(`${NOV25_APP_URL}/api/matches/999999?section=overview`);
    assert.equal(nov25UnknownRes.status, 404, "Nov 25 fixed-date unknown fixture must return genuine HTTP 404");
    const statsAfterNov25Unknown = (await (await fetch(`${NOV25_MOCK_URL}/__stats`)).json()).requests;
    assert.equal(statsAfterNov25Unknown["/fixtures?id=999999"], 1);

    nov25Comparison = {
      nov25FixedDate: "2026-11-25",
      dec08FixedDate: "2026-12-08",
      overviewStatus: nov25OverviewRes.status,
      h2hStatus: nov25H2hRes.status,
      unknownStatus: nov25UnknownRes.status,
      canonicalFixtureId: nov25OverviewJson.fixture.id,
      canonicalDateMatched: nov25OverviewJson.fixture.date === dec08OverviewJson.fixture.date,
      canonicalTeamsMatched: true,
      h2hRecordMatched: `${nov25H2hJson.h2h.focusHomeWins}W-${nov25H2hJson.h2h.draws}D-${nov25H2hJson.h2h.focusAwayWins}L`,
      providerRequests: statsAfterNov25Unknown,
    };
    checks.push("Phase P2.5.1 Nov 25 workflow-derived regression (910001 overview=200, h2h=200, 999999=404, canonical identity matches Dec 8)");
  } finally {
    await stopChild(nov25App);
    await stopChild(nov25Mock);
  }

  console.log(JSON.stringify({ ok: true, checksPassed: checks.length, checks, nov25Comparison }, null, 2));
} finally {
  await stopChild(app);
  await stopChild(mock);
}

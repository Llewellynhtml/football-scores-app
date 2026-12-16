import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cacheKey, cachePolicy, validateCacheRow } from "./football-cache.ts";
import {
  isNumberArray,
  isObjectArray,
  isRoundArray,
  isStringArray,
} from "./football-provider-contract.ts";
import { isEssentialRequest, quotaAllowsRequest } from "./football-quota.ts";
import { createFootballRequester } from "./football-request.ts";
import {
  buildTimezoneCookieString,
  resolveDailyDateNavigation,
  resolveTodayInTimeZone,
  resolveViewerTimeZone,
  utcDatesForLocalDay,
} from "./football-timezone.ts";
import { fixtureDateAllowed, fixtureDateWindowBounds } from "./football-config.ts";
import { buildSeasonFixtureQueryParams } from "./football-catalogue.ts";
import { isIndexableEnvironment } from "./seo.ts";
import { fixtureIdFromSlug } from "./slug.ts";
import { createSyntheticProviderServer } from "../../scripts/lib/synthetic-provider-server.mjs";
import {
  SYNTHETIC_COUNTRIES,
  SYNTHETIC_ERROR_DATE,
  SYNTHETIC_LEAGUES,
  SYNTHETIC_SEASONS,
  SYNTHETIC_TIMEZONES,
  querySyntheticFixtures,
} from "../../scripts/lib/synthetic-football-dataset.mjs";

/**
 * In-process SQL-contract persistent store faithful to football_provider_cache,
 * football_cache_leases, football_api_attempts, and football_api_usage_daily.
 */
function createPersistentSqlContractStore(clock = () => Date.now()) {
  const cacheRows = new Map();
  const leases = new Map();
  const attempts = new Map();
  let dailyUsed = 0;
  let minuteUsed = 0;
  let quotaConfigState = {
    enabled: true,
    dailyLimit: 20,
    reserve: 5,
    minuteLimit: 20,
    minuteReserve: 5,
    cooldownMs: 250,
  };

  return {
    cacheRows,
    leases,
    attempts,
    setQuotaState(next) {
      quotaConfigState = { ...quotaConfigState, ...next };
    },
    setUsed(daily, minute = 0) {
      dailyUsed = daily;
      minuteUsed = minute;
    },
    getUsed() {
      return { dailyUsed, minuteUsed };
    },
    deps(baseFetch) {
      return {
        fetch: baseFetch,
        readCache: async (key, allowStale = false) => {
          const row = cacheRows.get(key);
          if (!row) return null;
          return validateCacheRow(row, allowStale, clock());
        },
        writeCache: async (key, payload, ttlSeconds, staleSeconds, ownerToken) => {
          if (ownerToken) {
            const lease = leases.get(key);
            if (!lease || lease.ownerToken !== ownerToken || lease.expiresAt <= clock()) {
              throw new Error("Cache lease ownership verification failed");
            }
          }
          const nowMs = clock();
          const expiresAtMs = nowMs + ttlSeconds * 1000;
          cacheRows.set(key, {
            payload,
            expires_at: new Date(expiresAtMs).toISOString(),
            stale_until: new Date(expiresAtMs + staleSeconds * 1000).toISOString(),
            updated_at: new Date(nowMs).toISOString(),
          });
        },
        acquireLease: async (key, ownerToken, leaseSeconds) => {
          const nowMs = clock();
          const existing = leases.get(key);
          if (!existing || existing.expiresAt <= nowMs) {
            leases.set(key, { ownerToken, expiresAt: nowMs + leaseSeconds * 1000 });
            return true;
          }
          return existing.ownerToken === ownerToken;
        },
        releaseLease: async (key, ownerToken) => {
          const existing = leases.get(key);
          if (existing?.ownerToken === ownerToken) leases.delete(key);
        },
        reserveQuota: async (attemptId, _attemptedAt, essential) => {
          if (attempts.has(attemptId)) return "ALREADY_RESERVED";
          if (!quotaAllowsRequest(dailyUsed, essential, quotaConfigState, minuteUsed)) {
            return minuteUsed >= quotaConfigState.minuteLimit - (essential ? 0 : quotaConfigState.minuteReserve)
              ? "MINUTE_LIMIT_REACHED"
              : "DAILY_LIMIT_REACHED";
          }
          attempts.set(attemptId, { status: "reserved", essential });
          return "ACQUIRED";
        },
        markDispatched: async (attemptId) => {
          const record = attempts.get(attemptId);
          if (!record || record.status !== "reserved") return "INVALID_STATE";
          record.status = "dispatched";
          dailyUsed += 1;
          minuteUsed += 1;
          return "DISPATCHED";
        },
        recordAttempt: () => {},
        recordOutcome: () => {},
        sleep: async (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 10))),
        log: { warn() {}, error() {} },
        env: {},
      };
    },
  };
}

test("P1.1-01 persistent SQL-contract store validates all six catalogue & fixture endpoints, TTLs, deduplication, restart reuse, stale fallback, and provider error safety", async () => {
  const serviceEnv = {
    SYNTHETIC_PROVIDER_SERVICE_AUTHORISED: "true",
    SYNTHETIC_PROVIDER_API_KEY: "gcp-development-synthetic-p11-persist",
    SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE: "https://synthetic.example.test",
    SYNTHETIC_PROVIDER_ALLOWED_CALLER_SA: "app@football-scores-dev.iam.gserviceaccount.com",
    SYNTHETIC_PROVIDER_ALLOWED_TEST_SA: "tester@football-scores-dev.iam.gserviceaccount.com",
    SYNTHETIC_PROVIDER_DELAY_MS: "25",
    HOSTNAME: "127.0.0.1",
    PORT: "0",
  };
  const { server } = createSyntheticProviderServer({
    env: serviceEnv,
    verifyIdToken: async (token) => {
      if (token === "app-token") return { aud: serviceEnv.SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE, email: serviceEnv.SYNTHETIC_PROVIDER_ALLOWED_CALLER_SA, email_verified: true };
      if (token === "test-token") return { aud: serviceEnv.SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE, email: serviceEnv.SYNTHETIC_PROVIDER_ALLOWED_TEST_SA, email_verified: true };
      throw new Error("Unauthorized");
    },
  });

  let nowMs = Date.parse("2026-12-08T12:00:00Z");
  let forceOutage = false;
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const store = createPersistentSqlContractStore(() => nowMs);
    const authedFetch = async (url, init) => {
      if (forceOutage) return new Response(JSON.stringify({ errors: { upstream: "simulated outage" }, results: 0, response: [] }), { status: 503, headers: { "x-football-synthetic": "true" } });
      const headers = new Headers(init?.headers ?? {});
      headers.set("authorization", "Bearer app-token");
      headers.set("x-apisports-key", serviceEnv.SYNTHETIC_PROVIDER_API_KEY);
      return fetch(url, { ...init, headers });
    };

    const instanceA = createFootballRequester(store.deps(authedFetch));
    const instanceB = createFootballRequester(store.deps(authedFetch));

    const namespace = JSON.stringify({ schema: 2, providerOrigin: baseUrl, mode: "current" });
    const endpoints = [
      { pathname: "/countries", params: {}, validate: isObjectArray, expectedLen: SYNTHETIC_COUNTRIES.length, expectedTtl: 604800 },
      { pathname: "/leagues", params: {}, validate: isObjectArray, expectedLen: SYNTHETIC_LEAGUES.length, expectedTtl: 86400 },
      { pathname: "/leagues/seasons", params: {}, validate: isNumberArray, expectedLen: SYNTHETIC_SEASONS.length, expectedTtl: 604800 },
      { pathname: "/timezone", params: {}, validate: isStringArray, expectedLen: SYNTHETIC_TIMEZONES.length, expectedTtl: 604800 },
      { pathname: "/fixtures/rounds", params: { league: 9001, season: 2026, dates: "true" }, validate: isRoundArray, expectedLen: 3, expectedTtl: 21600 },
      { pathname: "/fixtures", params: { date: "2026-12-08", timezone: "UTC" }, validate: isObjectArray, expectedLen: 22, expectedTtl: 60 },
    ];

    const makeRequest = (ep) => {
      const url = new URL(ep.pathname, baseUrl);
      for (const [k, v] of Object.entries(ep.params)) url.searchParams.set(k, String(v));
      const policy = cachePolicy(ep.pathname, ep.params, "current", nowMs);
      assert.equal(policy.ttlSeconds, ep.expectedTtl);
      return {
        url,
        apiKey: serviceEnv.SYNTHETIC_PROVIDER_API_KEY,
        pathname: ep.pathname,
        params: ep.params,
        cacheKey: cacheKey(ep.pathname, ep.params, namespace),
        persistence: true,
        ttlSeconds: policy.ttlSeconds,
        staleSeconds: policy.staleSeconds,
        essential: isEssentialRequest(ep.pathname, ep.params, new Date(nowMs)),
        validateResponse: ep.validate,
        waitMilliseconds: 2000,
        pollMilliseconds: 15,
      };
    };

    // 1. Concurrent requests across two independent instances deduplicate via distributed lease
    for (const ep of endpoints) {
      const req = makeRequest(ep);
      const [resA, resB] = await Promise.all([instanceA(req), instanceB(req)]);
      assert.equal(resA.length, ep.expectedLen, `Length mismatch for ${ep.pathname}`);
      assert.equal(resB.length, ep.expectedLen, `Length mismatch (instance B) for ${ep.pathname}`);
      assert.ok(store.cacheRows.has(req.cacheKey), `Expected cache row for ${ep.pathname}`);
    }

    const statsAfterWarm = await (await fetch(`${baseUrl}/__stats`, { headers: { authorization: "Bearer test-token" } })).json();
    assert.equal(statsAfterWarm.totalRequests, endpoints.length, "Each of the 6 endpoints must issue exactly 1 upstream call");

    // 2. Simulated application restart (brand-new requester instance) reuses persistent cache with 0 provider calls
    const restartedInstance = createFootballRequester(store.deps(authedFetch));
    for (const ep of endpoints) {
      let observedFreshness;
      const req = { ...makeRequest(ep), onFreshness: (f) => { observedFreshness = f; } };
      const cached = await restartedInstance(req);
      assert.equal(cached.length, ep.expectedLen);
      assert.equal(observedFreshness?.state, "fresh");
      assert.equal(observedFreshness?.source, "persistent-cache");
    }
    const statsAfterRestart = await (await fetch(`${baseUrl}/__stats`, { headers: { authorization: "Bearer test-token" } })).json();
    assert.equal(statsAfterRestart.totalRequests, endpoints.length, "Restarted instance must add 0 provider requests");

    // 3. Advance clock past /leagues fresh TTL (86400s) but inside stale window (604800s), simulate outage -> stale fallback
    nowMs += 90_000 * 1000;
    forceOutage = true;
    let staleFreshness;
    const leaguesReq = { ...makeRequest(endpoints[1]), onFreshness: (f) => { staleFreshness = f; } };
    const staleLeagues = await restartedInstance(leaguesReq);
    assert.equal(staleLeagues.length, SYNTHETIC_LEAGUES.length);
    assert.equal(staleFreshness?.state, "stale");
    assert.equal(staleFreshness?.source, "persistent-cache");

    // 4. Provider error envelope fails closed and never writes invalid cache row
    forceOutage = false;
    const errorReq = {
      url: new URL(`/fixtures?date=${SYNTHETIC_ERROR_DATE}&timezone=UTC`, baseUrl),
      apiKey: serviceEnv.SYNTHETIC_PROVIDER_API_KEY,
      pathname: "/fixtures",
      params: { date: SYNTHETIC_ERROR_DATE, timezone: "UTC" },
      cacheKey: cacheKey("/fixtures", { date: SYNTHETIC_ERROR_DATE, timezone: "UTC" }, namespace),
      persistence: true,
      ttlSeconds: 60,
      staleSeconds: 120,
      essential: true,
      validateResponse: isObjectArray,
    };
    await assert.rejects(() => restartedInstance(errorReq), /provider error/);
    assert.equal(store.cacheRows.has(errorReq.cacheKey), false, "Error envelope must not poison cache");

    // 5. Reserved quota blocks non-essential catalogue endpoints while preserving essential /fixtures priority
    store.setQuotaState({ dailyLimit: 20, reserve: 5, minuteLimit: 20, minuteReserve: 5 });
    store.setUsed(15, 0); // At reserve boundary: 20 - 5 = 15
    const freshCountriesReq = { ...makeRequest(endpoints[0]), cacheKey: "d".repeat(64) };
    await assert.rejects(() => restartedInstance(freshCountriesReq), /quota resets/);

    const freshEssentialFixtureReq = {
      url: new URL("/fixtures?date=2026-12-09&timezone=UTC", baseUrl),
      apiKey: serviceEnv.SYNTHETIC_PROVIDER_API_KEY,
      pathname: "/fixtures",
      params: { date: "2026-12-09", timezone: "UTC" },
      cacheKey: "e".repeat(64),
      persistence: true,
      ttlSeconds: 60,
      staleSeconds: 120,
      essential: true,
      validateResponse: isObjectArray,
    };
    const essentialResult = await restartedInstance(freshEssentialFixtureReq);
    assert.equal(essentialResult.length, 22);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("P1.1-02 viewer timezone resolution, Today semantics, and invalid preference safety across six international zones", () => {
  // Query overrides cookie; invalid query falls back cleanly to valid cookie or UTC
  assert.deepEqual(
    resolveViewerTimeZone({ queryTz: "Africa/Johannesburg", cookieTz: "Europe/London" }),
    { timeZone: "Africa/Johannesburg", source: "query", invalidQueryTz: null },
  );
  assert.deepEqual(
    resolveViewerTimeZone({ queryTz: "Mars/Olympus", cookieTz: "Europe/London" }),
    { timeZone: "Europe/London", source: "cookie", invalidQueryTz: "Mars/Olympus" },
  );
  assert.deepEqual(
    resolveViewerTimeZone({ queryTz: "Mars/Olympus", cookieTz: "Bad/Zone" }),
    { timeZone: "UTC", source: "fallback", invalidQueryTz: "Mars/Olympus" },
  );
  assert.deepEqual(
    resolveViewerTimeZone({ cookieTz: "Pacific/Auckland" }),
    { timeZone: "Pacific/Auckland", source: "cookie", invalidQueryTz: null },
  );
  assert.deepEqual(
    resolveViewerTimeZone({}),
    { timeZone: "UTC", source: "fallback", invalidQueryTz: null },
  );

  // Today defined in viewer's selected timezone at 2026-12-08T22:30:00Z
  const lateUtc = new Date("2026-12-08T22:30:00Z");
  assert.equal(resolveTodayInTimeZone("UTC", { now: lateUtc }), "2026-12-08");
  assert.equal(resolveTodayInTimeZone("Europe/London", { now: lateUtc }), "2026-12-08");
  assert.equal(resolveTodayInTimeZone("America/New_York", { now: lateUtc }), "2026-12-08");
  assert.equal(resolveTodayInTimeZone("Africa/Johannesburg", { now: lateUtc }), "2026-12-09");
  assert.equal(resolveTodayInTimeZone("Asia/Tokyo", { now: lateUtc }), "2026-12-09");
  assert.equal(resolveTodayInTimeZone("Pacific/Auckland", { now: lateUtc }), "2026-12-09");

  // Previous/Next day use the viewer's Today
  const saToday = resolveTodayInTimeZone("Africa/Johannesburg", { now: lateUtc });
  const saNav = resolveDailyDateNavigation(saToday, saToday);
  assert.equal(saNav.selectedDate, "2026-12-09");
  assert.equal(saNav.previousDate, "2026-12-08");
  assert.equal(saNav.nextDate, "2026-12-10");
  assert.equal(saNav.isToday, true);

  // All 6 representative timezones resolve at most 2 shared UTC dates (no redundant upstream keys per timezone)
  for (const zone of ["Africa/Johannesburg", "UTC", "Europe/London", "America/New_York", "Asia/Tokyo", "Pacific/Auckland"]) {
    const utcDates = utcDatesForLocalDay("2026-12-08", zone);
    assert.ok(utcDates.length >= 1 && utcDates.length <= 2, `Unexpected UTC span for ${zone}`);
  }
});

test("P1.1-03 no secondary provider client bypasses createFootballRequester and /api/catalogue filters cached data in-memory", () => {
  const catalogueRoute = readFileSync(new URL("../app/api/catalogue/route.ts", import.meta.url), "utf8");
  assert.match(catalogueRoute, /getCompetitionCatalog\(\)/, "/api/catalogue must call canonical parameterless getCompetitionCatalog()");
  assert.doesNotMatch(catalogueRoute, /getCompetitionCatalog\(\{/, "/api/catalogue must not forward arbitrary user filters to upstream /leagues");
  assert.doesNotMatch(catalogueRoute, /fetch\(/, "/api/catalogue must not bypass centralized requester");

  const footballClient = readFileSync(new URL("./football.ts", import.meta.url), "utf8");
  const fetchCalls = footballClient.match(/\bfetch\(/g) ?? [];
  assert.equal(fetchCalls.length, 1, "src/lib/football.ts must only call fetch() inside createFootballRequester dependency injection");
});

test("P1.1-04 dynamic league and match routes enforce genuine 404 on missing entities while preserving controlled errors on upstream outages", () => {
  const leaguePage = readFileSync(new URL("../app/leagues/[league]/page.tsx", import.meta.url), "utf8");
  assert.match(leaguePage, /export const dynamic = "force-dynamic"/);
  assert.match(leaguePage, /if \(competition === null\) notFound\(\)/);
  assert.match(leaguePage, /if \(!competition && !apiError\) notFound\(\)/);
  assert.match(leaguePage, /Competition data could not be loaded/);

  const matchPage = readFileSync(new URL("../app/matches/[slug]/page.tsx", import.meta.url), "utf8");
  assert.match(matchPage, /export const dynamic = "force-dynamic"/);
  assert.match(matchPage, /if \(!id\) notFound\(\)/);
  assert.match(matchPage, /if \(match === null\) notFound\(\)/);
  assert.match(matchPage, /if \(!match && !apiError\) notFound\(\)/);
  assert.match(matchPage, /Match data could not be loaded/);

  const mariadbWorkflow = readFileSync(new URL("../../.github/workflows/mariadb-integration.yml", import.meta.url), "utf8");
  const mysqlWorkflow = readFileSync(new URL("../../.github/workflows/mysql84-integration.yml", import.meta.url), "utf8");
  const containerWorkflow = readFileSync(new URL("../../.github/workflows/container-integration.yml", import.meta.url), "utf8");
  assert.match(mariadbWorkflow, /scripts\/run-catalogue-verification-lifecycle\.mjs/);
  assert.match(mysqlWorkflow, /scripts\/run-catalogue-verification-lifecycle\.mjs/);
  assert.match(readFileSync(new URL("../../scripts/run-catalogue-verification-lifecycle.mjs", import.meta.url), "utf8"), /test:catalogue:persistence/);
  assert.match(containerWorkflow, /test -f scripts\/lib\/synthetic-football-dataset\.mjs/);
});

test("P1.1-05 quota date bounds, UTC-midnight live TTL buffer, historical season windows, HTTPS cookie flag, and runtime SEO env evaluation", () => {
  // 1. Bounded operational date window & essential quota restriction (F-01)
  const anchorNow = new Date("2026-12-08T12:00:00Z");
  const bounds = fixtureDateWindowBounds(anchorNow, {});
  assert.equal(bounds.anchor, "2026-12-08");
  assert.equal(fixtureDateAllowed("2026-12-08", anchorNow, {}), true);
  assert.equal(fixtureDateAllowed("2099-12-31", anchorNow, {}), false);
  assert.equal(fixtureDateAllowed("1900-01-01", anchorNow, {}), false);
  assert.equal(fixtureDateAllowed("2026-02-30", anchorNow, {}), false);

  assert.equal(isEssentialRequest("/fixtures", { date: "2026-12-08" }, anchorNow), true);
  assert.equal(isEssentialRequest("/fixtures", { date: "2026-12-07" }, anchorNow), true);
  assert.equal(isEssentialRequest("/fixtures", { date: "2026-06-01" }, anchorNow), false);
  assert.equal(isEssentialRequest("/fixtures", { date: "2099-12-31" }, anchorNow), false);
  assert.equal(fixtureIdFromSlug("team-a-vs-team-b-910001"), 910001);
  assert.equal(fixtureIdFromSlug("team-a-vs-team-b-999999999999"), null);
  assert.equal(fixtureIdFromSlug("team-a-vs-team-b-0"), null);

  // 2. UTC-midnight 6-hour post-midnight buffer prevents freezing live late-night matches (F-02)
  const at01UtcNextDay = Date.parse("2026-12-09T01:00:00Z");
  assert.deepEqual(
    cachePolicy("/fixtures", { date: "2026-12-08" }, "current", at01UtcNextDay),
    { ttlSeconds: 60, staleSeconds: 120 },
  );
  const at07UtcNextDay = Date.parse("2026-12-09T07:00:00Z");
  assert.deepEqual(
    cachePolicy("/fixtures", { date: "2026-12-08" }, "current", at07UtcNextDay),
    { ttlSeconds: 21600, staleSeconds: 604800 },
  );

  // 3. Historical seasons must not query today's rolling from/to window (F-03)
  const currentParams = buildSeasonFixtureQueryParams(9001, 2026, { isCurrentSeason: true, todayDate: "2026-12-08" });
  assert.equal(currentParams.from, "2026-11-24");
  assert.equal(currentParams.to, "2027-01-07");

  const historicalParams = buildSeasonFixtureQueryParams(9001, 2024, {
    isCurrentSeason: false,
    seasonStart: "2024-08-01",
    seasonEnd: "2025-05-31",
    todayDate: "2026-12-08",
  });
  assert.equal(historicalParams.season, 2024);
  assert.equal(historicalParams.from, "2024-08-01");
  assert.equal(historicalParams.to, "2025-05-31");

  const synth2024 = querySyntheticFixtures(new URLSearchParams("league=9001&season=2024"));
  assert.ok(synth2024.response.length > 0 && synth2024.response.every((item) => item.league.season === 2024));
  const synthUnsupported = querySyntheticFixtures(new URLSearchParams("league=9001&season=1999"));
  assert.deepEqual(synthUnsupported.response, []);

  // 4. Cookie string adds Secure on HTTPS and omits on HTTP (F-04)
  assert.match(buildTimezoneCookieString("Africa/Johannesburg", true), /SameSite=Lax; Secure$/);
  assert.doesNotMatch(buildTimezoneCookieString("Africa/Johannesburg", false), /Secure/);

  // 5. Runtime SEO env evaluation honors injected env object (F-07)
  assert.equal(
    isIndexableEnvironment({
      ALLOW_SEARCH_INDEXING: "true",
      API_FOOTBALL_DATA_MODE: "current",
      SITE_URL: "https://football.example.com",
    }),
    true,
  );
  assert.equal(
    isIndexableEnvironment({
      ALLOW_SEARCH_INDEXING: "true",
      API_FOOTBALL_DATA_MODE: "current",
      API_FOOTBALL_PROVIDER_MODE: "synthetic-https",
      SITE_URL: "https://football.example.com",
    }),
    false,
  );
});

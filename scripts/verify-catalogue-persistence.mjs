import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import mysql from "mysql2/promise";
import { pathToFileURL } from "node:url";
import {
  assertDatabaseStateRestored,
  assertIsolatedScopeCleanBeforeTest,
  assertNoOwnedKeyCollisions,
  assertPrimaryDatabaseUnchanged,
  assertSafeCatalogueCleanupEnvironment,
  captureDatabaseStateSnapshot,
  CatalogueInjectedVerificationError,
  cleanupIsolatedCatalogueArtifacts,
  deriveOwnedCatalogueCacheKeys,
  summarizeSnapshotForReport,
  validateCataloguePersistenceReportJson,
  verifyLiveDatabaseIdentity,
  waitForIsolatedAttemptsSettled,
} from "./lib/catalogue-persistence-cleanup.mjs";
import { acquireInitializedIntegrationConnection } from "./lib/integration-session.mjs";

function strictLoopback(raw, allowedPorts, label) {
  const url = new URL(raw);
  if (
    url.protocol !== "http:"
    || !["127.0.0.1", "localhost"].includes(url.hostname)
    || !allowedPorts.includes(url.port)
    || url.username
    || url.password
    || url.pathname !== "/"
    || url.search
    || url.hash
  ) {
    throw new Error(`${label} must be a plain loopback origin on an approved port (${allowedPorts.join(", ")})`);
  }
  return url;
}

async function safeFetch(url, options = {}) {
  const response = await fetch(url, { ...options, redirect: "manual", signal: AbortSignal.timeout(15_000) });
  if (response.status >= 300 && response.status < 400) {
    throw new Error(`Unexpected redirect during catalogue persistence test: ${response.status}`);
  }
  return response;
}

function parseMode(argv = process.argv.slice(2)) {
  const flag = argv.find((arg) => arg.startsWith("--mode="));
  const mode = flag ? flag.slice("--mode=".length) : "verify";
  if (mode !== "verify" && mode !== "inject-failure") {
    throw new Error(`Unsupported mode "${mode}"; expected --mode=verify or --mode=inject-failure`);
  }
  return mode;
}

async function runVerificationWorkflow({ appUrl, mockUrl, pool, primaryPool, target, mode, env = process.env }) {
  const inFlight = new Set();
  const track = (promise) => {
    inFlight.add(promise);
    return promise.finally(() => inFlight.delete(promise));
  };

  // Derive exact owned canonical cache keys BEFORE dispatching any request
  const ownedKeys = deriveOwnedCatalogueCacheKeys(env, mode);
  const ownedKeySet = new Set(ownedKeys.map((entry) => entry.cacheKey));

  let baseline = null;
  let primaryBaseline = null;
  let primaryAfter = null;
  let dbIdentity = null;
  let midRunSnapshot = null;
  let quiescenceResult = null;
  let cleanupSummary = null;
  let afterCleanupSnapshot = null;
  let verificationResult = null;
  let injectedFailureObserved = false;
  let primaryError = null;
  let cleanupExecuted = false;

  try {
    // 1. Verify live DB identity, snapshot baseline, and reject any pre-existing key or scope collisions
    const baselineConn = await acquireInitializedIntegrationConnection(pool, target, 5);
    try {
      dbIdentity = await verifyLiveDatabaseIdentity(baselineConn, target);
      baseline = await captureDatabaseStateSnapshot(baselineConn);
      assertIsolatedScopeCleanBeforeTest(baseline, target.quotaScope);
      assertNoOwnedKeyCollisions(baseline, ownedKeys);
    } finally {
      baselineConn.release();
    }

    if (primaryPool && target.primaryDatabase) {
      const primaryConn = await acquireInitializedIntegrationConnection(
        primaryPool,
        { ...target, database: target.primaryDatabase },
        5,
      );
      try {
        primaryBaseline = await captureDatabaseStateSnapshot(primaryConn);
      } finally {
        primaryConn.release();
      }
    }

    // 2. Reset synthetic mock counters before measuring catalogue & timezone caching
    const reset = await track(safeFetch(new URL("/__reset", mockUrl), { method: "POST" }));
    assert.equal(reset.status, 200);

    // 3. Cold catalogue request populates countries, leagues, seasons, and timezones
    const cat1 = await track(safeFetch(new URL("/api/catalogue?includeTimezones=true", appUrl)));
    assert.equal(cat1.status, 200);
    const cat1Json = await cat1.json();
    assert.equal(cat1Json.ok, true);
    assert.equal(cat1Json.countries.length, 16);
    assert.equal(cat1Json.competitions.length, 14);
    assert.equal(cat1Json.seasons.length, 4);
    assert.equal(cat1Json.timezones.length, 15);

    const statsAfterCat1 = await (await track(safeFetch(new URL("/__stats", mockUrl)))).json();
    assert.equal(statsAfterCat1.requests["/countries?"], 1);
    assert.equal(statsAfterCat1.requests["/leagues?"], 1);
    assert.equal(statsAfterCat1.requests["/leagues/seasons?"], 1);
    assert.equal(statsAfterCat1.requests["/timezone?"], 1);

    if (mode === "inject-failure") {
      const checkConn = await acquireInitializedIntegrationConnection(pool, target, 5);
      try {
        await waitForIsolatedAttemptsSettled(checkConn, target.quotaScope, { timeoutMs: 5000 });
        midRunSnapshot = await captureDatabaseStateSnapshot(checkConn);
        const persistedOwnedCount = midRunSnapshot.tables.football_provider_cache.keys
          .filter((key) => ownedKeySet.has(key)).length;
        assert.ok(
          persistedOwnedCount >= 4,
          `Injected failure scenario requires >= 4 owned durable cache rows before failure; found ${persistedOwnedCount}`,
        );
        assert.ok(
          (midRunSnapshot.tables.football_api_attempts.scopeCounts[target.quotaScope] ?? 0) >= 4,
          "Injected failure scenario requires durable attempt rows for the isolated scope before failure",
        );
        assert.ok(
          (midRunSnapshot.tables.football_api_usage_daily.scopeCounts[target.quotaScope] ?? 0) >= 1,
          "Injected failure scenario requires durable daily usage rows for the isolated scope before failure",
        );
        assert.ok(
          (midRunSnapshot.tables.football_quota_locks.scopeCounts[target.quotaScope] ?? 0) >= 1,
          "Injected failure scenario requires durable quota lock rows for the isolated scope before failure",
        );
      } finally {
        checkConn.release();
      }
      throw new CatalogueInjectedVerificationError("INJECTED_ASSERTION_FAILURE_AFTER_DURABLE_WRITES");
    }

    // 4. Arbitrary filter combinations must hit persistent cache and add ZERO upstream requests
    for (const query of [
      "/api/catalogue?country=south-africa",
      "/api/catalogue?type=cup&current=true",
      "/api/catalogue?country=nonexistent-random-country-xyz&search=foo",
      "/api/catalogue?includeTimezones=true",
    ]) {
      const res = await track(safeFetch(new URL(query, appUrl)));
      assert.equal(res.status, 200);
    }
    const statsAfterFiltered = await (await track(safeFetch(new URL("/__stats", mockUrl)))).json();
    assert.deepEqual(statsAfterFiltered, statsAfterCat1, "Filtered catalogue queries must not issue extra upstream calls");

    // 5. Invalid, oversized & out-of-window inputs must reject with 400 and add ZERO upstream calls
    assert.equal((await track(safeFetch(new URL("/api/catalogue?type=invalid", appUrl)))).status, 400);
    assert.equal((await track(safeFetch(new URL(`/api/catalogue?country=${"a".repeat(101)}`, appUrl)))).status, 400);
    assert.equal((await track(safeFetch(new URL(`/api/catalogue?search=${"b".repeat(129)}`, appUrl)))).status, 400);
    assert.equal((await track(safeFetch(new URL("/api/fixtures?date=2026-02-30", appUrl)))).status, 400);
    assert.equal((await track(safeFetch(new URL("/api/fixtures?date=2099-12-31", appUrl)))).status, 400);
    assert.equal((await track(safeFetch(new URL("/api/fixtures?timezone=Mars/Olympus", appUrl)))).status, 400);
    const statsAfterInvalid = await (await track(safeFetch(new URL("/__stats", mockUrl)))).json();
    assert.deepEqual(statsAfterInvalid, statsAfterCat1, "Invalid inputs must not issue upstream calls");

    // 6. Competition detail populates /fixtures/rounds + league fixtures in persistent cache
    const leaguePage = await track(safeFetch(new URL("/leagues/synthetic-continental-champions-cup-9001", appUrl)));
    assert.equal(leaguePage.status, 200);
    const statsAfterLeague = await (await track(safeFetch(new URL("/__stats", mockUrl)))).json();
    assert.equal(statsAfterLeague.requests["/fixtures/rounds?dates=true&league=9001&season=2026"], 1);

    const leaguePageWarm = await track(safeFetch(new URL("/leagues/synthetic-continental-champions-cup-9001", appUrl)));
    assert.equal(leaguePageWarm.status, 200);
    const statsAfterLeagueWarm = await (await track(safeFetch(new URL("/__stats", mockUrl)))).json();
    assert.deepEqual(statsAfterLeagueWarm, statsAfterLeague);

    // 7. Shared UTC fixtures support multiple timezones without duplicate upstream calls
    const zaFixtures = await track(safeFetch(new URL("/api/fixtures?date=2026-12-08&timezone=Africa/Johannesburg", appUrl)));
    assert.equal(zaFixtures.status, 200);
    assert.equal((await zaFixtures.json()).count, 22);
    const statsAfterZa = await (await track(safeFetch(new URL("/__stats", mockUrl)))).json();

    const ukFixtures = await track(safeFetch(new URL("/api/fixtures?date=2026-12-08&timezone=Europe/London", appUrl)));
    assert.equal(ukFixtures.status, 200);
    assert.equal((await ukFixtures.json()).count, 22);
    const statsAfterUk = await (await track(safeFetch(new URL("/__stats", mockUrl)))).json();
    assert.deepEqual(statsAfterUk, statsAfterZa, "Europe/London must reuse cached 2026-12-08 UTC fixture dataset");

    // 7b. Phase P2 match-centre overview, lazy H2H persistent cache reuse, and invalid-input rejection
    assert.equal((await track(safeFetch(new URL("/api/matches/0", appUrl)))).status, 400);
    assert.equal((await track(safeFetch(new URL("/api/matches/910001?section=unknown", appUrl)))).status, 400);
    assert.equal((await track(safeFetch(new URL("/api/matches/910001?section=h2h&extra=bad", appUrl)))).status, 400);
    const statsAfterInvalidMatch = await (await track(safeFetch(new URL("/__stats", mockUrl)))).json();
    assert.deepEqual(statsAfterInvalidMatch, statsAfterUk, "Invalid match-centre inputs must not issue upstream calls");

    const matchOverview1 = await track(safeFetch(new URL("/api/matches/910001?section=overview", appUrl)));
    assert.equal(matchOverview1.status, 200);
    const matchOverviewJson = await matchOverview1.json();
    assert.equal(matchOverviewJson.ok, true);
    assert.equal(matchOverviewJson.fixture.id, 910001);
    const coldOverviewDataFetchedAt = matchOverviewJson.freshness?.dataFetchedAt ?? null;
    assert.ok(
      typeof coldOverviewDataFetchedAt === "string" && Number.isFinite(Date.parse(coldOverviewDataFetchedAt)),
      "Cold match overview must return a valid ISO freshness.dataFetchedAt timestamp",
    );
    const statsAfterMatch1 = await (await track(safeFetch(new URL("/__stats", mockUrl)))).json();
    assert.equal(statsAfterMatch1.requests["/fixtures?id=910001"], 1);
    assert.equal(statsAfterMatch1.requests["/fixtures/headtohead?h2h=9201-9202&last=10"], undefined, "Overview must not eagerly fetch H2H");

    const matchH2h1 = await track(safeFetch(new URL("/api/matches/910001?section=h2h", appUrl)));
    assert.equal(matchH2h1.status, 200);
    const matchH2hJson = await matchH2h1.json();
    assert.equal(matchH2hJson.ok, true);
    assert.equal(matchH2hJson.h2h.completedSampleSize, 4);
    assert.equal(matchH2hJson.h2h.unplayedExcludedCount, 1);
    const coldH2hDataFetchedAt = matchH2hJson.freshness?.dataFetchedAt ?? null;
    assert.ok(
      typeof coldH2hDataFetchedAt === "string" && Number.isFinite(Date.parse(coldH2hDataFetchedAt)),
      "Cold match H2H must return a valid ISO freshness.dataFetchedAt timestamp",
    );
    const statsAfterH2h1 = await (await track(safeFetch(new URL("/__stats", mockUrl)))).json();
    assert.equal(statsAfterH2h1.requests["/fixtures/headtohead?h2h=9201-9202&last=10"], 1);

    // Pause briefly so wall-clock apiRespondedAt advances while cached dataFetchedAt must stay identical
    await new Promise((resolve) => setTimeout(resolve, 60));

    // Warm H2H + overview must reuse persistent cache with ZERO extra upstream calls and unchanged dataFetchedAt
    const matchH2hWarm = await track(safeFetch(new URL("/api/matches/910001?section=h2h", appUrl)));
    assert.equal(matchH2hWarm.status, 200);
    const matchH2hWarmJson = await matchH2hWarm.json();
    const matchOverviewWarm = await track(safeFetch(new URL("/api/matches/910001?section=overview", appUrl)));
    assert.equal(matchOverviewWarm.status, 200);
    const matchOverviewWarmJson = await matchOverviewWarm.json();

    assert.equal(
      matchOverviewWarmJson.freshness?.dataFetchedAt,
      coldOverviewDataFetchedAt,
      "Warm match-detail persistent cache read must preserve original cold dataFetchedAt",
    );
    assert.equal(
      matchOverviewWarmJson.freshness?.source,
      "persistent-cache",
      "Warm match-detail read must report freshness.source === persistent-cache",
    );
    assert.notEqual(
      matchOverviewWarmJson.apiRespondedAt,
      matchOverviewJson.apiRespondedAt,
      "Warm match-detail apiRespondedAt must advance independently of cached dataFetchedAt",
    );
    assert.equal(
      matchH2hWarmJson.freshness?.dataFetchedAt,
      coldH2hDataFetchedAt,
      "Warm H2H persistent cache read must preserve original cold dataFetchedAt",
    );
    assert.equal(
      matchH2hWarmJson.freshness?.source,
      "persistent-cache",
      "Warm H2H read must report freshness.source === persistent-cache",
    );

    const statsAfterMatchWarm = await (await track(safeFetch(new URL("/__stats", mockUrl)))).json();
    assert.equal(statsAfterMatchWarm.requests["/fixtures?id=910001"], 1);
    assert.equal(statsAfterMatchWarm.requests["/fixtures/headtohead?h2h=9201-9202&last=10"], 1);

    // 8. Verify persistent owned cache rows, TTLs, and durable quota records directly in MariaDB/MySQL
    const inspectConn = await acquireInitializedIntegrationConnection(pool, target, 5);
    try {
      await waitForIsolatedAttemptsSettled(inspectConn, target.quotaScope, { timeoutMs: 5000 });
      const [rows] = await inspectConn.execute(
        "SELECT cache_key, TIMESTAMPDIFF(SECOND, updated_at, expires_at) ttl_seconds FROM football_provider_cache WHERE expires_at > UTC_TIMESTAMP(6)",
      );
      const ownedRows = rows.filter((row) => ownedKeySet.has(row.cache_key));
      assert.equal(
        ownedRows.length,
        ownedKeys.length,
        `Expected all ${ownedKeys.length} explicitly owned cache keys to be persisted; found ${ownedRows.length}`,
      );
      const longRefRows = ownedRows.filter((row) => Number(row.ttl_seconds) >= 86_000);
      assert.ok(longRefRows.length >= 4, `Expected >= 4 long-TTL reference rows (>= 86000s); found ${longRefRows.length}`);

      midRunSnapshot = await captureDatabaseStateSnapshot(inspectConn);
      assert.ok(
        (midRunSnapshot.tables.football_api_attempts.scopeCounts[target.quotaScope] ?? 0) >= ownedKeys.length,
        "Expected durable attempt rows under isolated catalogue quota scope",
      );
      assert.ok(
        (midRunSnapshot.tables.football_api_usage_daily.scopeCounts[target.quotaScope] ?? 0) >= 1,
        "Expected durable daily usage row under isolated catalogue quota scope",
      );
      assert.ok(
        (midRunSnapshot.tables.football_quota_locks.scopeCounts[target.quotaScope] ?? 0) >= 1,
        "Expected durable quota lock row under isolated catalogue quota scope",
      );

      verificationResult = {
        ownedKeysVerified: ownedRows.length,
        longReferenceTtlRows: longRefRows.length,
        providerRequests: statsAfterMatchWarm.requests,
        matchDetailCacheReuse: {
          fixtureId: 910001,
          coldProviderCount: statsAfterMatch1.requests["/fixtures?id=910001"],
          warmProviderCount: statsAfterMatchWarm.requests["/fixtures?id=910001"],
          coldDataFetchedAt: coldOverviewDataFetchedAt,
          warmDataFetchedAt: matchOverviewWarmJson.freshness?.dataFetchedAt ?? null,
          preservedDataFetchedAt: matchOverviewWarmJson.freshness?.dataFetchedAt === coldOverviewDataFetchedAt,
          warmSource: matchOverviewWarmJson.freshness?.source ?? null,
        },
        h2hCacheReuse: {
          h2hPair: "9201-9202",
          coldProviderCount: statsAfterH2h1.requests["/fixtures/headtohead?h2h=9201-9202&last=10"],
          warmProviderCount: statsAfterMatchWarm.requests["/fixtures/headtohead?h2h=9201-9202&last=10"],
          coldDataFetchedAt: coldH2hDataFetchedAt,
          warmDataFetchedAt: matchH2hWarmJson.freshness?.dataFetchedAt ?? null,
          preservedDataFetchedAt: matchH2hWarmJson.freshness?.dataFetchedAt === coldH2hDataFetchedAt,
          warmSource: matchH2hWarmJson.freshness?.source ?? null,
        },
      };
    } finally {
      inspectConn.release();
    }
  } catch (error) {
    if (mode === "inject-failure" && error instanceof CatalogueInjectedVerificationError) {
      injectedFailureObserved = true;
    } else {
      primaryError = error;
    }
  } finally {
    // Wait for every tracked HTTP request to complete before checking quiescence
    if (inFlight.size > 0) {
      await Promise.allSettled([...inFlight]);
    }

    if (baseline) {
      let cleanupError = null;
      const cleanupConn = await acquireInitializedIntegrationConnection(pool, target, 5);
      try {
        await verifyLiveDatabaseIdentity(cleanupConn, target);
        // Fail closed: if durable attempts do not settle before deadline, throw and refuse cleanup
        quiescenceResult = await waitForIsolatedAttemptsSettled(cleanupConn, target.quotaScope, { timeoutMs: 5000 });
        cleanupSummary = await cleanupIsolatedCatalogueArtifacts(cleanupConn, {
          ownedCacheKeys: ownedKeys,
          quotaScope: target.quotaScope,
        });
        cleanupExecuted = true;
        afterCleanupSnapshot = await captureDatabaseStateSnapshot(cleanupConn);
        assertDatabaseStateRestored(baseline, afterCleanupSnapshot, {
          quotaScope: target.quotaScope,
          ownedCacheKeys: ownedKeys,
        });
      } catch (err) {
        cleanupError = err;
      } finally {
        cleanupConn.release();
      }

      if (cleanupError) {
        if (!primaryError) primaryError = cleanupError;
        else {
          console.error("Catalogue persistence cleanup/quiescence also failed after primary error:", cleanupError);
        }
      }
    }

    if (primaryPool && primaryBaseline && target.primaryDatabase) {
      const primaryConn = await acquireInitializedIntegrationConnection(
        primaryPool,
        { ...target, database: target.primaryDatabase },
        5,
      );
      try {
        primaryAfter = await captureDatabaseStateSnapshot(primaryConn);
        assertPrimaryDatabaseUnchanged(primaryBaseline, primaryAfter, target.primaryDatabase);
      } catch (err) {
        if (!primaryError) primaryError = err;
      } finally {
        primaryConn.release();
      }
    }
  }

  if (primaryError) throw primaryError;
  if (mode === "inject-failure") {
    assert.equal(injectedFailureObserved, true, "Injected failure mode must observe the explicit injected failure");
  }

  const report = {
    ok: true,
    mode,
    engine: target.engine,
    catalogueDatabase: dbIdentity.database,
    primaryDatabaseVerifiedUnchanged: Boolean(primaryBaseline && primaryAfter),
    primaryDatabase: target.primaryDatabase,
    quotaScope: target.quotaScope,
    ownedCacheKeyLabels: ownedKeys.map((entry) => entry.label),
    ownedCacheKeys: ownedKeys.map(({ label, cacheKey }) => ({ label, cacheKey })),
    injectedFailureObserved,
    quiescence: quiescenceResult,
    cleanupExecuted,
    ...(verificationResult ?? {}),
    cleanup: cleanupSummary,
    before: summarizeSnapshotForReport(baseline, target.quotaScope),
    peak: midRunSnapshot ? summarizeSnapshotForReport(midRunSnapshot, target.quotaScope) : null,
    after: summarizeSnapshotForReport(afterCleanupSnapshot, target.quotaScope),
  };
  validateCataloguePersistenceReportJson(JSON.stringify(report), mode, env);
  return report;
}

async function main() {
  const argv = process.argv.slice(2);
  const validateFlag = argv.find((arg) => arg.startsWith("--validate-report="));
  if (validateFlag) {
    const expectedMode = validateFlag.slice("--validate-report=".length);
    const reportPath = argv.find((arg) => !arg.startsWith("--"));
    if (!reportPath) {
      throw new Error("Usage: node scripts/verify-catalogue-persistence.mjs --validate-report=<verify|inject-failure> <report.json>");
    }
    const raw = readFileSync(reportPath, "utf8");
    validateCataloguePersistenceReportJson(raw, expectedMode);
    return;
  }

  const mode = parseMode(argv);
  const target = assertSafeCatalogueCleanupEnvironment(process.env, "catalogue persistence verification");
  const appUrl = strictLoopback(
    process.env.MARIADB_VERIFY_APP_URL ?? "http://127.0.0.1:3215",
    ["3215"],
    "Application URL",
  );
  const mockUrl = strictLoopback(
    process.env.MARIADB_LOAD_MOCK_URL ?? "http://127.0.0.1:4310",
    ["4310"],
    "Mock URL",
  );

  const pool = mysql.createPool({
    host: target.host,
    port: Number(process.env.MYSQL_PORT ?? 3306),
    database: target.database,
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    connectionLimit: 4,
    timezone: "Z",
    dateStrings: true,
    decimalNumbers: true,
  });

  const primaryPool = target.primaryDatabase
    ? mysql.createPool({
        host: target.host,
        port: Number(process.env.MYSQL_PORT ?? 3306),
        database: target.primaryDatabase,
        user: process.env.MYSQL_USER,
        password: process.env.MYSQL_PASSWORD,
        connectionLimit: 2,
        timezone: "Z",
        dateStrings: true,
        decimalNumbers: true,
      })
    : null;

  try {
    const report = await runVerificationWorkflow({ appUrl, mockUrl, pool, primaryPool, target, mode });
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await pool.end();
    if (primaryPool) await primaryPool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}

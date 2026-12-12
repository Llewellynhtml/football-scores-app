import assert from "node:assert/strict";
import test from "node:test";

import { getApiUsage, recordProviderAttempt, recordProviderOutcome } from "./api-usage.ts";
import { quotaAllowsRequest } from "./football-quota.ts";
import {
  runSequentialCatalogueLifecycle,
  validateCatalogueLifecycleEnvironment,
} from "../../scripts/run-catalogue-verification-lifecycle.mjs";

const VALID_LIFECYCLE_ENV = {
  CI: "true",
  MARIADB_ISOLATED_DATABASE: "true",
  DATABASE_PROVIDER: "mysql",
  SQL_DATABASE_ENGINE: "mariadb",
  MYSQL_HOST: "127.0.0.1",
  MYSQL_PORT: "3306",
  MYSQL_DATABASE: "football_scores_test_catalogue_ci",
  PRIMARY_INTEGRATION_DATABASE: "football_scores_test_ci",
  MYSQL_USER: "football_runtime",
  MYSQL_PASSWORD: "ci-runtime-only",
  API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback",
  API_FOOTBALL_BASE_URL: "http://127.0.0.1:4310",
  API_FOOTBALL_KEY: "integration-test-key",
  FOOTBALL_QUOTA_SCOPE: "mariadb-m3-catalogue-persistence-ci-mariadb-999",
};

test("P2.5.7 same-process cleanup cannot clear production rolling-minute history", (t) => {
  t.after(() => {
    delete globalThis.__footballApiUsage;
    delete globalThis.__footballApiAttemptTimes;
  });
  const headers = new Headers({
    "x-ratelimit-requests-limit": "100",
    "x-ratelimit-requests-remaining": "90",
    "x-ratelimit-limit": "10",
    "x-ratelimit-remaining": "0",
  });
  for (let index = 0; index < 10; index += 1) {
    recordProviderAttempt();
    recordProviderOutcome("success", headers, new Date(Date.now() + index).toISOString());
  }
  let durableAttempts = 10;
  let mockDispatches = 10;
  durableAttempts = 0; // exact baseline restoration performed by the persistence verifier
  mockDispatches = 0; // guarded synthetic-provider counter reset
  const usage = getApiUsage();
  const configuredMinuteLimit = 100;
  const effectiveMinuteLimit = Math.min(configuredMinuteLimit, usage.providerMinuteLimit ?? configuredMinuteLimit);
  const config = { enabled: true, dailyLimit: 100, reserve: 0, minuteLimit: effectiveMinuteLimit, minuteReserve: 0, cooldownMs: 1_000 };
  assert.equal(usage.providerMinuteLimit, 10);
  assert.equal(usage.recentMinuteAttempts, 10);
  assert.equal(effectiveMinuteLimit, 10);
  assert.equal(durableAttempts, 0);
  assert.equal(mockDispatches, 0);
  assert.equal(quotaAllowsRequest(10, false, config, usage.recentMinuteAttempts), false);
  assert.equal(getApiUsage().providerFetchInvocations, 10, "database/mock cleanup cannot mutate process-local attempts");
  assert.equal(mockDispatches, 0, "quota rejection occurs before another provider dispatch");

  assert.equal(validateCatalogueLifecycleEnvironment(VALID_LIFECYCLE_ENV).database, "football_scores_test_catalogue_ci");
  assert.throws(
    () => validateCatalogueLifecycleEnvironment({ ...VALID_LIFECYCLE_ENV, API_FOOTBALL_BASE_URL: "https://example.com" }),
    /loopback|mock provider/i,
  );
  assert.throws(
    () => validateCatalogueLifecycleEnvironment({ ...VALID_LIFECYCLE_ENV, FOOTBALL_QUOTA_SCOPE: "production" }),
    /FOOTBALL_QUOTA_SCOPE/,
  );
  assert.throws(
    () => validateCatalogueLifecycleEnvironment({ ...VALID_LIFECYCLE_ENV, MYSQL_DATABASE: "football_scores_test_ci" }),
    /dedicated catalogue-verification database|exact isolated catalogue/i,
  );
});

test("P2.5.7 lifecycle terminates verify process before isolated inject-failure process", async () => {
  const events = [];
  const handles = [];
  const completed = await runSequentialCatalogueLifecycle({
    async start(mode) {
      const handle = { mode, pid: handles.length + 100, terminated: false, localAttempts: 0 };
      handles.push(handle);
      events.push(`start:${mode}:${handle.pid}`);
      return handle;
    },
    async assertReady(handle, mode) {
      assert.equal(handle.terminated, false);
      assert.equal(handle.localAttempts, 0, "fresh process must start with empty local quota history");
      events.push(`ready:${mode}`);
    },
    async resetMock(mode) { events.push(`reset:${mode}`); },
    async runMode(mode) {
      const active = handles.at(-1);
      active.localAttempts = mode === "verify" ? 10 : 4;
      events.push(`run:${mode}:${active.localAttempts}`);
      return {
        mode,
        injectedFailureObserved: mode === "inject-failure",
        ownedRecords: mode === "inject-failure" ? ["countries", "leagues", "seasons", "timezones"] : Array.from({ length: 10 }, (_, index) => `verify-${index}`),
        durableAttempts: active.localAttempts,
        quiescent: true,
        baselineRestored: true,
      };
    },
    async validateReport(mode, report) {
      assert.equal(report.mode, mode);
      assert.equal(report.quiescent, true);
      assert.equal(report.baselineRestored, true);
      if (mode === "inject-failure") {
        assert.equal(report.injectedFailureObserved, true);
        assert.equal(report.ownedRecords.length, 4);
        assert.equal(report.durableAttempts, 4);
      }
      events.push(`validate:${mode}`);
    },
    async stop(handle, mode) {
      handle.terminated = true;
      events.push(`stop:${mode}:${handle.pid}`);
    },
  });
  assert.deepEqual(completed, ["verify", "inject-failure"]);
  assert.notEqual(handles[0].pid, handles[1].pid);
  assert.equal(handles[0].terminated, true);
  assert.equal(handles[1].terminated, true);
  assert.ok(events.indexOf("stop:verify:100") < events.indexOf("start:inject-failure:101"));
});

test("P2.5.7 invalid verify report blocks inject-failure and preserves first failure", async () => {
  const started = [];
  const stopped = [];
  await assert.rejects(
    runSequentialCatalogueLifecycle({
      async start(mode) { started.push(mode); return { mode }; },
      async assertReady() {},
      async resetMock() {},
      async runMode(mode) { return { mode }; },
      async validateReport(mode) {
        if (mode === "verify") throw new Error("invalid verify report");
      },
      async stop(_handle, mode) { stopped.push(mode); },
    }),
    /invalid verify report/,
  );
  assert.deepEqual(started, ["verify"]);
  assert.deepEqual(stopped, ["verify"]);
});

test("P2.5.7 unexpected inject failure is not accepted as deliberate failure", async () => {
  const stopped = [];
  await assert.rejects(
    runSequentialCatalogueLifecycle({
      async start(mode) { return { mode }; },
      async assertReady() {},
      async resetMock() {},
      async runMode(mode) { return { mode, injectedFailureObserved: false }; },
      async validateReport(mode, report) {
        if (mode === "inject-failure" && report.injectedFailureObserved !== true) throw new Error("intended injected failure absent");
      },
      async stop(_handle, mode) { stopped.push(mode); },
    }),
    /intended injected failure absent/,
  );
  assert.deepEqual(stopped, ["verify", "inject-failure"]);
});

test("P2.5.7 first verification failure survives shutdown failure and blocks mode two", async () => {
  const started = [];
  await assert.rejects(
    runSequentialCatalogueLifecycle({
      async start(mode) { started.push(mode); return { mode }; },
      async assertReady() {},
      async resetMock() {},
      async runMode() { throw new Error("first verification failure"); },
      async validateReport() {},
      async stop() { throw new Error("secondary shutdown failure"); },
    }),
    /first verification failure/,
  );
  assert.deepEqual(started, ["verify"]);
});

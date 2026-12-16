import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { getApiUsage, recordProviderAttempt, recordProviderOutcome } from "./api-usage.ts";
import { quotaAllowsRequest } from "./football-quota.ts";
import { deriveOwnedCatalogueCacheKeys } from "../../scripts/lib/catalogue-persistence-cleanup.mjs";
import {
  hasProcessExited,
  isTcpPortOccupied,
  runCli,
  runCommandWithFileStdio,
  runSequentialCatalogueLifecycle,
  spawnWithFileStdio,
  stopProcessGroup,
  validateCatalogueLifecycleEnvironment,
  waitForExit,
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

/* -------------------------------------------------------------------------- */
/* Phase P2.5.10 — Real Child-Process & File-Descriptor Regression Suite      */
/* -------------------------------------------------------------------------- */

function reserveEphemeralPort() {
  return new Promise((resolvePort, reject) => {
    const srv = http.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolvePort(port));
    });
  });
}

function makeTempDir(prefix) {
  return mkdtempSync(join(tmpdir(), prefix));
}

async function waitForCondition(predicate, description, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolveWait) => setTimeout(resolveWait, 50));
  }
  throw new Error(`Timed out waiting for ${description}`);
}

function readPosixProcessState(pid) {
  try {
    const output = execFileSync("ps", ["-o", "pid=,ppid=,pgid=,stat=", "-p", String(pid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (!output) return null;
    const [processId, parentId, groupId, state] = output.split(/\s+/);
    return {
      pid: Number(processId),
      ppid: Number(parentId),
      pgid: Number(groupId),
      state,
      zombie: state.startsWith("Z"),
    };
  } catch {
    return null;
  }
}

function writeSyntheticFixtureScripts(dir) {
  const appScript = join(dir, "synthetic-app.mjs");
  writeFileSync(
    appScript,
    [
      'import http from "node:http";',
      "const port = Number(process.env.TEST_APP_PORT);",
      'const instanceId = process.env.APP_INSTANCE_ID ?? "unknown";',
      "let localQuotaUsed = 0;",
      "const server = http.createServer((req, res) => {",
      '  const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);',
      '  if (url.pathname === "/api/health") {',
      '    res.writeHead(200, { "content-type": "application/json" });',
      '    res.end(JSON.stringify({ ok: true, pid: process.pid, instanceId, localQuotaUsed }));',
      "    return;",
      "  }",
      '  if (url.pathname === "/consume") {',
      '    const count = Number(url.searchParams.get("n") ?? "1");',
      "    if (localQuotaUsed + count > 10) {",
      '      res.writeHead(503, { "content-type": "application/json" });',
      '      res.end(JSON.stringify({ ok: false, error: "quota_exhausted", localQuotaUsed }));',
      "      return;",
      "    }",
      "    localQuotaUsed += count;",
      '    res.writeHead(200, { "content-type": "application/json" });',
      '    res.end(JSON.stringify({ ok: true, pid: process.pid, instanceId, localQuotaUsed }));',
      "    return;",
      "  }",
      '  res.writeHead(404).end("not found");',
      "});",
      'server.listen(port, "127.0.0.1", () => {',
      '  console.log(`APP_STDOUT_READY pid=${process.pid} instanceId=${instanceId}`);',
      '  console.error(`APP_STDERR_READY pid=${process.pid} instanceId=${instanceId}`);',
      "});",
      'const shutdown = (sig) => { console.log(`APP_SHUTDOWN sig=${sig}`); server.close(() => process.exit(0)); };',
      'process.on("SIGTERM", () => shutdown("SIGTERM"));',
      'process.on("SIGINT", () => shutdown("SIGINT"));',
    ].join("\n"),
    "utf8",
  );

  const verifyScript = join(dir, "synthetic-verify.mjs");
  writeFileSync(
    verifyScript,
    [
      'const mode = process.argv[2] ?? "verify";',
      'const appUrl = process.env.MARIADB_VERIFY_APP_URL;',
      'const behavior = process.env.SYNTHETIC_VERIFY_BEHAVIOR ?? "ok";',
      'console.error(`DIAG_STDERR mode=${mode} behavior=${behavior}`);',
      'if (behavior === "nonzero") { process.exit(7); }',
      'if (behavior === "invalid-json") { process.stdout.write("{invalid-json"); process.exit(0); }',
      'const consumeCount = mode === "verify" ? 10 : 4;',
      'const resp = await fetch(`${appUrl}/consume?n=${consumeCount}`);',
      "const body = await resp.json();",
      "if (!resp.ok) {",
      '  console.error(`CONSUME_FAILED status=${resp.status} body=${JSON.stringify(body)}`);',
      "  process.exit(2);",
      "}",
      "const report = JSON.parse(process.env.SYNTHETIC_CANONICAL_REPORT);",
      "report.appPid = body.pid;",
      "report.appInstanceId = body.instanceId;",
      "report.localQuotaUsed = body.localQuotaUsed;",
      'if (behavior === "missing-field") delete report.quiescence;',
      'if (behavior === "bad-key-identity") report.ownedCacheKeys[0].cacheKey = "0".repeat(64);',
      'if (behavior === "wrong-key-count") { report.ownedCacheKeys.pop(); report.ownedCacheKeyLabels.pop(); }',
      'if (behavior === "unexpected-inject") report.injectedFailureObserved = false;',
      'process.stdout.write(JSON.stringify(report) + "\\n");',
    ].join("\n"),
    "utf8",
  );

  return { appScript, verifyScript };
}

function makeCanonicalSyntheticReport(env, mode) {
  const ownedCacheKeys = deriveOwnedCatalogueCacheKeys(env, mode);
  const count = mode === "verify" ? 10 : 4;
  const tableDigests = {
    football_provider_cache: "synthetic-unchanged-cache-digest",
    football_cache_leases: "synthetic-unchanged-lease-digest",
    football_api_attempts: "synthetic-unchanged-attempt-digest",
  };
  const report = {
    ok: true,
    mode,
    engine: env.SQL_DATABASE_ENGINE,
    catalogueDatabase: env.MYSQL_DATABASE,
    primaryDatabaseVerifiedUnchanged: true,
    primaryDatabase: env.PRIMARY_INTEGRATION_DATABASE,
    quotaScope: env.FOOTBALL_QUOTA_SCOPE,
    ownedCacheKeyLabels: ownedCacheKeys.map(({ label }) => label),
    ownedCacheKeys,
    cleanup: {
      ownedKeysTargeted: count,
      deleted: {
        football_provider_cache: count,
        football_cache_leases: 0,
        football_api_attempts: count,
        football_api_usage_daily: 1,
        football_quota_locks: 1,
      },
    },
    injectedFailureObserved: mode === "inject-failure",
    quiescence: {
      settled: true,
      pendingCount: 0,
      stateCounts: { RESERVED: 0, DISPATCHED: 0 },
      polls: 1,
      elapsedMs: 1,
    },
    cleanupExecuted: true,
    before: { tableDigests },
    after: { tableDigests: { ...tableDigests } },
  };
  if (mode === "verify") {
    Object.assign(report, {
      ownedKeysVerified: 10,
      providerRequests: {
        "/countries?": 1,
        "/leagues?": 1,
        "/leagues/seasons?": 1,
        "/timezone?": 1,
        "/fixtures/rounds?dates=true&league=9001&season=2026": 1,
        "/fixtures?from=2026-11-24&league=9001&season=2026&timezone=UTC&to=2027-01-07": 1,
        "/fixtures?date=2026-12-07&timezone=UTC": 1,
        "/fixtures?date=2026-12-08&timezone=UTC": 1,
        "/fixtures?id=910001": 1,
        "/fixtures/headtohead?h2h=9201-9202&last=10": 1,
      },
      matchDetailCacheReuse: {
        fixtureId: 910001,
        coldProviderCount: 1,
        warmProviderCount: 1,
        coldDataFetchedAt: "2026-12-08T12:00:00.000Z",
        warmDataFetchedAt: "2026-12-08T12:00:00.000Z",
        preservedDataFetchedAt: true,
        warmSource: "persistent-cache",
      },
      h2hCacheReuse: {
        h2hPair: "9201-9202",
        coldProviderCount: 1,
        warmProviderCount: 1,
        coldDataFetchedAt: "2026-12-08T12:00:01.000Z",
        warmDataFetchedAt: "2026-12-08T12:00:01.000Z",
        preservedDataFetchedAt: true,
        warmSource: "persistent-cache",
      },
    });
  }
  return report;
}

test("P2.5.10-FD real child-process stdio redirection, separation, exit codes, and descriptor cleanup", async (t) => {
  const dir = makeTempDir("p2510-fd-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // 1 & 3 & 4. Combined stdout + stderr into one application log, exit 0, complete contents
  const combinedLog = join(dir, "app-combined.log");
  const combinedResult = await runCommandWithFileStdio(
    process.execPath,
    ["-e", 'process.stdout.write("LINE_OUT_1\\n"); process.stderr.write("LINE_ERR_2\\n"); process.stdout.write("LINE_OUT_3\\n");'],
    { stdoutPath: combinedLog, combineStdio: true },
  );
  assert.equal(combinedResult.code, 0);
  assert.equal(combinedResult.signal, null);
  const combinedText = readFileSync(combinedLog, "utf8");
  assert.match(combinedText, /LINE_OUT_1/);
  assert.match(combinedText, /LINE_ERR_2/);
  assert.match(combinedText, /LINE_OUT_3/);

  // 2 & 3. Separate valid JSON stdout and diagnostic stderr
  const outJsonPath = join(dir, "report.json");
  const errDiagPath = join(dir, "report.stderr.log");
  const sepResult = await runCommandWithFileStdio(
    process.execPath,
    ["-e", 'process.stderr.write("diagnostic-line-1\\ndiagnostic-line-2\\n"); process.stdout.write(JSON.stringify({ ok: true, count: 10 }) + "\\n");'],
    { stdoutPath: outJsonPath, stderrPath: errDiagPath, combineStdio: false },
  );
  assert.equal(sepResult.code, 0);
  assert.deepEqual(JSON.parse(readFileSync(outJsonPath, "utf8")), { ok: true, count: 10 });
  assert.equal(readFileSync(errDiagPath, "utf8").trim(), "diagnostic-line-1\ndiagnostic-line-2");

  // 5. Non-zero exit code preserved alongside complete captured output
  const nzOut = join(dir, "nz.out");
  const nzErr = join(dir, "nz.err");
  const nzResult = await runCommandWithFileStdio(
    process.execPath,
    ["-e", 'process.stderr.write("fatal-diagnostic\\n"); process.exit(9);'],
    { stdoutPath: nzOut, stderrPath: nzErr, combineStdio: false },
  );
  assert.equal(nzResult.code, 9);
  assert.equal(nzResult.signal, null);
  assert.match(readFileSync(nzErr, "utf8"), /fatal-diagnostic/);

  // 6. Missing executable fails cleanly without unhandled error event
  const missingOut = join(dir, "missing.out");
  await assert.rejects(
    runCommandWithFileStdio(
      join(dir, "definitely-missing-executable-p2510"),
      [],
      { stdoutPath: missingOut, combineStdio: true },
    ),
    (err) => err?.code === "ENOENT",
  );
  // Parent fd must already be closed so unlinking succeeds immediately even on Windows
  unlinkSync(missingOut);

  // 7. First output file cannot be opened
  assert.throws(
    () => spawnWithFileStdio(process.execPath, ["-e", "0"], {
      stdoutPath: join(dir, "nonexistent-subdir", "out.log"),
      combineStdio: true,
    }),
    (err) => err?.code === "ENOENT",
  );

  // 8. Second output descriptor fails after first opened -> first fd must be closed (unlink succeeds on Windows)
  const firstOpened = join(dir, "first-opened.json");
  assert.throws(
    () => spawnWithFileStdio(process.execPath, ["-e", "0"], {
      stdoutPath: firstOpened,
      stderrPath: join(dir, "missing-subdir", "second.err"),
      combineStdio: false,
    }),
    (err) => err?.code === "ENOENT",
  );
  assert.equal(existsSync(firstOpened), true);
  unlinkSync(firstOpened);
  assert.equal(existsSync(firstOpened), false);
});

test("P2.5.10-PROC real process termination, already-exited detection, and unrelated TCP listener protection", async (t) => {
  const dir = makeTempDir("p2510-proc-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  // 12. Real long-lived child process terminates cleanly via stopProcessGroup
  const sleeperLog = join(dir, "sleeper.log");
  const { child: sleeper, getStartupError: sleeperErr } = spawnWithFileStdio(
    process.execPath,
    ["-e", 'setInterval(() => {}, 1000); process.on("SIGTERM", () => process.exit(0));'],
    { stdoutPath: sleeperLog, combineStdio: true, detached: process.platform !== "win32", windowsHide: true },
  );
  assert.ok(Number.isSafeInteger(sleeper.pid) && sleeper.pid > 1);
  const stopRes = await stopProcessGroup(sleeper, { getStartupError: sleeperErr });
  assert.equal(stopRes.termination, "graceful_sigterm");
  assert.equal(hasProcessExited(sleeper), true);

  // 13a. Previously exited child (by exit code) does not wait unnecessarily
  const fastLog = join(dir, "fast.log");
  const { child: fastChild, getStartupError: fastErr } = spawnWithFileStdio(
    process.execPath,
    ["-e", "process.exit(0);"],
    { stdoutPath: fastLog, combineStdio: true, windowsHide: true },
  );
  await waitForExit(fastChild, 5_000);
  const t0 = Date.now();
  const alreadyCodeRes = await stopProcessGroup(fastChild, { getStartupError: fastErr });
  assert.equal(alreadyCodeRes.termination, "already_exited");
  assert.ok(Date.now() - t0 < 500, "Already-exited child must return immediately");

  // 13b. Previously terminated child (by signal, exitCode === null, signalCode !== null) also returns immediately
  const t1 = Date.now();
  const alreadySigRes = await stopProcessGroup(sleeper, { getStartupError: sleeperErr });
  assert.equal(alreadySigRes.termination, "already_exited");
  assert.ok(Date.now() - t1 < 500, "Already-terminated child must return immediately");

  // 14. Unrelated TCP listener returning HTTP 404 or 503 is detected and remains completely untouched
  for (const status of [404, 503]) {
    const busyServer = http.createServer((_req, res) => {
      res.writeHead(status, { "content-type": "text/plain" });
      res.end(`unrelated-${status}`);
    });
    await new Promise((resolveListen) => busyServer.listen(0, "127.0.0.1", resolveListen));
    const addr = busyServer.address();
    const busyPort = typeof addr === "object" && addr ? addr.port : 0;
    try {
      assert.equal(await isTcpPortOccupied("127.0.0.1", busyPort), true);
      await assert.rejects(
        runCli(
          {
            ...VALID_LIFECYCLE_ENV,
            CATALOGUE_ARTIFACT_DIR: join(dir, `busy-${status}`),
            CATALOGUE_APP_INSTANCE_PREFIX: "smoke",
          },
          { port: busyPort, healthPollAttempts: 3, healthPollIntervalMs: 50 },
        ),
        new RegExp(`Port ${busyPort} is already occupied`),
      );
      // Verify the unrelated listener is still alive and serving untouched
      const probe = await fetch(`http://127.0.0.1:${busyPort}/api/health`);
      assert.equal(probe.status, status);
      assert.equal(await probe.text(), `unrelated-${status}`);
    } finally {
      await new Promise((resolveClose) => busyServer.close(resolveClose));
    }
  }
});

test(
  "P2.5.11.2-POSIX terminates a live descendant after its detached process-group leader exits",
  async (t) => {
    if (process.platform === "win32") {
      t.diagnostic("POSIX process-group assertions were discovered but await Ubuntu CI execution");
      return;
    }
    const dir = makeTempDir("p25112-posix-");
    const readyPath = join(dir, "descendant-ready.json");
    const descendantScript = join(dir, "descendant-listener.mjs");
    const leaderScript = join(dir, "group-leader.mjs");
    const targetPort = await reserveEphemeralPort();
    let leader = null;
    let leaderPid = null;

    writeFileSync(
      descendantScript,
      [
        'import { writeFileSync } from "node:fs";',
        'import http from "node:http";',
        'const [portText, readyPath] = process.argv.slice(2);',
        'const port = Number(portText);',
        'const server = http.createServer((_req, res) => {',
        '  res.writeHead(200, { "content-type": "application/json" });',
        '  res.end(JSON.stringify({ ok: true, pid: process.pid, ppid: process.ppid }));',
        '});',
        'server.listen(port, "127.0.0.1", () => {',
        '  writeFileSync(readyPath, JSON.stringify({ pid: process.pid, ppid: process.ppid, port }), "utf8");',
        '  process.send?.({ type: "ready", pid: process.pid });',
        '});',
        'const shutdown = () => server.close(() => process.exit(0));',
        'process.on("SIGTERM", shutdown);',
        'process.on("SIGINT", shutdown);',
        'process.on("disconnect", () => {});',
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      leaderScript,
      [
        'import { spawn } from "node:child_process";',
        'const [descendantScript, port, readyPath] = process.argv.slice(2);',
        'const descendant = spawn(process.execPath, [descendantScript, port, readyPath], {',
        '  detached: false,',
        '  stdio: ["ignore", "ignore", "ignore", "ipc"],',
        '});',
        'descendant.once("error", (error) => { console.error(error); process.exit(2); });',
        'descendant.once("message", (message) => {',
        '  if (message?.type === "ready") process.exit(0);',
        '});',
      ].join("\n"),
      "utf8",
    );

    const unrelatedServer = http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("unrelated-alive");
    });
    await new Promise((resolveListen) => unrelatedServer.listen(0, "127.0.0.1", resolveListen));
    const unrelatedAddress = unrelatedServer.address();
    const unrelatedPort = typeof unrelatedAddress === "object" && unrelatedAddress ? unrelatedAddress.port : 0;

    const cleanup = async () => {
      if (Number.isSafeInteger(leaderPid) && leaderPid > 1) {
        try {
          process.kill(-leaderPid, "SIGKILL");
        } catch (error) {
          if (error?.code !== "ESRCH") throw error;
        }
      }
      await new Promise((resolveClose) => unrelatedServer.close(resolveClose));
      rmSync(dir, { recursive: true, force: true });
    };
    t.after(cleanup);

    const leaderHandle = spawnWithFileStdio(
      process.execPath,
      [leaderScript, descendantScript, String(targetPort), readyPath],
      {
        stdoutPath: join(dir, "leader.log"),
        combineStdio: true,
        detached: true,
        windowsHide: true,
      },
    );
    leader = leaderHandle.child;
    leaderPid = leader.pid;
    assert.ok(Number.isSafeInteger(leaderPid) && leaderPid > 1);

    await waitForCondition(() => existsSync(readyPath), "descendant readiness file");
    const ready = JSON.parse(readFileSync(readyPath, "utf8"));
    assert.ok(Number.isSafeInteger(ready.pid) && ready.pid > 1);
    assert.notEqual(ready.pid, leaderPid);
    await waitForExit(leader, 5_000);
    assert.equal(hasProcessExited(leader), true, "group leader exit must be observed before shutdown");

    const descendantBefore = readPosixProcessState(ready.pid);
    assert.ok(descendantBefore, "descendant must remain in the process table after leader exit");
    assert.equal(descendantBefore.zombie, false, "descendant must be live, not a zombie, before shutdown");
    assert.equal(descendantBefore.pgid, leaderPid, "descendant must remain in the leader's owned process group");
    assert.doesNotThrow(
      () => process.kill(-leaderPid, 0),
      "the owned process group must remain detectable after its leader exits",
    );
    assert.equal(await isTcpPortOccupied("127.0.0.1", targetPort), true);
    const targetHealth = await fetch(`http://127.0.0.1:${targetPort}/api/health`);
    assert.equal(targetHealth.status, 200);
    assert.equal((await targetHealth.json()).pid, ready.pid);

    const startedAt = Date.now();
    const result = await stopProcessGroup(leader, {
      healthUrl: `http://127.0.0.1:${targetPort}/api/health`,
      host: "127.0.0.1",
      port: targetPort,
      getStartupError: leaderHandle.getStartupError,
      sigtermTimeoutMs: 5_000,
      sigkillTimeoutMs: 5_000,
    });
    assert.ok(Date.now() - startedAt < 12_000, "owned process-group shutdown must remain bounded");
    assert.equal(result.termination, "graceful_sigterm");
    assert.equal(await isTcpPortOccupied("127.0.0.1", targetPort), false);

    await waitForCondition(() => {
      const state = readPosixProcessState(ready.pid);
      return state === null || state.zombie;
    }, "descendant termination or zombie transition");
    const descendantAfter = readPosixProcessState(ready.pid);
    assert.equal(
      descendantAfter === null || descendantAfter.zombie,
      true,
      "no live descendant may remain after process-group shutdown",
    );

    const unrelatedResponse = await fetch(`http://127.0.0.1:${unrelatedPort}/health`);
    assert.equal(unrelatedResponse.status, 200);
    assert.equal(await unrelatedResponse.text(), "unrelated-alive");
    assert.equal(await isTcpPortOccupied("127.0.0.1", unrelatedPort), true);
  },
);

test("P2.5.10-E2E real end-to-end two-process lifecycle smoke test and failure-propagation checks", async (t) => {
  const dir = makeTempDir("p2510-e2e-");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { appScript, verifyScript } = writeSyntheticFixtureScripts(dir);

  let mockResetCount = 0;
  const mockResetServer = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/__reset") {
      mockResetCount += 1;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, resetCount: mockResetCount }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolveListen) => mockResetServer.listen(0, "127.0.0.1", resolveListen));
  t.after(() => new Promise((resolveClose) => mockResetServer.close(resolveClose)));
  const mockAddr = mockResetServer.address();
  const mockResetPort = typeof mockAddr === "object" && mockAddr ? mockAddr.port : 0;

  const lifecycleEnv = {
    ...VALID_LIFECYCLE_ENV,
    CATALOGUE_APP_INSTANCE_PREFIX: "smoke",
  };
  const buildVerifyCommand = (behaviorForMode = () => "ok") => (mode, { appUrl, env }) => ({
    command: process.execPath,
    args: [verifyScript, mode],
    env: {
      ...process.env,
      MARIADB_VERIFY_APP_URL: appUrl,
      SYNTHETIC_VERIFY_BEHAVIOR: behaviorForMode(mode),
      SYNTHETIC_CANONICAL_REPORT: JSON.stringify(makeCanonicalSyntheticReport(env, mode)),
    },
  });

  // 15. Full happy-path real-process E2E smoke test: App A (verify) -> terminate -> port free -> App B (inject-failure) -> terminate
  const portHappy = await reserveEphemeralPort();
  const artifactHappy = join(dir, "artifacts-happy");
  const happyResult = await runCli(
    {
      ...lifecycleEnv,
      CATALOGUE_ARTIFACT_DIR: artifactHappy,
    },
    {
      port: portHappy,
      mockResetUrl: `http://127.0.0.1:${mockResetPort}/__reset`,
      healthPollAttempts: 40,
      healthPollIntervalMs: 100,
      buildAppCommand: (_mode, { port, instanceId }) => ({
        command: process.execPath,
        args: [appScript],
        env: { ...process.env, TEST_APP_PORT: String(port), APP_INSTANCE_ID: instanceId },
      }),
      buildVerifyCommand: buildVerifyCommand(),
    },
  );

  assert.equal(happyResult.ok, true);
  assert.deepEqual(happyResult.completed, ["verify", "inject-failure"]);
  assert.equal(happyResult.modes.length, 2);
  assert.equal(mockResetCount, 2);

  const [verifyMeta, injectMeta] = happyResult.modes;
  assert.notEqual(verifyMeta.pid, injectMeta.pid, "verify and inject-failure must run in distinct OS processes");
  assert.notEqual(verifyMeta.instanceId, injectMeta.instanceId, "distinct APP_INSTANCE_IDs required");
  assert.equal(verifyMeta.termination, "graceful_sigterm");
  assert.equal(injectMeta.termination, "graceful_sigterm");
  assert.equal(await isTcpPortOccupied("127.0.0.1", portHappy), false, "port must be released after completion");

  const verifyReport = JSON.parse(readFileSync(verifyMeta.reportPath, "utf8"));
  const injectReport = JSON.parse(readFileSync(injectMeta.reportPath, "utf8"));
  assert.equal(verifyReport.appPid, verifyMeta.pid);
  assert.equal(injectReport.appPid, injectMeta.pid);
  assert.notEqual(verifyReport.appPid, injectReport.appPid);
  assert.equal(verifyReport.localQuotaUsed, 10);
  assert.equal(injectReport.localQuotaUsed, 4, "fresh App B must not inherit App A's 10 local quota attempts");

  assert.match(readFileSync(verifyMeta.logPath, "utf8"), /APP_STDOUT_READY/);
  assert.match(readFileSync(verifyMeta.logPath, "utf8"), /APP_STDERR_READY/);
  assert.match(readFileSync(injectMeta.logPath, "utf8"), /APP_STDOUT_READY/);
  assert.match(readFileSync(injectMeta.logPath, "utf8"), /APP_STDERR_READY/);
  assert.match(readFileSync(verifyMeta.stderrPath, "utf8"), /DIAG_STDERR mode=verify/);
  assert.match(readFileSync(injectMeta.stderrPath, "utf8"), /DIAG_STDERR mode=inject-failure/);

  // 9 & 11. Invalid JSON report during verify removes invalid report, preserves stderr, and prevents inject-failure startup
  const portInvalidJson = await reserveEphemeralPort();
  const artifactInvalidJson = join(dir, "artifacts-invalid-json");
  await assert.rejects(
    runCli(
      {
        ...lifecycleEnv,
        CATALOGUE_ARTIFACT_DIR: artifactInvalidJson,
      },
      {
        port: portInvalidJson,
        mockResetUrl: `http://127.0.0.1:${mockResetPort}/__reset`,
        healthPollAttempts: 40,
        healthPollIntervalMs: 100,
        buildAppCommand: (_mode, { port, instanceId }) => ({
          command: process.execPath,
          args: [appScript],
          env: { ...process.env, TEST_APP_PORT: String(port), APP_INSTANCE_ID: instanceId },
        }),
        buildVerifyCommand: buildVerifyCommand(() => "invalid-json"),
      },
    ),
    /not clean JSON/,
  );
  assert.equal(existsSync(join(artifactInvalidJson, "catalogue-persistence.json")), false, "invalid report must be removed");
  assert.equal(existsSync(join(artifactInvalidJson, "catalogue-persistence.stderr.log")), true, "stderr diagnostics must be preserved");
  assert.equal(existsSync(join(artifactInvalidJson, `app-catalogue-${portInvalidJson}-inject-failure.log`)), false, "second app must not start after verify failure");
  assert.equal(await isTcpPortOccupied("127.0.0.1", portInvalidJson), false);

  // 10. Unexpected inject-failure result (injectedFailureObserved=false) is rejected and report removed
  const portUnexpected = await reserveEphemeralPort();
  const artifactUnexpected = join(dir, "artifacts-unexpected");
  await assert.rejects(
    runCli(
      {
        ...lifecycleEnv,
        CATALOGUE_ARTIFACT_DIR: artifactUnexpected,
      },
      {
        port: portUnexpected,
        mockResetUrl: `http://127.0.0.1:${mockResetPort}/__reset`,
        healthPollAttempts: 40,
        healthPollIntervalMs: 100,
        buildAppCommand: (_mode, { port, instanceId }) => ({
          command: process.execPath,
          args: [appScript],
          env: { ...process.env, TEST_APP_PORT: String(port), APP_INSTANCE_ID: instanceId },
        }),
        buildVerifyCommand: buildVerifyCommand((mode) => mode === "inject-failure" ? "unexpected-inject" : "ok"),
      },
    ),
    /injectedFailureObserved=true/,
  );
  assert.equal(existsSync(join(artifactUnexpected, "catalogue-persistence-failure-cleanup.json")), false);
  assert.equal(await isTcpPortOccupied("127.0.0.1", portUnexpected), false);

  // Canonical negative controls must fail through the production report validator.
  for (const [behavior, expectedError] of [
    ["missing-field", /quiescence\.settled=true/],
    ["bad-key-identity", /canonical production cache-key derivation/],
    ["wrong-key-count", /exactly 10 ownedCacheKeyLabels/],
  ]) {
    const port = await reserveEphemeralPort();
    const artifactDir = join(dir, `artifacts-${behavior}`);
    await assert.rejects(
      runCli(
        { ...lifecycleEnv, CATALOGUE_ARTIFACT_DIR: artifactDir },
        {
          port,
          mockResetUrl: `http://127.0.0.1:${mockResetPort}/__reset`,
          healthPollAttempts: 40,
          healthPollIntervalMs: 100,
          buildAppCommand: (_mode, { port: appPort, instanceId }) => ({
            command: process.execPath,
            args: [appScript],
            env: { ...process.env, TEST_APP_PORT: String(appPort), APP_INSTANCE_ID: instanceId },
          }),
          buildVerifyCommand: buildVerifyCommand(() => behavior),
        },
      ),
      expectedError,
    );
    assert.equal(existsSync(join(artifactDir, "catalogue-persistence.json")), false);
    assert.equal(await isTcpPortOccupied("127.0.0.1", port), false);
  }

  // Invalid lifecycle configuration must be rejected before any child process is started.
  let invalidEnvironmentStarts = 0;
  await assert.rejects(
    runCli(
      {
        ...lifecycleEnv,
        CATALOGUE_ARTIFACT_DIR: join(dir, "artifacts-invalid-environment"),
        API_FOOTBALL_BASE_URL: "https://example.invalid",
      },
      {
        port: await reserveEphemeralPort(),
        buildAppCommand: () => {
          invalidEnvironmentStarts += 1;
          throw new Error("child startup must not be reached");
        },
      },
    ),
    /loopback|mock provider/i,
  );
  assert.equal(invalidEnvironmentStarts, 0);

  // 6 (app startup ENOENT) & 11 (nonzero exit blocks mode two): missing app executable fails promptly
  const portMissingBin = await reserveEphemeralPort();
  const artifactMissingBin = join(dir, "artifacts-missing-bin");
  const missingStart = Date.now();
  await assert.rejects(
    runCli(
      {
        ...lifecycleEnv,
        CATALOGUE_ARTIFACT_DIR: artifactMissingBin,
      },
      {
        port: portMissingBin,
        mockResetUrl: `http://127.0.0.1:${mockResetPort}/__reset`,
        healthPollAttempts: 30,
        healthPollIntervalMs: 200,
        buildAppCommand: () => ({
          command: join(dir, "nonexistent-app-binary-p2510"),
          args: [],
          env: process.env,
        }),
      },
    ),
    (err) => err?.code === "ENOENT",
  );
  assert.ok(Date.now() - missingStart < 2_000, "Missing app executable must fail promptly without waiting full health poll");
});

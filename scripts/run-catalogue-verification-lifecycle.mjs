import { spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { finished } from "node:stream/promises";
import { pathToFileURL } from "node:url";

import {
  assertSafeCatalogueCleanupEnvironment,
  validateCataloguePersistenceReportJson,
} from "./lib/catalogue-persistence-cleanup.mjs";

const MODES = ["verify", "inject-failure"];

function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null) return Promise.resolve(child.exitCode);
  return new Promise((resolveExit, reject) => {
    const timer = setTimeout(() => reject(new Error(`Application did not exit within ${timeoutMs}ms`)), timeoutMs);
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolveExit(code);
    });
  });
}

async function fetchOk(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2_000), cache: "no-store" });
    return response.ok;
  } catch {
    return false;
  }
}

function processGroupExists(pid) {
  if (process.platform === "win32") return false;
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    throw error;
  }
}

async function waitForProcessGroupExit(pid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (processGroupExists(pid)) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  return true;
}

async function waitForHealth(url, attempts = 60) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (await fetchOk(url)) return;
    if (attempt === attempts) throw new Error(`Application did not become healthy at ${url}`);
    await new Promise((resolveWait) => setTimeout(resolveWait, 1_000));
  }
}

async function stopProcessGroup(child, healthUrl) {
  const groupPid = child.pid;
  if (!Number.isSafeInteger(groupPid) || groupPid <= 1) throw new Error("Refusing to terminate an invalid application process group");
  if (child.exitCode === null || processGroupExists(groupPid)) {
    try {
      process.kill(-groupPid, "SIGTERM");
    } catch {
      child.kill("SIGTERM");
    }
    try {
      await waitForExit(child, 10_000);
    } catch {
      try {
        process.kill(-groupPid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
      await waitForExit(child, 5_000);
    }
  }
  if (!(await waitForProcessGroupExit(groupPid, 2_000))) {
    try {
      process.kill(-groupPid, "SIGKILL");
    } catch (error) {
      if (error?.code !== "ESRCH") throw error;
    }
    if (!(await waitForProcessGroupExit(groupPid, 5_000))) {
      throw new Error(`Catalogue application process group ${groupPid} did not terminate`);
    }
  }
  if (await fetchOk(healthUrl)) throw new Error("Terminated catalogue application is still serving port 3215");
}

function runCommand(command, args, options = {}) {
  return new Promise((resolveRun, reject) => {
    const child = spawn(command, args, options);
    child.once("error", reject);
    child.once("exit", (code, signal) => resolveRun({ code: code ?? 1, signal }));
  });
}

export async function runSequentialCatalogueLifecycle(operations) {
  const completed = [];
  for (const mode of MODES) {
    let application;
    let firstError;
    try {
      application = await operations.start(mode);
      await operations.assertReady(application, mode);
      await operations.resetMock(mode);
      const report = await operations.runMode(mode);
      await operations.validateReport(mode, report);
      completed.push(mode);
    } catch (error) {
      firstError = error;
    } finally {
      if (application) {
        try {
          await operations.stop(application, mode);
        } catch (stopError) {
          if (!firstError) firstError = stopError;
        }
      }
    }
    if (firstError) throw firstError;
  }
  return completed;
}

export function validateCatalogueLifecycleEnvironment(env = process.env) {
  const guard = assertSafeCatalogueCleanupEnvironment(env, "catalogue verification lifecycle");
  if (guard.database !== "football_scores_test_catalogue_ci" || guard.primaryDatabase !== "football_scores_test_ci") {
    throw new Error("Catalogue lifecycle requires the exact isolated catalogue and primary CI databases");
  }
  return guard;
}

export async function runCli(env = process.env) {
  const artifactDirInput = env.CATALOGUE_ARTIFACT_DIR?.trim();
  const artifactDir = artifactDirInput ? resolve(artifactDirInput) : "";
  const database = env.MYSQL_DATABASE?.trim();
  const primaryDatabase = env.PRIMARY_INTEGRATION_DATABASE?.trim();
  const quotaScope = env.FOOTBALL_QUOTA_SCOPE?.trim();
  const instancePrefix = env.CATALOGUE_APP_INSTANCE_PREFIX?.trim();
  const appUrl = "http://127.0.0.1:3215";
  const mockResetUrl = "http://127.0.0.1:4310/__reset";
  if (!artifactDir || !database || !primaryDatabase || !quotaScope || !instancePrefix) {
    throw new Error("Catalogue lifecycle requires artifact directory, database identities, quota scope, and instance prefix");
  }
  const guard = validateCatalogueLifecycleEnvironment(env);
  if (guard.database !== database || guard.primaryDatabase !== primaryDatabase || guard.quotaScope !== quotaScope) {
    throw new Error("Catalogue lifecycle environment changed during safety validation");
  }
  mkdirSync(artifactDir, { recursive: true });
  let activeChild = null;

  try {
    return await runSequentialCatalogueLifecycle({
      async start(mode) {
        if (await fetchOk(`${appUrl}/api/health`)) {
          throw new Error("Port 3215 is already served before catalogue application startup");
        }
        const logPath = resolve(artifactDir, `app-catalogue-3215-${mode}.log`);
        const log = createWriteStream(logPath, { flags: "w" });
        const npm = process.platform === "win32" ? "npm.cmd" : "npm";
        const child = spawn(npm, ["run", "start", "--", "-p", "3215"], {
          detached: true,
          env: {
            ...env,
            APP_INSTANCE_ID: `${instancePrefix}-${mode}-3215`,
            MYSQL_DATABASE: database,
            FOOTBALL_QUOTA_SCOPE: quotaScope,
          },
          stdio: ["ignore", log, log],
        });
        child.once("exit", () => log.end());
        activeChild = child;
        return child;
      },
      async assertReady(child) {
        await waitForHealth(`${appUrl}/api/health`);
        if (child.exitCode !== null) throw new Error("Catalogue application exited during startup");
      },
      async resetMock() {
        const response = await fetch(mockResetUrl, { method: "POST", signal: AbortSignal.timeout(2_000) });
        if (!response.ok) throw new Error(`Mock provider reset failed with HTTP ${response.status}`);
      },
      async runMode(mode) {
        const stem = mode === "verify" ? "catalogue-persistence" : "catalogue-persistence-failure-cleanup";
        const stdoutPath = resolve(artifactDir, `${stem}.json`);
        const stderrPath = resolve(artifactDir, `${stem}.stderr.log`);
        rmSync(stdoutPath, { force: true });
        const stdout = createWriteStream(stdoutPath, { flags: "w" });
        const stderr = createWriteStream(stderrPath, { flags: "w" });
        const npm = process.platform === "win32" ? "npm.cmd" : "npm";
        const result = await runCommand(npm, ["run", "test:catalogue:persistence", "--silent", "--", `--mode=${mode}`], {
          env: {
            ...env,
            MARIADB_VERIFY_APP_URL: appUrl,
            MYSQL_DATABASE: database,
            PRIMARY_INTEGRATION_DATABASE: primaryDatabase,
            FOOTBALL_QUOTA_SCOPE: quotaScope,
          },
          stdio: ["ignore", stdout, stderr],
        });
        stdout.end();
        stderr.end();
        await Promise.all([finished(stdout), finished(stderr)]);
        if (result.code !== 0) {
          rmSync(stdoutPath, { force: true });
          throw new Error(`${mode} catalogue verification exited ${result.code}${result.signal ? ` (${result.signal})` : ""}; see ${stderrPath}`);
        }
        return stdoutPath;
      },
      async validateReport(mode, reportPath) {
        if (!existsSync(reportPath)) throw new Error(`${mode} report was not produced`);
        validateCataloguePersistenceReportJson(readFileSync(reportPath, "utf8"), mode);
      },
      async stop(child) {
        try {
          await stopProcessGroup(child, `${appUrl}/api/health`);
        } finally {
          if (activeChild === child) activeChild = null;
        }
      },
    });
  } finally {
    if (activeChild) await stopProcessGroup(activeChild, `${appUrl}/api/health`);
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  runCli().then(
    (completed) => process.stdout.write(`${JSON.stringify({ ok: true, completed })}\n`),
    (error) => {
      process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
      process.exitCode = 1;
    },
  );
}

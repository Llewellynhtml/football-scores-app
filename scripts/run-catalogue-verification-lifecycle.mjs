import { spawn } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { createConnection } from "node:net";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import {
  assertSafeCatalogueCleanupEnvironment,
  validateCataloguePersistenceReportJson,
} from "./lib/catalogue-persistence-cleanup.mjs";

const MODES = ["verify", "inject-failure"];

export function hasProcessExited(child) {
  return Boolean(child) && (child.exitCode !== null || child.signalCode !== null);
}

export function spawnWithFileStdio(command, args, options = {}) {
  const {
    stdoutPath,
    stderrPath = stdoutPath,
    combineStdio = stderrPath === stdoutPath,
    ...spawnOptions
  } = options;
  if (typeof stdoutPath !== "string" || stdoutPath.trim() === "") {
    throw new Error("spawnWithFileStdio requires a non-empty stdoutPath");
  }
  if (!combineStdio && (typeof stderrPath !== "string" || stderrPath.trim() === "")) {
    throw new Error("spawnWithFileStdio requires a non-empty stderrPath when stdout and stderr are separated");
  }

  const openedFds = [];
  try {
    const outFd = openSync(stdoutPath, "w");
    openedFds.push(outFd);
    let errFd = outFd;
    if (!combineStdio) {
      errFd = openSync(stderrPath, "w");
      openedFds.push(errFd);
    }
    const child = spawn(command, args, {
      ...spawnOptions,
      stdio: ["ignore", outFd, errFd],
    });
    let startupError = null;
    child.once("error", (error) => {
      startupError = error;
    });
    return {
      child,
      getStartupError: () => startupError,
    };
  } finally {
    for (const fd of openedFds) {
      try {
        closeSync(fd);
      } catch {
        // Parent descriptors are closed after spawn inherits them or on open/spawn failure.
      }
    }
  }
}

export function runCommandWithFileStdio(command, args, options = {}) {
  const { child, getStartupError } = spawnWithFileStdio(command, args, options);
  return new Promise((resolveRun, reject) => {
    const existingError = getStartupError();
    if (existingError) {
      reject(existingError);
      return;
    }
    if (hasProcessExited(child)) {
      resolveRun({ code: child.exitCode, signal: child.signalCode, pid: child.pid ?? null });
      return;
    }
    let settled = false;
    const onError = (error) => {
      if (settled) return;
      settled = true;
      child.off("exit", onExit);
      reject(error);
    };
    const onExit = (code, signal) => {
      if (settled) return;
      settled = true;
      child.off("error", onError);
      resolveRun({ code, signal, pid: child.pid ?? null });
    };
    child.once("error", onError);
    child.once("exit", onExit);
  });
}

export function waitForExit(child, timeoutMs) {
  if (hasProcessExited(child)) {
    return Promise.resolve({ code: child.exitCode, signal: child.signalCode });
  }
  return new Promise((resolveExit, reject) => {
    const timer = setTimeout(() => {
      child.off("exit", onExit);
      child.off("error", onError);
      reject(new Error(`Application did not exit within ${timeoutMs}ms`));
    }, timeoutMs);
    const onExit = (code, signal) => {
      clearTimeout(timer);
      child.off("error", onError);
      resolveExit({ code, signal });
    };
    const onError = (error) => {
      clearTimeout(timer);
      child.off("exit", onExit);
      reject(error);
    };
    child.once("exit", onExit);
    child.once("error", onError);
  });
}

export function isTcpPortOccupied(host, port, timeoutMs = 500) {
  return new Promise((resolveOccupied) => {
    const socket = createConnection({ host, port });
    let settled = false;
    const finish = (occupied) => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      resolveOccupied(occupied);
    };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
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

async function waitForPortRelease(host, port, healthUrl, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const occupied = await isTcpPortOccupied(host, port);
    if (!occupied && !(await fetchOk(healthUrl))) return true;
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  return !(await isTcpPortOccupied(host, port)) && !(await fetchOk(healthUrl));
}

export async function waitForHealth(
  url,
  {
    attempts = 60,
    intervalMs = 1_000,
    child = null,
    getStartupError = null,
  } = {},
) {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const startupError = getStartupError?.();
    if (startupError) throw startupError;
    if (child && hasProcessExited(child)) {
      throw new Error(
        `Catalogue application exited during startup (code=${child.exitCode}, signal=${child.signalCode})`,
      );
    }
    if (await fetchOk(url)) {
      const postCheckError = getStartupError?.();
      if (postCheckError) throw postCheckError;
      if (child && hasProcessExited(child)) {
        throw new Error(
          `Catalogue application exited during startup (code=${child.exitCode}, signal=${child.signalCode})`,
        );
      }
      return;
    }
    if (attempt === attempts) throw new Error(`Application did not become healthy at ${url}`);
    await new Promise((resolveWait) => setTimeout(resolveWait, intervalMs));
  }
}

function signalProcessGroupOrChild(child, groupPid, signal) {
  if (process.platform !== "win32") {
    try {
      process.kill(-groupPid, signal);
      return;
    } catch (error) {
      if (error?.code === "ESRCH") return;
    }
  }
  try {
    child.kill(signal);
  } catch (error) {
    if (error?.code !== "ESRCH") throw error;
  }
}

export async function stopProcessGroup(
  child,
  {
    healthUrl,
    host = "127.0.0.1",
    port = 3215,
    getStartupError = null,
    sigtermTimeoutMs = 10_000,
    sigkillTimeoutMs = 5_000,
  } = {},
) {
  if (child?.pid === undefined && getStartupError?.()) {
    return { termination: "startup_failed", pid: null, exitCode: child.exitCode, signalCode: child.signalCode };
  }
  const groupPid = child?.pid;
  if (!Number.isSafeInteger(groupPid) || groupPid <= 1) {
    throw new Error("Refusing to terminate an invalid application process group");
  }

  let termination = "already_exited";
  if (!hasProcessExited(child) || processGroupExists(groupPid)) {
    termination = "graceful_sigterm";
    signalProcessGroupOrChild(child, groupPid, "SIGTERM");
    try {
      await waitForExit(child, sigtermTimeoutMs);
    } catch {
      termination = "forced_sigkill";
      signalProcessGroupOrChild(child, groupPid, "SIGKILL");
      await waitForExit(child, sigkillTimeoutMs);
    }
  }

  if (process.platform !== "win32" && !(await waitForProcessGroupExit(groupPid, 2_000))) {
    termination = "forced_sigkill";
    try {
      process.kill(-groupPid, "SIGKILL");
    } catch (error) {
      if (error?.code !== "ESRCH") throw error;
    }
    if (!(await waitForProcessGroupExit(groupPid, sigkillTimeoutMs))) {
      throw new Error(`Catalogue application process group ${groupPid} did not terminate`);
    }
  }

  if (healthUrl && !(await waitForPortRelease(host, port, healthUrl, 2_000))) {
    throw new Error(`Terminated catalogue application is still serving port ${port}`);
  }

  return {
    termination,
    pid: groupPid,
    exitCode: child.exitCode,
    signalCode: child.signalCode,
  };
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

function defaultNpmBinary() {
  return process.platform === "win32" ? "npm.cmd" : "npm";
}

export async function runCli(env = process.env, runtimeOverrides = {}) {
  const artifactDirInput = env.CATALOGUE_ARTIFACT_DIR?.trim();
  const artifactDir = artifactDirInput ? resolve(artifactDirInput) : "";
  const database = env.MYSQL_DATABASE?.trim();
  const primaryDatabase = env.PRIMARY_INTEGRATION_DATABASE?.trim();
  const quotaScope = env.FOOTBALL_QUOTA_SCOPE?.trim();
  const instancePrefix = env.CATALOGUE_APP_INSTANCE_PREFIX?.trim();
  const host = "127.0.0.1";
  const port = runtimeOverrides.port ?? 3215;
  const appUrl = `http://${host}:${port}`;
  const healthUrl = `${appUrl}/api/health`;
  const mockResetUrl = runtimeOverrides.mockResetUrl ?? "http://127.0.0.1:4310/__reset";
  const healthPollAttempts = runtimeOverrides.healthPollAttempts ?? 60;
  const healthPollIntervalMs = runtimeOverrides.healthPollIntervalMs ?? 1_000;

  if (!artifactDir || !database || !primaryDatabase || !quotaScope || !instancePrefix) {
    throw new Error("Catalogue lifecycle requires artifact directory, database identities, quota scope, and instance prefix");
  }
  const guard = validateCatalogueLifecycleEnvironment(env);
  if (guard.database !== database || guard.primaryDatabase !== primaryDatabase || guard.quotaScope !== quotaScope) {
    throw new Error("Catalogue lifecycle environment changed during safety validation");
  }
  mkdirSync(artifactDir, { recursive: true });

  let activeHandle = null;
  let primaryError = null;
  const modeSummaries = new Map();

  try {
    const completed = await runSequentialCatalogueLifecycle({
      async start(mode) {
        if (await isTcpPortOccupied(host, port) || await fetchOk(healthUrl)) {
          throw new Error(`Port ${port} is already occupied before catalogue application startup`);
        }
        const instanceId = `${instancePrefix}-${mode}-${port}`;
        const logPath = resolve(artifactDir, `app-catalogue-${port}-${mode}.log`);
        const appSpec = runtimeOverrides.buildAppCommand
          ? runtimeOverrides.buildAppCommand(mode, { port, env, instanceId })
          : {
              command: defaultNpmBinary(),
              args: ["run", "start", "--", "-p", String(port)],
              env: {
                ...env,
                APP_INSTANCE_ID: instanceId,
                MYSQL_DATABASE: database,
                FOOTBALL_QUOTA_SCOPE: quotaScope,
              },
            };
        const spawned = spawnWithFileStdio(appSpec.command, appSpec.args, {
          stdoutPath: logPath,
          combineStdio: true,
          detached: process.platform !== "win32",
          windowsHide: true,
          env: appSpec.env,
        });
        const handle = {
          mode,
          instanceId,
          logPath,
          pid: spawned.child.pid ?? null,
          child: spawned.child,
          getStartupError: spawned.getStartupError,
        };
        activeHandle = handle;
        modeSummaries.set(mode, {
          mode,
          instanceId,
          pid: handle.pid,
          logPath,
          reportPath: null,
          stderrPath: null,
          termination: null,
        });
        return handle;
      },
      async assertReady(handle) {
        await waitForHealth(healthUrl, {
          attempts: healthPollAttempts,
          intervalMs: healthPollIntervalMs,
          child: handle.child,
          getStartupError: handle.getStartupError,
        });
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
        const summary = modeSummaries.get(mode);
        if (summary) summary.stderrPath = stderrPath;

        const verifySpec = runtimeOverrides.buildVerifyCommand
          ? runtimeOverrides.buildVerifyCommand(mode, { appUrl, env, database, primaryDatabase, quotaScope })
          : {
              command: defaultNpmBinary(),
              args: ["run", "test:catalogue:persistence", "--silent", "--", `--mode=${mode}`],
              env: {
                ...env,
                MARIADB_VERIFY_APP_URL: appUrl,
                MYSQL_DATABASE: database,
                PRIMARY_INTEGRATION_DATABASE: primaryDatabase,
                FOOTBALL_QUOTA_SCOPE: quotaScope,
              },
            };

        const result = await runCommandWithFileStdio(verifySpec.command, verifySpec.args, {
          stdoutPath,
          stderrPath,
          combineStdio: false,
          windowsHide: true,
          env: verifySpec.env,
        });

        if (existsSync(stderrPath)) {
          const diagnostic = readFileSync(stderrPath, "utf8");
          if (diagnostic.trim() !== "") {
            process.stderr.write(diagnostic.endsWith("\n") ? diagnostic : `${diagnostic}\n`);
          }
        }
        if (result.code !== 0 || result.signal !== null) {
          rmSync(stdoutPath, { force: true });
          throw new Error(
            `${mode} catalogue verification exited ${result.code ?? "null"}${result.signal ? ` (${result.signal})` : ""}; see ${stderrPath}`,
          );
        }
        if (summary) summary.reportPath = stdoutPath;
        return stdoutPath;
      },
      async validateReport(mode, reportPath) {
        if (!existsSync(reportPath)) throw new Error(`${mode} report was not produced`);
        const raw = readFileSync(reportPath, "utf8");
        try {
          validateCataloguePersistenceReportJson(raw, mode, env);
        } catch (error) {
          rmSync(reportPath, { force: true });
          const summary = modeSummaries.get(mode);
          if (summary) summary.reportPath = null;
          throw error;
        }
      },
      async stop(handle, mode) {
        handle.stopAttempted = true;
        const stopResult = await stopProcessGroup(handle.child, {
          healthUrl,
          host,
          port,
          getStartupError: handle.getStartupError,
        });
        const summary = modeSummaries.get(mode);
        if (summary) summary.termination = stopResult.termination;
        if (activeHandle === handle) activeHandle = null;
      },
    });

    return {
      ok: true,
      completed,
      modes: completed.map((mode) => modeSummaries.get(mode)),
    };
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    if (activeHandle && !activeHandle.stopAttempted) {
      try {
        await stopProcessGroup(activeHandle.child, {
          healthUrl,
          host,
          port,
          getStartupError: activeHandle.getStartupError,
        });
        activeHandle = null;
      } catch (cleanupError) {
        if (!primaryError) {
          throw cleanupError;
        }
      }
    }
  }
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) {
  runCli().then(
    (result) => process.stdout.write(`${JSON.stringify(result)}\n`),
    (error) => {
      process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
      process.exitCode = 1;
    },
  );
}

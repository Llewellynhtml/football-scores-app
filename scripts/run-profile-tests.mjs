import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  APPROVED_TEST_PROFILES,
  buildProfileEnvironment,
  describeProfileForLog,
  parseTapSummary,
  resolveTsxCliPath,
} from "./lib/test-profiles.mjs";

export function runAllProfiles({
  profiles = APPROVED_TEST_PROFILES,
  sourceEnv = process.env,
  tsxCliPath = resolveTsxCliPath(),
  testGlob = "src/lib/*.test.mjs",
} = {}) {
  const results = [];
  let allPassed = true;

  for (const profile of profiles) {
    const meta = describeProfileForLog(profile);
    const childEnv = buildProfileEnvironment(profile, sourceEnv);
    const startedAt = Date.now();
    // Launch tsx --test DIRECTLY with the constructed profile environment so
    // profile-specific variables actually reach the test process (never re-stripped).
    const run = spawnSync(process.execPath, [tsxCliPath, "--test", testGlob], {
      env: childEnv,
      encoding: "utf8",
      windowsHide: true,
      maxBuffer: 20 * 1024 * 1024,
    });
    const durationMs = Date.now() - startedAt;
    const combinedOutput = `${run.stdout ?? ""}\n${run.stderr ?? ""}`;
    const summary = parseTapSummary(combinedOutput);
    const exitCode = run.status ?? 1;
    const passed = (
      exitCode === 0
      && summary.tests !== null
      && summary.tests > 0
      && summary.fail === 0
      && summary.pass === summary.tests
    );

    if (!passed) {
      allPassed = false;
    }

    results.push({
      profile: meta.name,
      configuredVariables: meta.configuredVariables,
      exitCode,
      passed,
      tests: summary.tests ?? 0,
      pass: summary.pass ?? 0,
      fail: summary.fail ?? 0,
      durationMs,
    });

    const varList = meta.configuredVariables.length ? meta.configuredVariables.join(", ") : "(none)";
    console.log(
      `[profile=${meta.name}] status=${passed ? "PASS" : "FAIL"} exit=${exitCode} `
      + `tests=${summary.tests ?? 0} pass=${summary.pass ?? 0} fail=${summary.fail ?? 0} `
      + `duration_ms=${durationMs} vars=[${varList}]`,
    );

    if (!passed) {
      const failureLines = combinedOutput
        .split(/\r?\n/)
        .filter((line) => /not ok|error:|actual:|expected:|ERR_/i.test(line))
        .slice(0, 25);
      for (const line of failureLines) {
        console.error(`  ${line}`);
      }
    }
  }

  return { ok: allPassed, profiles: results };
}

function main() {
  const report = runAllProfiles();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

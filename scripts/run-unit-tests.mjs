import { spawn } from "node:child_process";
import { buildProfileEnvironment, resolveApprovedProfile, resolveTsxCliPath } from "./lib/test-profiles.mjs";

const tsxCli = resolveTsxCliPath();
const environment = buildProfileEnvironment(resolveApprovedProfile("clean"), process.env);
const child = spawn(process.execPath, [tsxCli, "--test", "src/lib/*.test.mjs"], {
  env: environment,
  stdio: "inherit",
  windowsHide: true,
});

child.on("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});
child.on("exit", (code, signal) => {
  if (signal) console.error(`Unit-test runner terminated by ${signal}`);
  process.exitCode = code ?? 1;
});

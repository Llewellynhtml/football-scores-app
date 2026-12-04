import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sanitizedUnitTestEnvironment } from "./lib/unit-test-environment.mjs";

const tsxCli = fileURLToPath(import.meta.resolve("tsx/cli"));
const environment = sanitizedUnitTestEnvironment();
environment.NODE_OPTIONS = `${environment.NODE_OPTIONS ?? ""} --conditions=react-server`.trim();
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

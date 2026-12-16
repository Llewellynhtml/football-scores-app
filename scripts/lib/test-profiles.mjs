import { fileURLToPath } from "node:url";
import { sanitizedUnitTestEnvironment } from "./unit-test-environment.mjs";

const SAFE_OS_ENV_KEYS = new Set([
  "APPDATA",
  "CI",
  "COLORTERM",
  "COMSPEC",
  "ComSpec",
  "FORCE_COLOR",
  "HOME",
  "HOMEDRIVE",
  "HOMEPATH",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "LOCALAPPDATA",
  "NO_COLOR",
  "NUMBER_OF_PROCESSORS",
  "OS",
  "PATH",
  "Path",
  "PATHEXT",
  "PROCESSOR_ARCHITECTURE",
  "ProgramData",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "PWD",
  "SHELL",
  "SYSTEMDRIVE",
  "SystemDrive",
  "SYSTEMROOT",
  "SystemRoot",
  "TEMP",
  "TERM",
  "TMP",
  "TMPDIR",
  "TZ",
  "USER",
  "USERNAME",
  "USERPROFILE",
  "WINDIR",
  "windir",
]);

/**
 * Exact five approved non-secret environment-isolation profiles established
 * across G5 and P1 verification. None of these profiles reference real
 * credentials, real API-Football origins, or hosted production databases.
 */
export const APPROVED_TEST_PROFILES = Object.freeze([
  Object.freeze({
    name: "clean",
    description: "Clean environment with no database, provider, or cloud configuration",
    env: Object.freeze({}),
  }),
  Object.freeze({
    name: "mariadb-tcp-ci",
    description: "Isolated loopback MariaDB TCP CI with loopback synthetic provider",
    env: Object.freeze({
      DATABASE_PROVIDER: "mariadb",
      MARIADB_ISOLATED_DATABASE: "true",
      MYSQL_HOST: "127.0.0.1",
      MYSQL_PORT: "3306",
      API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback",
      API_FOOTBALL_KEY: "integration-test-key",
      FOOTBALL_QUOTA_SCOPE: "mariadb-m3-ci",
    }),
  }),
  Object.freeze({
    name: "cloudsql-mysql-unix",
    description: "Google Cloud SQL MySQL 8.4 Unix-socket development configuration",
    env: Object.freeze({
      DATABASE_PROVIDER: "mysql",
      SQL_DATABASE_ENGINE: "mysql",
      MYSQL_CONNECTION_MODE: "cloudsql-unix",
      INSTANCE_UNIX_SOCKET: "/cloudsql/football-scores-dev:europe-west1:football-sql-dev",
      CLOUD_SQL_HOSTED_DEVELOPMENT_AUTHORISED: "true",
      GOOGLE_CLOUD_PROJECT: "football-scores-dev",
    }),
  }),
  Object.freeze({
    name: "hostinger-staging",
    description: "Hostinger MariaDB hosted-staging synthetic-HTTPS configuration",
    env: Object.freeze({
      DATABASE_PROVIDER: "mariadb",
      MARIADB_HOSTED_STAGING_AUTHORISED: "true",
      API_FOOTBALL_PROVIDER_MODE: "synthetic-https",
      API_FOOTBALL_KEY: "hostinger-staging-synthetic-test",
      FOOTBALL_QUOTA_SCOPE: "hostinger-stage-test",
    }),
  }),
  Object.freeze({
    name: "supabase-google-synthetic",
    description: "Supabase compatibility combined with Google Cloud synthetic-HTTPS configuration",
    env: Object.freeze({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "synthetic-dummy-role-key",
      GOOGLE_CLOUD_SYNTHETIC_AUTHORISED: "true",
      API_FOOTBALL_PROVIDER_MODE: "synthetic-https",
      API_FOOTBALL_KEY: "gcp-development-synthetic-test",
      GOOGLE_CLOUD_PROJECT: "football-scores-dev",
      K_SERVICE: "football-app-dev",
      FOOTBALL_QUOTA_SCOPE: "gcp-dev-test",
    }),
  }),
]);

export function resolveApprovedProfile(name) {
  const profile = APPROVED_TEST_PROFILES.find((entry) => entry.name === name);
  if (!profile) {
    throw new Error(`Unknown or unapproved test profile "${name}"`);
  }
  return profile;
}

export function resolveTsxCliPath() {
  return fileURLToPath(import.meta.resolve("tsx/cli"));
}

/**
 * Strips all inherited application, provider, database, cloud, and secret variables
 * while retaining only the safe OS runtime keys required to spawn Node.js cross-platform.
 */
export function buildSafeOsBaseEnvironment(source = process.env) {
  const sanitized = sanitizedUnitTestEnvironment(source);
  const base = {};
  for (const [key, value] of Object.entries(sanitized)) {
    if (value === undefined) continue;
    if (SAFE_OS_ENV_KEYS.has(key)) {
      base[key] = value;
    }
  }
  return base;
}

/**
 * Single safe environment-construction boundary for direct tsx unit-test execution.
 * Strips all hostile inherited app/provider/database/secret vars and overlays ONLY
 * the checked-in allowlisted profile definition + react-server NODE_OPTIONS.
 */
export function buildProfileEnvironment(profile, source = process.env) {
  const approved = typeof profile === "string" ? resolveApprovedProfile(profile) : profile;
  const base = buildSafeOsBaseEnvironment(source);
  const existingNodeOptions = (base.NODE_OPTIONS ?? "").trim();
  const nodeOptions = existingNodeOptions.includes("--conditions=react-server")
    ? existingNodeOptions
    : `${existingNodeOptions} --conditions=react-server`.trim();

  return {
    ...base,
    NODE_OPTIONS: nodeOptions,
    FOOTBALL_TEST_PROFILE: approved.name,
    ...approved.env,
  };
}

/**
 * Returns a sanitized summary of configured variable names (never values).
 */
export function describeProfileForLog(profile) {
  return {
    name: profile.name,
    description: profile.description,
    configuredVariables: Object.keys(profile.env).sort(),
  };
}

export function parseTapSummary(output) {
  const extract = (label) => {
    const match = output.match(new RegExp(`^# ${label} (\\d+)`, "m"));
    return match ? Number(match[1]) : null;
  };
  return {
    tests: extract("tests"),
    pass: extract("pass"),
    fail: extract("fail"),
    cancelled: extract("cancelled") ?? 0,
    skipped: extract("skipped") ?? 0,
  };
}

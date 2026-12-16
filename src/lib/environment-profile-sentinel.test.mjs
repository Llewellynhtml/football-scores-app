import assert from "node:assert/strict";
import test from "node:test";
import { APPROVED_TEST_PROFILES } from "../../scripts/lib/test-profiles.mjs";
import { syntheticProviderPolicy } from "./football-synthetic-provider.ts";

const NEVER_ALLOWED_IN_UNIT_PROFILES = [
  "API_FOOTBALL_BASE_URL",
  "API_SPORTS_KEY",
  "GOOGLE_APPLICATION_CREDENTIALS",
  "CRON_SECRET",
  "ALLOW_SEARCH_INDEXING",
  "SITE_URL",
  "MYSQL_PASSWORD",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "STAGING_BASIC_AUTH_USERNAME",
  "STAGING_BASIC_AUTH_PASSWORD",
];

const CLEAN_MUST_BE_ABSENT = [
  "DATABASE_PROVIDER",
  "SQL_DATABASE_ENGINE",
  "MARIADB_ISOLATED_DATABASE",
  "MARIADB_HOSTED_STAGING_AUTHORISED",
  "MYSQL_HOST",
  "MYSQL_PORT",
  "MYSQL_CONNECTION_MODE",
  "INSTANCE_UNIX_SOCKET",
  "CLOUD_SQL_HOSTED_DEVELOPMENT_AUTHORISED",
  "GOOGLE_CLOUD_PROJECT",
  "GOOGLE_CLOUD_SYNTHETIC_AUTHORISED",
  "K_SERVICE",
  "API_FOOTBALL_PROVIDER_MODE",
  "API_FOOTBALL_KEY",
  "FOOTBALL_QUOTA_SCOPE",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
];

test("in-process environment profile sentinel verifies approved profile variables reached tsx intact", () => {
  const activeProfileName = process.env.FOOTBALL_TEST_PROFILE;
  assert.ok(
    typeof activeProfileName === "string" && activeProfileName.length > 0,
    "FOOTBALL_TEST_PROFILE must be set by the approved test runner (missing sentinel marker)",
  );

  const expectedProfile = APPROVED_TEST_PROFILES.find((entry) => entry.name === activeProfileName);
  assert.ok(
    expectedProfile,
    `FOOTBALL_TEST_PROFILE "${activeProfileName}" is not one of the five approved profiles`,
  );

  // 1. Every profile-specific variable MUST reach this tsx process unchanged (catches silent stripping!)
  for (const [key, expectedValue] of Object.entries(expectedProfile.env)) {
    assert.equal(
      process.env[key],
      expectedValue,
      `Profile "${activeProfileName}" variable ${key} was stripped or altered before reaching tsx`,
    );
  }

  // 2. Hostile / real-provider / secret variables must NEVER reach any profile
  for (const forbidden of NEVER_ALLOWED_IN_UNIT_PROFILES) {
    assert.equal(
      process.env[forbidden],
      undefined,
      `Forbidden inherited variable ${forbidden} leaked into profile "${activeProfileName}"`,
    );
  }

  // 3. Exercise profile-specific configuration branches safely inside the test process
  if (activeProfileName === "clean") {
    for (const key of CLEAN_MUST_BE_ABSENT) {
      assert.equal(process.env[key], undefined, `Clean profile must not contain ${key}`);
    }
    const policy = syntheticProviderPolicy(process.env);
    assert.equal(policy, null);
  } else if (activeProfileName === "mariadb-tcp-ci") {
    assert.equal(process.env.DATABASE_PROVIDER, "mariadb");
    assert.equal(process.env.MYSQL_HOST, "127.0.0.1");
    assert.equal(process.env.API_FOOTBALL_PROVIDER_MODE, "synthetic-loopback");
    assert.equal(process.env.MARIADB_HOSTED_STAGING_AUTHORISED, undefined);
    assert.equal(process.env.GOOGLE_CLOUD_PROJECT, undefined);
    // Without approved origin, syntheticProviderPolicy fails closed rather than falling back to live
    assert.throws(() => syntheticProviderPolicy(process.env), /Synthetic provider configuration is incomplete/);
  } else if (activeProfileName === "cloudsql-mysql-unix") {
    assert.equal(process.env.SQL_DATABASE_ENGINE, "mysql");
    assert.equal(process.env.MYSQL_CONNECTION_MODE, "cloudsql-unix");
    assert.equal(process.env.CLOUD_SQL_HOSTED_DEVELOPMENT_AUTHORISED, "true");
    assert.equal(process.env.API_FOOTBALL_KEY, undefined);
    assert.equal(syntheticProviderPolicy(process.env), null);
  } else if (activeProfileName === "hostinger-staging") {
    assert.equal(process.env.MARIADB_HOSTED_STAGING_AUTHORISED, "true");
    assert.equal(process.env.API_FOOTBALL_PROVIDER_MODE, "synthetic-https");
    assert.equal(process.env.GOOGLE_CLOUD_SYNTHETIC_AUTHORISED, undefined);
    assert.throws(() => syntheticProviderPolicy(process.env), /Synthetic provider configuration is incomplete/);
  } else if (activeProfileName === "supabase-google-synthetic") {
    assert.equal(process.env.SUPABASE_URL, "https://example.supabase.co");
    assert.equal(process.env.GOOGLE_CLOUD_SYNTHETIC_AUTHORISED, "true");
    assert.equal(process.env.K_SERVICE, "football-app-dev");
    assert.equal(process.env.API_FOOTBALL_PROVIDER_MODE, "synthetic-https");
    assert.throws(() => syntheticProviderPolicy(process.env), /Synthetic provider configuration is incomplete/);
  }
});

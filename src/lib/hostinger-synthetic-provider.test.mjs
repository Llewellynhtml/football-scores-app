import assert from "node:assert/strict";
import test from "node:test";
import { providerRequestHeaders } from "./google-cloud-auth.ts";
import { syntheticProviderPolicy } from "./football-synthetic-provider.ts";
import { createSyntheticProviderServer, validateSyntheticProviderServiceConfig } from "../../scripts/lib/synthetic-provider-server.mjs";
import { sanitizedUnitTestEnvironment } from "../../scripts/lib/unit-test-environment.mjs";

const callerSecret = "caller-secret-0123456789-abcdefghijklmnop";
const adminSecret = "admin-secret-0123456789-abcdefghijklmnopq";
const apiKey = "hostinger-staging-synthetic-p43-test";
const origin = "https://synthetic-stage.example.test";
const appEnv = {
  MARIADB_HOSTED_STAGING_AUTHORISED: "true",
  API_FOOTBALL_PROVIDER_MODE: "synthetic-https",
  API_FOOTBALL_BASE_URL: origin,
  API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: origin,
  API_FOOTBALL_KEY: apiKey,
  FOOTBALL_QUOTA_SCOPE: "hostinger-stage-p43-test",
};
const serviceEnv = {
  SYNTHETIC_PROVIDER_SERVICE_AUTHORISED: "true",
  SYNTHETIC_PROVIDER_AUTH_MODE: "hostinger-shared-secret",
  SYNTHETIC_PROVIDER_API_KEY: apiKey,
  SYNTHETIC_PROVIDER_EXPECTED_ORIGIN: origin,
  SYNTHETIC_PROVIDER_SHARED_SECRET: callerSecret,
  SYNTHETIC_PROVIDER_ADMIN_SECRET: adminSecret,
  HOSTNAME: "127.0.0.1",
  PORT: "0",
};

test("Hostinger request headers require a strong server-side shared secret", async () => {
  const policy = syntheticProviderPolicy(appEnv);
  const previous = process.env.HOSTINGER_SYNTHETIC_PROVIDER_SHARED_SECRET;
  try {
    delete process.env.HOSTINGER_SYNTHETIC_PROVIDER_SHARED_SECRET;
    await assert.rejects(() => providerRequestHeaders(apiKey, policy), /not configured safely/);
    process.env.HOSTINGER_SYNTHETIC_PROVIDER_SHARED_SECRET = callerSecret;
    assert.deepEqual(await providerRequestHeaders(apiKey, policy), {
      "x-apisports-key": apiKey,
      "x-football-provider-auth": callerSecret,
    });
    assert.deepEqual(await providerRequestHeaders("real-provider-key", null), { "x-apisports-key": "real-provider-key" });
  } finally {
    if (previous === undefined) delete process.env.HOSTINGER_SYNTHETIC_PROVIDER_SHARED_SECRET;
    else process.env.HOSTINGER_SYNTHETIC_PROVIDER_SHARED_SECRET = previous;
  }
});

test("unit-test isolation removes Hostinger provider secrets", () => {
  assert.deepEqual(sanitizedUnitTestEnvironment({
    SAFE_VALUE: "retained",
    HOSTINGER_SYNTHETIC_PROVIDER_SHARED_SECRET: callerSecret,
  }), { SAFE_VALUE: "retained" });
});

test("Hostinger provider configuration rejects weak secrets and invalid destinations", () => {
  assert.throws(() => validateSyntheticProviderServiceConfig({ ...serviceEnv, SYNTHETIC_PROVIDER_SHARED_SECRET: "short" }), /distinct strong/);
  assert.throws(() => validateSyntheticProviderServiceConfig({ ...serviceEnv, SYNTHETIC_PROVIDER_ADMIN_SECRET: callerSecret }), /distinct strong/);
  assert.throws(() => validateSyntheticProviderServiceConfig({ ...serviceEnv, SYNTHETIC_PROVIDER_EXPECTED_ORIGIN: "http://synthetic.example.test" }), /HTTPS origin/);
  assert.throws(() => validateSyntheticProviderServiceConfig({ ...serviceEnv, SYNTHETIC_PROVIDER_EXPECTED_ORIGIN: "https://v3.football.api-sports.io" }), /non-provider HTTPS/);
});

test("Hostinger provider protects data and all administrative endpoints with separate credentials", async () => {
  const { server } = createSyntheticProviderServer({ env: serviceEnv });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}`;
    const fixtureUrl = `${base}/fixtures?date=2026-11-25`;
    assert.equal((await fetch(fixtureUrl)).status, 401);
    assert.equal((await fetch(fixtureUrl, { headers: { "x-football-provider-auth": "wrong", "x-apisports-key": apiKey } })).status, 401);
    assert.equal((await fetch(fixtureUrl, { headers: { "x-football-provider-auth": callerSecret, "x-apisports-key": "wrong" } })).status, 401);
    const valid = await fetch(fixtureUrl, { headers: { "x-football-provider-auth": callerSecret, "x-apisports-key": apiKey }, redirect: "manual" });
    assert.equal(valid.status, 200);
    assert.equal(valid.headers.get("x-football-synthetic"), "true");

    for (const path of ["/__health", "/__ready", "/__stats"]) {
      assert.equal((await fetch(`${base}${path}`)).status, 404);
      assert.equal((await fetch(`${base}${path}`, { headers: { "x-football-provider-auth": callerSecret } })).status, 404);
      assert.equal((await fetch(`${base}${path}`, { headers: { "x-football-provider-admin": adminSecret } })).status, 200);
    }
    assert.equal((await fetch(`${base}/__reset`, { method: "POST" })).status, 404);
    assert.equal((await fetch(`${base}/__reset`, { method: "POST", headers: { "x-football-provider-admin": adminSecret } })).status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

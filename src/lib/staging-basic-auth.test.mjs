import test from "node:test";
import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { evaluateStagingBasicAuth } from "./staging-basic-auth.ts";
import { proxy } from "../proxy.ts";

const enabled = {
  MARIADB_HOSTED_STAGING_AUTHORISED: "true",
  STAGING_BASIC_AUTH_USERNAME: "stage-reviewer",
  STAGING_BASIC_AUTH_PASSWORD: "synthetic-secret-example",
  SITE_URL: "https://stage.example",
};

function basic(username, password) {
  return `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
}

test("production guest access remains unchanged when hosted staging is inactive", () => {
  assert.deepEqual(evaluateStagingBasicAuth(null, false, {}), { protected: false });
  assert.deepEqual(evaluateStagingBasicAuth(null, true, { ...enabled, MARIADB_HOSTED_STAGING_AUTHORISED: "false" }), { protected: false });
});

test("hosted staging fails closed for missing configuration and non-HTTPS requests", () => {
  assert.deepEqual(evaluateStagingBasicAuth(null, true, { MARIADB_HOSTED_STAGING_AUTHORISED: "true" }), {
    protected: true, authorized: false, reason: "configuration",
  });
  assert.deepEqual(evaluateStagingBasicAuth(basic("stage-reviewer", "synthetic-secret-example"), false, enabled), {
    protected: true, authorized: false, reason: "https",
  });
});

test("hosted staging rejects missing, malformed and incorrect credentials", () => {
  for (const authorization of [null, "Bearer example", "Basic !!!", basic("wrong", "synthetic-secret-example"), basic("stage-reviewer", "wrong")]) {
    assert.deepEqual(evaluateStagingBasicAuth(authorization, true, enabled), {
      protected: true, authorized: false, reason: "credentials",
    });
  }
});

test("invalid hosted staging credential configuration fails closed", () => {
  for (const configuration of [
    { ...enabled, STAGING_BASIC_AUTH_USERNAME: "invalid:name" },
    { ...enabled, STAGING_BASIC_AUTH_PASSWORD: "too-short" },
    { ...enabled, STAGING_BASIC_AUTH_PASSWORD: "invalid-control\nvalue" },
  ]) {
    assert.deepEqual(evaluateStagingBasicAuth(basic("stage-reviewer", "synthetic-secret-example"), true, configuration), {
      protected: true, authorized: false, reason: "configuration",
    });
  }
});

test("hosted staging accepts exact credentials over HTTPS", () => {
  assert.deepEqual(evaluateStagingBasicAuth(basic("stage-reviewer", "synthetic-secret-example"), true, enabled), {
    protected: true, authorized: true,
  });
});

test("request-boundary source protects every route before application dispatch", async () => {
  const source = await import("node:fs/promises").then(({ readFile }) => readFile(new URL("../proxy.ts", import.meta.url), "utf8"));
  assert.match(source, /evaluateStagingBasicAuth\([\s\S]*?if \(auth\.protected && !auth\.authorized\)[\s\S]*?NextResponse\.next/);
  assert.match(source, /matcher:\s*\["\/:path\*"\]/);
  assert.match(source, /Cache-Control["']?:\s*["']private, no-store/);
  assert.match(source, /WWW-Authenticate/);
});

test("request boundary rejects pages and direct APIs, then permits exact HTTPS credentials", () => {
  const names = ["MARIADB_HOSTED_STAGING_AUTHORISED", "STAGING_BASIC_AUTH_USERNAME", "STAGING_BASIC_AUTH_PASSWORD", "SITE_URL"];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  Object.assign(process.env, enabled);
  try {
    for (const path of ["/", "/api/fixtures?date=2026-11-25", "/_next/image?url=example", "/alternate/path"]) {
      const rejected = proxy(new NextRequest(`https://stage.example${path}`));
      assert.equal(rejected.status, 401);
      assert.equal(rejected.headers.get("cache-control"), "private, no-store, max-age=0");
      assert.match(rejected.headers.get("www-authenticate") ?? "", /^Basic /);
    }

    const spoofedForwardingHeader = proxy(new NextRequest("http://stage.example/api/fixtures", {
      headers: {
        authorization: basic("stage-reviewer", "synthetic-secret-example"),
        "x-forwarded-proto": "https",
      },
    }));
    assert.equal(spoofedForwardingHeader.status, 426);

    const accepted = proxy(new NextRequest("https://stage.example/api/fixtures", {
      headers: { authorization: basic("stage-reviewer", "synthetic-secret-example") },
    }));
    assert.equal(accepted.status, 200);
    assert.equal(accepted.headers.get("cache-control"), "private, no-store, max-age=0");
    assert.equal(accepted.headers.get("x-middleware-next"), "1");
    assert.equal(accepted.headers.get("x-middleware-request-authorization"), null);
  } finally {
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  }
});

import http from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  SYNTHETIC_CORRECTION_FIXTURE_ID,
  SYNTHETIC_SEASONS,
  SYNTHETIC_TIMEZONES,
  querySyntheticCountries,
  querySyntheticFixtureEvents,
  querySyntheticFixtureLineups,
  querySyntheticFixturePlayers,
  querySyntheticFixtures,
  querySyntheticFixtureStatistics,
  querySyntheticHeadToHead,
  querySyntheticLeagues,
  querySyntheticPlayerRankings,
  querySyntheticProductEndpoint,
  querySyntheticRounds,
  querySyntheticStandings,
} from "./synthetic-football-dataset.mjs";

const forbiddenOrigins = new Set(["v3.football.api-sports.io", "api-football-v1.p.rapidapi.com"]);
const serviceAccountPattern = /^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/i;
const instanceIdPattern = /^[A-Za-z0-9._-]{1,64}$/;
const SECRET_MIN_LENGTH = 32;

function validSecret(value) {
  return typeof value === "string" && value.length >= SECRET_MIN_LENGTH && value.length <= 1024 && !/[\u0000-\u001f\u007f]/.test(value);
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left ?? ""), "utf8");
  const b = Buffer.from(String(right ?? ""), "utf8");
  if (a.length !== b.length || a.length === 0) return false;
  return timingSafeEqual(a, b);
}

export function validateSyntheticProviderServiceConfig(env = process.env) {
  if (env.SYNTHETIC_PROVIDER_SERVICE_AUTHORISED !== "true") {
    throw new Error("Synthetic provider service requires explicit authorization");
  }
  const authMode = env.SYNTHETIC_PROVIDER_AUTH_MODE?.trim() || "google-oidc";
  if (authMode !== "google-oidc" && authMode !== "hostinger-shared-secret") {
    throw new Error("Synthetic provider authentication mode is invalid");
  }
  const apiKey = env.SYNTHETIC_PROVIDER_API_KEY?.trim();
  const validApiKey = authMode === "hostinger-shared-secret"
    ? apiKey?.startsWith("hostinger-staging-synthetic-") && apiKey.length > "hostinger-staging-synthetic-".length
    : apiKey === "integration-test-key" || (apiKey?.startsWith("gcp-development-synthetic-") && apiKey.length > "gcp-development-synthetic-".length);
  if (!validApiKey) {
    throw new Error("Synthetic provider service requires a dedicated synthetic credential");
  }
  const expectedAudience = (authMode === "hostinger-shared-secret"
    ? env.SYNTHETIC_PROVIDER_EXPECTED_ORIGIN
    : env.SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE)?.trim();
  if (!expectedAudience) {
    throw new Error("Synthetic provider service requires SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE");
  }
  const audienceUrl = new URL(expectedAudience);
  if (
    audienceUrl.protocol !== "https:" ||
    audienceUrl.origin !== expectedAudience ||
    forbiddenOrigins.has(audienceUrl.hostname.toLowerCase())
  ) {
    throw new Error("Synthetic provider audience must be an exact non-provider HTTPS origin");
  }
  const allowedCallerServiceAccount = env.SYNTHETIC_PROVIDER_ALLOWED_CALLER_SA?.trim();
  const allowedTestServiceAccount = env.SYNTHETIC_PROVIDER_ALLOWED_TEST_SA?.trim();
  if (authMode === "google-oidc" && (
    !allowedCallerServiceAccount || !serviceAccountPattern.test(allowedCallerServiceAccount) ||
    !allowedTestServiceAccount || !serviceAccountPattern.test(allowedTestServiceAccount)
  )) {
    throw new Error("Synthetic provider service requires valid caller and test service accounts");
  }
  const sharedSecret = env.SYNTHETIC_PROVIDER_SHARED_SECRET;
  const adminSecret = env.SYNTHETIC_PROVIDER_ADMIN_SECRET;
  if (authMode === "hostinger-shared-secret" && (!validSecret(sharedSecret) || !validSecret(adminSecret) || safeEqual(sharedSecret, adminSecret))) {
    throw new Error("Hostinger synthetic provider requires distinct strong caller and administrator secrets");
  }
  const delayRaw = env.SYNTHETIC_PROVIDER_DELAY_MS ?? "0";
  if (!/^\d+$/.test(String(delayRaw).trim())) {
    throw new Error("SYNTHETIC_PROVIDER_DELAY_MS must be a non-negative integer");
  }
  const delayMs = Number(delayRaw);
  if (delayMs < 0 || delayMs > 5000) {
    throw new Error("SYNTHETIC_PROVIDER_DELAY_MS must be between 0 and 5000");
  }
  const portRaw = env.PORT ?? "8080";
  if (!/^\d+$/.test(String(portRaw).trim())) {
    throw new Error("PORT must be an integer");
  }
  const port = Number(portRaw);
  if (port < 0 || port > 65535) {
    throw new Error("PORT must be between 0 and 65535");
  }
  const host = (env.HOSTNAME ?? "0.0.0.0").trim() || "0.0.0.0";
  return {
    authMode,
    apiKey,
    expectedAudience,
    allowedCallerServiceAccount,
    allowedTestServiceAccount,
    sharedSecret,
    adminSecret,
    delayMs,
    host,
    port,
  };
}

function sendJson(response, status, body, extraHeaders = {}) {
  response.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
    "x-football-synthetic": "true",
    ...extraHeaders,
  });
  response.end(JSON.stringify(body));
}

function verifyClaimsAgainstExpected(claims, expectedAudience, expectedServiceAccount) {
  if (!claims || typeof claims !== "object") throw new Error("Missing OIDC token claims");
  if (claims.aud !== expectedAudience) throw new Error("Synthetic invocation token audience is invalid");
  if (claims.email !== expectedServiceAccount || claims.email_verified !== true) {
    throw new Error("Synthetic invocation service identity is invalid");
  }
  return { audience: claims.aud, serviceAccount: claims.email };
}

function buildDeterministicFixture(date) {
  return {
    fixture: {
      id: 990001,
      date: `${date}T18:00:00+00:00`,
      referee: "Synthetic Referee",
      timezone: "UTC",
      timestamp: Math.floor(Date.parse(`${date}T18:00:00Z`) / 1000),
      periods: { first: null, second: null },
      venue: { name: "Synthetic Stadium", city: "Brussels" },
      status: { long: "Not Started", short: "NS", elapsed: null, extra: null },
    },
    league: {
      id: 990,
      name: "Synthetic Development League",
      country: "Test",
      logo: "https://example.invalid/league.png",
      flag: null,
      season: 2026,
      round: "Synthetic Round",
    },
    teams: {
      home: { id: 991, name: "Synthetic Home", logo: "https://example.invalid/home.png", winner: null },
      away: { id: 992, name: "Synthetic Away", logo: "https://example.invalid/away.png", winner: null },
    },
    goals: { home: null, away: null },
    score: {
      halftime: { home: null, away: null },
      fulltime: { home: null, away: null },
      extratime: { home: null, away: null },
      penalty: { home: null, away: null },
    },
  };
}

export function createSyntheticProviderServer({
  env = process.env,
  verifyIdToken = null,
  serverFactory = (handler) => http.createServer(handler),
} = {}) {
  const config = validateSyntheticProviderServiceConfig(env);
  const queryCounters = new Map();
  const instanceCounters = new Map();
  const bootIdentity = randomUUID();
  let counterGeneration = randomUUID();
  let resetAt = new Date().toISOString();
  let totalRequests = 0;
  let fixtureRequests = 0;
  let statusRequests = 0;
  let otherRequests = 0;
  let adminRequests = 0;
  let healthRequests = 0;
  let inFlightRequests = 0;

  async function authenticateCaller(request, allowedServiceAccount) {
    if (config.authMode === "hostinger-shared-secret") {
      const supplied = request.headers["x-football-provider-auth"];
      return typeof supplied === "string" && safeEqual(supplied, config.sharedSecret)
        ? { ok: true, serviceAccount: "hostinger-staging-application" }
        : { ok: false, status: 401, error: "Synthetic provider authentication failed" };
    }
    const authHeader = request.headers.authorization;
    if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) {
      return { ok: false, status: 401, error: "Bearer OIDC token is required" };
    }
    const token = authHeader.slice("Bearer ".length).trim();
    if (!token || typeof verifyIdToken !== "function") {
      return { ok: false, status: 403, error: "OIDC token verification is not authorized or failed" };
    }
    try {
      const claims = await verifyIdToken(token, config.expectedAudience);
      verifyClaimsAgainstExpected(claims, config.expectedAudience, allowedServiceAccount);
      return { ok: true, serviceAccount: claims.email };
    } catch {
      return { ok: false, status: 403, error: "Synthetic invocation token verification failed" };
    }
  }

  function authenticateAdministrator(request) {
    if (config.authMode !== "hostinger-shared-secret") return null;
    const supplied = request.headers["x-football-provider-admin"];
    return typeof supplied === "string" && safeEqual(supplied, config.adminSecret)
      ? { ok: true }
      : { ok: false, status: 404, error: "Not found" };
  }

  const server = serverFactory(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");

    if (url.pathname === "/__health" && request.method === "GET") {
      const adminAuth = authenticateAdministrator(request);
      if (adminAuth && !adminAuth.ok) {
        sendJson(response, adminAuth.status, { ok: false, error: adminAuth.error });
        return;
      }
      healthRequests += 1;
      sendJson(response, 200, { ok: true, service: "synthetic-api-football-provider" });
      return;
    }

    if (url.pathname === "/__ready" && request.method === "GET") {
      const auth = authenticateAdministrator(request) ?? await authenticateCaller(request, config.allowedTestServiceAccount);
      if (!auth.ok) {
        sendJson(response, auth.status, { ok: false, error: auth.error });
        return;
      }
      adminRequests += 1;
      sendJson(response, 200, { ok: true, status: "ready", service: "synthetic-api-football-provider" });
      return;
    }

    if (url.pathname === "/__stats" && request.method === "GET") {
      const auth = authenticateAdministrator(request) ?? await authenticateCaller(request, config.allowedTestServiceAccount);
      if (!auth.ok) {
        sendJson(response, auth.status, { ok: false, error: auth.error });
        return;
      }
      adminRequests += 1;
      sendJson(response, 200, {
        ok: true,
        bootIdentity,
        counterGeneration,
        resetAt,
        totalRequests,
        fixtureRequests,
        statusRequests,
        otherRequests,
        adminRequests,
        healthRequests,
        inFlightRequests,
        requests: Object.fromEntries(queryCounters),
        byInstance: Object.fromEntries(instanceCounters),
      });
      return;
    }

    if (url.pathname === "/__reset" && request.method === "POST") {
      const auth = authenticateAdministrator(request) ?? await authenticateCaller(request, config.allowedTestServiceAccount);
      if (!auth.ok) {
        sendJson(response, auth.status, { ok: false, error: auth.error });
        return;
      }
      adminRequests += 1;
      queryCounters.clear();
      instanceCounters.clear();
      totalRequests = 0;
      fixtureRequests = 0;
      statusRequests = 0;
      otherRequests = 0;
      counterGeneration = randomUUID();
      resetAt = new Date().toISOString();
      sendJson(response, 200, { ok: true, reset: true, bootIdentity, counterGeneration, resetAt });
      return;
    }

    if (request.method !== "GET") {
      sendJson(response, 405, { ok: false, error: "Method not allowed" });
      return;
    }

    const callerAuth = await authenticateCaller(request, config.allowedCallerServiceAccount);
    if (!callerAuth.ok) {
      sendJson(response, callerAuth.status, { ok: false, error: callerAuth.error });
      return;
    }

    const suppliedKey = request.headers["x-apisports-key"];
    if (typeof suppliedKey !== "string" || !safeEqual(suppliedKey, config.apiKey)) {
      sendJson(response, 401, { errors: { token: "invalid" }, results: 0, response: [] });
      return;
    }

    const canonicalQuery = [...url.searchParams]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, value]) => `${name}=${value}`)
      .join("&");
    const counterKey = `${url.pathname}?${canonicalQuery}`;
    queryCounters.set(counterKey, (queryCounters.get(counterKey) ?? 0) + 1);
    totalRequests += 1;
    if (url.pathname === "/fixtures") fixtureRequests += 1;
    else if (url.pathname === "/status") statusRequests += 1;
    else otherRequests += 1;

    const rawInstanceId = request.headers["x-football-instance-id"];
    const instanceId = typeof rawInstanceId === "string" && instanceIdPattern.test(rawInstanceId)
      ? rawInstanceId
      : "unspecified";
    instanceCounters.set(instanceId, (instanceCounters.get(instanceId) ?? 0) + 1);

    inFlightRequests += 1;
    try {
      if (config.delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, config.delayMs));
      }

      const rateHeaders = {
        "x-ratelimit-requests-limit": "100",
        "x-ratelimit-requests-remaining": String(Math.max(0, 100 - totalRequests)),
        "x-ratelimit-limit": "10",
        "x-ratelimit-remaining": "9",
      };

      if (url.pathname === "/status") {
        sendJson(response, 200, {
          get: "status",
          parameters: [],
          errors: [],
          results: 1,
          response: {
            account: { firstname: "Synthetic", lastname: "Redacted", email: "redacted@example.invalid" },
            subscription: { plan: "Synthetic-Development", end: "2099-01-01T00:00:00Z", active: true },
            requests: { current: totalRequests, limit_day: 100 },
          },
        }, rateHeaders);
        return;
      }

      if (url.pathname === "/countries") {
        const items = querySyntheticCountries(url.searchParams);
        sendJson(response, 200, {
          get: "countries",
          parameters: Object.fromEntries(url.searchParams),
          errors: [],
          results: items.length,
          paging: { current: 1, total: 1 },
          response: items,
        }, rateHeaders);
        return;
      }

      if (url.pathname === "/leagues") {
        const items = querySyntheticLeagues(url.searchParams);
        sendJson(response, 200, {
          get: "leagues",
          parameters: Object.fromEntries(url.searchParams),
          errors: [],
          results: items.length,
          paging: { current: 1, total: 1 },
          response: items,
        }, rateHeaders);
        return;
      }

      if (url.pathname === "/leagues/seasons") {
        sendJson(response, 200, {
          get: "leagues/seasons",
          parameters: [],
          errors: [],
          results: SYNTHETIC_SEASONS.length,
          paging: { current: 1, total: 1 },
          response: SYNTHETIC_SEASONS,
        }, rateHeaders);
        return;
      }

      if (url.pathname === "/timezone") {
        sendJson(response, 200, {
          get: "timezone",
          parameters: [],
          errors: [],
          results: SYNTHETIC_TIMEZONES.length,
          paging: { current: 1, total: 1 },
          response: SYNTHETIC_TIMEZONES,
        }, rateHeaders);
        return;
      }

      if (url.pathname === "/fixtures/rounds") {
        const result = querySyntheticRounds(url.searchParams);
        sendJson(response, 200, {
          get: "fixtures/rounds",
          parameters: Object.fromEntries(url.searchParams),
          errors: result.errors,
          results: result.response.length,
          paging: { current: 1, total: 1 },
          response: result.response,
        }, rateHeaders);
        return;
      }

      if (url.pathname === "/standings") {
        const result = querySyntheticStandings(url.searchParams, { env });
        sendJson(response, result.httpStatus ?? 200, { get: "standings", parameters: Object.fromEntries(url.searchParams), errors: result.errors, results: result.response.length, paging: { current: 1, total: 1 }, response: result.response }, rateHeaders);
        return;
      }

      if (["/players/topscorers", "/players/topassists", "/players/topyellowcards", "/players/topredcards"].includes(url.pathname)) {
        const category = url.pathname.slice("/players/".length);
        const result = querySyntheticPlayerRankings(url.searchParams, category, { env });
        sendJson(response, result.httpStatus ?? 200, { get: url.pathname.slice(1), parameters: Object.fromEntries(url.searchParams), errors: result.errors, results: result.response.length, paging: { current: 1, total: 1 }, response: result.response }, rateHeaders);
        return;
      }

      if (["/players/profiles", "/players", "/players/teams", "/players/squads", "/teams", "/teams/statistics", "/coachs", "/transfers", "/injuries", "/trophies", "/venues"].includes(url.pathname)) {
        const result = querySyntheticProductEndpoint(url.pathname, url.searchParams);
        const count = Array.isArray(result.response) ? result.response.length : Object.keys(result.response ?? {}).length ? 1 : 0;
        sendJson(response, 200, { get: url.pathname.slice(1), parameters: Object.fromEntries(url.searchParams), errors: [], results: count, paging: { current: 1, total: 1 }, response: result.response }, rateHeaders);
        return;
      }

      if (url.pathname === "/fixtures/events") {
        const result = querySyntheticFixtureEvents(url.searchParams, { ciMode: "protected", env });
        sendJson(response, result.httpStatus ?? 200, {
          get: "fixtures/events",
          parameters: Object.fromEntries(url.searchParams),
          errors: result.errors,
          results: result.response.length,
          paging: { current: 1, total: 1 },
          response: result.response,
        }, rateHeaders);
        return;
      }

      if (url.pathname === "/fixtures/statistics") {
        const result = querySyntheticFixtureStatistics(url.searchParams, { ciMode: "protected", env });
        sendJson(response, result.httpStatus ?? 200, {
          get: "fixtures/statistics",
          parameters: Object.fromEntries(url.searchParams),
          errors: result.errors,
          results: result.response.length,
          paging: { current: 1, total: 1 },
          response: result.response,
        }, rateHeaders);
        return;
      }

      if (url.pathname === "/fixtures/lineups") {
        const result = querySyntheticFixtureLineups(url.searchParams, { ciMode: "protected", env });
        sendJson(response, result.httpStatus ?? 200, {
          get: "fixtures/lineups",
          parameters: Object.fromEntries(url.searchParams),
          errors: result.errors,
          results: result.response.length,
          paging: { current: 1, total: 1 },
          response: result.response,
        }, rateHeaders);
        return;
      }

      if (url.pathname === "/fixtures/players") {
        const result = querySyntheticFixturePlayers(url.searchParams, { ciMode: "protected", env });
        sendJson(response, result.httpStatus ?? 200, {
          get: "fixtures/players",
          parameters: Object.fromEntries(url.searchParams),
          errors: result.errors,
          results: result.response.length,
          paging: { current: 1, total: 1 },
          response: result.response,
        }, rateHeaders);
        return;
      }

      if (url.pathname === "/fixtures/headtohead") {
        const result = querySyntheticHeadToHead(url.searchParams);
        sendJson(response, 200, {
          get: "fixtures/headtohead",
          parameters: Object.fromEntries(url.searchParams),
          errors: result.errors,
          results: result.response.length,
          paging: { current: 1, total: 1 },
          response: result.response,
        }, rateHeaders);
        return;
      }

      if (url.pathname === "/fixtures") {
        const date = url.searchParams.get("date");
        const profile = (env.SYNTHETIC_DATASET_PROFILE ?? "").trim().toLowerCase();
        if (
          (!date || date === "2026-11-25")
          && !url.searchParams.get("league")
          && !url.searchParams.get("live")
          && !url.searchParams.get("id")
          && !url.searchParams.get("status")
          && profile !== "p1-global"
        ) {
          const targetDate = date ?? "2026-11-25";
          sendJson(response, 200, {
            get: "fixtures",
            parameters: Object.fromEntries(url.searchParams),
            errors: [],
            results: 1,
            paging: { current: 1, total: 1 },
            response: [buildDeterministicFixture(targetDate)],
          }, rateHeaders);
          return;
        }
        const revision = url.searchParams.get("id") === String(SYNTHETIC_CORRECTION_FIXTURE_ID) ? (queryCounters.get(counterKey) ?? 1) : 1;
        const result = querySyntheticFixtures(url.searchParams, { ciMode: "protected", env: { ...env, revision } });
        sendJson(response, result.httpStatus ?? 200, {
          get: "fixtures",
          parameters: Object.fromEntries(url.searchParams),
          errors: result.errors,
          results: result.response.length,
          paging: { current: 1, total: 1 },
          response: result.response,
        }, rateHeaders);
        return;
      }

      sendJson(response, 200, {
        get: url.pathname.slice(1),
        parameters: Object.fromEntries(url.searchParams),
        errors: [],
        results: 0,
        paging: { current: 1, total: 1 },
        response: [],
      }, rateHeaders);
    } finally {
      inFlightRequests = Math.max(0, inFlightRequests - 1);
    }
  });

  return { server, config };
}

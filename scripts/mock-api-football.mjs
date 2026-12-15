import http from "node:http";
import {
  SYNTHETIC_CI_LOAD_DATE,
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
} from "./lib/synthetic-football-dataset.mjs";

const host = "127.0.0.1";
const port = Number(process.env.MOCK_API_FOOTBALL_PORT ?? 4310);
const delayMs = Number(process.env.MOCK_API_FOOTBALL_DELAY_MS ?? 150);
const counters = new Map();
const runtimeOverrides = {
  fixtureDelaysMs: {},
  failFixtureIds: new Set(),
  forceFailureStatus: null,
  fixtureStatusOverrides: {},
  fixtureDateOverrides: {},
};

async function readJsonBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return {};
  }
}

function send(response, status, body, headers = {}) {
  response.writeHead(status, { "content-type": "application/json", "x-football-synthetic": "true", ...headers });
  response.end(JSON.stringify(body));
}

function buildLoopbackCiFixture(date) {
  return {
    fixture: {
      id: 990001,
      date: `${date}T18:00:00+00:00`,
      referee: "CI Referee",
      timezone: "UTC",
      timestamp: Math.floor(Date.parse(`${date}T18:00:00Z`) / 1000),
      periods: { first: null, second: null },
      venue: { name: "CI Stadium", city: "Test City" },
      status: { long: "Not Started", short: "NS", elapsed: null, extra: null },
    },
    league: { id: 990, name: "CI League", country: "Test", logo: "https://example.invalid/league.png", flag: null, season: 2026, round: "CI Round" },
    teams: {
      home: { id: 991, name: "CI Home", logo: "https://example.invalid/home.png", winner: null },
      away: { id: 992, name: "CI Away", logo: "https://example.invalid/away.png", winner: null },
    },
    goals: { home: null, away: null },
    score: {
      halftime: { home: null, away: null }, fulltime: { home: null, away: null },
      extratime: { home: null, away: null }, penalty: { home: null, away: null },
    },
  };
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://${host}:${port}`);
  if (url.pathname === "/__health") {
    send(response, 200, { ok: true, service: "mock-api-football" });
    return;
  }
  if (url.pathname === "/__stats") {
    send(response, 200, { requests: Object.fromEntries(counters) });
    return;
  }
  if (url.pathname === "/__reset" && request.method === "POST") {
    counters.clear();
    runtimeOverrides.fixtureDelaysMs = {};
    runtimeOverrides.failFixtureIds.clear();
    runtimeOverrides.forceFailureStatus = null;
    runtimeOverrides.fixtureStatusOverrides = {};
    runtimeOverrides.fixtureDateOverrides = {};
    send(response, 200, { ok: true });
    return;
  }
  if (url.pathname === "/__config" && request.method === "POST") {
    const body = await readJsonBody(request);
    if (body.fixtureDelaysMs && typeof body.fixtureDelaysMs === "object") {
      runtimeOverrides.fixtureDelaysMs = { ...body.fixtureDelaysMs };
    }
    if (Array.isArray(body.failFixtureIds)) {
      runtimeOverrides.failFixtureIds = new Set(body.failFixtureIds.map(String));
    }
    if (body.forceFailureStatus !== undefined) {
      runtimeOverrides.forceFailureStatus = body.forceFailureStatus ? String(body.forceFailureStatus) : null;
    }
    if (body.fixtureStatusOverrides && typeof body.fixtureStatusOverrides === "object") {
      runtimeOverrides.fixtureStatusOverrides = { ...body.fixtureStatusOverrides };
    }
    if (body.fixtureDateOverrides && typeof body.fixtureDateOverrides === "object") {
      runtimeOverrides.fixtureDateOverrides = { ...body.fixtureDateOverrides };
    }
    send(response, 200, {
      ok: true,
      fixtureDelaysMs: runtimeOverrides.fixtureDelaysMs,
      failFixtureIds: [...runtimeOverrides.failFixtureIds],
      forceFailureStatus: runtimeOverrides.forceFailureStatus,
      fixtureStatusOverrides: runtimeOverrides.fixtureStatusOverrides,
      fixtureDateOverrides: runtimeOverrides.fixtureDateOverrides,
    });
    return;
  }
  if (request.headers["x-apisports-key"] !== "integration-test-key") {
    send(response, 401, { errors: { token: "invalid" }, results: 0, response: [] });
    return;
  }
  const key = `${url.pathname}?${[...url.searchParams].sort().map(([name, value]) => `${name}=${value}`).join("&")}`;
  counters.set(key, (counters.get(key) ?? 0) + 1);
  const fixtureIdForOverride = url.searchParams.get("id") ?? url.searchParams.get("fixture") ?? "";
  const specificDelayMs = fixtureIdForOverride && Number.isFinite(Number(runtimeOverrides.fixtureDelaysMs[fixtureIdForOverride]))
    ? Number(runtimeOverrides.fixtureDelaysMs[fixtureIdForOverride])
    : null;
  const effectiveDelayMs = specificDelayMs !== null ? specificDelayMs : delayMs;
  if (effectiveDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, effectiveDelayMs));
  const activeFailureMode = runtimeOverrides.forceFailureStatus ?? process.env.MOCK_API_FOOTBALL_FAILURE ?? null;
  if (activeFailureMode === "429") {
    send(response, 429, { errors: { rateLimit: "mock minute limit" }, results: 0, response: [] });
    return;
  }
  if (activeFailureMode === "500" || (fixtureIdForOverride && runtimeOverrides.failFixtureIds.has(fixtureIdForOverride))) {
    send(response, 503, { errors: { upstream: "mock outage" }, results: 0, response: [] });
    return;
  }
  const headers = {
    "x-ratelimit-requests-limit": "100",
    "x-ratelimit-requests-remaining": "99",
    "x-ratelimit-limit": "10",
    "x-ratelimit-remaining": "9",
  };
  if (url.pathname === "/status") {
    send(response, 200, { get: "status", parameters: [], errors: [], results: 1, response: {
      account: { firstname: "Never", lastname: "Expose", email: "redacted@example.invalid" },
      subscription: { plan: "Integration", end: "2099-01-01T00:00:00Z", active: true },
      requests: { current: 1, limit_day: 100 },
    } }, headers);
    return;
  }
  if (url.pathname === "/countries") {
    const items = querySyntheticCountries(url.searchParams);
    send(response, 200, { get: "countries", parameters: Object.fromEntries(url.searchParams), errors: [], results: items.length, paging: { current: 1, total: 1 }, response: items }, headers);
    return;
  }
  if (url.pathname === "/leagues") {
    const items = querySyntheticLeagues(url.searchParams);
    send(response, 200, { get: "leagues", parameters: Object.fromEntries(url.searchParams), errors: [], results: items.length, paging: { current: 1, total: 1 }, response: items }, headers);
    return;
  }
  if (url.pathname === "/leagues/seasons") {
    send(response, 200, { get: "leagues/seasons", parameters: [], errors: [], results: SYNTHETIC_SEASONS.length, paging: { current: 1, total: 1 }, response: SYNTHETIC_SEASONS }, headers);
    return;
  }
  if (url.pathname === "/timezone") {
    send(response, 200, { get: "timezone", parameters: [], errors: [], results: SYNTHETIC_TIMEZONES.length, paging: { current: 1, total: 1 }, response: SYNTHETIC_TIMEZONES }, headers);
    return;
  }
  if (url.pathname === "/fixtures/rounds") {
    const result = querySyntheticRounds(url.searchParams);
    send(response, 200, { get: "fixtures/rounds", parameters: Object.fromEntries(url.searchParams), errors: result.errors, results: result.response.length, paging: { current: 1, total: 1 }, response: result.response }, headers);
    return;
  }
  if (url.pathname === "/standings") {
    const result = querySyntheticStandings(url.searchParams, { env: process.env });
    send(response, result.httpStatus ?? 200, { get: "standings", parameters: Object.fromEntries(url.searchParams), errors: result.errors, results: result.response.length, paging: { current: 1, total: 1 }, response: result.response }, headers);
    return;
  }
  if (["/players/topscorers", "/players/topassists", "/players/topyellowcards", "/players/topredcards"].includes(url.pathname)) {
    const result = querySyntheticPlayerRankings(url.searchParams, url.pathname.slice("/players/".length), { env: process.env });
    send(response, result.httpStatus ?? 200, { get: url.pathname.slice(1), parameters: Object.fromEntries(url.searchParams), errors: result.errors, results: result.response.length, paging: { current: 1, total: 1 }, response: result.response }, headers);
    return;
  }
  if (["/players/profiles", "/players", "/players/teams", "/players/squads", "/teams", "/teams/statistics", "/coachs", "/transfers", "/injuries", "/trophies", "/venues"].includes(url.pathname)) {
    const result = querySyntheticProductEndpoint(url.pathname, url.searchParams);
    const count = Array.isArray(result.response) ? result.response.length : Object.keys(result.response ?? {}).length ? 1 : 0;
    send(response, 200, { get: url.pathname.slice(1), parameters: Object.fromEntries(url.searchParams), errors: [], results: count, paging: { current: 1, total: 1 }, response: result.response }, headers);
    return;
  }
  if (url.pathname === "/fixtures/events") {
    const result = querySyntheticFixtureEvents(url.searchParams, { ciMode: "loopback", env: process.env });
    send(response, result.httpStatus ?? 200, { get: "fixtures/events", parameters: Object.fromEntries(url.searchParams), errors: result.errors, results: result.response.length, paging: { current: 1, total: 1 }, response: result.response }, headers);
    return;
  }
  if (url.pathname === "/fixtures/statistics") {
    const result = querySyntheticFixtureStatistics(url.searchParams, { ciMode: "loopback", env: process.env });
    send(response, result.httpStatus ?? 200, { get: "fixtures/statistics", parameters: Object.fromEntries(url.searchParams), errors: result.errors, results: result.response.length, paging: { current: 1, total: 1 }, response: result.response }, headers);
    return;
  }
  if (url.pathname === "/fixtures/lineups") {
    const result = querySyntheticFixtureLineups(url.searchParams, { ciMode: "loopback", env: process.env });
    send(response, result.httpStatus ?? 200, { get: "fixtures/lineups", parameters: Object.fromEntries(url.searchParams), errors: result.errors, results: result.response.length, paging: { current: 1, total: 1 }, response: result.response }, headers);
    return;
  }
  if (url.pathname === "/fixtures/players") {
    const result = querySyntheticFixturePlayers(url.searchParams, { ciMode: "loopback", env: process.env });
    send(response, result.httpStatus ?? 200, { get: "fixtures/players", parameters: Object.fromEntries(url.searchParams), errors: result.errors, results: result.response.length, paging: { current: 1, total: 1 }, response: result.response }, headers);
    return;
  }
  if (url.pathname === "/fixtures/headtohead") {
    const result = querySyntheticHeadToHead(url.searchParams);
    send(response, 200, { get: "fixtures/headtohead", parameters: Object.fromEntries(url.searchParams), errors: result.errors, results: result.response.length, paging: { current: 1, total: 1 }, response: result.response }, headers);
    return;
  }
  if (url.pathname === "/fixtures") {
    const date = url.searchParams.get("date");
    const profile = (process.env.SYNTHETIC_DATASET_PROFILE ?? "").trim().toLowerCase();
    if (
      date === SYNTHETIC_CI_LOAD_DATE
      && !url.searchParams.get("league")
      && !url.searchParams.get("live")
      && !url.searchParams.get("id")
      && !url.searchParams.get("status")
      && profile !== "p1-global"
    ) {
      const fixture = buildLoopbackCiFixture(date);
      send(response, 200, { get: "fixtures", parameters: Object.fromEntries(url.searchParams), errors: [], results: 1, paging: { current: 1, total: 1 }, response: [fixture] }, headers);
      return;
    }
    const revision = url.searchParams.get("id") === String(SYNTHETIC_CORRECTION_FIXTURE_ID) ? (counters.get(key) ?? 1) : 1;
    const result = querySyntheticFixtures(url.searchParams, { ciMode: "loopback", env: { ...process.env, revision } });
    const finalResponse = Array.isArray(result.response)
      ? result.response.map((item) => {
          const itemId = String(item?.fixture?.id ?? "");
          const itemStatusOverride = runtimeOverrides.fixtureStatusOverrides[itemId] ?? null;
          const hasDateOverride = Object.prototype.hasOwnProperty.call(runtimeOverrides.fixtureDateOverrides, itemId);
          if (!itemStatusOverride && !hasDateOverride) return item;
          return {
            ...item,
            fixture: {
              ...item.fixture,
              date: hasDateOverride ? runtimeOverrides.fixtureDateOverrides[itemId] : item.fixture.date,
              status: itemStatusOverride
                ? {
                    ...item.fixture.status,
                    short: itemStatusOverride.short ?? item.fixture.status.short,
                    long: itemStatusOverride.long ?? item.fixture.status.long,
                    elapsed: itemStatusOverride.elapsed !== undefined ? itemStatusOverride.elapsed : item.fixture.status.elapsed,
                  }
                : item.fixture.status,
            },
            goals: itemStatusOverride?.goals ? { ...item.goals, ...itemStatusOverride.goals } : item.goals,
          };
        })
      : result.response;
    send(response, result.httpStatus ?? 200, { get: "fixtures", parameters: Object.fromEntries(url.searchParams), errors: result.errors, results: finalResponse.length, paging: { current: 1, total: 1 }, response: finalResponse }, headers);
    return;
  }
  send(response, 200, { get: url.pathname.slice(1), parameters: Object.fromEntries(url.searchParams), errors: [], results: 0, paging: { current: 1, total: 1 }, response: [] }, headers);
});

server.listen(port, host, () => {
  console.log(`Mock API-Football listening on http://${host}:${port}`);
});

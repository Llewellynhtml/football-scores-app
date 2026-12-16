import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { cacheKey, cachePolicy } from "./football-cache.ts";
import { normalizeFavourites } from "../components/FavouriteButton.tsx";
import { teamIdFromSlug, teamUrl } from "./slug.ts";
import { querySyntheticPlayerRankings, querySyntheticProductEndpoint, querySyntheticStandings } from "../../scripts/lib/synthetic-football-dataset.mjs";

const params = (values) => new URLSearchParams(Object.entries(values).map(([key, value]) => [key, String(value)]));

test("P3 standings preserve multiple provider groups and official ranks", () => {
  const result = querySyntheticStandings(params({ league: 9001, season: 2026 }));
  assert.equal(result.errors.length, 0);
  assert.equal(result.response[0].league.standings.length, 2);
  assert.deepEqual(result.response[0].league.standings.map((group) => group.map((row) => row.rank)), [[1, 2, 3], [1, 2]]);
  assert.equal(result.response[0].league.standings[0][0].description, "Qualification");
});

test("P3 standings preserve null split statistics rather than inventing zero", () => {
  const result = querySyntheticStandings(params({ league: 9001, season: 2026 }));
  assert.equal(result.response[0].league.standings[0][1].home.win, null);
  assert.equal(result.response[0].league.standings[0][1].home.goals.for, null);
});

test("P3 historical standings select the requested exact season", () => {
  const result = querySyntheticStandings(params({ league: 9003, season: 2024 }));
  assert.equal(result.response[0].league.id, 9003);
  assert.equal(result.response[0].league.season, 2024);
});

test("P3 unsupported competitions return no standings or rankings", () => {
  assert.deepEqual(querySyntheticStandings(params({ league: 9012, season: 2026 })).response, []);
  assert.deepEqual(querySyntheticPlayerRankings(params({ league: 9012, season: 2026 }), "topscorers").response, []);
});

for (const category of ["topscorers", "topassists", "topyellowcards", "topredcards"]) {
  test(`P3 deterministic ${category} contract contains exact-season statistics`, () => {
    const result = querySyntheticPlayerRankings(params({ league: 9001, season: 2026 }), category);
    assert.equal(result.response.length, 3);
    assert.equal(result.response[0].statistics[0].league.id, 9001);
    assert.equal(result.response[0].statistics[0].league.season, 2026);
    assert.equal(result.response[0].statistics[1].league.id, 9999);
    assert.equal(result.response[1].player.photo, null);
  });
}

test("P3 canonical cache keys isolate endpoint league and season without view duplication", () => {
  const namespace = "p3-test";
  const standings = cacheKey("/standings", { league: 9001, season: 2026 }, namespace);
  assert.equal(standings, cacheKey("/standings", { season: 2026, league: 9001 }, namespace));
  assert.notEqual(standings, cacheKey("/standings", { league: 9001, season: 2025 }, namespace));
  assert.notEqual(cacheKey("/players/topscorers", { league: 9001, season: 2026 }, namespace), cacheKey("/players/topassists", { league: 9001, season: 2026 }, namespace));
});

test("P3 cache policy uses longer historical freshness and stale windows", () => {
  const now = Date.parse("2026-12-14T00:00:00Z");
  const current = cachePolicy("/standings", { league: 9001, season: 2026 }, "current", now);
  const historical = cachePolicy("/players/topscorers", { league: 9001, season: 2024 }, "current", now);
  assert.deepEqual(current, { ttlSeconds: 21600, staleSeconds: 172800 });
  assert.deepEqual(historical, { ttlSeconds: 604800, staleSeconds: 2592000 });
});

test("volatile injury data uses the documented four-hour cache while stable profile data remains long-lived", () => {
  assert.deepEqual(cachePolicy("/injuries", { player: 9401, season: 2026 }, "current"), { ttlSeconds: 14400, staleSeconds: 43200 });
  assert.deepEqual(cachePolicy("/trophies", { player: 9401 }, "current"), { ttlSeconds: 86400, staleSeconds: 604800 });
});

test("team routes carry stable provider IDs and retain legacy name-only parsing", () => {
  assert.equal(teamUrl("United FC", 9501), "/teams/united-fc-9501");
  assert.equal(teamIdFromSlug("united-fc-9501"), 9501);
  assert.equal(teamIdFromSlug("united-fc"), null);
});

test("P3 route lazily requests only the selected ranking category", async () => {
  const source = await readFile(new URL("../app/standings/[league]/page.tsx", import.meta.url), "utf8");
  assert.match(source, /view === "players" \? getCompetitionPlayerRankings/);
  assert.doesNotMatch(source, /Promise\.all\([^)]*getCompetitionPlayerRankings/s);
  assert.match(source, /prefetch=\{false\}/);
  assert.match(source, /invalidSelection \? Promise\.resolve\(null\)/);
});

test("P3 requests remain non-essential and validate exact provider statistics entries", async () => {
  const source = await readFile(new URL("./football.ts", import.meta.url), "utf8");
  assert.match(source, /entry\.league\?\.id === leagueId && entry\.league\?\.season === season/);
  assert.match(source, /rankingEndpoint\(category\)/);
  assert.doesNotMatch(source, /rankingEndpoint\(category\)[\s\S]{0,300}essential:\s*true/);
});

test("player profile synthetic contracts cover profile, exact season, career, trophies, and injuries", () => {
  assert.equal(querySyntheticProductEndpoint("/players/profiles", params({ search: "Player" })).response[0].player.id, 9401);
  const player = querySyntheticProductEndpoint("/players", params({ id: 9401, season: 2026 })).response[0];
  assert.equal(player.statistics[0].league.season, 2026);
  assert.equal(querySyntheticProductEndpoint("/players/teams", params({ player: 9401 })).response.length, 2);
  assert.equal(querySyntheticProductEndpoint("/trophies", params({ player: 9401 })).response[0].place, "Winner");
  assert.equal(querySyntheticProductEndpoint("/injuries", params({ player: 9401, season: 2026 })).response[0].player.reason, "Knock");
});

test("team product contracts cover venue, squad, coach, transfers, and object statistics", () => {
  assert.equal(querySyntheticProductEndpoint("/teams", params({ search: "Synthetic Club 1" })).response[0].venue.id, 9601);
  assert.equal(querySyntheticProductEndpoint("/players/squads", params({ team: 9501 })).response[0].players.length, 2);
  assert.equal(querySyntheticProductEndpoint("/coachs", params({ team: 9501 })).response[0].id, 9701);
  assert.equal(querySyntheticProductEndpoint("/transfers", params({ team: 9501 })).response[0].update.length, 1);
  assert.equal(Array.isArray(querySyntheticProductEndpoint("/teams/statistics", params({ team: 9501, league: 9001, season: 2026 })).response), false);
});

test("team statistics object response is normalized inside the accepted requester before caching", async () => {
  const source = await readFile(new URL("./football-request.ts", import.meta.url), "utf8");
  assert.match(source, /normalizeResponse\(envelope\.response\)/);
  assert.match(source, /raw = \{ \.\.\.envelope, response:/);
});

test("profiles enforce bounded searches and context-bound team statistics", async () => {
  const source = await readFile(new URL("./football.ts", import.meta.url), "utf8");
  assert.match(source, /search\.length < 4 \|\| search\.length > 80/);
  assert.match(source, /contextValid \? apiGet<Record<string, unknown>>\("\/teams\/statistics"/);
  assert.match(source, /apiGet<Record<string, unknown>>\("\/injuries", \{ player: playerId, season \}/);
});

test("basic favourites are device-local, bounded, and reject unsafe persisted entries", async () => {
  const valid = { kind: "team", id: 9501, name: "Synthetic Club", href: "/teams/synthetic-club-9501" };
  assert.deepEqual(normalizeFavourites([valid, { ...valid, href: "javascript:alert(1)" }, { ...valid, name: "" }]), [valid]);
  assert.equal(normalizeFavourites(Array.from({ length: 55 }, (_, index) => ({ ...valid, id: index + 1 }))).length, 50);
  const source = await readFile(new URL("../components/FavouriteButton.tsx", import.meta.url), "utf8");
  assert.match(source, /localStorage/);
  assert.match(source, /slice\(-50\)/);
  assert.doesNotMatch(source, /fetch\(|supabase|database/i);
});

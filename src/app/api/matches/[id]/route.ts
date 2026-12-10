import { NextResponse } from "next/server";
import {
  getCompetitionCoverageForLeague,
  getFixtureByIdWithProvenance,
  getFixtureEvents,
  getFixtureHeadToHead,
  getFixtureLineups,
  getFixturePlayers,
  getFixtureStatistics,
} from "@/lib/football";
import { FOOTBALL_DATA_MODE } from "@/lib/football-config";
import {
  buildMatchDataFreshness,
  computeMatchRefreshPolicy,
  H2H_DEFAULT_LIMIT,
  normalizeHeadToHead,
  parseBoundedPositiveId,
  resolveSectionAvailability,
} from "@/lib/football-match-centre";
import { FootballQuotaUnavailableError } from "@/lib/football-quota";

const ALLOWED_SECTIONS = new Set(["overview", "events", "statistics", "lineups", "players", "h2h"]);
const ALLOWED_QUERY_KEYS = new Set(["section"]);

function jsonNoStore(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function classifyProviderError(error: unknown): { code: string; message: string; status: number } {
  if (error instanceof FootballQuotaUnavailableError) {
    return {
      code: "quota_unavailable",
      message: "Match data is temporarily unavailable while the provider quota resets.",
      status: 503,
    };
  }
  return {
    code: "provider_unavailable",
    message: "Match data is temporarily unavailable. Please try again shortly.",
    status: 503,
  };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: rawId } = await context.params;
  const fixtureId = parseBoundedPositiveId(rawId);
  if (!fixtureId) {
    return jsonNoStore({ ok: false, code: "invalid_fixture_id", error: "Fixture identifier must be a positive integer." }, 400);
  }

  const { searchParams } = new URL(request.url);
  for (const key of searchParams.keys()) {
    if (!ALLOWED_QUERY_KEYS.has(key)) {
      return jsonNoStore({ ok: false, code: "unsupported_parameter", error: `Unsupported query parameter "${key}".` }, 400);
    }
  }

  const sectionParams = searchParams.getAll("section");
  if (sectionParams.length > 1) {
    return jsonNoStore({ ok: false, code: "duplicate_parameter", error: "Duplicate section parameter is not allowed." }, 400);
  }

  const section = (sectionParams[0] ?? "overview").trim().toLowerCase() || "overview";
  if (!ALLOWED_SECTIONS.has(section)) {
    return jsonNoStore(
      { ok: false, code: "invalid_section", error: "Section must be one of overview, events, statistics, lineups, players, h2h." },
      400,
    );
  }

  let lookup: Awaited<ReturnType<typeof getFixtureByIdWithProvenance>>;
  try {
    lookup = await getFixtureByIdWithProvenance(fixtureId);
  } catch (error) {
    const classified = classifyProviderError(error);
    return jsonNoStore({ ok: false, code: classified.code, error: classified.message, apiRespondedAt: new Date().toISOString() }, classified.status);
  }

  const { fixture, provenance } = lookup;
  if (!fixture) {
    return jsonNoStore(
      { ok: false, code: "fixture_not_found", error: "Fixture was not found.", provenance, apiRespondedAt: new Date().toISOString() },
      404,
    );
  }

  const coverageResult = await getCompetitionCoverageForLeague(fixture.league.id, fixture.league.season);
  const coverage = coverageResult.coverage;
  const coverageStatus = coverageResult.status;
  const planMode = FOOTBALL_DATA_MODE === "current" ? "current" : "free";
  const refreshPolicy = computeMatchRefreshPolicy({
    status: fixture.status,
    kickoffIso: fixture.date || null,
    planMode,
  });

  const apiRespondedAt = new Date().toISOString();
  const overviewFreshness = buildMatchDataFreshness(fixture.freshness, apiRespondedAt);

  if (section === "overview") {
    return jsonNoStore({
      ok: true,
      section: "overview",
      fixture,
      provenance,
      coverage,
      coverageStatus,
      coverageReason: coverageResult.reason,
      freshness: overviewFreshness,
      refreshPolicy,
      apiRespondedAt,
    });
  }

  if (section === "events" || section === "statistics" || section === "lineups" || section === "players") {
    const bundledState = fixture.bundledPresence[section];
    const coverageFlag = coverageStatus === "known" && coverage
      ? section === "events"
        ? coverage.fixtures.events
        : section === "statistics"
          ? coverage.fixtures.statistics_fixtures
          : section === "lineups"
            ? coverage.fixtures.lineups
            : coverage.fixtures.statistics_players
      : null;

    if (bundledState === "present_populated") {
      return jsonNoStore({
        ok: true,
        section,
        source: "bundled",
        bundledState,
        availability: "available",
        [section]: fixture[section],
        coverageStatus,
        freshness: overviewFreshness,
        apiRespondedAt,
      });
    }

    // Genuine empty bundled array from /fixtures?id= MUST NOT trigger a redundant granular endpoint call.
    if (bundledState === "present_empty") {
      return jsonNoStore({
        ok: true,
        section,
        source: "bundled-empty",
        bundledState,
        availability: resolveSectionAvailability({
          section,
          fixtureStatus: fixture.status,
          hasData: false,
          coverage,
          coverageStatus,
          bundledState,
        }),
        [section]: [],
        coverageStatus,
        freshness: overviewFreshness,
        apiRespondedAt,
      });
    }

    // bundledState is "absent" or "malformed": check known exact-season coverage first
    if (coverageStatus === "known" && coverageFlag === false) {
      return jsonNoStore({
        ok: true,
        section,
        source: "coverage-gated",
        bundledState,
        availability: "not_covered",
        [section]: [],
        coverageStatus,
        freshness: overviewFreshness,
        apiRespondedAt,
      });
    }

    try {
      const result = section === "events"
        ? await getFixtureEvents(fixtureId).then((r) => ({ items: r.events, freshness: r.freshness }))
        : section === "statistics"
          ? await getFixtureStatistics(fixtureId).then((r) => ({ items: r.statistics, freshness: r.freshness }))
          : section === "lineups"
            ? await getFixtureLineups(fixtureId).then((r) => ({ items: r.lineups, freshness: r.freshness }))
            : await getFixturePlayers(fixtureId).then((r) => ({ items: r.players, freshness: r.freshness }));
      const endpointRespondedAt = new Date().toISOString();
      const sectionFreshness = buildMatchDataFreshness(result.freshness, endpointRespondedAt);
      return jsonNoStore({
        ok: true,
        section,
        source: "endpoint",
        bundledState,
        availability: resolveSectionAvailability({
          section,
          fixtureStatus: fixture.status,
          hasData: result.items.length > 0,
          coverage,
          coverageStatus,
          bundledState: result.items.length > 0 ? "present_populated" : "present_empty",
        }),
        [section]: result.items,
        coverageStatus,
        freshness: sectionFreshness,
        apiRespondedAt: endpointRespondedAt,
      });
    } catch (error) {
      const classified = classifyProviderError(error);
      return jsonNoStore(
        {
          ok: false,
          section,
          bundledState,
          availability: "unavailable",
          code: classified.code,
          error: classified.message,
          apiRespondedAt: new Date().toISOString(),
        },
        classified.status,
      );
    }
  }

  // section === "h2h": team IDs are derived strictly from the validated fixture (prevents arbitrary pair abuse)
  try {
    const result = await getFixtureHeadToHead(fixture.home.id, fixture.away.id, H2H_DEFAULT_LIMIT);
    const h2hRespondedAt = new Date().toISOString();
    const summary = normalizeHeadToHead(result.fixtures, fixture.home.id, fixture.away.id, {
      excludeFixtureId: fixture.id,
      limit: H2H_DEFAULT_LIMIT,
    });
    return jsonNoStore({
      ok: true,
      section: "h2h",
      source: "endpoint",
      availability: summary.totalMeetingsDisplayed > 0 ? "available" : "not_published",
      h2h: summary,
      freshness: buildMatchDataFreshness(result.freshness, h2hRespondedAt),
      apiRespondedAt: h2hRespondedAt,
    });
  } catch (error) {
    const classified = classifyProviderError(error);
    return jsonNoStore(
      {
        ok: false,
        section: "h2h",
        availability: "unavailable",
        code: classified.code,
        error: classified.message,
        apiRespondedAt: new Date().toISOString(),
      },
      classified.status,
    );
  }
}

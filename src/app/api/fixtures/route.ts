import { NextRequest, NextResponse } from "next/server";
import { dateInUtc, isISODate } from "@/lib/dates";
import { getDailyFixturesResult, getFixturesForLocalDay } from "@/lib/football";
import { filterDailyFixtures, normalizeDailyStatusFilter } from "@/lib/football-catalogue";
import { FOOTBALL_DATA_MODE, fixtureDateAllowed } from "@/lib/football-config";
import { isValidIanaTimeZone } from "@/lib/football-timezone";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const requestedDate = searchParams.get("date")?.trim();
  const requestedTimeZone = searchParams.get("timezone")?.trim();
  const statusParam = searchParams.get("status")?.trim();
  const leagueParam = searchParams.get("league")?.trim();
  const countryParam = searchParams.get("country")?.trim();

  if (requestedDate && !isISODate(requestedDate)) {
    return NextResponse.json(
      { ok: false, error: "Invalid fixture date; expected YYYY-MM-DD" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (requestedDate && !fixtureDateAllowed(requestedDate)) {
    return NextResponse.json(
      { ok: false, error: "Requested fixture date is outside the allowed operational date window" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (requestedTimeZone && !isValidIanaTimeZone(requestedTimeZone)) {
    return NextResponse.json(
      { ok: false, error: "Invalid IANA timezone" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const targetDate = requestedDate ?? process.env.FOOTBALL_FIXED_DATE_UTC ?? dateInUtc();

  try {
    const result = requestedTimeZone && requestedTimeZone !== "UTC"
      ? await getFixturesForLocalDay(targetDate, requestedTimeZone)
      : await getDailyFixturesResult(targetDate);

    const hasFilters = Boolean(statusParam || leagueParam || countryParam);
    const fixtures = hasFilters
      ? filterDailyFixtures(result.fixtures, {
          status: normalizeDailyStatusFilter(statusParam),
          league: leagueParam,
          country: countryParam,
        })
      : result.fixtures;

    return NextResponse.json(
      {
        ok: true,
        date: targetDate,
        timezone: requestedTimeZone || "UTC",
        count: fixtures.length,
        freshness: result.freshness ?? null,
        fixtures,
      },
      {
        headers: {
          "Cache-Control": FOOTBALL_DATA_MODE === "current"
            ? "public, s-maxage=30, stale-while-revalidate=30"
            : "public, s-maxage=300, stale-while-revalidate=600",
        },
      },
    );
  } catch (error) {
    console.error("Football fixtures unavailable", error);
    return NextResponse.json(
      { ok: false, error: "Football fixtures temporarily unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { getAvailableSeasons, getCompetitionCatalog, getCountries, getSupportedTimezones } from "@/lib/football";
import { parseCatalogueQueryParams } from "@/lib/football-catalogue";
import { slugify } from "@/lib/slug";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const parsed = parseCatalogueQueryParams(request.nextUrl.searchParams);
  if (!parsed.ok) {
    return NextResponse.json(
      { ok: false, error: parsed.error },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const {
    country: countryParam,
    type: typeParam,
    current: currentParam,
    season: seasonYear,
    search: searchParam,
    includeTimezones,
  } = parsed;

  try {
    // Always fetch the single canonical cached global reference datasets so arbitrary
    // user query combinations never create unbounded upstream provider traffic.
    const [countriesResult, competitionsResult, seasonsResult, timezonesResult] = await Promise.all([
      getCountries(),
      getCompetitionCatalog(),
      getAvailableSeasons(),
      includeTimezones ? getSupportedTimezones() : Promise.resolve({ timezones: [] as string[], freshness: undefined }),
    ]);

    const countryNeedle = countryParam ? slugify(countryParam) : null;
    const countryLower = countryParam ? countryParam.toLocaleLowerCase("en") : null;

    const filteredCompetitions = competitionsResult.competitions.filter((competition) => {
      if (
        countryNeedle
        && competition.country.slug !== countryNeedle
        && competition.country.name.normalize("NFC").toLocaleLowerCase("en") !== countryLower
      ) {
        return false;
      }
      if (typeParam && competition.type.toLowerCase() !== typeParam) return false;
      if (currentParam === "true" && !competition.seasons.some((season) => season.current)) return false;
      if (currentParam === "false" && competition.seasons.some((season) => season.current)) return false;
      if (seasonYear !== undefined && !competition.availableSeasonYears.includes(seasonYear)) return false;
      if (
        searchParam
        && !competition.name.normalize("NFC").toLocaleLowerCase("en").includes(searchParam)
        && !competition.country.name.normalize("NFC").toLocaleLowerCase("en").includes(searchParam)
      ) {
        return false;
      }
      return true;
    });

    return NextResponse.json(
      {
        ok: true,
        countries: countriesResult.countries,
        competitions: filteredCompetitions,
        seasons: seasonsResult.seasons,
        ...(includeTimezones ? { timezones: timezonesResult.timezones } : {}),
        freshness: {
          countries: countriesResult.freshness ?? null,
          competitions: competitionsResult.freshness ?? null,
          seasons: seasonsResult.freshness ?? null,
        },
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
        },
      },
    );
  } catch (error) {
    console.error("Football catalogue unavailable", error);
    return NextResponse.json(
      { ok: false, error: "Football catalogue temporarily unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}

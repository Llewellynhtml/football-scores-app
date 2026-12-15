import { createHash } from "node:crypto";

export type ValidatedCacheResponse = { response: unknown[]; stale: boolean; expiresAt: string; staleUntil: string; updatedAt: string | null };
export type CacheRow = { payload: unknown; expires_at: unknown; stale_until: unknown; updated_at?: unknown };

export type CachePolicy = { ttlSeconds: number; staleSeconds: number };

export function canonicalCacheTimestamp(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "") throw new Error("Invalid cache timestamp");
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) throw new Error("Invalid cache timestamp");
  return new Date(timestamp).toISOString();
}

export function cachePolicy(
  pathname: string,
  params: Record<string, string | number | undefined>,
  mode: string,
  now = Date.now(),
): CachePolicy {
  if (pathname === "/fixtures") {
    if (params.live !== undefined) return { ttlSeconds: 20, staleSeconds: 60 };
    if (typeof params.status === "string" && /^(FT|AET|PEN)(-|$)/.test(params.status)) return { ttlSeconds: 21600, staleSeconds: 86400 };
    if (typeof params.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(params.date)) {
      const endOfUtcDayMs = Date.parse(`${params.date}T23:59:59Z`);
      // Keep a 6-hour post-midnight buffer so late-night fixtures crossing UTC midnight
      // (including extra time / penalties) are never frozen at historical TTL while still live.
      if (Number.isFinite(endOfUtcDayMs) && endOfUtcDayMs + 6 * 3600_000 < now) {
        return { ttlSeconds: 21600, staleSeconds: 604800 };
      }
    }
    if (params.id !== undefined) return { ttlSeconds: mode === "current" ? 60 : 900, staleSeconds: mode === "current" ? 120 : 3600 };
    if (params.date !== undefined) return { ttlSeconds: mode === "current" ? 60 : 900, staleSeconds: mode === "current" ? 120 : 3600 };
    return { ttlSeconds: 300, staleSeconds: 900 };
  }
  if (pathname === "/fixtures/events") return { ttlSeconds: 30, staleSeconds: 120 };
  if (pathname === "/fixtures/lineups") return { ttlSeconds: 120, staleSeconds: 600 };
  if (pathname === "/fixtures/statistics" || pathname === "/fixtures/players") return { ttlSeconds: 60, staleSeconds: 300 };
  if (pathname === "/fixtures/headtohead") return { ttlSeconds: 21600, staleSeconds: 86400 };
  if (pathname === "/fixtures/rounds") return { ttlSeconds: 21600, staleSeconds: 86400 };
  if (pathname === "/standings" || pathname.startsWith("/players/top")) {
    const season = typeof params.season === "number" ? params.season : Number(params.season);
    const currentYear = new Date(now).getUTCFullYear();
    const historical = Number.isInteger(season) && season < currentYear - 1;
    return historical
      ? { ttlSeconds: 604800, staleSeconds: 2592000 }
      : { ttlSeconds: 21600, staleSeconds: 172800 };
  }
  if (pathname === "/countries" || pathname === "/timezone" || pathname === "/leagues/seasons") {
    return { ttlSeconds: 604800, staleSeconds: 2592000 };
  }
  if (pathname === "/leagues") return { ttlSeconds: 86400, staleSeconds: 604800 };
  if (pathname === "/teams" || pathname === "/players") return { ttlSeconds: 43200, staleSeconds: 259200 };
  if (pathname === "/players/profiles" || pathname === "/players/squads" || pathname === "/players/teams") return { ttlSeconds: 604800, staleSeconds: 2592000 };
  if (pathname === "/teams/statistics") return { ttlSeconds: 43200, staleSeconds: 604800 };
  if (pathname === "/coachs" || pathname === "/venues") return { ttlSeconds: 604800, staleSeconds: 2592000 };
  if (pathname === "/injuries") return { ttlSeconds: 14400, staleSeconds: 43200 };
  if (pathname === "/transfers" || pathname === "/trophies" || pathname === "/sidelined") return { ttlSeconds: 86400, staleSeconds: 604800 };
  if (pathname === "/predictions") return { ttlSeconds: 3600, staleSeconds: 10800 };
  if (pathname === "/odds") return { ttlSeconds: 10800, staleSeconds: 10800 };
  if (pathname === "/odds/live") return { ttlSeconds: 15, staleSeconds: 30 };
  return { ttlSeconds: 900, staleSeconds: 3600 };
}

export function cacheKey(path: string, params: Record<string, string | number | undefined>, mode: string) {
  const sorted = Object.entries(params).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b));
  return createHash("sha256").update(JSON.stringify([mode, path, sorted])).digest("hex");
}

function validTimestamp(value: unknown) {
  if (typeof value !== "string" || value.trim() === "") return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function validateCacheRow(row: CacheRow, allowStale: boolean, now = Date.now()): ValidatedCacheResponse | null {
  if (!Array.isArray(row.payload)) return null;
  const expiresAt = validTimestamp(row.expires_at);
  const staleUntil = validTimestamp(row.stale_until);
  const updatedAt = row.updated_at === undefined ? null : validTimestamp(row.updated_at);
  if (expiresAt === null || staleUntil === null || staleUntil < expiresAt || (row.updated_at !== undefined && updatedAt === null)) return null;
  if (allowStale ? staleUntil <= now : expiresAt <= now) return null;
  return {
    response: row.payload,
    stale: expiresAt <= now,
    expiresAt: new Date(expiresAt).toISOString(),
    staleUntil: new Date(staleUntil).toISOString(),
    updatedAt: updatedAt === null ? null : new Date(updatedAt).toISOString(),
  };
}

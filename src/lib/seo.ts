import type { Metadata } from "next";
import { getSiteUrl } from "@/lib/site-url";

function dataModeFromEnv(env: NodeJS.ProcessEnv): "free" | "current" {
  const raw = (env.API_FOOTBALL_DATA_MODE ?? env.API_FOOTBALL_PLAN ?? "free").trim().toLowerCase();
  return ["current", "paid", "pro", "ultra", "mega"].includes(raw) ? "current" : "free";
}

function siteUrlFromEnv(env: NodeJS.ProcessEnv): string {
  const configured = env.SITE_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  return env === process.env ? getSiteUrl() : "http://localhost:3000";
}

export function isSyntheticProviderRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  const providerMode = (env.API_FOOTBALL_PROVIDER_MODE ?? "").trim().toLowerCase();
  if (providerMode.startsWith("synthetic")) return true;
  if (env.MARIADB_ISOLATED_DATABASE === "true") return true;
  if (env.GOOGLE_CLOUD_SYNTHETIC_AUTHORISED === "true") return true;
  if (env.MARIADB_HOSTED_STAGING_AUTHORISED === "true") return true;
  return false;
}

export function isIndexableEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  if (isSyntheticProviderRuntime(env)) return false;
  if (env.ALLOW_SEARCH_INDEXING?.trim().toLowerCase() !== "true") return false;
  if (dataModeFromEnv(env) !== "current") return false;
  try {
    const url = new URL(siteUrlFromEnv(env));
    if (["localhost", "127.0.0.1", "::1"].includes(url.hostname.toLowerCase())) return false;
  } catch {
    return false;
  }
  return true;
}

export function canonicalUrl(pathname: string): string {
  const base = getSiteUrl();
  const normalizedPath = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return normalizedPath === "/" ? base : `${base}${normalizedPath}`;
}

export function buildPageMetadata(options: {
  title: string;
  description: string;
  canonicalPath: string;
  noindex?: boolean;
}): Metadata {
  const allowIndex = !options.noindex && isIndexableEnvironment();
  const canonical = canonicalUrl(options.canonicalPath);

  return {
    title: options.title,
    description: options.description,
    alternates: { canonical },
    robots: allowIndex
      ? { index: true, follow: true }
      : { index: false, follow: !isSyntheticProviderRuntime() },
    openGraph: {
      type: "website",
      title: options.title,
      description: options.description,
      url: canonical,
    },
  };
}

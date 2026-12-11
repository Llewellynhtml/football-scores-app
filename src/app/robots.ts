import type { MetadataRoute } from "next";
import { isIndexableEnvironment } from "@/lib/seo";
import { getSiteUrl } from "@/lib/site-url";

export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  const base = getSiteUrl();

  if (!isIndexableEnvironment()) {
    return {
      rules: {
        userAgent: "*",
        disallow: "/",
      },
    };
  }

  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/cron/", "/api/usage", "/api/catalogue"],
    },
    sitemap: `${base}/sitemap.xml`,
  };
}

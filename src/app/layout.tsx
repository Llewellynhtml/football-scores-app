import type { Metadata } from "next";
import { isIndexableEnvironment, isSyntheticProviderRuntime } from "@/lib/seo";
import { getSiteUrl } from "@/lib/site-url";
import "./globals.css";

export function generateMetadata(): Metadata {
  const siteUrl = getSiteUrl();
  const indexable = isIndexableEnvironment();
  const synthetic = isSyntheticProviderRuntime();

  return {
    metadataBase: new URL(siteUrl),
    title: {
      default: "Global Football Scores & Fixtures | Live Sports",
      template: "%s",
    },
    description: "Global football scores, daily fixtures, competitions, countries and schedules across international and domestic tournaments.",
    robots: indexable
      ? { index: true, follow: true }
      : { index: false, follow: !synthetic },
    openGraph: {
      type: "website",
      title: "Global Football Scores & Fixtures | Live Sports",
      description: "Global football scores, daily fixtures, competitions and schedules.",
      url: siteUrl,
    },
  };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}

import Link from "next/link";
import { appendTimezoneQuery } from "@/lib/football-timezone";

export function SiteHeader({ explicitTz }: { date?: string; explicitTz?: string } = {}) {
  const scoresHref = appendTimezoneQuery("/", explicitTz);
  return (
    <header className="topbar">
      <Link className="brand" href={scoresHref} prefetch={false}>LIVE SPORTS</Link>
      <nav className="primaryNav" aria-label="Primary navigation">
        <Link href={scoresHref} prefetch={false}>Scores</Link>
        <Link href="/leagues" prefetch={false}>Leagues &amp; cups</Link>
        <Link href="/teams" prefetch={false}>Teams</Link>
        <Link href="/players" prefetch={false}>Players</Link>
        <Link href="/favourites" prefetch={false}>Favourites</Link>
        <Link href="/sports" prefetch={false}>Sports</Link>
      </nav>
    </header>
  );
}

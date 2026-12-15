import Link from "next/link";
import { SafeLogo } from "@/components/SafeLogo";
import { SiteHeader } from "@/components/SiteHeader";
import { searchPlayers } from "@/lib/football";
import { playerUrl } from "@/lib/slug";

type Props = { searchParams: Promise<{ q?: string }> };
export const metadata = { title: "Football player search | Live Sports", description: "Search global football player profiles." };
export default async function PlayersPage({ searchParams }: Props) {
  const query = (await searchParams).q?.trim() ?? "";
  let failed = false;
  const players = query.length >= 4 ? await searchPlayers(query).catch(() => { failed = true; return []; }) : [];
  return <main><SiteHeader /><section className="content pageTop"><p className="eyebrow">GLOBAL PLAYER SEARCH</p><h1 className="pageTitle">Players</h1><p className="muted">Search provider profiles by player surname. Enter at least four characters.</p><form className="teamSearchForm" action="/players"><label><span>Player name</span><input type="search" name="q" minLength={4} maxLength={80} defaultValue={query} required /></label><button type="submit">Search</button></form>{query && query.length < 4 ? <div className="notice">Enter at least four characters.</div> : null}{failed ? <div className="notice error" role="alert">Player search is temporarily unavailable.</div> : null}{query.length >= 4 && !failed && !players.length ? <div className="emptyState"><h2>No players found</h2><p>No matching provider profiles were returned.</p></div> : null}<div className="teamSearchResults">{players.map((player) => <Link className="teamSearchCard" href={playerUrl(player.name, player.id)} key={player.id} prefetch={false}><SafeLogo src={player.photo} alt="" fallbackText={player.name} size={48} /><div><strong>{player.name}</strong><span>{player.nationality ?? "Nationality unavailable"}</span></div></Link>)}</div></section></main>;
}

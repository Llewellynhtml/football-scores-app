import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LocalDateTime } from "@/components/LocalDateTime";
import { SafeLogo } from "@/components/SafeLogo";
import { SiteHeader } from "@/components/SiteHeader";
import { getCompetitionByIdOrRoute, getCompetitionPlayerRankings, getCompetitionStandings, type PlayerRankingCategory, type PlayerRankingEntry, type StandingRecord, type StandingRow, type StandingsScope } from "@/lib/football";
import type { RequestFreshness } from "@/lib/football-request";
import { buildPageMetadata, isSyntheticProviderRuntime } from "@/lib/seo";
import { playerUrl, teamUrl } from "@/lib/slug";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ league: string }>; searchParams: Promise<{ season?: string; view?: string; scope?: string; category?: string }> };
const categories: Array<{ key: PlayerRankingCategory; label: string }> = [
  { key: "topscorers", label: "Top scorers" }, { key: "topassists", label: "Assists" },
  { key: "topyellowcards", label: "Yellow cards" }, { key: "topredcards", label: "Red cards" },
];
const categoryFrom = (value?: string): PlayerRankingCategory => categories.some((item) => item.key === value) ? value as PlayerRankingCategory : "topscorers";
const scopeFrom = (value?: string): StandingsScope => value === "home" || value === "away" ? value : "overall";
const show = (value: number | null) => value === null ? "—" : String(value);
const recordFor = (row: StandingRow, scope: StandingsScope): StandingRecord => scope === "home" ? row.home : scope === "away" ? row.away : ({ played: row.played, win: row.win, draw: row.draw, lose: row.lose, goalsFor: row.goalsFor, goalsAgainst: row.goalsAgainst });

function FormCell({ form }: { form: string | null }) {
  if (!form) return <span className="standingsMuted">—</span>;
  return <span className="formRun" aria-label={`Recent form ${form}`}>{form.split("").map((result, index) => <span className={`formResult form-${result.toLowerCase()}`} key={`${result}-${index}`}>{result}</span>)}</span>;
}
function Freshness({ value }: { value?: RequestFreshness }) {
  if (!value?.updatedAt) return null;
  return <p className="dataFreshness" role="status">{value.state === "stale" ? "Stale cached data" : value.source === "persistent-cache" ? "Cached data" : "Provider data"}{" · Updated "}<LocalDateTime value={value.updatedAt} mode="datetime" /></p>;
}
function RankingValue({ entry, category }: { entry: PlayerRankingEntry; category: PlayerRankingCategory }) {
  const value = category === "topscorers" ? entry.goals : category === "topassists" ? entry.assists : category === "topyellowcards" ? entry.yellowCards : entry.redCards;
  const label = category === "topscorers" ? "Goals" : category === "topassists" ? "Assists" : category === "topyellowcards" ? "Yellow" : "Red";
  return <><strong>{show(value)}</strong><small>{label}</small></>;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const [{ league }, query] = await Promise.all([params, searchParams]);
  const competition = await getCompetitionByIdOrRoute(league).catch(() => undefined);
  if (competition === null) return { title: "Competition not found" };
  if (!competition) return buildPageMetadata({ title: "Football standings | Live Sports", description: "Global football standings and player rankings.", canonicalPath: "/leagues", noindex: true });
  const requested = query.season && /^\d{4}$/.test(query.season) ? Number(query.season) : null;
  const season = competition.seasons.find((item) => item.year === requested) ?? competition.activeSeason;
  return buildPageMetadata({ title: `${competition.name} ${season.year} Standings & Player Rankings | Live Sports`, description: `${competition.name} season ${season.year} official standings, top scorers, assists and disciplinary rankings.`, canonicalPath: `/standings/${competition.routeKey}`, noindex: Boolean(query.season || query.view || query.scope || query.category) });
}

export default async function StandingsPage({ params, searchParams }: Props) {
  const [{ league }, query] = await Promise.all([params, searchParams]);
  const competition = await getCompetitionByIdOrRoute(league).catch((error) => { console.error("Unable to resolve competition statistics", { league, error }); return undefined; });
  if (competition === null) notFound();
  if (!competition) return <main><SiteHeader /><section className="content pageTop"><div className="notice error" role="alert">Competition data is temporarily unavailable.</div></section></main>;
  const invalidSeason = query.season !== undefined && (!/^\d{4}$/.test(query.season) || !competition.seasons.some((item) => item.year === Number(query.season)));
  const invalidView = query.view !== undefined && query.view !== "standings" && query.view !== "players";
  const invalidScope = query.scope !== undefined && !["overall", "home", "away"].includes(query.scope);
  const invalidCategory = query.category !== undefined && !categories.some((item) => item.key === query.category);
  const invalidSelection = invalidSeason || invalidView || invalidScope || invalidCategory;
  const requested = !invalidSeason && query.season ? Number(query.season) : null;
  const season = competition.seasons.find((item) => item.year === requested) ?? competition.activeSeason;
  const view = query.view === "players" ? "players" : "standings";
  const scope = scopeFrom(query.scope);
  const category = categoryFrom(query.category);
  const rankingCovered = category === "topscorers" ? season.coverage.top_scorers : category === "topassists" ? season.coverage.top_assists : season.coverage.top_cards;
  const request = invalidSelection ? Promise.resolve(null) : view === "players" ? getCompetitionPlayerRankings(competition.id, season.year, category, rankingCovered) : getCompetitionStandings(competition.id, season.year, season.coverage.standings);
  const outcome = await request
    .then((value) => ({ value, failed: false as const }))
    .catch((error) => { console.error("Competition statistics request failed", { league: competition.id, season: season.year, view, category, error }); return { value: null, failed: true as const }; });
  const { value: result, failed } = outcome;
  const standings = result && "groups" in result ? result : null;
  const rankings = result && "entries" in result ? result : null;
  const base = `/standings/${competition.routeKey}`;
  const seasonPart = season.year === competition.activeSeason.year ? "" : `season=${season.year}`;
  const href = (...parts: string[]) => `${base}?${[seasonPart, ...parts].filter(Boolean).join("&")}`;
  return <main><SiteHeader /><section className="content pageTop">
    <nav className="breadcrumbNav" aria-label="Breadcrumb"><Link href="/leagues">Leagues &amp; cups</Link><span aria-hidden="true">/</span><span aria-current="page">{competition.name}</span></nav>
    <div className="leagueHero p3CompetitionHero"><SafeLogo src={competition.logo} alt={competition.name} fallbackText={competition.name} size={64} /><div><p className="eyebrow">{competition.country.name} · {competition.type}</p><h1 className="pageTitle">{competition.name}</h1><p className="muted">Season {season.year} standings and player rankings</p></div></div>
    {isSyntheticProviderRuntime() ? <div className="notice syntheticNotice" role="status">Deterministic synthetic competition statistics are active.</div> : null}
    <nav className="competitionTabs" aria-label="Competition sections"><Link href={`/leagues/${competition.routeKey}${seasonPart ? `?${seasonPart}` : ""}`}>Fixtures &amp; results</Link><Link className={view === "standings" ? "active" : ""} aria-current={view === "standings" ? "page" : undefined} href={href()}>Standings</Link><Link className={view === "players" ? "active" : ""} aria-current={view === "players" ? "page" : undefined} href={href("view=players")}>Player statistics</Link></nav>
    {competition.seasons.length > 1 ? <nav className="seasonSelectorBar" aria-label="Select season">{competition.seasons.map((option) => <Link key={option.year} className={option.year === season.year ? "filterChip active" : "filterChip"} href={`${base}?${[option.year === competition.activeSeason.year ? "" : `season=${option.year}`, view === "players" ? "view=players" : "", view === "players" ? `category=${category}` : `scope=${scope}`].filter(Boolean).join("&")}`} prefetch={false}>{option.year}{option.current ? " (Current)" : ""}</Link>)}</nav> : null}
    {invalidSelection ? <div className="notice error" role="alert">The requested season or statistics filter is invalid. Choose one of the available options.</div> : view === "standings" ? <StandingsView failed={failed} covered={season.coverage.standings} scope={scope} result={standings} href={href} leagueId={competition.id} season={season.year} /> : <RankingsView failed={failed} covered={rankingCovered} category={category} result={rankings} href={href} leagueId={competition.id} season={season.year} />}
  </section></main>;
}

function StandingsView({ failed, covered, scope, result, href, leagueId, season }: { failed: boolean; covered: boolean; scope: StandingsScope; result: Awaited<ReturnType<typeof getCompetitionStandings>> | null; href: (...parts: string[]) => string; leagueId: number; season: number }) {
  return <><nav className="subTabs" aria-label="Standings record">{(["overall", "home", "away"] as const).map((item) => <Link key={item} className={scope === item ? "active" : ""} href={href(`scope=${item}`)}>{item[0].toUpperCase() + item.slice(1)}</Link>)}</nav>{scope !== "overall" ? <p className="standingsMethodNote">Home and away statistics are provider supplied. Rows retain the official overall ordering; no generic tie-break rules are substituted.</p> : null}<Freshness value={result?.freshness} />
    {failed ? <div className="notice error" role="alert">Standings are temporarily unavailable. Please try again later.</div> : !covered ? <div className="emptyState"><h2>Standings are not supported</h2><p>The provider does not report standings coverage for this season.</p></div> : !result?.groups.length ? <div className="emptyState"><h2>No standings available</h2><p>No table was returned for this competition and season.</p></div> : <div className="standingsGroups">{result.groups.map((group) => <section className="standingsGroup" key={group.name}><div className="standingsGroupHeading"><div><p className="eyebrow">GROUP</p><h2>{group.name}</h2></div><span className="badge">{group.rows.length} teams</span></div><div className="tableWrap"><table className="standingsTable p3StandingsTable"><caption className="srOnly">{group.name} {scope} standings</caption><thead><tr><th>#</th><th>Club</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GF</th><th>GA</th><th>GD</th><th>Pts</th><th>Form</th><th>Zone</th></tr></thead><tbody>{group.rows.map((row) => { const record = recordFor(row, scope); return <tr key={`${group.name}-${row.team.id}`}><td>{row.rank}</td><th scope="row"><Link className="tableTeam" href={`${teamUrl(row.team.name, row.team.id)}?league=${leagueId}&season=${season}`} prefetch={false}><SafeLogo src={row.team.logo} alt="" fallbackText={row.team.name} size={24} /><span>{row.team.name}</span></Link></th><td>{show(record.played)}</td><td>{show(record.win)}</td><td>{show(record.draw)}</td><td>{show(record.lose)}</td><td>{show(record.goalsFor)}</td><td>{show(record.goalsAgainst)}</td><td>{scope === "overall" ? show(row.goalsDiff) : record.goalsFor !== null && record.goalsAgainst !== null ? show(record.goalsFor - record.goalsAgainst) : "—"}</td><td><strong>{scope === "overall" ? show(row.points) : "—"}</strong></td><td>{scope === "overall" ? <FormCell form={row.form} /> : "—"}</td><td className="standingDescription">{row.description ?? row.status ?? "—"}</td></tr>; })}</tbody></table></div></section>)}</div>}</>;
}

function RankingsView({ failed, covered, category, result, href, leagueId, season }: { failed: boolean; covered: boolean; category: PlayerRankingCategory; result: Awaited<ReturnType<typeof getCompetitionPlayerRankings>> | null; href: (...parts: string[]) => string; leagueId: number; season: number }) {
  return <><nav className="subTabs rankingTabs" aria-label="Player ranking category">{categories.map((item) => <Link key={item.key} className={category === item.key ? "active" : ""} href={href("view=players", `category=${item.key}`)} prefetch={false}>{item.label}</Link>)}</nav><p className="standingsMethodNote">Provider-ranked list for this exact league and season. The response may be limited and does not represent every competition player.</p><Freshness value={result?.freshness} />
    {failed ? <div className="notice error" role="alert">Player rankings are temporarily unavailable. Please try again later.</div> : !covered ? <div className="emptyState"><h2>This ranking is not supported</h2><p>The selected season does not advertise coverage for this ranking.</p></div> : !result?.entries.length ? <div className="emptyState"><h2>No ranking data available</h2><p>The provider returned no players for this category.</p></div> : <div className="tableWrap"><table className="standingsTable playerRankingTable"><caption className="srOnly">{categories.find((item) => item.key === category)?.label}</caption><thead><tr><th>#</th><th>Player</th><th>Club</th><th>Ranked stat</th><th>Apps</th><th>Minutes</th><th>Goals</th><th>Assists</th><th>Pens</th><th>Yellow</th><th>2nd yellow</th><th>Red</th></tr></thead><tbody>{result.entries.map((entry) => <tr key={`${category}-${entry.player.id}-${entry.team.id}`}><td>{entry.rank}</td><th scope="row"><Link className="tableTeam" href={`${playerUrl(entry.player.name, entry.player.id)}?season=${season}`} prefetch={false}><SafeLogo src={entry.player.photo} alt="" fallbackText={entry.player.name} size={36} /><span>{entry.player.name}</span></Link></th><td><Link className="tableTeam" href={`${teamUrl(entry.team.name, entry.team.id)}?league=${leagueId}&season=${season}`} prefetch={false}><SafeLogo src={entry.team.logo} alt="" fallbackText={entry.team.name} size={24} /><span>{entry.team.name}</span></Link></td><td><span className="rankingPrimary"><RankingValue entry={entry} category={category} /></span></td><td>{show(entry.appearances)}</td><td>{show(entry.minutes)}</td><td>{show(entry.goals)}</td><td>{show(entry.assists)}</td><td>{show(entry.penaltyGoals)}</td><td>{show(entry.yellowCards)}</td><td>{show(entry.yellowRedCards)}</td><td>{show(entry.redCards)}</td></tr>)}</tbody></table></div>}</>;
}

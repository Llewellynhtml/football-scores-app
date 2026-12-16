import type { Metadata } from "next";
import Link from "next/link";
import { SafeLogo } from "@/components/SafeLogo";
import { SafeMedia } from "@/components/SafeMedia";
import { notFound } from "next/navigation";
import { MatchList } from "@/components/MatchList";
import { FavouriteButton } from "@/components/FavouriteButton";
import { SiteHeader } from "@/components/SiteHeader";
import { getTeamBySlug, getTeamExtendedData, getTeamFixtures, type TeamDetailSection } from "@/lib/football";
import { footballDataContext } from "@/lib/football-config";

import { playerUrl } from "@/lib/slug";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ league?: string; season?: string; section?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;

  try {
    const team = await getTeamBySlug(slug);
    if (!team) return { title: "Team not found" };

    return {
      title: `${team.name} Fixtures & Team Profile | Football Scores`,
      description: `Latest ${team.name} team information and upcoming fixtures.`,
    };
  } catch (error) {
    console.error("Team metadata API error", { slug, error });
    return {
      title: "Football team | Live Sports",
      description: "Football team profile and fixtures.",
    };
  }
}

export default async function TeamPage({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const dataContext = footballDataContext();
  const section: TeamDetailSection = (["squad", "coaches", "transfers", "statistics", "injuries"] as const).includes(query.section as TeamDetailSection) ? query.section as TeamDetailSection : "squad";
  let team: Awaited<ReturnType<typeof getTeamBySlug>> = null;
  let fixtures: Awaited<ReturnType<typeof getTeamFixtures>> = [];
  let apiError = false;
  let extended: Awaited<ReturnType<typeof getTeamExtendedData>> | null = null;

  try {
    team = await getTeamBySlug(slug);
  } catch (error) {
    apiError = true;
    console.error("Unable to load API-Football team", { slug, error });
  }

  if (!team && !apiError) notFound();

  if (team) {
    try {
      const league = query.league && /^\d+$/.test(query.league) ? Number(query.league) : undefined;
      const season = query.season && /^\d{4}$/.test(query.season) ? Number(query.season) : undefined;
      [fixtures, extended] = await Promise.all([getTeamFixtures(team.id), getTeamExtendedData(team.id, league, season, section)]);
    } catch (error) {
      apiError = true;
      console.error("Unable to load API-Football team fixtures", { teamId: team.id, error });
    }
  }

  if (!team) {
    return (
      <main>
        <SiteHeader />
        <section className="content pageTop">
          <div className="notice error">
            Team data could not be loaded from API-Football right now. Please try again later.
          </div>
        </section>
      </main>
    );
  }

  return (
    <main>
      <SiteHeader />
      <section className="content pageTop">
        <div className="teamHero">
          <SafeLogo src={team.logo} alt={team.name} fallbackText={team.name} size={84} />
          <div>
            <p className="eyebrow">{team.country}</p>
            <h1 className="pageTitle">{team.name}</h1>
            {team.founded || team.venue?.name ? (
              <p className="muted">
                {team.founded ? `Founded ${team.founded}` : ""}
                {team.founded && team.venue?.name ? " · " : ""}
                {team.venue?.name ?? ""}
              </p>
            ) : null}
            <FavouriteButton favourite={{ kind: "team", id: team.id, name: team.name, href: `/teams/${slug}` }} />
          </div>
        </div>

        <section className="teamProfileDetails">
          <div className="teamProfileFacts">
            <div>
              <span>Team code</span>
              <strong>{team.code ?? "—"}</strong>
            </div>
            <div>
              <span>National team</span>
              <strong className={team.national ? "teamFlagState active" : "teamFlagState"}>
                {team.national ? "Yes" : "No"}
              </strong>
            </div>
            <div>
              <span>Founded</span>
              <strong>{team.founded ?? "—"}</strong>
            </div>
            <div>
              <span>Country</span>
              <strong>{team.country}</strong>
            </div>
            <div>
              <span>Stadium</span>
              <strong>{team.venue?.name ?? "—"}</strong>
            </div>
            <div>
              <span>Address</span>
              <strong>{team.venue?.address ?? "—"}</strong>
            </div>
            <div>
              <span>City</span>
              <strong>{team.venue?.city ?? "—"}</strong>
            </div>
            <div>
              <span>Capacity</span>
              <strong>{team.venue?.capacity?.toLocaleString("en-ZA") ?? "—"}</strong>
            </div>
            <div>
              <span>Surface</span>
              <strong>{team.venue?.surface ?? "—"}</strong>
            </div>
          </div>

          {team.venue?.image ? (
            <div className="teamVenueCard">
              <SafeMedia src={team.venue.image} alt={team.venue.name ?? `${team.name} stadium`} />
              <div className="teamVenueCaption">
                <div>
                  <p className="eyebrow">HOME VENUE</p>
                  <h2>{team.venue.name ?? "Stadium"}</h2>
                </div>
                <span>{[team.venue.city, team.venue.capacity ? `${team.venue.capacity.toLocaleString("en-ZA")} capacity` : null].filter(Boolean).join(" · ")}</span>
              </div>
            </div>
          ) : null}
        </section>

        {extended ? <>
          <nav className="subTabs" aria-label="Team profile sections">{(["squad", "coaches", "transfers", "statistics", "injuries"] as const).map((item) => <Link className={section === item ? "active" : ""} href={`/teams/${slug}?${new URLSearchParams({ ...(query.league ? { league: query.league } : {}), ...(query.season ? { season: query.season } : {}), section: item })}`} key={item} prefetch={false}>{item[0].toUpperCase() + item.slice(1)}</Link>)}</nav>
          {section === "squad" ? <section><div className="sectionHeading"><div><p className="eyebrow">CURRENT SQUAD</p><h2>Current players</h2></div><span className="badge">{extended.squad.length}</span></div><p className="standingsMethodNote">The squad endpoint reports the current team roster; it is not a historical season snapshot.</p>{extended.squad.length ? <div className="profileCardGrid">{extended.squad.map((player) => <Link className="profileMiniCard" href={playerUrl(player.name, player.id)} key={player.id} prefetch={false}><SafeLogo src={player.photo} alt="" fallbackText={player.name} size={42} /><span><strong>{player.name}</strong><small>{[player.position, player.number ? `#${player.number}` : null].filter(Boolean).join(" · ")}</small></span></Link>)}</div> : <p className="muted">No current squad was returned.</p>}</section> : null}
          {section === "coaches" ? <section><div className="sectionHeading"><div><p className="eyebrow">COACHES</p><h2>Coaching staff</h2></div></div>{extended.coaches.length ? <div className="profileCardGrid">{extended.coaches.map((coach) => <div className="profileMiniCard" key={coach.id}><SafeLogo src={coach.photo} alt="" fallbackText={coach.name} size={42} /><span><strong>{coach.name}</strong><small>{coach.nationality ?? "—"}</small></span></div>)}</div> : <p className="muted">No coach data was returned.</p>}</section> : null}
          {section === "transfers" ? <section><div className="sectionHeading"><div><p className="eyebrow">TRANSFERS</p><h2>Recent movement</h2></div></div>{extended.transfers.length ? <div className="tableWrap"><table className="standingsTable"><thead><tr><th>Date</th><th>Player</th><th>From</th><th>To</th><th>Type</th></tr></thead><tbody>{extended.transfers.slice(0, 30).map((transfer, index) => <tr key={`${transfer.player.id}-${transfer.date}-${index}`}><td>{transfer.date ?? "—"}</td><td><Link href={playerUrl(transfer.player.name, transfer.player.id)}>{transfer.player.name}</Link></td><td>{transfer.from.name ?? "—"}</td><td>{transfer.to.name ?? "—"}</td><td>{transfer.type ?? "—"}</td></tr>)}</tbody></table></div> : <p className="muted">No transfers were returned.</p>}</section> : null}
          {section === "statistics" ? extended.statistics ? <section><p className="eyebrow">TEAM STATISTICS</p><h2>Season snapshot</h2><div className="profileFacts"><div><span>Form</span><strong>{String(extended.statistics.form ?? "—")}</strong></div><div><span>Fixtures played</span><strong>{String((extended.statistics.fixtures as { played?: { total?: number } } | undefined)?.played?.total ?? "—")}</strong></div><div><span>Clean sheets</span><strong>{String((extended.statistics.clean_sheet as { total?: number } | undefined)?.total ?? "—")}</strong></div><div><span>Failed to score</span><strong>{String((extended.statistics.failed_to_score as { total?: number } | undefined)?.total ?? "—")}</strong></div></div></section> : <div className="notice">Choose this team from a competition standings page to load exact league-and-season statistics.</div> : null}
          {section === "injuries" ? query.league && query.season ? extended.injuries.length ? <section><h2>Season injuries</h2><div className="tableWrap"><table className="standingsTable"><thead><tr><th>Date</th><th>Type</th><th>Reason</th></tr></thead><tbody>{extended.injuries.map((injury, index) => <tr key={`${injury.fixtureId}-${index}`}><td>{injury.date ?? "—"}</td><td>{injury.type ?? "—"}</td><td>{injury.reason ?? "—"}</td></tr>)}</tbody></table></div></section> : <p className="muted">No injuries were returned for this team, competition and season.</p> : <div className="notice">Choose this team from a competition page to load exact league-and-season injuries.</div> : null}
        </> : null}

        <div className="sectionHeading compactHeading">
          <div>
            <p className="eyebrow">{dataContext.isHistoricalDevelopmentData ? `SEASON ${dataContext.freeSeason}` : "NEXT MATCHES"}</p>
            <h2>{dataContext.isHistoricalDevelopmentData ? "Recent fixtures" : "Upcoming fixtures"}</h2>
          </div>
          <span className="badge">{fixtures.length}</span>
        </div>

        {apiError ? (
          <div className="notice error">
            API-Football could not return this team&apos;s fixtures right now. The team page remains available.
          </div>
        ) : (
          <MatchList fixtures={fixtures} />
        )}
      </section>
    </main>
  );
}

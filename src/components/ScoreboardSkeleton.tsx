export function ScoreboardSkeleton() {
  return (
    <div className="scoreboardShell" role="status" aria-busy="true" aria-label="Loading daily football fixtures">
      <aside className="scoreSidebar">
        <div className="sidebarSection skeletonBlock">
          <div className="skeletonLine short" />
          <div className="skeletonLine" />
          <div className="skeletonLine" />
          <div className="skeletonLine" />
        </div>
        <div className="sidebarSection skeletonBlock">
          <div className="skeletonLine short" />
          <div className="skeletonLine" />
          <div className="skeletonLine" />
          <div className="skeletonLine" />
          <div className="skeletonLine" />
        </div>
      </aside>

      <div className="scoreMain">
        <div className="scoreboardIntro skeletonIntro">
          <div className="skeletonLine wide" />
        </div>
        <section className="scorePanel">
          <div className="skeletonBar" />
          <div className="skeletonCard" />
          <div className="skeletonCard" />
          <div className="skeletonCard" />
        </section>
      </div>
    </div>
  );
}

export function CatalogSkeleton() {
  return (
    <div className="skeletonBlock" role="status" aria-busy="true" aria-label="Loading football catalogue">
      <div className="skeletonBar" />
      <div className="skeletonCard" />
      <div className="skeletonCard" />
      <div className="skeletonCard" />
    </div>
  );
}

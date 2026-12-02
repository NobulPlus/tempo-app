import { listAllGamesForAdmin } from "@/lib/data/repo";
import { GameAdminList } from "@/components/admin/game-admin-list";

export const dynamic = "force-dynamic";

export default async function AdminGamesPage() {
  const games = await listAllGamesForAdmin();
  const squadGames = games.filter((g) => g.squad).length;

  return (
    <div>
      <h1 className="text-[26px] font-bold">All games</h1>
      <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-ink-soft">
        Every game on Tempo, including squad-only ones that never appear on the public
        /games feed. Read-only — manage an individual game from its own page.
      </p>
      <p className="mt-2 text-[13px] font-semibold text-ink-muted">
        {games.length} game{games.length === 1 ? "" : "s"} total · {squadGames} squad-only
      </p>

      <div className="mt-6">
        <GameAdminList games={games} />
      </div>
    </div>
  );
}

import Link from "next/link";
import { listTournaments } from "@/lib/tournaments/repo";
import { fillHeat } from "@/lib/tournaments/model";
import { formatNaira } from "@/lib/format";
import { Reveal } from "@/components/ui/reveal";
import { GroupIcon } from "@/components/icons";
// No cookies/searchParams here — safe to cache.
export const revalidate = 60;
export const metadata = { title: "Tournaments" };
export default async function TournamentsPage() {
  const tournaments = await listTournaments();
  return <main className="container-t py-12">
    <div className="animate-rise flex flex-wrap items-center justify-between gap-4"><div><p className="text-orange text-sm font-bold uppercase">Play together</p><h1 className="text-4xl font-extrabold">Tournaments</h1></div><Link className="btn-t btn-green-t" href="/tournaments/new">Host a tournament</Link></div>
    <p className="animate-rise mt-4 text-ink-soft">Choose your team, secure your place and follow the competition. Private tournaments need you to sign in and enter the organiser's access code before you can join a team.</p>
    {!!tournaments.length && <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">{tournaments.map((t, i) => {
      const filled = Math.round((t.teams / Math.max(1, t.teamLimit)) * 100);
      return <Reveal key={t.id} delay={Math.min(i, 8) * 60}>
        <Link href={`/tournaments/${t.id}`} className="card-t card-t-hover block p-6">
          <p className="flex items-center gap-2 text-sm capitalize text-orange">{t.status === "live" && <span className="live-dot" />}{t.status}{t.visibility === "private" && <span className="rounded-full bg-white/8 px-2 py-0.5 text-[11px] font-bold normal-case text-ink-soft">Private · sign in to view</span>}</p>
          <h2 className="mt-2 text-xl font-bold">{t.title}</h2><p className="mt-2 text-ink-soft">{t.venue}</p>
          <p className="mt-2 text-sm">{new Date(t.startsAt).toLocaleString("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" })} WAT</p>
          <div className="mt-4"><div className="mb-1.5 flex justify-between text-[12px] text-ink-muted"><span>{t.teams}/{t.teamLimit} teams</span><span>{formatNaira(t.priceKobo)} per player</span></div><div className="fill-track"><div className="fill-bar" data-heat={fillHeat(t.teams, t.teamLimit)} style={{ width: `${filled}%` }} /></div></div>
        </Link>
      </Reveal>;
    })}</div>}
    {!tournaments.length && <div className="card-t relative mt-8 overflow-hidden p-10 text-center">
      <span className="spokes-t" />
      <span className="relative mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-orange/12 text-orange"><GroupIcon size={26} /></span>
      <p className="relative mt-5 text-ink-soft">No tournaments to show yet.</p>
      <Link href="/tournaments/new" className="btn-t btn-green-t relative mt-6 !px-7 !py-3 !text-[14px]">Host a tournament</Link>
    </div>}
  </main>;
}

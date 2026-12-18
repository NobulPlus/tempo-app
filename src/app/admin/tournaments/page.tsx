import Link from "next/link";
import { listTournamentsAdmin } from "@/lib/tournaments/repo";
import { listProfiles } from "@/lib/data/repo";
import { formatNaira, formatDayShort, formatTime } from "@/lib/format";
import { StarIcon } from "@/components/icons";

export const dynamic = "force-dynamic";

const STATUS_TONE: Record<string, string> = {
  registration: "text-gold",
  live: "text-green",
  completed: "text-ink-soft",
  cancelled: "text-orange",
};

export default async function AdminTournamentsPage() {
  const [tournaments, profiles] = await Promise.all([listTournamentsAdmin(), listProfiles()]);
  const byId = new Map(profiles.map((p) => [p.id, p]));

  const live = tournaments.filter((t) => t.status === "live").length;
  const needsSettlement = tournaments.filter((t) => t.needsSettlement);
  const totalCollectedKobo = tournaments.reduce((sum, t) => sum + t.collectedKobo, 0);

  return (
    <div>
      <h1 className="flex items-center gap-2 text-[26px] font-bold">
        <StarIcon size={20} className="text-green" />
        Tournaments
      </h1>
      <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-ink-soft">
        Every tournament on Tempo, including private and unlisted ones. Read-only — manage an
        individual tournament from its own page.
      </p>

      <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Total tournaments" value={tournaments.length} />
        <Metric label="Live now" value={live} tone={live ? "text-green" : "text-ink"} />
        <Metric
          label="Needs settlement"
          value={needsSettlement.length}
          tone={needsSettlement.length ? "text-orange" : "text-green"}
        />
        <Metric label="Collected in-app" value={formatNaira(totalCollectedKobo, { compact: true })} />
      </div>

      {needsSettlement.length > 0 && (
        <div className="mt-5 card-t border-orange/35 bg-orange/8 p-4">
          <p className="text-[13.5px] font-semibold text-orange">
            {needsSettlement.length} completed tournament{needsSettlement.length === 1 ? "" : "s"} still need
            {needsSettlement.length === 1 ? "s" : ""} the organiser to settle earnings.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {needsSettlement.map((t) => (
              <Link key={t.id} href={`/tournaments/${t.id}`} className="chip-t !border-orange/35 !text-orange">
                {t.title}
              </Link>
            ))}
          </div>
        </div>
      )}

      <div className="mt-6 overflow-x-auto">
        <table className="w-full min-w-[920px] text-left text-[13.5px]">
          <thead>
            <tr className="border-b border-glass-border text-[11.5px] font-bold uppercase tracking-[.06em] text-ink-muted">
              <th className="p-2.5">Tournament</th>
              <th className="p-2.5">Organiser</th>
              <th className="p-2.5">Status</th>
              <th className="p-2.5">Visibility</th>
              <th className="p-2.5">Teams</th>
              <th className="p-2.5">Entries</th>
              <th className="p-2.5">Collected</th>
              <th className="p-2.5">Starts</th>
            </tr>
          </thead>
          <tbody>
            {tournaments.map((t) => {
              const organizer = byId.get(t.organizerId);
              return (
                <tr key={t.id} className="border-b border-glass-border transition hover:bg-glass">
                  <td className="p-2.5">
                    <Link href={`/tournaments/${t.id}`} className="font-semibold text-green hover:underline">
                      {t.title}
                    </Link>
                    <div className="mt-0.5 text-[12px] text-ink-muted">{t.venue}</div>
                  </td>
                  <td className="p-2.5">
                    {organizer ? (
                      <Link href={`/admin/users/${organizer.id}`} className="hover:underline">
                        {organizer.fullName}
                      </Link>
                    ) : (
                      <span className="text-ink-muted">Unknown</span>
                    )}
                  </td>
                  <td className={`p-2.5 font-semibold capitalize ${STATUS_TONE[t.status] ?? ""}`}>
                    {t.status.replaceAll("_", " ")}
                    {t.needsSettlement && <span className="ml-1.5 text-orange">· unsettled</span>}
                  </td>
                  <td className="p-2.5 capitalize">
                    {t.visibility}
                    {t.unlisted && <span className="ml-1.5 text-ink-muted">· unlisted</span>}
                  </td>
                  <td className="p-2.5 tabular-nums">
                    {t.teams}/{t.teamLimit}
                    {t.freeTeams > 0 && <span className="ml-1.5 text-green">· {t.freeTeams} free</span>}
                  </td>
                  <td className="p-2.5 tabular-nums">
                    {t.paidEntries}/{t.entries} paid
                  </td>
                  <td className="p-2.5 tabular-nums">{formatNaira(t.collectedKobo)}</td>
                  <td className="p-2.5 text-ink-muted">
                    {formatDayShort(t.startsAt)} {formatTime(t.startsAt)}
                  </td>
                </tr>
              );
            })}
            {tournaments.length === 0 && (
              <tr>
                <td colSpan={8} className="p-5 text-center text-ink-soft">
                  No tournaments yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Metric({ label, value, tone = "text-ink" }: { label: string; value: number | string; tone?: string }) {
  return (
    <div className="card-t p-5">
      <div className="text-[12px] font-semibold uppercase tracking-[.7px] text-ink-muted">{label}</div>
      <div className={`mt-1 text-[28px] font-extrabold tabular-nums ${tone}`}>{value}</div>
    </div>
  );
}

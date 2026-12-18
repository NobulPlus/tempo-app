import Link from "next/link";
import { notFound } from "next/navigation";
import { getUserAdminDetail, gameVenueSummary } from "@/lib/data/repo";
import { UserRoleActions } from "@/components/admin/user-role-actions";
import { MessagePlayerButton } from "@/components/dm/message-player-button";
import { TXN_LABELS } from "@/components/admin/finance-board";
import { WalletIcon, ShieldIcon, DocumentIcon } from "@/components/icons";
import { formatNaira, formatDayShort, formatTime } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function AdminUserDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = await getUserAdminDetail(id);
  if (!detail) notFound();

  const { profile, walletBalanceKobo, walletTransactions, hostPayout, venues, identity, identityDocumentUrl, games } =
    detail;

  const hostedGames = games.filter((g) => g.hostId === profile.id);
  const joinedGames = games.filter((g) => g.hostId !== profile.id);

  return (
    <div>
      <Link href="/admin/users" className="text-[13px] font-semibold text-ink-muted hover:text-ink">
        ← All users
      </Link>

      <div className="mt-3 card-t flex flex-wrap items-start gap-4 p-5">
        <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full border border-green/35 bg-green/10 text-[16px] font-bold">
          {profile.initials}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-[22px] font-bold">{profile.fullName}</h1>
            <span className="chip-t !px-2 !py-1 !text-[11px] capitalize">{profile.role.replace("_", " ")}</span>
            {profile.suspended && (
              <span className="chip-t !border-orange/35 !bg-orange/12 !text-orange">Suspended</span>
            )}
            {profile.identityVerified && (
              <span className="chip-t !border-green/35 !bg-green/12 !text-green">ID verified</span>
            )}
            {profile.playerMembershipExpiresAt && new Date(profile.playerMembershipExpiresAt) > new Date() && (
              <span className="chip-t !border-green/35 !bg-green/12 !text-green">Player member</span>
            )}
            {profile.hostMembershipExpiresAt && new Date(profile.hostMembershipExpiresAt) > new Date() && (
              <span className="chip-t !border-green/35 !bg-green/12 !text-green">Host member</span>
            )}
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[13px] text-ink-muted">
            <span>@{profile.handle}</span>
            <span>{profile.area ?? "No area"}</span>
            <span>Joined {formatDayShort(profile.joinedAt)}</span>
            <span>{profile.gamesPlayed} games played</span>
            <span>Punctuality {profile.punctualityScore}</span>
            <span>{profile.peerRating ? `${profile.peerRating.toFixed(1)} rating (${profile.peerRatingCount})` : "No rating yet"}</span>
            <span className="capitalize">{profile.hostTier} host tier</span>
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-stretch gap-2">
          <UserRoleActions profile={profile} />
          <MessagePlayerButton otherUserId={profile.id} />
        </div>
      </div>

      {/* ---------------------------------------------------------- wallet & payouts */}
      <section className="mt-8 border-t border-glass-border pt-8">
        <h2 className="text-[18px] font-bold">Wallet &amp; payouts</h2>

        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <Stat label="Wallet balance" value={formatNaira(walletBalanceKobo)} tone="text-green" />
          <Stat label="Withdrawable (host)" value={formatNaira(hostPayout.withdrawableKobo)} />
          <Stat label="Host payout requests" value={String(hostPayout.requests.length)} />
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div className="card-t p-5">
            <h3 className="text-[15px] font-bold">Host bank account</h3>
            {hostPayout.bankAccount ? (
              <div className="mt-2 space-y-1 text-[13.5px]">
                <div><span className="text-ink-muted">Bank:</span> {hostPayout.bankAccount.bankName}</div>
                <div><span className="text-ink-muted">Account name:</span> {hostPayout.bankAccount.accountName}</div>
                <div><span className="text-ink-muted">Account number:</span> {hostPayout.bankAccount.accountNumber}</div>
              </div>
            ) : (
              <p className="mt-2 text-[13px] text-ink-soft">No bank account on file.</p>
            )}
          </div>

          <div className="card-t p-5">
            <h3 className="text-[15px] font-bold">Host payout history</h3>
            {hostPayout.requests.length === 0 ? (
              <p className="mt-2 text-[13px] text-ink-soft">No payout requests yet.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {hostPayout.requests.map((r) => (
                  <li key={r.id} className="text-[13px]">
                    <span className="font-bold text-green">{formatNaira(r.amountKobo)}</span>{" "}
                    <span className="capitalize text-ink-muted">· {r.status}</span>{" "}
                    <span className="text-ink-muted">
                      · {r.status === "requested" ? `scheduled ${r.scheduledFor}` : r.transferReference ?? r.adminNote ?? "—"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {venues.length > 0 && (
          <div className="mt-4 space-y-3">
            {venues.map(({ venue, payout }) => (
              <div key={venue.id} className="card-t p-5">
                <h3 className="text-[15px] font-bold">Venue: {venue.name} <span className="font-normal text-ink-muted">({venue.area})</span></h3>
                <div className="mt-2 grid gap-4 sm:grid-cols-2">
                  <div className="text-[13.5px]">
                    <div className="text-[12px] font-semibold uppercase tracking-[.6px] text-ink-muted">Bank account</div>
                    {payout.bankAccount ? (
                      <div className="mt-1 space-y-1">
                        <div>{payout.bankAccount.bankName}</div>
                        <div>{payout.bankAccount.accountName}</div>
                        <div>{payout.bankAccount.accountNumber}</div>
                      </div>
                    ) : (
                      <p className="mt-1 text-ink-soft">No bank account on file.</p>
                    )}
                  </div>
                  <div className="text-[13.5px]">
                    <div className="text-[12px] font-semibold uppercase tracking-[.6px] text-ink-muted">Pending settlement</div>
                    <div className="mt-1 font-bold">{formatNaira(payout.pendingKobo)}</div>
                    {payout.requests.length > 0 && (
                      <ul className="mt-2 space-y-1">
                        {payout.requests.map((r) => (
                          <li key={r.id}>
                            <span className="font-bold text-green">{formatNaira(r.amountKobo)}</span>{" "}
                            <span className="capitalize text-ink-muted">· {r.status}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="mt-4">
          <h3 className="text-[15px] font-bold">Recent wallet transactions</h3>
          {walletTransactions.length === 0 ? (
            <p className="mt-2 text-[13px] text-ink-soft">No wallet activity.</p>
          ) : (
            <div className="mt-2 space-y-2">
              {walletTransactions.map((t) => {
                const isCredit = t.amountKobo >= 0;
                return (
                  <div key={t.id} className="card-t flex items-center gap-3 p-3.5">
                    <span
                      className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${
                        t.status === "pending" ? "bg-gold/12 text-gold" : isCredit ? "bg-green/12 text-green" : "bg-white/6 text-ink-soft"
                      }`}
                    >
                      <WalletIcon size={14} />
                    </span>
                    <div className="min-w-0 flex-1 text-[13px]">
                      <div className="font-semibold">{TXN_LABELS[t.type]}</div>
                      <div className="text-[12px] text-ink-muted">
                        {t.reference} · {formatDayShort(t.createdAt)} {formatTime(t.createdAt)}
                        {t.status === "pending" && " · Pending"}
                      </div>
                    </div>
                    <div className={`shrink-0 text-[14px] font-bold ${isCredit ? "text-green" : ""}`}>
                      {isCredit ? "+" : "−"}
                      {formatNaira(Math.abs(t.amountKobo))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* ---------------------------------------------------------------- identity */}
      <section className="mt-8 border-t border-glass-border pt-8">
        <h2 className="text-[18px] font-bold">Identity verification</h2>
        {!identity ? (
          <p className="mt-2 text-[13.5px] text-ink-soft">No identity document submitted.</p>
        ) : (
          <div className="mt-3 card-t flex flex-wrap items-center gap-3 p-4">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-green/10 text-green">
              <ShieldIcon size={16} />
            </span>
            <div className="min-w-0 flex-1 text-[13.5px]">
              <div className="font-semibold capitalize">{identity.status}</div>
              <div className="text-[12px] text-ink-muted">
                Submitted {formatDayShort(identity.createdAt)}
                {identity.reviewedAt && ` · Reviewed ${formatDayShort(identity.reviewedAt)}`}
                {identity.reviewNote && ` · ${identity.reviewNote}`}
              </div>
            </div>
            {identityDocumentUrl && (
              <a
                href={identityDocumentUrl}
                target="_blank"
                rel="noreferrer"
                className="btn-t btn-ghost-t flex shrink-0 items-center gap-1.5 !px-3 !py-2 !text-[12px]"
              >
                <DocumentIcon size={14} /> View document
              </a>
            )}
          </div>
        )}
      </section>

      {/* -------------------------------------------------------------------- games */}
      <section className="mt-8 border-t border-glass-border pt-8">
        <h2 className="text-[18px] font-bold">Games ({games.length})</h2>
        {games.length === 0 ? (
          <p className="mt-2 text-[13.5px] text-ink-soft">No games hosted or joined yet.</p>
        ) : (
          <div className="mt-3 space-y-2">
            {[...hostedGames, ...joinedGames]
              .sort((a, b) => b.startsAt.localeCompare(a.startsAt))
              .slice(0, 25)
              .map((g) => {
                const venue = gameVenueSummary(g);
                const isHostOfThis = g.hostId === profile.id;
                return (
                  <Link
                    key={g.id}
                    href={`/games/${g.slug}`}
                    className="card-t flex flex-wrap items-center gap-3 p-3.5 transition hover:border-green/30"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[14px] font-semibold">
                        {g.title}
                        <span className="chip-t !px-2 !py-1 !text-[11px]">{isHostOfThis ? "Host" : "Joined"}</span>
                        <span className="chip-t !px-2 !py-1 !text-[11px] capitalize">{g.status}</span>
                      </div>
                      <div className="mt-0.5 text-[12px] text-ink-muted">
                        {venue.name} · {formatDayShort(g.startsAt)} {formatTime(g.startsAt)}
                      </div>
                    </div>
                    <div className="shrink-0 text-[13.5px] font-bold">{formatNaira(g.pricePerPlayerKobo)}</div>
                  </Link>
                );
              })}
            {games.length > 25 && (
              <p className="pt-1 text-[12.5px] text-ink-muted">+{games.length - 25} more not shown.</p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, tone = "text-ink" }: { label: string; value: string; tone?: string }) {
  return (
    <div className="card-t p-4">
      <div className="text-[12px] font-semibold uppercase tracking-[.7px] text-ink-muted">{label}</div>
      <div className={`mt-1 text-[20px] font-extrabold tabular-nums ${tone}`}>{value}</div>
    </div>
  );
}

"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { tournamentAction, unlockTournamentAction, tournamentStaffAction } from "@/app/tournaments/actions";
import { CheckInQr, CheckInScanner } from "@/components/match/check-in-qr";
import { FillBar } from "@/components/match/match-day";
import { TeamInviteSearch } from "@/components/tournaments/team-invite";
import { Reveal } from "@/components/ui/reveal";
import { StarIcon } from "@/components/icons";
import { formatNaira } from "@/lib/format";
import { standings, fillHeat, type Tournament, type TournamentCommand } from "@/lib/tournaments/model";

const time = (value: string) => new Date(value).toLocaleString("en-GB", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
export function TournamentBoard({ tournament: t, host, staff, unlocked, userId, isAdmin }: { tournament: Tournament; host: boolean; staff: boolean; unlocked: boolean; userId?: string; isAdmin?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [shortfallKobo, setShortfallKobo] = useState(0);
  const active = t.entries.filter(e => !e.removedReason);
  const mine = t.entries.find(e => e.userId === userId);
  const registration = t.status === "registration" && new Date() < new Date(t.startsAt);
  const myTeamUnpaid = mine ? active.filter(e => e.teamId === mine.teamId && !e.paid).length : 0;
  const myTeamReserved = mine ? t.teamReserves.filter(r => r.teamId === mine.teamId).length : 0;
  const myTeamOpenSlots = mine ? Math.max(0, t.teamSize - active.filter(e => e.teamId === mine.teamId).length - myTeamReserved) : 0;
  const myTeamOwed = myTeamUnpaid + myTeamOpenSlots;
  const shortTeams = t.teams.filter(team => active.filter(e => e.teamId === team.id && e.paid).length < t.minimumPlayers).map(team => team.name);
  const name = (id?: string) => t.teams.find(team => team.id === id)?.name ?? "Bye";
  const run = (command: TournamentCommand) => {
    setMessage(""); setShortfallKobo(0);
    startTransition(async () => {
      const result = await tournamentAction(t.id, command);
      setFailed(!!result.error); setMessage(result.error ?? "Saved successfully.");
      setShortfallKobo("shortfallKobo" in result ? result.shortfallKobo ?? 0 : 0);
      if (!result.error) router.refresh();
    });
  };
  const groups = Array.from({ length: t.groupCount }, (_, i) => i + 1);
  const updateStaff = (handle: string, remove: boolean) => startTransition(async () => {
    const result = await tournamentStaffAction(t.id, handle, remove);
    setFailed(!!result.error); setMessage(result.error ?? "Check-in staff updated."); router.refresh();
  });
  return <main className="container-t max-w-6xl py-10">
    <Link href="/tournaments" className="text-sm text-green transition hover:gap-2.5">← All tournaments</Link>
    <section className="card-t animate-rise mt-5 overflow-hidden p-6 md:p-9">
      <p className="flex items-center gap-2 text-sm font-bold uppercase text-orange">{t.status === "live" && <span className="live-dot" />}{t.visibility} · {t.status.replaceAll("_", " ")}</p>
      <h1 className="mt-2 text-4xl font-extrabold">{t.title}</h1>
      <p className="mt-4 text-lg">{t.venue}</p><p className="mt-1 text-ink-soft">{time(t.startsAt)} – {time(t.endsAt)} WAT</p>
      <p className="mt-4 whitespace-pre-wrap text-ink-soft">{t.description}</p>
      <div className="mt-5 flex flex-wrap gap-3"><span className="chip-t">Up to {t.teamLimit} teams</span><span className="chip-t">{t.minimumPlayers}–{t.teamSize} players per team</span><span className="chip-t">{formatNaira(t.priceKobo)} per player</span><span className="chip-t capitalize">{t.format.replaceAll("_", " ")}</span></div>
      {t.teamLimit > 0 && <div className="mt-5"><div className="mb-1.5 flex justify-between text-[12px] text-ink-muted"><span>Teams registered</span><span className="tabular-nums">{t.teams.length}/{t.teamLimit}</span></div><FillBar percent={Math.round((t.teams.length / t.teamLimit) * 100)} heat={fillHeat(t.teams.length, t.teamLimit)} /></div>}
    </section>
    <div role={failed ? "alert" : "status"} aria-live="polite" className={`sticky top-20 z-10 ${message ? "card-t animate-toast-in my-4 p-4" : ""} ${failed ? "text-orange" : "text-green"}`}>
      {message}
      {shortfallKobo > 0 && (
        <div className="mt-2">
          <Link
            href={`/tournaments/${t.id}/payment?amount=${Math.ceil(shortfallKobo / 100)}`}
            className="btn-t btn-green-t !py-2 !text-[13.5px]"
          >
            Top up {formatNaira(shortfallKobo)} and try again
          </Link>
        </div>
      )}
    </div>
    {!userId && <p className="card-t mt-6 p-5"><Link className="text-green underline" href={`/login?next=/tournaments/${t.id}`}>Sign in</Link> to join a team or unlock private registration.</p>}
    {!unlocked ? userId && <form className="card-t mt-6 space-y-4 p-6" action={data => startTransition(async () => {
      const result = await unlockTournamentAction(t.id, String(data.get("code")));
      setFailed(!!result.error); setMessage(result.error ?? "Registration unlocked."); router.refresh();
    })}><h2 className="text-xl font-bold">Private registration</h2><label className="field-t block">Organiser’s access code<input name="code" type="password" required maxLength={100} /></label><button className="btn-t btn-green-t" disabled={pending}>Unlock teams</button></form> : <>
      {userId && !mine && t.teamInvites.filter(i => i.userId === userId).map(invite => {
        const reserved = t.teamReserves.some(r => r.teamId === invite.teamId);
        const willCharge = !reserved && t.priceKobo > 0 && !t.teams.find(team => team.id === invite.teamId)?.freeEntry;
        return <section key={invite.teamId} className="card-t glow-brand animate-rise mt-6 border-green/40 p-6">
          <h2 className="text-xl font-bold">You’re invited to join {name(invite.teamId)}</h2>
          <p className="mt-2 text-ink-soft">A captain or the organiser added you to this team. {willCharge ? `Accepting charges ${formatNaira(t.priceKobo)} from your wallet.` : "Your spot is already paid for — accepting is free."} Decline if this isn’t for you.</p>
          <div className="mt-4 flex gap-3">
            <button className="btn-t btn-green-t" disabled={pending} onClick={() => run({ kind: "accept_invite", teamId: invite.teamId })}>{willCharge ? `Accept & pay ${formatNaira(t.priceKobo)}` : "Accept"}</button>
            <button className="btn-t btn-ghost-t" disabled={pending} onClick={() => run({ kind: "decline_invite", teamId: invite.teamId })}>Decline</button>
          </div>
        </section>;
      })}
      <Reveal as="section" className="card-t mt-6 p-6">
        <h2 className="text-xl font-bold">Match rules</h2>
        <p className="mt-3 whitespace-pre-wrap text-ink-soft">{t.rules}</p>
        {(t.substitutionRules || t.formatDuration || t.tieBreakRules) && <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {t.formatDuration && <div className="rounded-xl border border-white/10 bg-white/4 p-3"><p className="text-[11px] font-bold uppercase tracking-[.08em] text-ink-muted">Format &amp; duration</p><p className="mt-1 text-sm">{t.formatDuration}</p></div>}
          {t.substitutionRules && <div className="rounded-xl border border-white/10 bg-white/4 p-3"><p className="text-[11px] font-bold uppercase tracking-[.08em] text-ink-muted">Substitutions</p><p className="mt-1 text-sm">{t.substitutionRules}</p></div>}
          {t.tieBreakRules && <div className="rounded-xl border border-white/10 bg-white/4 p-3 sm:col-span-2"><p className="text-[11px] font-bold uppercase tracking-[.08em] text-ink-muted">Tied matches</p><p className="mt-1 text-sm">{t.tieBreakRules}</p></div>}
        </div>}
        <p className="mt-4 text-sm text-ink-muted">{t.format === "knockout" ? "Single elimination: every match needs a winner, decided by a tie-break score if level." : t.format === "americano" ? `Every match is played to ${t.matchPoints} total points. Cumulative points scored form the leaderboard — the top ${t.qualifiers} teams overall advance to the knockout stage whenever the organiser cuts over.` : `Standings: ${t.winPoints} points per win, ${t.drawPoints} per draw. Ties use score difference, then scores for, then an organiser-recorded tie-break.`}</p>
        {t.tieBreakReason && <p className="mt-3">Tie-break decision: {t.tieBreakReason}</p>}
      </Reveal>
      {mine && <Reveal as="section" className="card-t mt-6 p-6"><h2 className="text-xl font-bold">Your place · {name(mine.teamId)}</h2>
        {mine.removedReason ? <p className="mt-3 text-orange">Removed: {mine.removedReason}. Any payment was returned to the original payer’s wallet.</p> : <>
          <p className="my-3">{mine.waived ? "Free entry — no payment needed" : mine.paid ? "Payment complete" : "Payment required"}{mine.checkedInAt ? ` · Checked in ${time(mine.checkedInAt)} WAT` : ""}</p>
          {registration && <div className="flex flex-wrap gap-3">{!mine.paid && <button className="btn-t btn-green-t" disabled={pending} onClick={() => run({ kind: "pay", team: false })}>Pay {formatNaira(t.priceKobo)} for myself</button>}
            {myTeamOwed > 0 && !t.teams.find(team => team.id === mine.teamId)?.freeEntry && <button className="btn-t btn-ghost-t" disabled={pending} onClick={() => run({ kind: "pay", team: true })}>Pay for team · {formatNaira(myTeamOwed * t.priceKobo)}</button>}
            <Link href={`/tournaments/${t.id}/payment`} className="btn-t btn-ghost-t">Add payment credit</Link>
            <button className="btn-t btn-ghost-t text-orange" disabled={pending} onClick={() => { if (confirm("Leave this tournament? Any payment returns to whoever paid for your slot, and you cannot rejoin afterwards — contact the organiser if you change your mind.")) run({ kind: "leave" }); }}>Leave tournament</button></div>}
          {mine.ticket && <div className="animate-rise mt-4 max-w-xs"><CheckInQr code={mine.ticket} label="Your tournament entry" /></div>}
          <p className="mt-3 text-sm text-ink-soft">Every player pays their own spot the moment they join. “Pay for team” prepays the rest of the roster up front, so whoever joins next gets in free until those paid spots run out. Prepaid spots aren’t real players though — the organiser still needs enough people to actually join before the tournament can start.</p>
        </>}
      </Reveal>}
      {host && <Reveal as="section" className="card-t mt-6 space-y-5 p-6"><h2 className="text-xl font-bold">Organiser controls</h2><p className="text-sm text-ink-soft">Share this page’s link with players. For private events, share your access code separately.</p>
        {registration && <form className="flex flex-wrap items-end gap-3" action={data => run({ kind: "add_team", name: String(data.get("name")), group: Number(data.get("group") ?? 1) })}>
          <label className="field-t flex-1">Team name<input name="name" required minLength={2} maxLength={80} /></label>
          {t.format === "groups_knockout" && <label className="field-t">Group<select name="group">{groups.map(g => <option key={g} value={g}>{g}</option>)}</select></label>}
          <button disabled={pending || t.teams.length >= t.teamLimit} className="btn-t btn-green-t">Add team</button>
        </form>}
        {t.status === "registration" && shortTeams.length > 0 && <p className="text-sm text-orange">{shortTeams.join(", ")} still need{shortTeams.length === 1 ? "s" : ""} more real players to join before you can start — prepaid reserves don’t count toward the {t.minimumPlayers}-player minimum.</p>}
        <div className="flex flex-wrap gap-3">
          {t.status === "registration" && <button className="btn-t btn-green-t" disabled={pending} onClick={() => { if (confirm("Close registration, lock rosters and generate fixtures? All current players must be paid.")) run({ kind: "start" }); }}>Lock teams and generate fixtures</button>}
          {t.status === "live" && t.format !== "round_robin" && <button className="btn-t btn-green-t" disabled={pending} onClick={() => run({ kind: "advance" })}>{t.format === "americano" && !t.matches.some(m => m.stage === "knockout") ? `Cut to knockout now (top ${t.qualifiers})` : "Advance completed round / finish final"}</button>}
          {t.status === "completed" && !t.settled && <button className="btn-t btn-green-t" disabled={pending} onClick={() => run({ kind: "settle" })}>Settle earnings after event</button>}
          {!t.settled && ["registration", "live"].includes(t.status) && <button className="btn-t btn-ghost-t" disabled={pending} onClick={() => { if (confirm("Cancel this tournament and refund all player payments to their original payers?")) run({ kind: "cancel" }); }}>Cancel and refund everyone</button>}
        </div>
        <div><div className="mb-1.5 flex justify-between text-[12px] text-ink-muted"><span>{active.filter(e => e.paid).length} paid{t.teamReserves.length ? ` · ${t.teamReserves.length} reserved` : ""} · {active.filter(e => e.checkedInAt).length} checked in</span><span className="tabular-nums">{formatNaira((active.filter(e => e.paid && !e.offlinePaid && !e.waived).length + t.teamReserves.length) * t.priceKobo)} collected in-app{t.settled ? " · settled to wallet" : ""}</span></div><FillBar percent={active.length ? Math.round((active.filter(e => e.paid).length / active.length) * 100) : 0} heat={fillHeat(active.filter(e => e.paid).length, Math.max(1, active.length))} /></div>
        <details><summary className="cursor-pointer font-bold">Assign check-in staff</summary><p className="mt-3 text-sm text-ink-soft">Staff can scan tickets but cannot manage teams, results or payments. Share this tournament link with them.</p><form className="mt-3 flex flex-wrap items-end gap-3" action={data => updateStaff(String(data.get("handle")), false)}><label className="field-t">Tempo handle<input name="handle" required maxLength={40} placeholder="@handle" /></label><button disabled={pending} className="btn-t btn-ghost-t">Add staff</button></form><ul className="mt-3 space-y-2">{t.checkInStaff?.map(person => <li key={person.userId}>@{person.handle} <button disabled={pending} className="ml-3 text-orange" onClick={() => updateStaff(person.handle, true)}>Remove access</button></li>)}</ul></details>
        {t.status !== "cancelled" && <details><summary className="cursor-pointer font-bold">Player check-in</summary><div className="mt-3 max-w-md"><CheckInScanner disabled={pending} onCode={code => run({ kind: "checkin", code })} /><form className="mt-3 flex gap-3" action={data => run({ kind: "checkin", code: String(data.get("code")) })}><label className="field-t min-w-0 flex-1">Ticket code<input name="code" required /></label><button className="btn-t btn-green-t" disabled={pending}>Check in</button></form></div></details>}
      </Reveal>}
      {staff && !host && t.status !== "cancelled" && <section className="card-t mt-6 p-6"><h2 className="mb-4 text-xl font-bold">Event check-in</h2><CheckInScanner disabled={pending} onCode={code => run({ kind: "checkin", code })} /><form className="mt-3 flex flex-wrap items-end gap-3" action={data => run({ kind: "checkin", code: String(data.get("code")) })}><label className="field-t">Ticket code<input name="code" required /></label><button disabled={pending} className="btn-t btn-green-t">Check in player</button></form></section>}
      <section className="mt-8"><h2 className="text-2xl font-bold">Teams <span className="text-ink-muted">{t.teams.length}/{t.teamLimit}</span></h2>
        {!t.teams.length && <p className="mt-4 text-ink-soft">The organiser hasn’t added teams yet.</p>}
        <div className="mt-4 grid gap-4 md:grid-cols-2">{t.teams.map((team, i) => {
          const members = active.filter(e => e.teamId === team.id);
          const captain = !!userId && team.captainId === userId;
          const invited = t.teamInvites.filter(i => i.teamId === team.id);
          const reserved = t.teamReserves.filter(r => r.teamId === team.id).length;
          return <Reveal as="article" key={team.id} delay={Math.min(i, 8) * 60} className="card-t card-t-hover p-5">
            <div className="flex justify-between gap-3"><h3 className="text-xl font-bold">{team.name}</h3><span className="tabular-nums text-ink-soft">{members.length}/{t.teamSize}</span></div>
            <div className="mt-2"><FillBar percent={Math.round((members.length / t.teamSize) * 100)} heat={fillHeat(members.length, t.teamSize)} /></div>
            <p className="mt-2 text-sm text-ink-soft">{t.format === "groups_knockout" ? `Group ${team.group} · ` : ""}{members.filter(e => e.checkedInAt).length}/{members.length} checked in</p>
            {team.freeEntry && <p className="mt-1 text-sm text-green">Free entry — nobody on this team pays</p>}
            {!team.freeEntry && reserved > 0 && <p className="mt-1 text-sm text-green">{reserved} spot{reserved > 1 ? "s" : ""} already paid for — free to join</p>}
            {(host || isAdmin) && !t.settled && <button className="btn-t btn-ghost-t mt-3 !py-1.5 !text-[12.5px]" disabled={pending} onClick={() => { if (!team.freeEntry && !confirm(`Make ${team.name} free to join? This refunds anyone already paid on this team.`)) return; run({ kind: "set_team_free", teamId: team.id, free: !team.freeEntry }); }}>{team.freeEntry ? "Remove free entry" : "Mark team free"}</button>}
            <ul className="mt-4 space-y-3">{members.map(e => <li key={e.userId} className="border-t border-glass-border pt-3"><div className="flex flex-wrap justify-between gap-2"><span>{e.name}{team.captainId === e.userId ? " · Captain" : ""}</span><span className="text-sm text-ink-soft">{e.checkedInAt ? "Checked in" : e.paid ? (e.offlinePaid ? "Paid (offline)" : e.waived ? "Free" : "Paid") : "Unpaid"}</span></div>
              {host && registration && team.captainId !== e.userId && <button className="mt-2 text-sm text-green" disabled={pending} onClick={() => run({ kind: "captain", teamId: team.id, userId: e.userId })}>Assign captain</button>}
              {(host || captain) && registration && <details className="mt-2 text-sm"><summary className="cursor-pointer text-orange">Remove player</summary><form className="mt-2 space-y-2" action={data => run({ kind: "remove", userId: e.userId, reason: String(data.get("reason")) })}><label className="field-t block">Reason (shown to player)<input name="reason" required minLength={5} maxLength={500} /></label><p>Any payment returns to the original payer. This player cannot rejoin this tournament.</p><button className="btn-t btn-ghost-t" disabled={pending}>Remove and refund</button></form></details>}
            </li>)}
            {(host || captain) && invited.map(invite => <li key={invite.userId} className="animate-rise border-t border-glass-border pt-3"><div className="flex flex-wrap justify-between gap-2"><span>{invite.name} <span className="text-ink-muted">· Invited</span></span>{registration && <button className="text-sm text-orange" disabled={pending} onClick={() => run({ kind: "revoke_invite", teamId: team.id, userId: invite.userId })}>Revoke</button>}</div></li>)}</ul>
            {(host || captain) && registration && members.length + invited.length < t.teamSize && <TeamInviteSearch tournamentId={t.id} teamId={team.id} onInvited={() => router.refresh()} allowDirectAdd={host} />}
            {host && registration && <details className="mt-3 text-sm"><summary className="cursor-pointer text-orange">Remove this team</summary>
              <p className="mt-2 text-ink-soft">Refunds every paid member and any prepaid reserves to whoever paid for them. This can&apos;t be undone.</p>
              <button className="btn-t btn-ghost-t mt-2" disabled={pending} onClick={() => { if (confirm(`Remove ${team.name} and refund everyone on it?`)) run({ kind: "remove_team", teamId: team.id }); }}>Remove team and refund</button>
            </details>}
            {userId && !mine && registration && <button className="btn-t btn-green-t mt-4" disabled={pending || members.length >= t.teamSize} onClick={() => run({ kind: "join", teamId: team.id })}>
              {members.length >= t.teamSize ? "Team full" : reserved > 0 || t.priceKobo === 0 || team.freeEntry ? "Join team" : `Join & pay ${formatNaira(t.priceKobo)}`}
            </button>}
          </Reveal>;
        })}</div>
      </section>
      {t.matches.some(m => m.stage === "group") && <section className="mt-8"><h2 className="text-2xl font-bold">{t.format === "americano" ? "Leaderboard" : "Standings"}</h2><div className="mt-4 grid gap-4 lg:grid-cols-2">{groups.map((g, i) => <Reveal as="div" key={g} delay={i * 80} className="card-t overflow-auto p-5"><h3 className="font-bold">{t.format === "round_robin" ? "League table" : t.format === "americano" ? "Leaderboard" : `Group ${g}`}</h3><table className="mt-3 w-full text-left text-sm"><thead><tr>{(t.format === "americano" ? ["Team", "P", "Scored", "Conceded", "Diff"] : ["Team", "P", "W", "D", "L", "Diff", "Pts"]).map(h => <th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{standings(t, g).map(row => t.format === "americano" ? <tr key={row.teamId} className="border-t border-glass-border transition-colors hover:bg-glass"><td className="p-2">{row.name}</td><td>{row.played}</td><td className="font-bold text-green">{row.scored}</td><td>{row.conceded}</td><td>{row.scored-row.conceded}</td></tr> : <tr key={row.teamId} className="border-t border-glass-border transition-colors hover:bg-glass"><td className="p-2">{row.name}</td><td>{row.played}</td><td>{row.won}</td><td>{row.drawn}</td><td>{row.lost}</td><td>{row.scored-row.conceded}</td><td className="font-bold text-green">{row.points}</td></tr>)}</tbody></table></Reveal>)}</div>
        {host && t.status === "live" && (t.format === "americano" || t.matches.every(m => m.stage === "group" && m.complete)) && <details className="card-t mt-4 p-5"><summary className="cursor-pointer">Record a qualification tie-break</summary><form className="mt-4 space-y-3" action={data => {
          const order = t.teams.map(team => ({ id: team.id, rank: Number(data.get(team.id)) })).sort((a,b) => a.rank-b.rank);
          if (new Set(order.map(x => x.rank)).size !== order.length) { setFailed(true); setMessage("Give each team a different tie-break rank."); return; }
          run({ kind: "tiebreak", order: order.map(x => x.id), reason: String(data.get("reason")) });
        }}><p className="text-sm text-ink-soft">Rank teams after the tie-break specified in your rules. This order only separates teams level on points, score difference and scores for.</p>{t.teams.map((team,i) => <label className="field-t block" key={team.id}>{team.name}<input name={team.id} type="number" min={1} max={t.teams.length} defaultValue={i+1} required /></label>)}<label className="field-t block">Decision and reason<input name="reason" minLength={5} maxLength={500} required /></label><button className="btn-t btn-green-t" disabled={pending}>Save tie-break decision</button></form></details>}
      </section>}
      {!!t.matches.length && <section className="mt-8"><h2 className="text-2xl font-bold">Fixtures and results</h2><div className="mt-4 grid gap-4 md:grid-cols-2">{t.matches.map((m, i) => {
        const live = !m.complete && !!m.startsAt && new Date(m.startsAt) <= new Date();
        return <Reveal as="article" key={m.id} delay={Math.min(i, 8) * 50} className="card-t card-t-hover p-5"><p className="flex items-center gap-2 text-sm capitalize text-orange">{live && <span className="live-dot" />}{m.stage} · Round {m.round}</p><h3 className="mt-2 font-bold">{name(m.home)} vs {name(m.away)}</h3>
        {m.startsAt && <p className="mt-2 text-sm">{time(m.startsAt)} WAT · {m.court}</p>}
        {m.complete ? <p className="mt-3 text-lg text-green">{m.away ? `${m.homeScore} – ${m.awayScore}` : "Automatic bye"}{m.winner ? ` · ${name(m.winner)} advances` : ""}</p> : <p className="mt-3 text-ink-muted">{live ? "Playing now" : "Awaiting result"}</p>}
        {m.stage === "group" && !m.complete && t.matches.some(x => x.stage === "knockout") && <p className="mt-3 text-sm text-ink-muted">Round skipped — the event moved to the knockout stage.</p>}
        {host && !m.complete && t.status === "live" && !(m.stage === "group" && t.matches.some(x => x.stage === "knockout")) && <>
          <details className="mt-4"><summary className="cursor-pointer text-sm">Schedule match</summary><form className="mt-3 space-y-3" action={data => run({ kind: "schedule", matchId: m.id, startsAt: `${data.get("startsAt")}:00+01:00`, court: String(data.get("court")) })}><label className="field-t block">Start (WAT)<input type="datetime-local" name="startsAt" required /></label><label className="field-t block">Court / pitch<input name="court" required maxLength={80} defaultValue={m.court} /></label><button className="btn-t btn-ghost-t" disabled={pending}>Save schedule</button></form></details>
          <form className="mt-4 space-y-3" action={data => { if (confirm("Confirm this final result? Saved results cannot be changed.")) run({ kind: "result", matchId: m.id, home: Number(data.get("home")), away: Number(data.get("away")), winner: String(data.get("winner") || "") || undefined }); }}>
            <div className="grid grid-cols-2 gap-3"><label className="field-t">{name(m.home)} {t.format === "americano" ? "points" : "score"}<input name="home" type="number" min={0} max={10000} required /></label><label className="field-t">{name(m.away)} {t.format === "americano" ? "points" : "score"}<input name="away" type="number" min={0} max={10000} required /></label></div>
            {t.format === "americano" && m.stage === "group" && <p className="text-sm text-ink-muted">Scores must add up to {t.matchPoints}.</p>}
            {m.stage === "knockout" && <label className="field-t block">Tie-break winner (only for equal scores)<select name="winner"><option value="">No tie-break</option><option value={m.home}>{name(m.home)}</option><option value={m.away}>{name(m.away)}</option></select></label>}
            <button className="btn-t btn-green-t" disabled={pending}>Confirm result</button>
          </form>
        </>}
      </Reveal>;
      })}</div></section>}
      {t.status === "completed" && <Reveal as="section" className="card-t glow-brand animate-rise relative mt-6 overflow-hidden border-green/40 p-6 text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-green/12 text-green"><StarIcon size={24} /></span>
        <h2 className="mt-3 text-2xl font-bold">Tournament complete</h2>
        <p className="mt-2 text-lg text-green">{t.format === "round_robin" ? "Final standings are shown above." : `Winner: ${name(t.matches.filter(m => m.stage === "knockout").at(-1)?.winner)}`}</p>
      </Reveal>}
    </>}
  </main>;
}


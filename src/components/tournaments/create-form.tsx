"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createTournamentAction } from "@/app/tournaments/actions";
import { OptionRow } from "@/components/ui/option-row";
import { GroupIcon, LockIcon, LightningIcon, TrendIcon, ShieldIcon, StarIcon } from "@/components/icons";

const FORMATS = [
  { value: "knockout", label: "Knockout", hint: "Single elimination — lose once, you're out.", icon: <LightningIcon size={18} /> },
  { value: "round_robin", label: "Round-robin", hint: "Everyone plays everyone once. League table decides it.", icon: <TrendIcon size={18} /> },
  { value: "groups_knockout", label: "Groups, then knockout", hint: "Group stage to qualify, then a knockout bracket.", icon: <ShieldIcon size={18} /> },
  { value: "americano", label: "Americano", hint: "Opponents rotate every round. Fixed-score matches build a leaderboard, then the top teams go to a knockout.", icon: <StarIcon size={18} /> },
] as const;

export function CreateTournamentForm() {
  const router = useRouter();
  const [format, setFormat] = useState("knockout");
  const [visibility, setVisibility] = useState("public");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();
  return <form className="card-t mt-6 space-y-5 p-6" action={data => startTransition(async () => {
    setError("");
    const text = (key: string) => String(data.get(key) ?? "");
    const number = (key: string) => Number(data.get(key));
    const result = await createTournamentAction({ title: text("title"), description: text("description"), venue: text("venue"),
      startsAt: `${text("startsAt")}:00+01:00`, endsAt: `${text("endsAt")}:00+01:00`, visibility, accessCode: text("accessCode"),
      teamLimit: number("teamLimit"), teamSize: number("teamSize"), minimumPlayers: number("minimumPlayers"), priceKobo: Math.round(number("price") * 100),
      format, groupCount: format === "groups_knockout" ? number("groupCount") : 1,
      qualifiers: format === "groups_knockout" || format === "americano" ? number("qualifiers") : 1,
      winPoints: format === "knockout" || format === "americano" ? 3 : number("winPoints"),
      drawPoints: format === "knockout" || format === "americano" ? 1 : number("drawPoints"),
      matchPoints: format === "americano" ? number("matchPoints") : 24, rounds: format === "americano" ? number("rounds") : 1,
      rules: text("rules"),
      substitutionRules: text("substitutionRules"), tieBreakRules: text("tieBreakRules"), formatDuration: text("formatDuration") });
    if (result.error) setError(result.error); else router.push(`/tournaments/${result.id}`);
  })}>
    <p className="text-ink-soft">Create the event, then add its teams. Players choose a team and join without approval.</p>
    <label className="field-t block">Tournament name<input name="title" required minLength={3} maxLength={120} /></label>
    <label className="field-t block">Venue and location<input name="venue" required maxLength={240} placeholder="Padel X, Ikoyi, Lagos" /></label>
    <label className="field-t block">Description and event programme<textarea name="description" maxLength={5000} rows={3} /></label>
    <div className="grid gap-4 sm:grid-cols-2"><label className="field-t">Doors open (WAT)<input name="startsAt" type="datetime-local" required /></label><label className="field-t">Event ends (WAT)<input name="endsAt" type="datetime-local" required /></label></div>
    <div className="grid gap-4 sm:grid-cols-3"><label className="field-t">Maximum teams<input name="teamLimit" type="number" min={2} max={64} defaultValue={20} required /></label><label className="field-t">Players per team (max)<input name="teamSize" type="number" min={1} max={30} defaultValue={4} required /></label><label className="field-t">Minimum paid players per team<input name="minimumPlayers" type="number" min={1} max={30} defaultValue={2} required /></label></div>
    <label className="field-t block">Price per player (₦)<input name="price" type="number" min={0} max={1000000} step="0.01" defaultValue={50000} required /></label>

    <div>
      <p className="text-[12px] font-bold uppercase tracking-[.1em] text-ink-muted">Registration access</p>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <OptionRow selected={visibility === "public"} onClick={() => setVisibility("public")} icon={<GroupIcon size={18} />} label="Public" hint="Anyone with the link can join a team" />
        <OptionRow selected={visibility === "private"} onClick={() => setVisibility("private")} icon={<LockIcon size={18} />} label="Private" hint="Needs an access code to see teams" />
      </div>
    </div>
    {visibility === "private" && <label className="field-t block animate-rise">Access code (share privately)<input name="accessCode" type="password" minLength={8} maxLength={100} autoComplete="new-password" required /></label>}

    <div>
      <p className="text-[12px] font-bold uppercase tracking-[.1em] text-ink-muted">Competition format</p>
      <div className="mt-2 grid grid-cols-1 gap-2">
        {FORMATS.map(f => <OptionRow key={f.value} selected={format === f.value} onClick={() => setFormat(f.value)} icon={f.icon} label={f.label} hint={f.hint} />)}
      </div>
    </div>
    {format === "groups_knockout" && <div className="grid animate-rise gap-4 sm:grid-cols-2"><label className="field-t">Groups<input name="groupCount" type="number" min={2} max={16} defaultValue={4} required /></label><label className="field-t">Qualifiers per group<input name="qualifiers" type="number" min={1} max={8} defaultValue={2} required /></label></div>}
    {format === "americano" && <div className="grid animate-rise gap-4 sm:grid-cols-3">
      <label className="field-t">Rounds to schedule<input name="rounds" type="number" min={1} max={60} defaultValue={7} required /></label>
      <label className="field-t">Points per match<input name="matchPoints" type="number" min={2} max={1000} defaultValue={24} required /></label>
      <label className="field-t">Teams advancing to knockout<input name="qualifiers" type="number" min={2} max={8} defaultValue={4} required /></label>
    </div>}
    {format !== "knockout" && format !== "americano" && <div className="grid animate-rise gap-4 sm:grid-cols-2"><label className="field-t">Points for a win<input name="winPoints" type="number" min={1} max={100} defaultValue={3} required /></label><label className="field-t">Points for a draw<input name="drawPoints" type="number" min={0} max={99} defaultValue={1} required /></label></div>}

    <label className="field-t block">Match and scoring rules<textarea name="rules" minLength={10} maxLength={5000} rows={4} required placeholder="General rules — kit, conduct, eligibility, anything not covered below." /></label>
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="field-t block">Substitution rules <span className="font-normal normal-case text-ink-muted">(optional)</span><textarea name="substitutionRules" maxLength={500} rows={2} placeholder="e.g. Rolling subs, unlimited" /></label>
      <label className="field-t block">Format &amp; duration <span className="font-normal normal-case text-ink-muted">(optional)</span><textarea name="formatDuration" maxLength={500} rows={2} placeholder="e.g. 2 x 15 minute halves" /></label>
    </div>
    <label className="field-t block">How are tied matches decided? <span className="font-normal normal-case text-ink-muted">(optional)</span><textarea name="tieBreakRules" maxLength={500} rows={2} placeholder="e.g. Straight to penalties, no extra time" /></label>

    <p className="text-sm text-ink-soft">{format === "knockout" ? "Knockout matches need a winner — no standings table, so ties go to a recorded tie-break score." : format === "americano" ? "Every group match must add up to the fixed point total. The leaderboard is cumulative points scored, not win/draw/loss points — you decide when to cut over to the knockout stage, you don't need every match played first." : "Standings use points, score difference, then scores for. Any remaining qualification tie requires an organiser-recorded tie-break decision."} Payments use Tempo credit; removals and cancellations refund the original payer before settlement.</p>
    {error && <p role="alert" className="animate-rise text-orange">{error}</p>}<button disabled={pending} className="btn-t btn-green-t">{pending ? "Creating…" : "Create tournament"}</button>
  </form>;
}

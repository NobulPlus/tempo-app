import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";
const require = createRequire(import.meta.url);
// Compile only the pure domain modules in memory, without a framework/server.
const modules = new Map();
function load(name) {
  if (modules.has(name)) return modules.get(name);
  const source = readFileSync(new URL(`../src/lib/tournaments/${name}.ts`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const mod = { exports: {} };
  new Function("require", "module", "exports", outputText)(id => id.startsWith("./") ? load(id.slice(2)) : require(id), mod, mod.exports);
  modules.set(name, mod.exports);
  return mod.exports;
}
const { applyCommand } = load("engine");
const { standings, projectTournament } = load("model");
const { createTournamentSchema } = load("validation");
const host = { id: "host", fullName: "Organiser" };
const player = id => ({ id, fullName: id });
const before = new Date("2030-12-21T10:00:00Z");
const during = new Date("2030-12-22T11:00:00Z");
const after = new Date("2030-12-23T10:00:00Z");
function fixture(count = 4, format = "knockout") {
  return { id: "event", organizerId: "host", title: "Test tournament", description: "", venue: "Lagos", startsAt: "2030-12-22T09:00:00Z", endsAt: "2030-12-22T20:00:00Z",
    visibility: "public", unlockedUsers: [], teamLimit: 64, teamSize: 4, minimumPlayers: 1, priceKobo: 5000000,
    format, groupCount: format === "groups_knockout" ? 2 : 1, qualifiers: 1, winPoints: 3, drawPoints: 1, rules: "Best of three sets.", status: "registration", settled: false,
    teams: Array.from({ length: count }, (_, i) => ({ id: `t${i}`, name: `Team ${i}`, group: format === "groups_knockout" ? i % 2 + 1 : 1 })), entries: [], matches: [], teamInvites: [] };
}
function run(t, command, actor = host, now = before) { return applyCommand(t, actor, command, now); }
function ready(count, format) {
  const t = fixture(count, format);
  t.entries = t.teams.map(team => ({ userId: `p${team.id}`, teamId: team.id, name: team.name, paid: true, payerId: `p${team.id}`, ticket: `ticket-${team.id}` }));
  return t;
}
test("private access, capacity and duplicate membership are enforced", () => {
  let t = fixture(); t.visibility = "private"; t.teamSize = 1;
  assert.throws(() => run(t, { kind: "join", teamId: "t0" }, player("one")), /access code/);
  t.unlockedUsers.push("one", "two");
  t = run(t, { kind: "join", teamId: "t0" }, player("one")).tournament;
  assert.throws(() => run(t, { kind: "join", teamId: "t1" }, player("one")), /already joined/);
  assert.throws(() => run(t, { kind: "join", teamId: "t0" }, player("two")), /full/);
});
test("team payment charges only unpaid current members and is not replayable", () => {
  let t = fixture();
  for (const id of ["one", "two"]) t = run(t, { kind: "join", teamId: "t0" }, player(id)).tournament;
  const paid = run(t, { kind: "pay", team: true }, player("one"));
  assert.equal(paid.transfers[0].amount, -10000000);
  assert.equal(new Set(paid.tournament.entries.map(e => e.ticket)).size, 2);
  assert.throws(() => run(paid.tournament, { kind: "pay", team: true }, player("one")), /Already paid/);
  assert.equal(t.entries[0].paid, false, "input state must not be mutated");
});
test("captain removal refunds the original payer and revokes the ticket", () => {
  let t = ready(2); t.teams[0].captainId = "captain"; t.entries[0].payerId = "sponsor";
  assert.throws(() => run(t, { kind: "remove", userId: "pt0", reason: "Ineligible player" }, player("stranger")), /Only/);
  const result = run(t, { kind: "remove", userId: "pt0", reason: "Ineligible player" }, player("captain"));
  assert.deepEqual(result.transfers, [{ userId: "sponsor", amount: 5000000, type: "tournament_refund" }]);
  assert.equal(result.tournament.entries[0].ticket, undefined);
  assert.throws(() => run(result.tournament, { kind: "join", teamId: "t1" }, player("pt0")), /removed/);
});
test("cancel refunds exactly once and prevents settlement", () => {
  const result = run(ready(3), { kind: "cancel" });
  assert.equal(result.transfers.reduce((sum,t) => sum+t.amount,0),15000000);
  assert.throws(() => run(result.tournament, { kind: "cancel" }), /cancelled/);
  assert.throws(() => run(result.tournament, { kind: "settle" },host,after), /cancelled/);
});
test("check-in requires the organiser, event hours and an unused valid ticket", () => {
  const t = ready(2);
  assert.throws(() => run(t, { kind: "checkin", code: "ticket-t0" }), /event hours/);
  assert.throws(() => run(t, { kind: "checkin", code: "ticket-t0" }, player("other"), during), /organiser/);
  const checked = run(t, { kind: "checkin", code: "TEMPO-CHECKIN:ticket-t0" }, host, during).tournament;
  assert.ok(checked.entries[0].checkedInAt);
  assert.throws(() => run(checked, { kind: "checkin", code: "ticket-t0" }, host, during), /already checked/);
});
test("knockout handles every team count from 2 to 64 without losing a team", () => {
  for (let count=2; count<=64; count++) {
    let t = run(ready(count), { kind: "start" }).tournament;
    const first = t.matches.flatMap(m => [m.home, m.away].filter(Boolean));
    assert.equal(new Set(first).size, count);
    while (t.status === "live") {
      for (const match of t.matches.filter(m => !m.complete)) t = run(t, { kind: "result", matchId: match.id, home: 2, away: 0 }).tournament;
      t = run(t, { kind: "advance" }).tournament;
    }
    assert.equal(t.matches.filter(m => m.away).length, count-1);
    assert.ok(t.matches.at(-1).winner);
  }
});
test("league fixtures include each pair once and avoid same-round double booking", () => {
  for (const count of [3,4,5,20]) {
    const t = run(ready(count,"round_robin"), { kind: "start" }).tournament;
    assert.equal(t.matches.length, count*(count-1)/2);
    assert.equal(new Set(t.matches.map(m => [m.home,m.away].sort().join("/"))).size,t.matches.length);
    for (const round of new Set(t.matches.map(m => m.round))) {
      const teams = t.matches.filter(m => m.round===round).flatMap(m=>[m.home,m.away]);
      assert.equal(new Set(teams).size, teams.length);
    }
  }
});
test("unpaid and underfilled teams cannot start; non-hosts cannot record results", () => {
  assert.throws(() => run(fixture(), { kind: "start" }), /minimum/);
  const t = ready(2); t.entries.push({ userId:"unpaid",name:"Unpaid",teamId:"t0",paid:false });
  assert.throws(() => run(t, {kind:"start"}), /unpaid/);
  const live = run(ready(2),{kind:"start"}).tournament;
  assert.throws(() => run(live,{kind:"result",matchId:live.matches[0].id,home:2,away:0},player("other")),/organiser/);
});
test("drawn knockout matches require a winner and results are immutable", () => {
  let t = run(ready(2),{kind:"start"}).tournament;
  const matchId = t.matches[0].id;
  assert.throws(() => run(t,{kind:"result",matchId,home:1,away:1}),/tie-break/);
  t = run(t,{kind:"result",matchId,home:1,away:1,winner:"t1"}).tournament;
  assert.throws(() => run(t,{kind:"result",matchId,home:3,away:1}),/final/);
  t = run(t,{kind:"advance"}).tournament;
  assert.throws(() => run(t,{kind:"settle"}),/after/);
  const settled=run(t,{kind:"settle"},host,after);
  assert.equal(settled.transfers[0].amount,10000000);
  assert.throws(() => run(settled.tournament,{kind:"settle"},host,after),/once/);
});
test("group standings, qualification tie-break and knockout advancement", () => {
  let t=run(ready(6,"groups_knockout"),{kind:"start"}).tournament;
  for (const m of t.matches) t=run(t,{kind:"result",matchId:m.id,home:1,away:1}).tournament;
  assert.equal(standings(t,1)[0].points,2);
  assert.throws(() => run(t,{kind:"advance"}),/tie-break/);
  t=run(t,{kind:"tiebreak",order:t.teams.map(x=>x.id),reason:"Extra tie-break games decided the final order."}).tournament;
  t=run(t,{kind:"advance"}).tournament;
  assert.equal(t.matches.filter(m=>m.stage==="knockout").length,1);
});
test("scheduling rejects dates outside event hours and court collisions", () => {
  let t=run(ready(4),{kind:"start"}).tournament;
  assert.throws(()=>run(t,{kind:"schedule",matchId:t.matches[0].id,startsAt:before.toISOString(),court:"A"}),/hours/);
  t=run(t,{kind:"schedule",matchId:t.matches[0].id,startsAt:during.toISOString(),court:"A"}).tournament;
  assert.throws(()=>run(t,{kind:"schedule",matchId:t.matches[1].id,startsAt:during.toISOString(),court:"A"}),/already scheduled/);
});
function createInput(overrides = {}) {
  return { title: "Test Cup", description: "", venue: "Lagos", startsAt: "2099-01-01T10:00:00Z", endsAt: "2099-01-01T20:00:00Z",
    visibility: "public", accessCode: "", teamLimit: 16, teamSize: 4, minimumPlayers: 2, priceKobo: 500000,
    format: "knockout", groupCount: 1, qualifiers: 1, winPoints: 3, drawPoints: 1, rules: "Standard 5-a-side rules.",
    substitutionRules: "", tieBreakRules: "", formatDuration: "", ...overrides };
}
test("a fully valid create-tournament payload parses, with or without the optional detail fields", () => {
  assert.equal(createTournamentSchema.safeParse(createInput()).success, true);
  assert.equal(createTournamentSchema.safeParse(createInput({ substitutionRules: "Rolling subs", tieBreakRules: "Penalties", formatDuration: "2x15 min" })).success, true);
});
test("registration rejects past events and malformed rules", () => {
  const input={...fixture(),...createInput(),accessCode:"",startsAt:"2000-01-01T10:00:00Z",endsAt:"2000-01-01T20:00:00Z"};
  assert.equal(createTournamentSchema.safeParse(input).success,false);
  assert.equal(createTournamentSchema.safeParse({...input,startsAt:"2099-01-01T10:00:00Z",endsAt:"2099-01-01T20:00:00Z",visibility:"private",accessCode:"123"}).success,false);
});
test("read projections never leak access secrets, payer IDs or another player's ticket", () => {
  const t=ready(2); t.accessHash="secret"; t.unlockedUsers=["pt0"];
  const own=projectTournament(t,"pt0").tournament;
  assert.equal(own.accessHash,undefined); assert.deepEqual(own.unlockedUsers,[]);
  assert.equal(own.entries[0].ticket,"ticket-t0"); assert.equal(own.entries[1].ticket,undefined);
  assert.ok(own.entries.every(e=>e.payerId===undefined));
  assert.ok(projectTournament(t,"host").tournament.entries.every(e=>e.ticket===undefined));
  t.visibility="private";
  const locked=projectTournament(t,"stranger");
  assert.equal(locked.unlocked,false); assert.deepEqual(locked.tournament.entries,[]); assert.deepEqual(locked.tournament.teams,[]);
});
test("invite accept/decline/revoke, capacity and re-invite rules", () => {
  let t=fixture(); t.teamSize=1; t.teams[0].captainId="captain";
  t.teamInvites.push({ teamId:"t0", userId:"invitee", name:"Invitee", invitedBy:"captain" });
  assert.throws(()=>run(t,{kind:"accept_invite",teamId:"t0"},player("someone-else")),/not found/);
  const accepted=run(t,{kind:"accept_invite",teamId:"t0"},player("invitee")).tournament;
  assert.equal(accepted.entries[0].userId,"invitee");
  assert.equal(accepted.teamInvites.length,0,"accepted invite is consumed");
  assert.throws(()=>run(accepted,{kind:"accept_invite",teamId:"t0"},player("invitee")),/not found/);

  let t2=fixture(); t2.teams[0].captainId="captain";
  t2.teamInvites.push({ teamId:"t0", userId:"declines", name:"Declines", invitedBy:"captain" });
  const declined=run(t2,{kind:"decline_invite",teamId:"t0"},player("declines")).tournament;
  assert.equal(declined.teamInvites.length,0);
  assert.equal(declined.entries.length,0,"declining never creates an entry");

  let t3=fixture(); t3.teams[0].captainId="captain";
  t3.teamInvites.push({ teamId:"t0", userId:"invitee", name:"Invitee", invitedBy:"captain" });
  assert.throws(()=>run(t3,{kind:"revoke_invite",teamId:"t0",userId:"invitee"},player("stranger")),/Only/);
  const revoked=run(t3,{kind:"revoke_invite",teamId:"t0",userId:"invitee"},player("captain")).tournament;
  assert.equal(revoked.teamInvites.length,0);

  // Someone with an existing (even removed) entry can never accept an invite.
  let t4=ready(1); t4.teams[0].captainId="captain";
  const removed=run(t4,{kind:"remove",userId:"pt0",reason:"No longer playing"},player("captain")).tournament;
  removed.teamInvites.push({ teamId:"t0", userId:"pt0", name:"Pt0", invitedBy:"captain" });
  assert.throws(()=>run(removed,{kind:"accept_invite",teamId:"t0"},player("pt0")),/already joined or were removed/);
});
test("projections only expose an invite to its host, its team captain and the invited player", () => {
  const t=ready(2); t.teams[0].captainId="captain";
  t.teamInvites.push({ teamId:"t0", userId:"invitee", name:"Invitee", invitedBy:"captain" });
  assert.equal(projectTournament(t,"host").tournament.teamInvites.length,1);
  assert.equal(projectTournament(t,"captain").tournament.teamInvites.length,1);
  assert.equal(projectTournament(t,"invitee").tournament.teamInvites.length,1);
  assert.equal(projectTournament(t,"pt1").tournament.teamInvites.length,0,"another player's team sees nothing");
  assert.equal(projectTournament(t,"stranger").tournament.teamInvites.length,0);
});

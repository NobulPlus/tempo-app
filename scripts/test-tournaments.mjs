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
    format, groupCount: format === "groups_knockout" ? 2 : 1, qualifiers: 1, winPoints: 3, drawPoints: 1, matchPoints: 24, rounds: 4, rules: "Best of three sets.", status: "registration", settled: false,
    teams: Array.from({ length: count }, (_, i) => ({ id: `t${i}`, name: `Team ${i}`, group: format === "groups_knockout" ? i % 2 + 1 : 1 })), entries: [], matches: [], teamInvites: [], teamReserves: [] };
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
test("joining a team charges the player immediately, unless a prepaid reserve slot is available", () => {
  const t = fixture(); // teamSize 4, priceKobo 5,000,000
  const joined = run(t, { kind: "join", teamId: "t0" }, player("one"));
  assert.deepEqual(joined.transfers, [{ userId: "one", amount: -5000000, type: "tournament_payment" }]);
  assert.equal(joined.tournament.entries[0].paid, true);
  assert.ok(joined.tournament.entries[0].ticket, "a ticket is issued the moment the slot is paid for");
  assert.equal(t.entries.length, 0, "input state must not be mutated");

  const prepaid = run(joined.tournament, { kind: "pay", team: true }, player("one"));
  assert.deepEqual(prepaid.transfers, [{ userId: "one", amount: -15000000, type: "tournament_payment" }], "tops up the remaining 3 slots");
  assert.equal(prepaid.tournament.teamReserves.length, 3);
  assert.throws(() => run(prepaid.tournament, { kind: "pay", team: true }, player("one")), /Already paid/);

  const second = run(prepaid.tournament, { kind: "join", teamId: "t0" }, player("two"));
  assert.deepEqual(second.transfers, [], "a prepaid reserve already covered this slot");
  assert.equal(second.tournament.entries[1].paid, true);
  assert.equal(second.tournament.entries[1].payerId, "one", "the original prepayer is on record as the payer");
  assert.equal(second.tournament.teamReserves.length, 2);
});
test("unused prepaid reserves are refunded when the tournament starts or is cancelled", () => {
  const t = ready(2); // 2 teams of 1 paid member each; teamSize 4, priceKobo 5,000,000
  const prepaid = run(t, { kind: "pay", team: true }, player("pt0")).tournament;
  assert.equal(prepaid.teamReserves.length, 3, "tops team t0 up from 1 member to the teamSize of 4");

  const started = run(prepaid, { kind: "start" });
  assert.equal(started.tournament.teamReserves.length, 0);
  assert.equal(started.transfers.length, 3);
  assert.ok(started.transfers.every(x => x.userId === "pt0" && x.amount === 5000000 && x.type === "tournament_refund"));

  const cancelled = run(prepaid, { kind: "cancel" });
  assert.equal(cancelled.tournament.teamReserves.length, 0);
  assert.equal(cancelled.transfers.filter(x => x.userId === "pt0").length, 4, "pt0's own refund plus the 3 unused reserves");
  assert.equal(cancelled.transfers.filter(x => x.userId === "pt1").length, 1);
});
test("accepting an invite also consumes a prepaid reserve when one is available", () => {
  let t = fixture(); t.teamSize = 2; t.teams[0].captainId = "captain";
  t = run(t, { kind: "join", teamId: "t0" }, player("captain")).tournament;
  t = run(t, { kind: "pay", team: true }, player("captain")).tournament;
  assert.equal(t.teamReserves.length, 1);
  t.teamInvites.push({ teamId: "t0", userId: "invitee", name: "Invitee", invitedBy: "captain" });
  const accepted = run(t, { kind: "accept_invite", teamId: "t0" }, player("invitee"));
  assert.deepEqual(accepted.transfers, [], "the reserve already covered this slot");
  assert.equal(accepted.tournament.entries.find(e => e.userId === "invitee").payerId, "captain");
  assert.equal(accepted.tournament.teamReserves.length, 0);
});
test("the organiser can comp a player in without charging anyone, and settle correctly excludes that revenue", () => {
  let t = fixture(2); t.teamSize = 2; // two teams, 2 slots each
  assert.throws(() => run(t, { kind: "host_add", teamId: "t0", userId: "walkin", name: "Walk-in" }, player("captain")), /Only the organiser/);
  const added = run(t, { kind: "host_add", teamId: "t0", userId: "walkin", name: "Walk-in" });
  assert.deepEqual(added.transfers, [], "no wallet transfer backs an offline-paid comp entry");
  const entry = added.tournament.entries[0];
  assert.equal(entry.paid, true); assert.equal(entry.offlinePaid, true); assert.ok(entry.ticket);
  assert.equal(entry.payerId, undefined, "nobody actually paid in-app for this slot");
  assert.throws(() => run(added.tournament, { kind: "host_add", teamId: "t0", userId: "walkin", name: "Walk-in" }), /already joined/);

  // Fill both teams, then settle — only the real paying members' money shows up as organiser earnings.
  let full = run(added.tournament, { kind: "join", teamId: "t0" }, player("real")).tournament;
  full = run(full, { kind: "join", teamId: "t1" }, player("other")).tournament;
  full = run(full, { kind: "start" }).tournament;
  full = run(full, { kind: "result", matchId: full.matches[0].id, home: 3, away: 1 }, host, during).tournament;
  full = run(full, { kind: "advance" }, host, during).tournament;
  const settled = run(full, { kind: "settle" }, host, after);
  assert.deepEqual(settled.transfers, [{ userId: "host", amount: 10000000, type: "tournament_earnings" }], "the comp'd slot never collected anything, so it's excluded from the payout");
});
test("removing a team refunds every member and any unused reserves, then deletes it", () => {
  let t = ready(2); // t0: pt0 paid 5,000,000; t1: pt1 paid 5,000,000
  t = run(t, { kind: "pay", team: true }, player("pt0")).tournament; // tops t0 up to 3 reserves
  assert.equal(t.teamReserves.length, 3);
  assert.throws(() => run(t, { kind: "remove_team", teamId: "t0" }, player("pt0")), /Only the organiser/);

  const result = run(t, { kind: "remove_team", teamId: "t0" });
  assert.equal(result.tournament.teams.length, 1);
  assert.equal(result.tournament.teams[0].id, "t1");
  assert.equal(result.tournament.teamReserves.length, 0);
  assert.equal(result.tournament.entries.find(e => e.userId === "pt0").removedReason, "This team was removed by the organiser.");
  assert.deepEqual(result.transfers.filter(x => x.userId === "pt0"), [
    { userId: "pt0", amount: 5000000, type: "tournament_refund" },
    { userId: "pt0", amount: 5000000, type: "tournament_refund" },
    { userId: "pt0", amount: 5000000, type: "tournament_refund" },
    { userId: "pt0", amount: 5000000, type: "tournament_refund" },
  ], "the member's own payment plus all 3 unused reserves");
  assert.equal(result.transfers.filter(x => x.userId === "pt1").length, 0, "team t1 is untouched");
  assert.throws(() => run(result.tournament, { kind: "join", teamId: "t0" }, player("new")), /Team not found/);
});
test("a player can leave on their own, refunding whoever actually paid, but cannot rejoin afterwards", () => {
  let t = fixture(); t.teamSize = 2; t.teams[0].captainId = "captain";
  assert.throws(() => run(t, { kind: "leave" }, player("captain")), /haven't joined/);

  t = run(t, { kind: "join", teamId: "t0" }, player("captain")).tournament;
  t = run(t, { kind: "pay", team: true }, player("captain")).tournament; // reserves the 2nd slot
  t = run(t, { kind: "join", teamId: "t0" }, player("friend")).tournament; // consumes the reserve, payerId = captain

  const left = run(t, { kind: "leave" }, player("friend"));
  assert.deepEqual(left.transfers, [{ userId: "captain", amount: 5000000, type: "tournament_refund" }], "refunds the original prepayer, not the leaver");
  assert.equal(left.tournament.entries.find(e => e.userId === "friend").removedReason, "Left the tournament.");
  assert.throws(() => run(left.tournament, { kind: "join", teamId: "t0" }, player("friend")), /already joined/);

  const captainLeaves = run(t, { kind: "leave" }, player("captain"));
  assert.deepEqual(captainLeaves.transfers, [{ userId: "captain", amount: 5000000, type: "tournament_refund" }]);
  assert.equal(captainLeaves.tournament.teams[0].captainId, undefined, "captaincy is cleared when the captain leaves");

  const live = { ...t, status: "live" };
  assert.throws(() => run(live, { kind: "leave" }, player("friend")), /closed/, "cannot leave once registration is closed");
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
test("americano generates only the configured number of rounds, not a full round robin", () => {
  let t = ready(6,"americano"); t.rounds = 3;
  t = run(t,{kind:"start"}).tournament;
  assert.equal(Math.max(...t.matches.map(m=>m.round)), 3);
  assert.equal(t.matches.length, 9); // 3 rounds x 3 matches, not the full round-robin's 15 (6*5/2)
});
test("americano scores must sum to the fixed total, and the group stage locks once the knockout bracket starts", () => {
  const base = ready(4,"americano"); base.qualifiers = 2; base.rounds = 2;
  let t = run(base,{kind:"start"}).tournament;
  assert.equal(t.matches.length, 4);
  const first = t.matches[0];
  assert.throws(() => run(t,{kind:"result",matchId:first.id,home:10,away:10}),/add up to/);
  t = run(t,{kind:"result",matchId:first.id,home:14,away:10}).tournament;
  t = run(t,{kind:"advance"}).tournament;
  assert.equal(t.matches.filter(m=>m.stage==="knockout").length,1);
  const stale = t.matches.find(m=>m.stage==="group" && !m.complete);
  assert.ok(stale);
  assert.throws(() => run(t,{kind:"result",matchId:stale.id,home:14,away:10}),/closed/);
});
test("americano requires a tie-break at the qualification boundary, which can be recorded before every match is complete", () => {
  const base = ready(4,"americano"); base.qualifiers = 2; base.rounds = 2;
  let t = run(base,{kind:"start"}).tournament;
  const round1 = t.matches.filter(m => m.round === 1);
  t = run(t,{kind:"result",matchId:round1[0].id,home:20,away:4}).tournament; // t0 vs t3
  t = run(t,{kind:"result",matchId:round1[1].id,home:12,away:12}).tournament; // t1 vs t2, tied
  assert.ok(t.matches.some(m => m.round === 2 && !m.complete));
  assert.throws(() => run(t,{kind:"advance"}),/tie-break/);
  t = run(t,{kind:"tiebreak",order:["t0","t1","t2","t3"],reason:"Head-to-head record favoured Team 1."}).tournament;
  t = run(t,{kind:"advance"}).tournament;
  const final = t.matches.find(m => m.stage === "knockout");
  assert.deepEqual([final.home, final.away].sort(), ["t0","t1"]);
});
test("americano full flow: partial group stage, cutover to knockout, settle", () => {
  const base = ready(2,"americano"); base.qualifiers = 2; base.rounds = 1;
  let t = run(base,{kind:"start"}).tournament;
  t = run(t,{kind:"result",matchId:t.matches[0].id,home:14,away:10}).tournament;
  t = run(t,{kind:"advance"}).tournament;
  const final = t.matches.find(m=>m.stage==="knockout");
  assert.ok(final);
  t = run(t,{kind:"result",matchId:final.id,home:21,away:15}).tournament;
  t = run(t,{kind:"advance"}).tournament;
  assert.equal(t.status,"completed");
  const settled = run(t,{kind:"settle"},host,after);
  assert.equal(settled.transfers[0].amount, 10000000);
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
    format: "knockout", groupCount: 1, qualifiers: 1, winPoints: 3, drawPoints: 1, matchPoints: 24, rounds: 1, rules: "Standard 5-a-side rules.",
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
test("admin sees into every private tournament, but is never granted organiser controls by that alone", () => {
  const t=ready(2); t.visibility="private";
  const admin=projectTournament(t,"some-admin",true);
  assert.equal(admin.unlocked,true); assert.equal(admin.host,false); assert.equal(admin.staff,false);
  assert.equal(admin.tournament.teams.length,2); assert.equal(admin.tournament.entries.length,2);
  assert.ok(projectTournament(t,"stranger",false).unlocked===false);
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

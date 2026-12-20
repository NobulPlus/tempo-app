-- Bug found while verifying 0095: host_reimbursement_capped
-- (check (host_reimbursed_kobo <= host_paid_kobo), from 0025) assumes every
-- host pre-paid Tempo for the pitch before being reimbursed. That's true
-- for platform-booked games, but off-platform games (pitch_id is null)
-- never touch host_paid_kobo at all — the host pays the real-world venue
-- directly, not Tempo (see 0064/0093). host_paid_kobo stays 0 for every
-- off-platform game forever, so the moment one of them has a nonzero
-- host_pitch_cost_kobo (now compulsory to set when hosting off-platform)
-- and gets settled, settle_game_host_reimbursement's own reimbursement
-- step violates this constraint and the whole settlement call fails.
--
-- The correct cap for an off-platform reimbursement is already enforced in
-- application logic (least(collected, host_pitch_cost_kobo), see 0083) —
-- host_paid_kobo was never the right ceiling for that case. Scope this
-- constraint to platform-booked games only, where it's still correct.
alter table games drop constraint if exists host_reimbursement_capped;

alter table games
  add constraint host_reimbursement_capped
  check (pitch_id is null or host_reimbursed_kobo <= host_paid_kobo);

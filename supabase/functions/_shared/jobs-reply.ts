// Decide the reply to an inbound worker text, and format a verified worker's
// schedule. Pure logic (no I/O): the edge function does the signature check, the
// DB lookups and the actual send; this module decides WHAT to say and enforces
// the fail-closed rules so they are unit-testable.
//
// Fail-closed order (customer details are only ever returned to a verified,
// unambiguous, known worker):
//   1. not a JOBS/TODAY keyword      -> {kind:"ignore"} (edge still logs it)
//   2. unknown number (0 matches)    -> {kind:"unknown"}        no job data
//   3. ambiguous number (>1 match)   -> {kind:"ambiguous"}      no job data
//   4. worker not verified-for-send  -> {kind:"unverified"}     no job data
//   5. rate-limited                  -> {kind:"rate_limited"}   no re-query
//   6. verified & ok                 -> {kind:"schedule", text} today's jobs only

import { scheduleKeyword } from "./sms-util.ts";
import { verifiedSendNumber, WorkerVerifyFields } from "./verify-gate.ts";

export interface ScheduleJob {
  time_slot: string | null;
  customer_name: string | null;
  address: string | null;
  base?: string | null;
  size?: string | null;
  sink_count?: number | null;
  island?: string | null;
  island_count?: number | null;
  addons?: string[] | null;
  work_scope?: string | null;
}

export type ReplyDecision =
  | { kind: "ignore" }
  | { kind: "unknown" }
  | { kind: "ambiguous" }
  | { kind: "unverified" }
  | { kind: "rate_limited" }
  | { kind: "schedule"; text: string };

export interface ReplyInputs {
  body: string;
  matchedWorkers: WorkerVerifyFields[]; // workers whose stored phone matches the sender
  recentReplies: number;                // schedule replies already sent to this number in the window
  rateLimit: number;                    // max replies per window
  jobs: ScheduleJob[];                  // today's jobs for the (single) matched worker
  fmtTime: (t: string | null) => string;
  itemsFor: (j: ScheduleJob) => string; // the "To do" block builder (reused from send-sms)
}

export function decideReply(i: ReplyInputs): ReplyDecision {
  if (!scheduleKeyword(i.body)) return { kind: "ignore" };
  if (i.matchedWorkers.length === 0) return { kind: "unknown" };
  if (i.matchedWorkers.length > 1) return { kind: "ambiguous" };
  if (!verifiedSendNumber(i.matchedWorkers[0])) return { kind: "unverified" };
  if (i.recentReplies >= i.rateLimit) return { kind: "rate_limited" };
  return { kind: "schedule", text: formatSchedule(i.jobs, i.fmtTime, i.itemsFor) };
}

// The schedule body for a verified worker. Today's jobs only (the edge queries by
// the NY-local date). Includes time, customer, address, and the to-do/work_scope.
export function formatSchedule(
  jobs: ScheduleJob[],
  fmtTime: (t: string | null) => string,
  itemsFor: (j: ScheduleJob) => string,
): string {
  if (!jobs.length) return "Pristine Kosher — you have no jobs scheduled for today.";
  let out = "Pristine Kosher — your jobs today:\n";
  jobs.forEach((j, n) => {
    const when = fmtTime(j.time_slot);
    out += `\n${n + 1}. ${when ? when + " — " : ""}${j.customer_name || ""}`;
    if (j.address) out += `\n   ${j.address}`;
    const items = itemsFor(j);
    if (items && items.trim()) out += "\n   " + items.trim().replace(/\n/g, "\n   ");
  });
  out += `\n\n${jobs.length} job${jobs.length > 1 ? "s" : ""}. Reply to the office with questions.`;
  return out;
}

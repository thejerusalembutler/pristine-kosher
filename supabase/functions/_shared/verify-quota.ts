// Abuse quotas for phone verification + SMS sends, computed from the durable
// append-only `verify_attempts` log. Counting rows in a window is what makes the
// quota survive phone edits and challenge reissues: nulling the transient
// per-challenge counter cannot lower these counts.
//
// Pure decision logic (no I/O): the edge function supplies the counts it read
// from the log and this decides allow/deny. Both per-worker and per-destination
// limits are enforced; allowed only if BOTH pass (fail closed on either).
//
// ⚠ NOT SUFFICIENT ALONE — RACE. checkQuota() over separately-read counts is a
// TOCTOU hazard: two concurrent requests can both read count=limit-1, both pass,
// both insert, and exceed the quota. The real enforcement must make the CHECK and
// the RESERVATION (the verify_attempts insert) ATOMIC across BOTH keys in one
// statement/transaction — e.g. insert-then-count-in-same-tx with a conditional
// that rolls back if either window is over, or counting under the right locks /
// SERIALIZABLE with retry. That cannot be built or proven without real
// PostgreSQL, so this function is only the policy threshold, not the guarantee.
//
// ROLLOUT STATUS: verification stays BLOCKED until the atomic check+reserve, the
// role/grant guard, the invalidation trigger, and the challenge-completion race
// are all implemented AND tested against real PostgreSQL concurrency and the
// anon / authenticated-staff / worker / service paths. Local tests here are
// simulations of the policy, clearly labeled, not DB concurrency proofs.

export interface QuotaLimits {
  perWorkerWindowMin: number;   // window length, minutes
  perWorkerMax: number;         // max attempts per worker in the window
  perDestWindowMin: number;
  perDestMax: number;           // max to a single destination number in the window
}

export interface QuotaCounts {
  workerInWindow: number;       // rows for this worker in perWorkerWindowMin
  destInWindow: number;         // rows for this e164 in perDestWindowMin (across ALL workers)
}

export type QuotaDecision =
  | { allowed: true }
  | { allowed: false; reason: "worker_quota" | "dest_quota" };

export function checkQuota(counts: QuotaCounts, limits: QuotaLimits): QuotaDecision {
  // per-worker first, then per-destination; either exhausted => deny (fail closed).
  if (counts.workerInWindow >= limits.perWorkerMax) return { allowed: false, reason: "worker_quota" };
  if (counts.destInWindow >= limits.perDestMax) return { allowed: false, reason: "dest_quota" };
  return { allowed: true };
}

// Sensible defaults (tune later). Deliberately strict for a code-sending flow.
export const DEFAULT_VERIFY_LIMITS: QuotaLimits = {
  perWorkerWindowMin: 60, perWorkerMax: 5,   // 5 verification actions/worker/hour
  perDestWindowMin: 60, perDestMax: 5,       // 5 to any one number/hour (cross-worker)
};
export const DEFAULT_SEND_LIMITS: QuotaLimits = {
  perWorkerWindowMin: 60, perWorkerMax: 20,  // schedule replies etc.
  perDestWindowMin: 60, perDestMax: 20,
};

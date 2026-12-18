// Pure decision logic for the pay-SMS outbox state machine.
//
// These functions decide WHAT transition is legal given a row's current state
// and the clock. They perform no I/O — the edge function applies the returned
// decision as a fenced conditional UPDATE (see file_job_tx / the sender). Kept
// pure so every crash / lease-expiry / concurrent-sender case is unit-testable
// in a plain JS engine.
//
// States: claimed -> sending -> (sent | failed | uncertain)
//   claimed   : enqueued in the filing tx; provably pre-send (no lease taken).
//   sending   : a lease holder is at/after the POST. NEVER auto-taken-over for a POST.
//   sent      : Twilio confirmed; terminal.
//   failed    : definitive reject OR verification lost before POST; terminal, no send.
//   uncertain : outcome unknown (timeout/crash after POST), or a stale 'sending'
//               lease; terminal until HUMAN reconciliation. NEVER auto-resent.
//
// HARD LIMIT (documented, not enforceable in code): fencing stops stale DB
// WRITES, not an HTTP POST already in flight from a paused process. So we never
// auto-take-over anything but 'claimed'.

export type OutboxStatus = "claimed" | "sending" | "sent" | "failed" | "uncertain";

export interface OutboxRow {
  status: OutboxStatus;
  lease_owner: string | null;
  lease_fence: number;
  lease_expires: string | null; // ISO or null
}

// What an automatic worker should do when it encounters a row.
export type AutoAction =
  | { kind: "attempt" }                 // safe to lease + POST (claimed only)
  | { kind: "skip_live_lease" }         // someone holds a live lease
  | { kind: "mark_uncertain" }          // stale 'sending' lease -> uncertain, no resend
  | { kind: "done" };                   // terminal

// Decide the automatic action. nowMs is the current time in ms (Date.now()).
export function autoAction(row: OutboxRow, nowMs: number): AutoAction {
  switch (row.status) {
    case "claimed":
      return { kind: "attempt" };
    case "sending": {
      const exp = row.lease_expires ? Date.parse(row.lease_expires) : 0;
      if (exp > nowMs) return { kind: "skip_live_lease" };
      // stale lease: a sender reached at/after the POST and didn't finish.
      // We do not know if Twilio accepted, and the paused sender might resume.
      return { kind: "mark_uncertain" };
    }
    case "sent":
    case "failed":
    case "uncertain":
      return { kind: "done" };          // uncertain is NEVER auto-resent
  }
}

// The WHERE-clause predicate for the atomic lease UPDATE, evaluated as a pure
// function so tests can assert exactly which rows a sender may lease. A sender
// may take the lease iff the row is 'claimed', or 'sending' with an expired
// lease (takeover for state-cleanup -> which the caller turns into 'uncertain',
// NOT a POST). The SQL mirrors this; the function is the spec the SQL must meet.
export function canAcquireLease(row: OutboxRow, nowMs: number): boolean {
  if (row.status === "claimed") return true;
  if (row.status === "sending") {
    const exp = row.lease_expires ? Date.parse(row.lease_expires) : 0;
    return exp <= nowMs;
  }
  return false;
}

// Whether a sender's later write is allowed to land: it must still be the
// current fence holder. Mirrors `lease_owner=$id AND lease_fence=$fence`.
export function fenceValid(row: OutboxRow, owner: string, fence: number): boolean {
  return row.lease_owner === owner && row.lease_fence === fence;
}

// Classify a Twilio POST outcome into the terminal (or uncertain) status.
//  - "accepted": we have a response body with a sid -> sent
//  - "rejected": we have a response that definitively says it did NOT send (4xx) -> failed
//  - "unknown":  timeout / network error / no usable response -> uncertain (never resend)
export function classifySendOutcome(o: "accepted" | "rejected" | "unknown"): OutboxStatus {
  if (o === "accepted") return "sent";
  if (o === "rejected") return "failed";
  return "uncertain";
}

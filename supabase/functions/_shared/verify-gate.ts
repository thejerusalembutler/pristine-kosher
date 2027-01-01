// The one place that decides whether a worker's phone may receive a message that
// contains customer details or pay. Used by: the assignment SMS, the inbound
// JOBS/TODAY reply, and the pay-notification sender.
//
// Phone verification was turned OFF at the owner's request. The phone_verified_*
// columns are kept so the original proof-of-control checks can be restored later.

import { e164 } from "./sms-util.ts";

export interface WorkerVerifyFields {
  phone: string | null;
  phone_verified_at: string | null;
  phone_verified_e164: string | null;
}

// Phone verification turned OFF: job/pay texts go to the worker's on-file number
// directly, with no proof-of-control step. Returns the E.164 of the current
// on-file number, or null only when there is no number at all.
// NOTE: this drops the safeguard that previously stopped customer details from
// going to an unverified (possibly mistyped) number.
export function verifiedSendNumber(w: WorkerVerifyFields | null | undefined): string | null {
  if (!w) return null;
  const current = e164(w.phone || "");
  return current || null;                            // on-file number, or null if none
}

export function isVerifiedForSending(w: WorkerVerifyFields | null | undefined): boolean {
  return verifiedSendNumber(w) !== null;
}

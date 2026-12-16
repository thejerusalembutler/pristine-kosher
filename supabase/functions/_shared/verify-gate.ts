// The one place that decides whether a worker's phone may receive a message that
// contains customer details or pay. Used by: the assignment SMS, the inbound
// JOBS/TODAY reply, and the pay-notification sender.
//
// A number stored on the workers row (admin-typed) is NOT proof of control. A
// number counts as verified-for-sending ONLY when the worker proved control of
// the EXACT number that is currently stored:
//   phone_verified_at is set, AND
//   phone_verified_e164 equals the current workers.phone.
// The DB is the authority: a trigger CLEARS phone_verified_* on ANY raw change to
// workers.phone (fail-closed, no digit-normalization), and a guard trigger lets
// ONLY the service_role path (or the coordinated phone-change invalidation) touch
// the proof/challenge columns — clients cannot forge proof NOR reset the attempt
// counter / expiry by nulling fields directly. This gate is the read-side mirror.

import { e164 } from "./sms-util.ts";

export interface WorkerVerifyFields {
  phone: string | null;
  phone_verified_at: string | null;
  phone_verified_e164: string | null;
}

// Returns the E.164 number that is SAFE to send to, or null if the worker is not
// verified for sending. Callers MUST treat null as "do not send".
export function verifiedSendNumber(w: WorkerVerifyFields | null | undefined): string | null {
  if (!w) return null;
  if (!w.phone_verified_at) return null;             // never proved
  if (!w.phone_verified_e164) return null;           // no proven number recorded
  const current = e164(w.phone || "");
  if (!current) return null;                         // no current number
  if (e164(w.phone_verified_e164) !== current) return null; // proven != current -> stale
  return current;                                    // safe target
}

export function isVerifiedForSending(w: WorkerVerifyFields | null | undefined): boolean {
  return verifiedSendNumber(w) !== null;
}

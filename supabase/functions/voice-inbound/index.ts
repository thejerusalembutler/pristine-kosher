// TwiML for INBOUND calls to the business number. Point the Twilio number's
// Voice "A CALL COMES IN" webhook here. We announce recording, then ring the
// signed-in staff browser client(s); record the call. If no client answers,
// optionally fall back to a voicemail (left simple here).
//
// Public webhook. Validates the Twilio signature when TWILIO_AUTH_TOKEN is set.
// STAFF_VOICE_IDENTITY: the client identity to ring (defaults to a single shared
// "staff" client; the token function issues staff_<uuid> identities — set this to
// the identity you want inbound calls to ring, or wire a dial-all later).
import { twilioSignatureValid, publicUrl } from "../_shared/sms-util.ts";

const AUTH_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const FN_BASE = Deno.env.get("PUBLIC_FN_BASE") || "";
const RING_IDENTITY = Deno.env.get("STAFF_VOICE_IDENTITY") || ""; // e.g. staff_<uuid>

const NOTICE = "Thank you for calling Pristine Kosher. This call may be recorded for quality. Please hold.";

function xml(body: string, status = 200) {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>${body}`, {
    status, headers: { "Content-Type": "text/xml" },
  });
}
function esc(s: string) {
  return (s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function params(form: FormData): Record<string, string> {
  const o: Record<string, string> = {};
  for (const [k, v] of form.entries()) o[k] = String(v);
  return o;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return xml(`<Response><Reject/></Response>`, 405);
  const form = await req.formData();
  if (AUTH_TOKEN) {
    const sig = req.headers.get("x-twilio-signature") || "";
    const ok = await twilioSignatureValid(AUTH_TOKEN, publicUrl(req), params(form), sig);
    if (!ok) return xml(`<Response><Reject/></Response>`, 403);
  }

  // FAIL CLOSED: bridging the customer to a staff client while recording requires
  // the staff leg to hear the notice (served from FN_BASE/voice-notice). Without
  // FN_BASE we cannot guarantee both-party notice, so we never bridge a recorded
  // call — we fall through to the caller-only voicemail path (caller already
  // heard the notice and is recording only their own voice).
  // FAIL CLOSED: with no FN_BASE we can neither (a) give the staff leg the notice
  // for a bridge, nor (b) post a voicemail's status to the dashboard. An untracked
  // recording that nobody can find is worse than no message — so play an
  // unavailable notice and hang up. No recording is taken.
  if (!FN_BASE) {
    return xml(
      `<Response><Say>Thank you for calling Pristine Kosher. ` +
        `Our office is unavailable right now. Please call again later.</Say><Hangup/></Response>`,
    );
  }
  const statusCb = ` recordingStatusCallback="${esc(FN_BASE)}/voice-status"`;
  if (!RING_IDENTITY) {
    // Tracked voicemail: caller heard the notice; recording is caller-only and its
    // status is logged to the dashboard via the callback.
    return xml(
      `<Response><Say>${esc(NOTICE)}</Say>` +
        `<Say>Our office is not available to take the call. Please leave a message after the tone.</Say>` +
        `<Record maxLength="120" playBeep="true"${statusCb}/></Response>`,
    );
  }
  // Bridge: customer hears top-level <Say>; staff client hears it via the leg url,
  // so BOTH parties get the recording notice.
  const noticeUrl = ` url="${esc(FN_BASE)}/voice-notice"`;
  return xml(
    `<Response><Say>${esc(NOTICE)}</Say>` +
      `<Dial record="record-from-answer-dual"${statusCb}>` +
        `<Client${noticeUrl}>${esc(RING_IDENTITY)}</Client>` +
      `</Dial></Response>`,
  );
});

// TwiML for INBOUND calls to the business number. Point the Twilio number's
// Voice "A CALL COMES IN" webhook here.
//
// Routing: ring EVERY staff member whose staff_phones.ring_on = true — both their
// browser client (identity staff_<uuid>) AND their cell number — simultaneously.
// First to answer takes the call; the rest stop ringing. All legs hear the
// recording notice (both-party consent) and the call is recorded.
//
// FAIL CLOSED: without PUBLIC_FN_BASE we cannot give the answering leg the notice
// nor log recordings, so we never bridge a recorded call. If no staff are "on",
// we take a tracked voicemail (caller heard the notice).
//
// Public webhook. Validates the Twilio signature when TWILIO_AUTH_TOKEN is set.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { requireTwilioSignature, twilioWebhookUrl, e164 } from "../_shared/sms-util.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const AUTH_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const FN_BASE = Deno.env.get("PUBLIC_FN_BASE") || "";
// The business number. Used as the caller ID on the dialed legs so a staff
// member's CELL shows the business number (which they save as "Pristine Kosher")
// instead of the customer's number — making a Pristine call obvious on a cell.
const FROM = Deno.env.get("TWILIO_FROM_NUMBER") || "";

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
  // FAIL CLOSED: reject unless the auth token is set AND the signature matches the
  // exact public URL Twilio hashed (built from PUBLIC_FN_BASE, not the proxy host).
  const sigOk = await requireTwilioSignature({
    authToken: AUTH_TOKEN,
    url: twilioWebhookUrl(req, "voice-inbound", FN_BASE),
    params: params(form),
    signature: req.headers.get("x-twilio-signature") || "",
  });
  if (!sigOk) return xml(`<Response><Reject/></Response>`, 403);

  // FAIL CLOSED: without FN_BASE we can't serve the notice to the answering leg or
  // log recordings — so we never bridge a recorded call; play unavailable + hang up.
  if (!FN_BASE) {
    return xml(
      `<Response><Say>Thank you for calling Pristine Kosher. ` +
        `Our office is unavailable right now. Please call again later.</Say><Hangup/></Response>`,
    );
  }
  const statusCb = ` recordingStatusCallback="${esc(FN_BASE)}/voice-status"`;
  const noticeUrl = ` url="${esc(FN_BASE)}/voice-notice"`;

  // Who is taking calls right now?
  let roster: Array<{ user_id: string; cell: string | null }> = [];
  try {
    const { data } = await sb.from("staff_phones").select("user_id,cell").eq("ring_on", true);
    roster = data || [];
  } catch (_) { /* fall through to voicemail */ }

  // Build the ring targets: each "on" staff member's browser client, plus their
  // cell if they set one. The leg url plays the notice to whichever party answers.
  //
  // Caller ID is set PER LEG, on purpose:
  //  - CELL leg: callerId = the business number, so the staff member's phone shows
  //    the 845 number (saved as "Pristine Kosher") instead of the customer's number.
  //  - BROWSER (Client) leg: NO callerId override, so the in-app bar shows the real
  //    customer number/name. A single callerId on <Dial> would wrongly force 845
  //    onto the browser too, hiding who's calling.
  const cellCallerId = FROM ? ` callerId="${esc(FROM)}"` : "";
  const legs: string[] = [];
  for (const s of roster) {
    legs.push(`<Client${noticeUrl}>staff_${esc(s.user_id)}</Client>`);
    const cell = e164(s.cell || "");
    if (cell) legs.push(`<Number${noticeUrl}${cellCallerId}>${esc(cell)}</Number>`);
  }

  if (!legs.length) {
    // No one is on: tracked voicemail (caller heard the notice; status is logged).
    return xml(
      `<Response><Say>${esc(NOTICE)}</Say>` +
        `<Say>Our office is not available to take the call. Please leave a message after the tone.</Say>` +
        `<Record maxLength="120" playBeep="true"${statusCb}/></Response>`,
    );
  }

  // Ring everyone on, simultaneously; first answer wins. Customer hears the
  // top-level <Say>; each answering leg hears the notice via its url.
  // action=voice-dial-result: when the dial finishes, Twilio POSTs the
  // DialCallStatus there; an unanswered dial triggers the missed-call text.
  const actionUrl = ` action="${esc(FN_BASE)}/voice-dial-result" method="POST"`;
  return xml(
    `<Response><Say>${esc(NOTICE)}</Say>` +
      `<Dial timeout="25" record="record-from-answer-dual"${statusCb}${actionUrl}>` +
        legs.join("") +
      `</Dial></Response>`,
  );
});

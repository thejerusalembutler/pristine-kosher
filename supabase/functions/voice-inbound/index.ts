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
const SID = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
const FROM = Deno.env.get("TWILIO_FROM_NUMBER") || "";
const MSG_SVC = Deno.env.get("TWILIO_MESSAGING_SERVICE_SID") || "";

const NOTICE = "Thank you for calling Pristine Kosher. This call may be recorded for quality. Please hold.";

// Same wording as voice-dial-result's missed-call text (Workiz "Missed Call").
const MISSED_TEXT =
  "Hi there, sorry we missed your call. We will call you back as soon as possible. " +
  "You can book our services online using this link: pristinekosher.com";

// When a call goes STRAIGHT to voicemail (no staff on duty), voice-dial-result
// never runs — so this is where we log the call with the caller's number AND send
// the same "sorry we missed your call" text, so it shows in the backend and the
// Message Center just like a rung-but-missed call. Best-effort; never blocks the
// TwiML response (the caller must still reach voicemail).
async function logAndTextVoicemail(callSid: string, from: string, to: string) {
  // Log the call so the caller's number shows in the Calls tab.
  if (callSid) {
    const row: Record<string, unknown> = { call_sid: callSid, direction: "in", status: "voicemail" };
    if (from) row.from_number = from;
    if (to) row.to_number = to;
    try {
      const { data: existing } = await sb.from("calls").select("id").eq("call_sid", callSid).maybeSingle();
      if (existing) await sb.from("calls").update(row).eq("call_sid", callSid);
      else await sb.from("calls").insert(row);
    } catch (_) { /* best effort */ }
  }
  // Text the caller back (opt-out backstop + Messaging Service), logged to messages.
  const dest = e164(from);
  if (!dest || !SID || !AUTH_TOKEN || (!FROM && !MSG_SVC)) return;
  try {
    const { data: opt } = await sb.from("sms_opt_outs").select("phone").eq("phone", dest).maybeSingle();
    if (opt) return; // opted out — never text
  } catch (_) { /* carrier still blocks STOP */ }
  const pp: Record<string, string> = { To: dest, Body: MISSED_TEXT };
  if (MSG_SVC) pp.MessagingServiceSid = MSG_SVC; else pp.From = FROM;
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${btoa(`${SID}:${AUTH_TOKEN}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(pp).toString(),
    });
    const data = await res.json();
    if (res.ok) {
      let name: string | null = null;
      try {
        const { data: c } = await sb.from("customers").select("full_name").eq("phone", dest).limit(1).maybeSingle();
        if (c?.full_name) name = c.full_name;
      } catch (_) { /* name optional */ }
      try { await sb.from("messages").insert({ phone: dest, direction: "out", body: MISSED_TEXT, customer_name: name, twilio_sid: data.sid }); } catch (_) {}
    }
  } catch (_) { /* best effort */ }
}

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
  // We DO NOT override the caller ID on any leg. We tried setting the cell leg's
  // callerId to the business number (so a cell would show "Pristine Kosher"), but
  // carriers blocked those calls as spoofing: a call to your own cell claiming to
  // come from your own business number came back "Busy" in 0 seconds and the phone
  // never rang (STIR/Shaken attestation "B"). So the cell rings with the customer's
  // number shown, and the staff member instead HEARS "Pristine Kosher call" from
  // the notice (voice-notice) the instant they answer — see voice-notice NOTICE.
  const legs: string[] = [];
  for (const s of roster) {
    legs.push(`<Client${noticeUrl}>staff_${esc(s.user_id)}</Client>`);
    const cell = e164(s.cell || "");
    if (cell) legs.push(`<Number${noticeUrl}>${esc(cell)}</Number>`);
  }

  if (!legs.length) {
    // No one is on: tracked voicemail. voice-dial-result never runs for this path,
    // so log the caller's number and send the "sorry we missed your call" text
    // right here (best-effort, before returning the voicemail TwiML).
    const p = params(form);
    await logAndTextVoicemail(p.CallSid || "", p.From || "", p.To || "");
    // Tracked voicemail (caller heard the notice; recording status is logged).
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

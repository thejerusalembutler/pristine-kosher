// TwiML for OUTBOUND browser calls. The Twilio Voice SDK in the admin page places
// a call; Twilio requests this URL (the TwiML App's Voice URL). We:
//   1. play a recording-consent notice to both parties,
//   2. dial the customer FROM the business number,
//   3. record the call (dual channel) and log the recording via voice-status.
//
// Public webhook (Twilio calls it). Validate the Twilio signature when the auth
// token is configured; fail closed if it's set and the signature is bad.
//
// Required: TWILIO_FROM_NUMBER (caller ID shown to the customer). Optional:
// TWILIO_AUTH_TOKEN (signature check), PUBLIC_FN_BASE (this functions base URL,
// for the recording status callback).
import { createClient } from "jsr:@supabase/supabase-js@2";
import { requireTwilioSignature, twilioWebhookUrl } from "../_shared/sms-util.ts";

const FROM = Deno.env.get("TWILIO_FROM_NUMBER") || "";
const AUTH_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const FN_BASE = Deno.env.get("PUBLIC_FN_BASE") || ""; // e.g. https://<ref>.supabase.co/functions/v1
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// Log the outbound call the moment it's placed, so the dialed number is saved even
// before the recording callback fires. Upsert by call_sid so the later recording
// callback (voice-status) merges onto THIS row instead of creating a blank one.
async function logOutbound(callSid: string, to: string, from: string) {
  if (!callSid) return;
  const row: Record<string, unknown> = { call_sid: callSid, direction: "out", status: "outbound" };
  if (to) row.to_number = to;
  if (from) row.from_number = from;
  try {
    const { data: existing } = await sb.from("calls").select("id").eq("call_sid", callSid).maybeSingle();
    if (existing) await sb.from("calls").update(row).eq("call_sid", callSid);
    else await sb.from("calls").insert(row);
  } catch (_) { /* best effort — never break the call */ }
}

const RECORDING_NOTICE =
  "This call is being recorded for quality and training. " +
  "Please stay on the line to continue.";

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
  // exact public URL Twilio hashed. The TwiML App / click-to-call call this with a
  // "?To=..." query string, which twilioWebhookUrl preserves (Twilio signs it too).
  const sigOk = await requireTwilioSignature({
    authToken: AUTH_TOKEN,
    url: twilioWebhookUrl(req, "voice-outbound", FN_BASE),
    params: params(form),
    signature: req.headers.get("x-twilio-signature") || "",
  });
  if (!sigOk) return xml(`<Response><Reject/></Response>`, 403);

  // Destination number. Order matters:
  //  1. "Customer" query param — the cell-first flow (voice-click2call) sets this.
  //     It MUST win over the POST "To", because on the cell leg Twilio's own POST
  //     body carries To=<staff cell>; reading that would redial the cell.
  //  2. form "To" — the browser SDK passes the customer here.
  //  3. query "To" — legacy fallback.
  const url = new URL(req.url);
  const to = String(
    url.searchParams.get("Customer") || form.get("To") || url.searchParams.get("To") || "",
  ).trim();
  if (!to || !FROM) return xml(`<Response><Say>Call cannot be completed.</Say></Response>`);

  // FAIL CLOSED: a recorded call must not bridge unless BOTH parties can be given
  // the notice. The called party's notice is served from FN_BASE/voice-notice; if
  // FN_BASE is not configured we cannot guarantee that, so we refuse to connect.
  if (!FN_BASE) {
    return xml(`<Response><Say>Calling is not fully configured yet. Please try again later.</Say><Hangup/></Response>`);
  }
  const statusCb = ` recordingStatusCallback="${esc(FN_BASE)}/voice-status"`;
  // Both parties must hear the recording notice:
  //  - staff (the browser caller): a top-level <Say> before <Dial> is heard by
  //    the caller leg.
  //  - customer (the called party): <Number url="..."> runs TwiML on THEIR leg
  //    at answer, before the two legs bridge, so they hear it too.
  const noticeUrl = ` url="${esc(FN_BASE)}/voice-notice"`;
  // Save the dialed number now (best-effort), keyed by this call's SID.
  await logOutbound(String(form.get("CallSid") || ""), to, FROM);
  return xml(
    `<Response>` +
      `<Say>${esc(RECORDING_NOTICE)}</Say>` +
      `<Dial callerId="${esc(FROM)}" record="record-from-answer-dual"${statusCb}>` +
        `<Number${noticeUrl}>${esc(to)}</Number>` +
      `</Dial>` +
    `</Response>`,
  );
});

// Inbound <Dial> result callback. Wired as the `action` of the inbound <Dial>.
// Twilio POSTs here when the dial finishes with DialCallStatus (completed /
// no-answer / busy / failed / canceled). On a MISSED call (anything but
// "completed"), we text the caller back the booking link — matching the Workiz
// "Missed Call / Immediate Text Client" automation.
//
// The text is sent via Twilio and logged to the `messages` table (direction
// "out") so it appears in the customer's message history, like every other
// outbound SMS.
//
// Returns TwiML. After an unanswered dial we hang up (the missed-call text is
// the follow-up); Twilio will not keep the caller waiting.
//
// Public webhook: fail closed on a bad/missing Twilio signature.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { requireTwilioSignature, twilioWebhookUrl, e164 } from "../_shared/sms-util.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const AUTH_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const FN_BASE = Deno.env.get("PUBLIC_FN_BASE") || "";
const SID = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
const FROM = Deno.env.get("TWILIO_FROM_NUMBER") || "";
const MSG_SVC = Deno.env.get("TWILIO_MESSAGING_SERVICE_SID") || "";

// Workiz "Missed Call" wording, verbatim.
const MISSED_TEXT =
  "Hi there, sorry we missed your call. We will call you back as soon as possible. " +
  "You can book our services online using this link: pristinekosher.com";

function xml(body: string, status = 200) {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>${body}`, {
    status, headers: { "Content-Type": "text/xml" },
  });
}
function params(form: FormData): Record<string, string> {
  const o: Record<string, string> = {};
  for (const [k, v] of form.entries()) o[k] = String(v);
  return o;
}

// Send one SMS via Twilio and log it to `messages` (direction out). Mirrors the
// send-sms path: opt-out backstop, Messaging Service when set, best-effort log.
async function textCaller(to: string) {
  const dest = e164(to);
  if (!dest || !SID || !AUTH_TOKEN || (!FROM && !MSG_SVC)) return;
  try {
    const { data: opt } = await sb.from("sms_opt_outs").select("phone").eq("phone", dest).maybeSingle();
    if (opt) return; // opted out — never text
  } catch (_) { /* fall through; Twilio still blocks STOP at carrier level */ }
  const p: Record<string, string> = { To: dest, Body: MISSED_TEXT };
  if (MSG_SVC) p.MessagingServiceSid = MSG_SVC; else p.From = FROM;
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${btoa(`${SID}:${AUTH_TOKEN}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(p).toString(),
    });
    const data = await res.json();
    if (res.ok) {
      // best-effort name lookup so the message log shows who it was
      let name: string | null = null;
      try {
        const { data: c } = await sb.from("customers").select("full_name").eq("phone", dest).limit(1).maybeSingle();
        if (c?.full_name) name = c.full_name;
      } catch (_) { /* name optional */ }
      try { await sb.from("messages").insert({ phone: dest, direction: "out", body: MISSED_TEXT, customer_name: name, twilio_sid: data.sid }); } catch (_) {}
    }
  } catch (_) { /* best effort — never break the call flow */ }
}

// Figure out which staff member answered, and write their name to the call row.
// The answered leg (dialCallSid) is fetched from Twilio to read its "To":
//   - "client:staff_<uuid>" → browser; look up staff_phones by user_id
//   - "+1XXXXXXXXXX"        → cell;    look up staff_phones by matching cell
async function recordAnswerer(parentCallSid: string, dialCallSid: string) {
  if (!parentCallSid || !dialCallSid || !SID || !AUTH_TOKEN) return;
  // Ask Twilio what the answered leg's destination was.
  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${SID}/Calls/${dialCallSid}.json`,
    { headers: { Authorization: `Basic ${btoa(`${SID}:${AUTH_TOKEN}`)}` } },
  );
  if (!res.ok) return;
  const leg = await res.json();
  const to = String(leg.to || leg.To || "");

  let email: string | null = null, name: string | null = null, how: string | null = null;
  const m = to.match(/^client:staff_([0-9a-fA-F-]+)$/);
  if (m) {
    how = "browser";
    const { data: sp } = await sb.from("staff_phones").select("email").eq("user_id", m[1]).maybeSingle();
    email = sp?.email || null;
  } else if (to.startsWith("+")) {
    how = "cell";
    const { data: rows } = await sb.from("staff_phones").select("email,cell");
    const match = (rows || []).find((r: any) => e164(r.cell || "") === to);
    email = match?.email || null;
  }
  // Prefer the auth user's display name; fall back to the email's local part.
  if (email) {
    try {
      const { data: u } = await sb.auth.admin.listUsers();
      const user = (u?.users || []).find((x: any) => (x.email || "").toLowerCase() === email!.toLowerCase());
      name = (user?.user_metadata?.full_name as string) || (user?.user_metadata?.name as string) || null;
    } catch (_) { /* name optional */ }
    if (!name) name = email.split("@")[0];
  }
  if (!email && !how) return;
  await sb.from("calls").update({
    answered_by_email: email, answered_by_name: name, answered_how: how,
  }).eq("call_sid", parentCallSid);
}

// Record this inbound call in the `calls` table so it shows in the backend with
// the caller's number — ESPECIALLY missed calls, which otherwise leave no trace
// (the recording callback only fires for voicemails and carries no From number).
// Upsert by the parent CallSid so this merges with any voicemail row for the same
// call. `missed` = nobody answered; `answered` = a staff leg picked up.
async function logInboundCall(callSid: string, from: string, to: string, missed: boolean) {
  if (!callSid) return;
  const row: Record<string, unknown> = {
    call_sid: callSid,
    direction: "in",
    status: missed ? "missed" : "answered",
  };
  if (from) row.from_number = from;
  if (to) row.to_number = to;
  try {
    const { data: existing } = await sb.from("calls").select("id").eq("call_sid", callSid).maybeSingle();
    if (existing) await sb.from("calls").update(row).eq("call_sid", callSid);
    else await sb.from("calls").insert(row);
  } catch (_) { /* best effort — never break the call flow */ }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return xml(`<Response/>`, 405);
  const form = await req.formData();
  const sigOk = await requireTwilioSignature({
    authToken: AUTH_TOKEN,
    url: twilioWebhookUrl(req, "voice-dial-result", FN_BASE),
    params: params(form),
    signature: req.headers.get("x-twilio-signature") || "",
  });
  if (!sigOk) return xml(`<Response/>`, 403);

  const p = params(form);
  const dialStatus = (p.DialCallStatus || "").toLowerCase();
  const caller = p.From || ""; // the customer who called in
  const toNum = p.To || "";    // the business number they dialed

  // "completed" = someone answered and the call finished normally → no missed text.
  // Anything else (no-answer / busy / failed / canceled) = missed → text the caller.
  if (dialStatus && dialStatus !== "completed" && caller) {
    await logInboundCall(p.CallSid || "", caller, toNum, true);  // log the MISSED call first
    await textCaller(caller);
    return xml(
      `<Response><Say>Sorry we could not take your call. We have sent you a text ` +
        `and will call you back shortly.</Say><Hangup/></Response>`,
    );
  }

  // Answered: record WHO picked up on the call log. The answered child leg is
  // DialCallSid; its "To" is either client:staff_<uuid> (browser) or a +1cell.
  if (dialStatus === "completed") {
    await logInboundCall(p.CallSid || "", caller, toNum, false);  // log the caller # + answered status
    try { await recordAnswerer(p.CallSid || "", p.DialCallSid || ""); } catch (_) { /* best effort */ }
  }
  // Answered (or no status to act on): end the TwiML cleanly.
  return xml(`<Response><Hangup/></Response>`);
});

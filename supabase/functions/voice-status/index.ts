// Recording + call status callback from Twilio. Logs/updates the `calls` row so
// the dashboard can list calls and link recordings.
//
// RECORDING STORAGE/ACCESS: recordings are stored BY TWILIO (not in Supabase).
// RecordingUrl points at Twilio's media; fetching it requires Twilio auth
// (ACCOUNT_SID:AUTH_TOKEN) — it is NOT public. The dashboard must stream it
// through an authenticated proxy (voice-recording) rather than linking directly,
// so the audio is never exposed unauthenticated.
//
// Public webhook: validate the Twilio signature when TWILIO_AUTH_TOKEN is set.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { requireTwilioSignature, twilioWebhookUrl } from "../_shared/sms-util.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const AUTH_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const FN_BASE = Deno.env.get("PUBLIC_FN_BASE") || "";
const SID = Deno.env.get("TWILIO_ACCOUNT_SID") || "";

// Recording callbacks carry the recording but NOT From/To/Direction. When we have
// no numbers for this call, ask Twilio for the call's real details by CallSid, the
// same account-auth lookup voice-dial-result uses. Returns {from,to,direction} or null.
async function fetchCallDetails(callSid: string) {
  if (!callSid || !SID || !AUTH_TOKEN) return null;
  try {
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${SID}/Calls/${callSid}.json`,
      { headers: { Authorization: "Basic " + btoa(`${SID}:${AUTH_TOKEN}`) } },
    );
    if (!res.ok) return null;
    const c = await res.json();
    const dir = String(c.direction || "");
    return {
      from: String(c.from || c.From || ""),
      to: String(c.to || c.To || ""),
      direction: /inbound/i.test(dir) ? "in" : (dir ? "out" : ""),
    };
  } catch (_) { return null; }
}

function params(form: FormData): Record<string, string> {
  const o: Record<string, string> = {};
  for (const [k, v] of form.entries()) o[k] = String(v);
  return o;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("POST only", { status: 405 });
  const form = await req.formData();
  // FAIL CLOSED: reject unless token set AND signature matches the exact public URL
  // Twilio hashed (built from PUBLIC_FN_BASE, not the proxy host/path).
  const sigOk = await requireTwilioSignature({
    authToken: AUTH_TOKEN,
    url: twilioWebhookUrl(req, "voice-status", FN_BASE),
    params: params(form),
    signature: req.headers.get("x-twilio-signature") || "",
  });
  if (!sigOk) return new Response("bad signature", { status: 403 });
  const p = params(form);
  const callSid = p.CallSid || "";
  if (!callSid) return new Response("ok");

  // Upsert by call_sid: recording callbacks and status callbacks both land here.
  const row: Record<string, unknown> = { call_sid: callSid };
  if (p.From) row.from_number = p.From;
  if (p.To) row.to_number = p.To;
  if (p.CallStatus) row.status = p.CallStatus;
  if (p.CallDuration) row.duration_sec = parseInt(p.CallDuration, 10) || null;
  if (p.Direction) row.direction = /inbound/i.test(p.Direction) ? "in" : "out";
  if (p.RecordingSid) row.recording_sid = p.RecordingSid;
  if (p.RecordingUrl) row.recording_url = p.RecordingUrl;
  if (p.RecordingDuration) row.recording_duration_sec = parseInt(p.RecordingDuration, 10) || null;

  try {
    const { data: existing } = await sb.from("calls")
      .select("id,from_number,to_number,direction").eq("call_sid", callSid).maybeSingle();
    if (existing) {
      // Row already exists (from voice-dial-result or voice-outbound): merge this
      // callback onto it. If it's still missing numbers and THIS callback didn't
      // carry them (a recording callback never does), pull them from Twilio.
      const needNums = !existing.from_number && !existing.to_number && !row.from_number && !row.to_number;
      if (needNums) {
        const d = await fetchCallDetails(callSid);
        if (d) { if (d.from) row.from_number = d.from; if (d.to) row.to_number = d.to; if (d.direction && !existing.direction) row.direction = d.direction; }
      }
      await sb.from("calls").update(row).eq("call_sid", callSid);
    } else {
      // No row yet. A recording-only callback has no numbers/direction/status — if we
      // inserted it we'd create a blank row (the old bug). Fetch the real details from
      // Twilio first; only insert once we actually know who the call was with.
      const haveInfo = row.from_number || row.to_number || row.direction || row.status;
      if (!haveInfo) {
        const d = await fetchCallDetails(callSid);
        if (d) { if (d.from) row.from_number = d.from; if (d.to) row.to_number = d.to; if (d.direction) row.direction = d.direction; }
      }
      // Still nothing identifying the call (e.g. Twilio lookup failed)? Skip the
      // insert rather than log a blank line; a later callback can create it properly.
      if (row.from_number || row.to_number || row.direction || row.status) {
        await sb.from("calls").insert(row);
      }
    }
  } catch (_) { /* best effort */ }

  return new Response("ok");
});

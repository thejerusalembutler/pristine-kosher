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
    const { data: existing } = await sb.from("calls").select("id").eq("call_sid", callSid).maybeSingle();
    if (existing) await sb.from("calls").update(row).eq("call_sid", callSid);
    else await sb.from("calls").insert(row);
  } catch (_) { /* best effort */ }

  return new Response("ok");
});

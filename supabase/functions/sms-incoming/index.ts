// Twilio webhook: receives incoming SMS and logs them.
// Configure your Twilio number's "A MESSAGE COMES IN" webhook to POST here.
//
// Existing behavior (UNCHANGED, always): log the inbound message to `messages`
// and reply with empty TwiML (no auto-reply).
//
// Added, OFF BY DEFAULT: a JOBS/TODAY schedule reply for a worker. This is
// gated three ways and does nothing until ALL are satisfied:
//   1. JOBS_REPLY_ENABLED flag is true (default FALSE — the feature is off), AND
//   2. the Twilio request signature validates (fail-closed), AND
//   3. the sender's number is a single known worker who is VERIFIED-for-sending
//      (phone control proven). Unknown / ambiguous / unverified => NO job data.
// Because phone verification isn't live yet, the gate denies everyone, so even
// flipping the flag reveals nothing until verification ships. Customer details
// are never returned to an unproven number.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { scheduleKeyword, twiml, chunkMessage, localDateYMD, e164 } from "../_shared/sms-util.ts";
import { requireTwilioSignature, twilioWebhookUrl } from "../_shared/sms-util.ts";
import { verifiedSendNumber } from "../_shared/verify-gate.ts";
import { decideReply, ScheduleJob } from "../_shared/jobs-reply.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const TWILIO_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const FN_BASE = Deno.env.get("PUBLIC_FN_BASE") || "";
// Feature flag — OFF until phone verification + rate limits are proven on real
// PostgreSQL (see docs/superpowers specs). While false, the JOBS/TODAY branch is
// never entered; inbound handling is exactly the original log + empty reply.
const JOBS_REPLY_ENABLED = false;
const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

function norm(p: string){ const d=(p||"").replace(/[^0-9]/g,""); return d.length===11&&d.startsWith("1")?"+"+d:(d.length===10?"+1"+d:"+"+d); }

// Build the exact param map Twilio signs: every POSTed form field.
function formParams(form: FormData): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of form.entries()) out[k] = String(v);
  return out;
}

Deno.serve(async (req) => {
  try {
    const form = await req.formData();
    const from = norm(String(form.get("From") || ""));
    const body = String(form.get("Body") || "");
    const sid = String(form.get("MessageSid") || "");

    // ---- existing behavior: log every inbound, best-known name ----
    let name: string | null = null;
    const { data: c } = await sb.from("customers").select("full_name").eq("phone", from).limit(1).maybeSingle();
    if (c?.full_name) name = c.full_name;
    await sb.from("messages").insert({ phone: from, direction: "in", body, customer_name: name, twilio_sid: sid });

    // Alert on-duty staff on their phones (Web Push). Fire-and-forget: wrapped so
    // a push failure can NEVER delay or break inbound logging / the TwiML reply.
    try {
      const internalSecret = Deno.env.get("CRON_SECRET") || "";
      if (FN_BASE && internalSecret) {
        // Don't await the push itself beyond kicking it off; swallow all errors.
        fetch(`${FN_BASE}/push-notify`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-internal-secret": internalSecret },
          body: JSON.stringify({ from, name, preview: body.slice(0, 120) }),
        }).catch(() => {});
      }
    } catch (_) { /* never block inbound on alerting */ }

    // ---- opt-out keywords (compliance) ----
    // Twilio already blocks STOP at the carrier level; we ALSO record it so our
    // UI reflects it and the send paths refuse (server backstop). START re-opts-in.
    const kw = body.trim().toUpperCase();
    const STOP_KW = ["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"];
    const START_KW = ["START", "UNSTOP", "YES"];
    if (STOP_KW.includes(kw)) {
      try { await sb.from("sms_opt_outs").upsert({ phone: from, source: "inbound_stop" }); } catch (_) {}
    } else if (START_KW.includes(kw)) {
      try { await sb.from("sms_opt_outs").delete().eq("phone", from); } catch (_) {}
    }

    // ---- JOBS/TODAY reply (off by default, fail-closed) ----
    // Fast exit preserves the original empty reply unless EVERYTHING lines up.
    if (!JOBS_REPLY_ENABLED) return xml(EMPTY_TWIML);
    if (!scheduleKeyword(body)) return xml(EMPTY_TWIML);

    // Signature: fail CLOSED (shared gate). Validate against the KNOWN public URL
    // built from PUBLIC_FN_BASE — behind the Supabase proxy x-forwarded-host is
    // null and the /functions/v1 path is stripped, so rebuilding from the request
    // gave the wrong URL. Missing token / missing signature / bad signature ->
    // stay silent (no job data to an unproven sender). Logging above is unaffected.
    const okSig = await requireTwilioSignature({
      authToken: TWILIO_TOKEN,
      url: twilioWebhookUrl(req, "sms-incoming", FN_BASE),
      params: formParams(form),
      signature: req.headers.get("x-twilio-signature") || "",
    });
    if (!okSig) return xml(EMPTY_TWIML);

    // Match the sender to a worker by stored phone. workers.phone is free-form,
    // so we normalize both sides in code (the workers table is small). 0 matches
    // => unknown; >1 => ambiguous. Both yield NO job data.
    const fromE = e164(from);
    const { data: ws } = await sb.from("workers")
      .select("id,phone,phone_verified_at,phone_verified_e164");
    const matched = (ws || []).filter((w: any) => w.phone && e164(w.phone) === fromE);

    // Only a verified, single, known worker gets data.
    const verified = matched.length === 1 ? verifiedSendNumber(matched[0]) : null;
    let jobs: ScheduleJob[] = [];
    if (verified) {
      const today = localDateYMD(new Date()); // America/New_York
      const { data: js } = await sb.from("bookings")
        .select("time_slot,customer_name,address,base,size,sink_count,island,island_count,addons,work_scope")
        .eq("assigned_worker_id", matched[0].id).eq("service_date", today).order("time_slot");
      jobs = (js || []) as ScheduleJob[];
    }

    const decision = decideReply({
      body,
      matchedWorkers: matched as any,
      recentReplies: 0,          // rate limit enforced by DB quota once verification ships; off now
      rateLimit: 0,
      jobs,
      fmtTime: (t) => t ? t.slice(0, 5) : "",
      itemsFor: () => "",        // scope/items formatting added when the feature is enabled
    });

    if (decision.kind === "schedule") {
      const msgs = chunkMessage(decision.text);
      return xml(twiml(msgs));
    }
    // unknown / ambiguous / unverified / rate_limited / ignore -> no customer data
    return xml(EMPTY_TWIML);
  } catch (_e) {
    return xml(EMPTY_TWIML);
  }
});

function xml(s: string): Response {
  return new Response(s, { headers: { "Content-Type": "text/xml" } });
}

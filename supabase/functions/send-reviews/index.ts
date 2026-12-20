// Scheduled job: text a Google review request ~30 minutes after a job is Done.
// Matches the Workiz "Review Request" automation (job status Done -> 30 min after).
//
// NOT a public webhook — gated by a shared secret header (x-cron-secret ==
// CRON_SECRET), same as send-reminders. Deploy with --no-verify-jwt.
//
// A job is "Done" when it's filed: completed = true, completed_at set. We text
// customers whose completed_at is between 30 minutes and ~2 days ago (the window
// keeps us from ever texting about very old jobs if the flag was never set), who
// have a phone, aren't opted out, and haven't been sent a review yet; then stamp
// review_sent_at so it only goes once.
import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const CRON_SECRET = Deno.env.get("CRON_SECRET") || "";
const SID = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
const TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const FROM = Deno.env.get("TWILIO_FROM_NUMBER") || "";
const MSG_SVC = Deno.env.get("TWILIO_MESSAGING_SERVICE_SID") || "";

const REVIEW_LINK = "https://g.page/r/CaCVMvpbkRSCEAI/review";

function e164(phone: string) {
  const d = (phone || "").replace(/[^0-9]/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d.startsWith("1")) return "+" + d;
  return d ? "+" + d : "";
}

async function sendSms(to: string, body: string, name: string | null) {
  const dest = e164(to);
  if (!dest || !SID || !TOKEN || (!FROM && !MSG_SVC)) return false;
  try {
    const { data: opt } = await sb.from("sms_opt_outs").select("phone").eq("phone", dest).maybeSingle();
    if (opt) return false;
  } catch (_) { /* carrier still blocks STOP */ }
  const p: Record<string, string> = { To: dest, Body: body };
  if (MSG_SVC) p.MessagingServiceSid = MSG_SVC; else p.From = FROM;
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${btoa(`${SID}:${TOKEN}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(p).toString(),
    });
    const data = await res.json();
    if (res.ok) {
      try { await sb.from("messages").insert({ phone: dest, direction: "out", body, customer_name: name, twilio_sid: data.sid }); } catch (_) {}
    }
    return res.ok;
  } catch (_) { return false; }
}

Deno.serve(async (req) => {
  if (!CRON_SECRET || req.headers.get("x-cron-secret") !== CRON_SECRET) {
    return new Response("forbidden", { status: 403 });
  }

  const now = Date.now();
  const thirtyMinAgo = new Date(now - 30 * 60 * 1000).toISOString();
  const twoDaysAgo = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();

  let sent = 0, skipped = 0, failed = 0;
  try {
    // Done jobs completed between 2 days ago and 30 min ago, not yet reviewed.
    const { data: jobs } = await sb.from("bookings")
      .select("id,customer_name,phone,completed,completed_at,review_sent_at")
      .eq("completed", true)
      .is("review_sent_at", null)
      .lte("completed_at", thirtyMinAgo)
      .gte("completed_at", twoDaysAgo);

    for (const j of (jobs || [])) {
      if (!j.phone) { skipped++; continue; }
      const name = j.customer_name || "";
      const first = name.split(" ")[0] || "";
      const last = name.split(" ").slice(1).join(" ") || "";
      // Workiz "Review Request" wording, verbatim.
      const body =
        `Hi ${first} ${last}\n\n` +
        `Thank you for using Pristine Kosher to help you kasher your home this year. ` +
        `We would greatly appreciate if you can leave us a nice review on google.\n` +
        `${REVIEW_LINK}`;
      const ok = await sendSms(j.phone, body, name);
      if (ok) {
        await sb.from("bookings").update({ review_sent_at: new Date().toISOString() }).eq("id", j.id);
        sent++;
      } else { failed++; }
    }
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
  return new Response(JSON.stringify({ ok: true, sent, skipped, failed }), { headers: { "Content-Type": "application/json" } });
});

// Scheduled job: text each customer a reminder ~2 days before their kashering.
// Matches the Workiz "24 Hours Notice / Client Reminder" automation (which sends
// 2 days ahead of the job date, despite the name).
//
// Called by pg_cron a few times a day. NOT a public webhook — it is gated by a
// shared secret header (x-cron-secret == CRON_SECRET) so nothing on the internet
// can trigger a customer text blast. Deploy with --no-verify-jwt (cron can't send
// a Supabase JWT), secured by the secret instead.
//
// Idempotent: each booking carries reminder_sent_at; we only text bookings whose
// service_date is exactly 2 days out, status is active, have a phone, and haven't
// been reminded yet — then stamp reminder_sent_at so a re-run skips them.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { localDateYMD } from "../_shared/sms-util.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const CRON_SECRET = Deno.env.get("CRON_SECRET") || "";
const SID = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
const TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const FROM = Deno.env.get("TWILIO_FROM_NUMBER") || "";
const MSG_SVC = Deno.env.get("TWILIO_MESSAGING_SERVICE_SID") || "";

function e164(phone: string) {
  const d = (phone || "").replace(/[^0-9]/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d.startsWith("1")) return "+" + d;
  return d ? "+" + d : "";
}
function fmt12(t: string) {
  if (!t) return "";
  const [h, m] = String(t).split(":").map(Number);
  const ap = h >= 12 ? "PM" : "AM"; const hh = h % 12 || 12;
  return `${hh}:${String(m ?? 0).padStart(2, "0")} ${ap}`;
}
// Date exactly N days from now, in America/New_York, as YYYY-MM-DD.
function ymdPlusDays(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return localDateYMD(d);
}

// Send one SMS via Twilio and log it to messages (direction out). Opt-out safe.
async function sendSms(to: string, body: string, name: string | null) {
  const dest = e164(to);
  if (!dest || !SID || !TOKEN || (!FROM && !MSG_SVC)) return false;
  try {
    const { data: opt } = await sb.from("sms_opt_outs").select("phone").eq("phone", dest).maybeSingle();
    if (opt) return false; // opted out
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
  // Gate: only the scheduler (knows the secret) may run this.
  if (!CRON_SECRET || req.headers.get("x-cron-secret") !== CRON_SECRET) {
    return new Response("forbidden", { status: 403 });
  }

  const target = ymdPlusDays(2); // jobs 2 days from today
  let sent = 0, skipped = 0, failed = 0;
  try {
    const { data: jobs } = await sb.from("bookings")
      .select("id,customer_name,phone,address,service_date,time_slot,status,reminder_sent_at")
      .eq("service_date", target)
      .is("reminder_sent_at", null);

    for (const j of (jobs || [])) {
      const status = String(j.status || "").toLowerCase();
      // Skip cancelled / done / already-closed jobs and ones with no phone.
      if (!j.phone || status === "cancelled" || status === "canceled" || status === "done" || status === "completed") { skipped++; continue; }
      const name = j.customer_name || "";
      const first = name.split(" ")[0] || "";
      const last = name.split(" ").slice(1).join(" ") || "";
      // Workiz reminder wording, verbatim (line breaks as given).
      const body =
        `Greetings ${first} ${last}\n` +
        `This is a automated reminder for your upcoming service appointment with Pristine Kosher\n` +
        `When: ${j.service_date || ""} ${fmt12(j.time_slot)}\n` +
        `Where: ${j.address || ""}`;
      const ok = await sendSms(j.phone, body, name);
      if (ok) {
        await sb.from("bookings").update({ reminder_sent_at: new Date().toISOString() }).eq("id", j.id);
        sent++;
      } else { failed++; }
    }
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
  return new Response(JSON.stringify({ ok: true, target, sent, skipped, failed }), { headers: { "Content-Type": "application/json" } });
});

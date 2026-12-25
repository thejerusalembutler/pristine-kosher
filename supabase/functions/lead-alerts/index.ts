// Scheduled job: send the "new website lead" staff alert — but DELAYED.
//
// Why delayed: a website lead and the booking that follows it arrive within
// seconds. Alerting the instant the lead is saved produced a duplicate ping
// ("new lead" + "new booking") for the same person. So capture-lead no longer
// pings; instead this job runs every few minutes (pg_cron) and alerts staff
// only for leads that:
//   - are from the website (phone leads are made by the secretary; never alerted),
//   - are at least GRACE_MINUTES old (so a person actively booking has finished),
//   - are STILL 'open' (a completed booking flips the lead to 'converted', so a
//     booked lead is skipped — no duplicate), and
//   - have not been alerted yet (alerted_at is null).
// After alerting, we stamp alerted_at so a re-run never pings the same lead twice.
//
// Gated by the shared CRON_SECRET header, like send-reminders. Deploy with
// --no-verify-jwt (cron can't send a Supabase JWT).

import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const CRON_SECRET = Deno.env.get("CRON_SECRET") || "";
const FN_BASE = Deno.env.get("PUBLIC_FN_BASE") || "";

const GRACE_MINUTES = 10;   // how long to wait for a booking before alerting

Deno.serve(async (req) => {
  // Only the scheduler (knows the secret) may run this.
  if (!CRON_SECRET || req.headers.get("x-cron-secret") !== CRON_SECRET) {
    return new Response("forbidden", { status: 403 });
  }

  const cutoff = new Date(Date.now() - GRACE_MINUTES * 60 * 1000).toISOString();
  let alerted = 0;
  try {
    // Leads old enough, still open, from the website, not yet alerted.
    const { data: leads } = await sb.from("booking_leads")
      .select("id,name,phone,email,market,size,requested_date,source,status,created_at,alerted_at")
      .eq("source", "website")
      .eq("status", "open")
      .is("alerted_at", null)
      .lte("created_at", cutoff)
      .order("created_at", { ascending: true })
      .limit(50);

    for (const lead of (leads || [])) {
      // Stamp FIRST so a crash mid-loop can't cause a duplicate on the next run.
      const { error: stampErr } = await sb.from("booking_leads")
        .update({ alerted_at: new Date().toISOString() })
        .eq("id", lead.id)
        .is("alerted_at", null);          // guard: only if still unstamped
      if (stampErr) continue;

      if (!FN_BASE || !CRON_SECRET) continue;   // nothing to send with; it stays stamped but that's fine
      const nm = lead.name || lead.phone || lead.email || "someone";
      const want = [lead.market, lead.size, lead.requested_date].filter(Boolean).join(" · ");
      const preview = want ? `wants ${want}` : "started a booking but didn't finish";
      try {
        await fetch(`${FN_BASE}/push-notify`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-internal-secret": CRON_SECRET },
          body: JSON.stringify({ kind: "lead", from: lead.phone || "", name: `New lead: ${nm}`, preview }),
        });
        alerted++;
      } catch (_) { /* ping failed; lead stays stamped so we don't spam retries */ }
    }
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), { status: 500, headers: { "Content-Type": "application/json" } });
  }

  return new Response(JSON.stringify({ ok: true, grace_minutes: GRACE_MINUTES, alerted }), {
    headers: { "Content-Type": "application/json" },
  });
});

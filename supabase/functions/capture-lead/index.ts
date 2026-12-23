// Abandoned-booking / lead capture.
// The anonymous booking page (and the admin "add phone lead" form) POST here;
// we upsert one row per lead_id using the service role (anon key can't write
// customer data under RLS). Never saves a lead with no phone AND no email.
//
// Body: {
//   lead_id,                      // required: per-session id (upsert key)
//   name, phone, email, address,  // contact + details
//   market, size, requested_date, notes, last_step,
//   source,                       // 'website' (default) | 'phone'
//   follow_up_note,               // secretary's note
//   status,                       // 'open' (default) | 'converted' | 'dismissed'
//   booking_id                    // set when converted
// }

import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (x: unknown, s = 200) =>
  new Response(JSON.stringify(x), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const clean = (v: unknown) => {
  const s = (v == null ? "" : String(v)).trim();
  return s.length ? s : null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json();

    const lead_id = clean(b.lead_id);
    if (!lead_id) return json({ ok: false, error: "missing lead_id" }, 400);

    const phone = clean(b.phone);
    const email = clean(b.email);
    // No way to follow up => don't save. (Avoids noise + useless rows.)
    if (!phone && !email) return json({ ok: false, error: "no contact" }, 200);

    const row: Record<string, unknown> = {
      lead_id,
      name: clean(b.name),
      phone,
      email,
      address: clean(b.address),
      market: clean(b.market),
      size: clean(b.size),
      requested_date: clean(b.requested_date),
      notes: clean(b.notes),
      last_step: clean(b.last_step),
      source: clean(b.source) || "website",
      follow_up_note: clean(b.follow_up_note),
      updated_at: new Date().toISOString(),
    };
    const status = clean(b.status);
    if (status) row.status = status;
    const booking_id = clean(b.booking_id);
    if (booking_id) row.booking_id = booking_id;

    // Is this a brand-new lead_id? (The booking page re-POSTs the same lead_id as
    // the person advances, so we must alert ONCE — on first appearance — not on
    // every update.) Check before the upsert.
    const { data: existing } = await sb
      .from("booking_leads").select("lead_id").eq("lead_id", lead_id).maybeSingle();
    const isNew = !existing;

    const { error } = await sb
      .from("booking_leads")
      .upsert(row, { onConflict: "lead_id" });

    if (error) return json({ ok: false, error: error.message }, 500);

    // "Any contact who gives us a name is ours forever." The moment a named lead
    // comes in, make sure they're a permanent customer — don't wait for a reply
    // or a manual Save. A NAME is the spam guard (robots/abandoned junk rarely
    // leave a real one), so nameless leads stay leads only. Match on the phone's
    // digits so we never duplicate an existing customer; a known customer who
    // just gave a new email/address gets those filled in (we never overwrite
    // what's already there). Fire-and-forget: capturing the lead must not fail
    // if this does.
    try {
      const name = row.name as string | null;
      if (name && (phone || email)) {
        const digits = (phone || "").replace(/[^0-9]/g, "").replace(/^1(\d{10})$/, "$1");
        let match: Record<string, unknown> | null = null;
        if (digits) {
          // Find an existing customer whose phone or 2nd phone has the same digits.
          const { data: cands } = await sb
            .from("customers")
            .select("id,full_name,email,secondary_email,address,phone,phone2")
            .or(`phone.ilike.%${digits.slice(-7)}%,phone2.ilike.%${digits.slice(-7)}%`)
            .limit(50);
          const norm = (p: unknown) => String(p ?? "").replace(/[^0-9]/g, "").replace(/^1(\d{10})$/, "$1");
          match = (cands || []).find((c) => norm(c.phone) === digits || norm(c.phone2) === digits) || null;
        }
        if (match) {
          // Known customer: only fill blanks, never clobber existing info.
          const patch: Record<string, unknown> = {};
          if (email && !match.email && !match.secondary_email) patch.email = email;
          if (row.address && !match.address) patch.address = row.address;
          if (Object.keys(patch).length) {
            await sb.from("customers").update(patch).eq("id", match.id as string);
          }
        } else {
          // New person: save them as a customer now.
          await sb.from("customers").insert({
            full_name: name,
            phone: phone,
            email: email,
            address: row.address,
            source: `lead:${(row.source as string) || "website"}`,
            marketing_ok: false,
          });
        }
      }
    } catch (_) { /* never block lead capture on contact-saving */ }

    // Alert on-duty staff about a NEW website abandoned-cart lead (cell + Mac push,
    // via push-notify). Not phone leads (the secretary made those). Fire-and-forget:
    // a failure here must never affect saving the lead.
    try {
      const FN_BASE = Deno.env.get("PUBLIC_FN_BASE") || "";
      const internalSecret = Deno.env.get("CRON_SECRET") || "";
      const src = (row.source as string) || "website";
      if (isNew && src === "website" && (row.status ?? "open") !== "dismissed" && FN_BASE && internalSecret) {
        const nm = (row.name as string) || (phone as string) || (email as string) || "someone";
        const want = [row.market, row.size, row.requested_date].filter(Boolean).join(" · ");
        const preview = want ? `wants ${want}` : "didn't finish a booking";
        fetch(`${FN_BASE}/push-notify`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-internal-secret": internalSecret },
          body: JSON.stringify({ kind: "lead", from: (phone as string) || "", name: `New lead: ${nm}`, preview }),
        }).catch(() => {});
      }
    } catch (_) { /* never block lead capture on alerting */ }

    return json({ ok: true });
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});

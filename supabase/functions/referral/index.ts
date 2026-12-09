// Referral program — server-side so codes can't be faked in the browser.
// Actions:
//  - "create":   a customer makes their own code. Body: { code, name, email, phone }
//                Fails if the code is already taken.
//  - "validate": a new customer enters a code at booking. Body: { code, email }
//                Returns ok:true + the $20 discount info if the code exists and the
//                person isn't using their OWN code. Does NOT apply anything yet —
//                the discount stays pending until staff approve it.
//  - "record":   log that a booking used a code (pending approval).
//                Body: { code, booking_id, friend_name, friend_email }

import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const FRIEND_DISCOUNT = 10;    // the NEW customer saves $10
const REFERRER_CREDIT = 20;    // the referrer earns $20 per new customer

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (x: unknown, s = 200) =>
  new Response(JSON.stringify(x), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// Normalize a code: trim, uppercase, strip spaces. Keeps codes consistent.
const norm = (c: string) => (c || "").trim().toUpperCase().replace(/\s+/g, "");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json();
    const action = b.action;

    if (action === "create") {
      const code = norm(b.code);
      if (code.length < 3) return json({ ok: false, error: "Code must be at least 3 characters." }, 400);
      if (!/^[A-Z0-9]+$/.test(code)) return json({ ok: false, error: "Use only letters and numbers." }, 400);
      const { data: existing } = await sb.from("referral_codes").select("code").eq("code", code).maybeSingle();
      if (existing) return json({ ok: false, error: "That code is taken — try another." }, 409);
      const { error } = await sb.from("referral_codes").insert({
        code, owner_name: b.name || null, owner_email: b.email || null, owner_phone: b.phone || null,
      });
      if (error) return json({ ok: false, error: "Could not save code." }, 500);
      return json({ ok: true, code });
    }

    if (action === "validate") {
      const code = norm(b.code);
      if (!code) return json({ ok: false, error: "Enter a code." }, 400);
      const { data: rc } = await sb.from("referral_codes").select("code,owner_email").eq("code", code).maybeSingle();
      if (!rc) return json({ ok: false, error: "We couldn’t find that code." });
      // can't use your own code
      if (b.email && rc.owner_email && b.email.trim().toLowerCase() === rc.owner_email.trim().toLowerCase()) {
        return json({ ok: false, error: "You can’t use your own referral code." });
      }
      return json({ ok: true, code, discount: FRIEND_DISCOUNT,
        note: "Valid! Your $10 is pending a quick review by our team." });
    }

    if (action === "record") {
      const code = norm(b.code);
      if (!code || !b.booking_id) return json({ ok: false, error: "code and booking_id required" }, 400);
      const { data: rc } = await sb.from("referral_codes").select("code").eq("code", code).maybeSingle();
      if (!rc) return json({ ok: false, error: "unknown code" }, 404);
      const { error } = await sb.from("referral_uses").insert({
        code, booking_id: b.booking_id, friend_name: b.friend_name || null,
        friend_email: b.friend_email || null, status: "pending",
        friend_discount: FRIEND_DISCOUNT, referrer_credit: REFERRER_CREDIT,
      });
      if (error) return json({ ok: false, error: "could not record" }, 500);
      return json({ ok: true });
    }

    return json({ ok: false, error: "unknown action" }, 400);
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});

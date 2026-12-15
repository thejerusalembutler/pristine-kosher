// Stripe webhook — PUBLIC (Stripe calls it; no staff auth). Verifies the Stripe
// signature, then on checkout.session.completed writes the deposit + saved card
// onto the booking, mirroring the website "setup" flow so charge_balance works.
import { createClient } from "jsr:@supabase/supabase-js@2";

const STRIPE_SECRET = Deno.env.get("STRIPE_SECRET_KEY")!;
const WEBHOOK_SECRET = Deno.env.get("STRIPE_WEBHOOK_SECRET")!;
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

async function stripeGet(path: string): Promise<any> {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    headers: { Authorization: `Bearer ${STRIPE_SECRET}` },
  });
  return await res.json();
}

// Verify Stripe's "t=...,v1=..." signature header (HMAC-SHA256 of `${t}.${body}`).
async function verify(body: string, header: string): Promise<boolean> {
  const parts = Object.fromEntries(header.split(",").map((kv) => kv.split("=")) as [string, string][]);
  const t = parts["t"], v1 = parts["v1"];
  if (!t || !v1) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(WEBHOOK_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${body}`));
  const hex = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  // constant-time-ish compare
  if (hex.length !== v1.length) return false;
  let diff = 0; for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ v1.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("method", { status: 405 });
  const body = await req.text();
  const sig = req.headers.get("stripe-signature") || "";
  if (!(await verify(body, sig))) return new Response("bad signature", { status: 400 });

  let event: any;
  try { event = JSON.parse(body); } catch (_) { return new Response("bad json", { status: 400 }); }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object;
    const bookingId = session.metadata?.booking_id;
    const customerId = session.customer;
    const piId = session.payment_intent;
    if (bookingId && piId) {
      // Fetch the PaymentIntent to get the saved payment method, then its last4.
      const pi = await stripeGet(`payment_intents/${piId}`);
      const pmId = pi.payment_method;
      let last4: string | null = null;
      if (pmId) {
        const pm = await stripeGet(`payment_methods/${pmId}`);
        last4 = pm?.card?.last4 ?? null;
      }
      await sb.from("bookings").update({
        stripe_customer_id: customerId,
        stripe_payment_method: pmId,
        card_last4: last4,
        deposit_paid: 100,
        deposit_status: "paid",
        deposit_payment_intent: piId,   // target for a later card refund
      }).eq("id", bookingId);

      // Log the deposit as a payment event and send the receipt — ONCE. The
      // partial unique index payments_one_deposit(booking_id where method=deposit)
      // is the backstop against a Stripe retry double-logging / double-receipting:
      // if the insert hits the unique violation, we skip the receipt.
      const { error: insErr } = await sb.from("payments").insert({
        booking_id: bookingId,
        kind: "payment",
        amount: 100,
        method: "deposit",
        is_stripe: true,
        stripe_payment_intent: piId,
      });
      if (!insErr) {
        try {
          await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
            },
            body: JSON.stringify({ action: "payment_recorded", booking_id: bookingId, amount: 100, method: "deposit", kind: "payment" }),
          });
        } catch (_) { /* receipt is best-effort; the payment is logged */ }
      }
    }
  }

  // Always 200 so Stripe doesn't retry a handled event.
  return new Response(JSON.stringify({ received: true }), {
    status: 200, headers: { "Content-Type": "application/json" },
  });
});

// Refunds for Pristine Kosher — STAFF ONLY. Reverses a real Stripe charge
// (deposit or in-app balance) through Stripe, logs the refund as a payments row
// (kind='refund', negative amount), reduces the matching booking total, and
// sends a refund receipt. Non-Stripe payments (Zelle/cash/check/card_elsewhere)
// are refunded manually in the admin, NOT here — this function refuses them.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { authStaff } from "../_shared/auth.ts";

const STRIPE_SECRET = Deno.env.get("STRIPE_SECRET_KEY")!;
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function json(x: unknown, s = 200) {
  return new Response(JSON.stringify(x), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
}
async function stripe(path: string, params: Record<string, string>) {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${STRIPE_SECRET}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  return { ok: res.ok, data: await res.json() };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = await authStaff(req);
    if (!auth.ok) return json({ error: auth.error }, auth.status);

    const b = await req.json();
    const paymentId = b.payment_id;
    const amount = Number(b.amount);
    if (!paymentId || !(amount > 0)) return json({ error: "payment_id and a positive amount are required" }, 400);

    // Load the payment being refunded + how much is already refunded against it.
    const { data: pay } = await sb.from("payments").select("*").eq("id", paymentId).single();
    if (!pay) return json({ error: "payment not found" }, 404);

    const { data: priorRefunds } = await sb.from("payments")
      .select("amount").eq("booking_id", pay.booking_id).eq("kind", "refund")
      .eq("stripe_payment_intent", pay.stripe_payment_intent || "__none__");
    const alreadyRefunded = (priorRefunds || []).reduce((s, r) => s + Math.abs(+r.amount || 0), 0);
    const refundable = Math.abs(+pay.amount || 0) - alreadyRefunded;
    if (amount > refundable) return json({ error: `Only $${refundable} is refundable on this payment.` }, 400);

    // This function only reverses REAL Stripe charges. Everything else is manual.
    if (!pay.is_stripe) return json({ error: "This payment was not a Stripe card charge — record the refund manually." }, 400);
    if (!pay.stripe_payment_intent) return json({ error: "No Stripe payment intent on this payment to refund." }, 400);

    // Reverse the money. Only on success do we log anything.
    const r = await stripe("refunds", {
      payment_intent: pay.stripe_payment_intent,
      amount: String(Math.round(amount * 100)),
    });
    if (!r.ok || r.data.status === "failed") {
      return json({ error: r.data?.error?.message || "Stripe refund failed" }, 400);
    }

    // Log the refund as a negative payment event.
    await sb.from("payments").insert({
      booking_id: pay.booking_id, customer_id: pay.customer_id,
      kind: "refund", amount: -amount, method: "card", is_stripe: true,
      stripe_payment_intent: pay.stripe_payment_intent, stripe_refund_id: r.data.id,
      note: b.note || null,
    });

    // Reduce the matching booking total so "owed" goes back up correctly.
    const { data: bk } = await sb.from("bookings")
      .select("deposit_paid,balance_charged").eq("id", pay.booking_id).single();
    if (bk) {
      if (pay.method === "deposit") {
        await sb.from("bookings").update({ deposit_paid: Math.max(0, (+bk.deposit_paid || 0) - amount) }).eq("id", pay.booking_id);
      } else {
        await sb.from("bookings").update({ balance_charged: Math.max(0, (+bk.balance_charged || 0) - amount) }).eq("id", pay.booking_id);
      }
    }

    // Send the refund receipt (best-effort).
    try {
      await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}` },
        body: JSON.stringify({ action: "payment_recorded", booking_id: pay.booking_id, amount, method: "card", kind: "refund" }),
      });
    } catch (_) { /* receipt best-effort */ }

    return json({ ok: true, refund_id: r.data.id, error: null });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});

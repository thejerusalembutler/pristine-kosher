// Stage 4 — Mirror a money event onto the matching Workiz job.
// Handles deposit, balance, and offline (Zelle/cash/check) payments.
// Discounts are NOT handled here: a discount reduces what's owed, not money
// received, so it belongs as a negative line item (future work) — we no-op it.
// Idempotent: each (booking, event_key) is logged once in workiz_payment_log,
// so a retry can never double-record a payment.
//
// Workiz v2 add-payment: POST /crm/api/v2/jobs/{id}/payments  Auth: Bearer <token>
//   body: { amount (>0), type: "cash"|"credit"|"check", date?, confirmationCode? }
//   success -> 201 { id:"PAY-...", ... }

import { createClient } from "jsr:@supabase/supabase-js@2";
import { finalizeIfPaid } from "../_shared/finalize.ts";
import { syncDiscountToWorkiz } from "../_shared/discount.ts";

const TOKEN = Deno.env.get("WORKIZ_API_TOKEN")!;
const BASE = "https://api.workiz.com/crm/api/v2";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function nowStamp() {
  // "YYYY-MM-DD HH:MM:SS" in local-ish format Workiz accepts
  return new Date().toISOString().slice(0, 19).replace("T", " ");
}

// v2: add a payment to a job. type must be one of cash|credit|check; amount > 0.
async function workizAddPayment(jobId: string, amount: number, type: string, reference?: string) {
  const body: Record<string, unknown> = { amount, type, date: nowStamp() };
  if (reference) body.confirmationCode = reference.slice(0, 120);
  const res = await fetch(`${BASE}/jobs/${jobId}/payments`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch (_) { /* keep raw */ }
  // v2 returns 201 with { id: "PAY-..." }
  const paymentId = (res.ok && data && typeof data === "object")
    ? (data as Record<string, unknown>).id as string | undefined
    : undefined;
  return { ok: res.ok, paymentId: paymentId ?? null, data };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    // event: 'deposit' | 'balance' | 'offline'  ('discount' is not a payment)
    const { booking_id, event, amount, method } = await req.json();
    if (!booking_id || !event) return json({ error: "booking_id and event required" }, 400);

    // Discounts reduce what's owed, not money received. The v2 payments endpoint
    // only takes positive amounts, so a discount can't be a payment. Handle it as
    // a negative line item instead (future work). No-op here so callers don't error.
    if (event === "discount") {
      const { data: db } = await sb.from("bookings")
        .select("workiz_job_id,discount_type,discount_value").eq("id", booking_id).single();
      if (!db) return json({ error: "booking not found" }, 404);
      const r = await syncDiscountToWorkiz(db);
      return json({ ok: r.ok !== false, event: "discount", ...r });
    }

    const { data: b } = await sb.from("bookings")
      .select("id,workiz_job_id,card_last4").eq("id", booking_id).single();
    if (!b) return json({ error: "booking not found" }, 404);
    if (!b.workiz_job_id) return json({ ok: false, error: "booking not synced to Workiz yet" }, 409);

    // event_key makes the guardrail unique per logical event.
    // (offline can happen more than once, so allow a caller-supplied suffix via `method`+amount)
    const eventKey = event === "offline"
      ? `offline:${method || "pay"}:${amount}`
      : event;

    // already mirrored? no-op.
    const { data: existing } = await sb.from("workiz_payment_log")
      .select("id").eq("booking_id", booking_id).eq("event_key", eventKey).maybeSingle();
    if (existing) {
      const fin = await finalizeIfPaid(booking_id, b.workiz_job_id).catch((e) => ({ error: String(e) }));
      return json({ ok: true, alreadyLogged: true, eventKey, finalize: fin });
    }

    // All payments are positive money-in amounts.
    const amt = Number(amount);
    if (!Number.isFinite(amt) || amt <= 0) return json({ error: "amount must be a positive number" }, 400);
    const workizAmount = Math.abs(amt);

    // Workiz v2 only accepts cash | credit | check. Card (deposit/balance) -> credit.
    // Offline methods (Zelle/Venmo/cash/check) -> cash, with the real method noted.
    const isCard = event === "deposit" || event === "balance";
    const type = isCard ? "credit" : "cash";

    // Human-readable reference: card last-4 for card payments, real method for offline.
    let reference = "";
    if (isCard && b.card_last4) reference = `card ending ${b.card_last4}`;
    else if (event === "offline" && method) reference = String(method);

    const r = await workizAddPayment(b.workiz_job_id, workizAmount, type, reference);
    if (!r.ok) return json({ ok: false, error: r.data }, 502);

    // record it so it can never be logged again
    await sb.from("workiz_payment_log").insert({
      booking_id, event_key: eventKey, workiz_payment_id: String(r.paymentId ?? ""), amount: workizAmount,
    });

    // Keep the reverse-sync baseline current: this app-originated payment just
    // raised Workiz's "collected" total, so bump workiz_collected by the same amount.
    const { data: cur } = await sb.from("bookings").select("workiz_collected").eq("id", booking_id).single();
    await sb.from("bookings").update({
      workiz_collected: Number(cur?.workiz_collected ?? 0) + workizAmount,
    }).eq("id", booking_id);

    // Paid in full? Then move the job to Done (best-effort; never fails the payment).
    const fin = await finalizeIfPaid(booking_id, b.workiz_job_id).catch((e) => ({ error: String(e) }));

    return json({ ok: true, eventKey, workiz_payment_id: r.paymentId, amount: workizAmount, type, reference, finalize: fin });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});

function json(x: unknown, s = 200) {
  return new Response(JSON.stringify(x), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
}

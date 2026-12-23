// Secure Stripe payments for Pristine Kosher.
// Actions:
//  - "setup": create a Stripe customer + confirm the saved card + charge the $100 deposit,
//             then attach everything to the booking. Card details never touch our server —
//             the browser uses Stripe.js to create a PaymentMethod token (pm_...) first.
//  - "charge_balance": later, charge a saved card an amount (staff-triggered).
import { createClient } from "jsr:@supabase/supabase-js@2";

const STRIPE_SECRET = Deno.env.get("STRIPE_SECRET_KEY")!;
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const DEPOSIT_CENTS = 10000; // $100

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// tiny Stripe API helper (form-encoded)
async function stripe(path: string, params: Record<string,string>) {
  const body = new URLSearchParams(params).toString();
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${STRIPE_SECRET}`, "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  return { ok: res.ok, data: await res.json() };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json();

    if (b.action === "setup") {
      // b: { payment_method, email, name, booking_id }
      //   Optional: pay_in_full + amount_cents → charge the FULL price now (off-season
      //   "pay now") instead of the $100 deposit. Defaults to the $100 deposit.
      const { payment_method, email, name, booking_id } = b; // b.booking (full record) = new flow
      if (!payment_method) return json({ error: "payment_method required" }, 400);
      const payInFull = !!b.pay_in_full;
      const chargeCents = payInFull && Number(b.amount_cents) > 0 ? Math.round(Number(b.amount_cents)) : DEPOSIT_CENTS;

      // 1. create a customer with the card attached
      const cust = await stripe("customers", {
        email: email || "", name: name || "",
        payment_method, "invoice_settings[default_payment_method]": payment_method,
      });
      if (!cust.ok) return json({ error: cust.data.error?.message || "customer failed" }, 400);
      const customerId = cust.data.id;

      // 2. charge off the saved card (off_session, since it's now on file). The amount is
      //    the full price for "pay now", otherwise the $100 deposit.
      const pi = await stripe("payment_intents", {
        amount: String(chargeCents), currency: "usd", customer: customerId,
        payment_method, off_session: "true", confirm: "true",
        description: payInFull ? "Pristine Kosher — paid in full" : "Pristine Kosher — booking deposit",
        "receipt_email": email || "",
      });
      const depositOk = pi.ok && pi.data.status === "succeeded";

      // 3. grab last4 for display
      const pm = await fetch(`https://api.stripe.com/v1/payment_methods/${payment_method}`, {
        headers: { Authorization: `Bearer ${STRIPE_SECRET}` },
      }).then(r => r.json());
      const last4 = pm?.card?.last4 || null;

      // 4a. NEW FLOW: the caller sends the whole booking record (b.booking). We only
      // create the booking AFTER the deposit succeeded, so a declined/abandoned card
      // can never leave a card-less booking behind. If saving fails after a
      // successful charge, refund the deposit so the customer isn't charged for nothing.
      if (b.booking) {
        if (!depositOk) {
          return json({ ok: false, error: pi.data.error?.message || "deposit charge failed" });
        }
        const ALLOWED = ["id","customer_name","phone","email","address","city","state","market","base","size",
          "sink_count","island","island_count","addons","service_date","time_slot","flexibility","estimate",
          "notes","media","referral_source","lat","lng"];
        const rec: Record<string, unknown> = {};
        for (const k of ALLOWED) if (k in b.booking) rec[k] = b.booking[k];
        Object.assign(rec, {
          status: "new",
          stripe_customer_id: customerId, stripe_payment_method: payment_method,
          deposit_paid: chargeCents / 100, deposit_status: "paid", card_last4: last4,
          deposit_payment_intent: pi.data.id,   // target for a later card refund
          ...(payInFull ? { paid_in_full: true } : {}),
        });
        const { error: insErr } = await sb.from("bookings").insert(rec);
        if (insErr) {
          await stripe("refunds", { payment_intent: pi.data.id });
          return json({ ok: false, error: "We couldn't save your booking, so your deposit was refunded. Please try again." });
        }
        // Log the payment + send the receipt (once; unique index is the backstop).
        await logDepositAndReceipt(String(rec.id), pi.data.id, chargeCents, payInFull);
        // Fire a heads-up email to the office. Best-effort: never let a slow or
        // failed alert affect the customer's booking — swallow any error.
        try {
          await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
            },
            body: JSON.stringify({ action: "staff_alert", booking_id: rec.id }),
          });
        } catch (_) { /* ignore — booking already saved */ }
        // Customer booking confirmation: SMS (if we have a cell) + email. Both
        // best-effort — a messaging hiccup must never affect the booking/deposit.
        // send-sms logs the text to the customer's message history automatically.
        const SR = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
        const base = Deno.env.get("SUPABASE_URL");
        try {
          if (rec.phone) await fetch(`${base}/functions/v1/send-sms`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${SR}` },
            body: JSON.stringify({ action: "confirmation", booking_id: rec.id }),
          });
        } catch (_) { /* ignore */ }
        try {
          if (rec.email) await fetch(`${base}/functions/v1/send-email`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${SR}` },
            body: JSON.stringify({ action: "confirmation", booking_id: rec.id }),
          });
        } catch (_) { /* ignore */ }
        return json({ ok: true, customer: customerId, last4, deposit: chargeCents / 100, paid_in_full: payInFull, booking_id: rec.id, error: null });
      }

      // 4b. LEGACY flow (booking already exists): attach card + deposit to it
      if (booking_id) {
        await sb.from("bookings").update({
          stripe_customer_id: customerId, stripe_payment_method: payment_method,
          deposit_paid: depositOk ? DEPOSIT_CENTS / 100 : 0,
          deposit_status: depositOk ? "paid" : "failed",
          card_last4: last4,
          ...(depositOk ? { deposit_payment_intent: pi.data.id } : {}),
        }).eq("id", booking_id);
        if (depositOk) await logDepositAndReceipt(booking_id, pi.data.id);
      }

      return json({ ok: depositOk, customer: customerId, last4, deposit: DEPOSIT_CENTS/100,
        error: depositOk ? null : (pi.data.error?.message || "deposit charge failed") });
    }

    // "Book now, pay later" — off-season self-bookings where no deposit is taken.
    // Creates the booking with NO Stripe customer and NO charge, then sends the same
    // staff alert + customer confirmation as a paid booking. The office collects
    // payment later. We still only allow this off-season (guarded on the client; the
    // deposit path is unchanged for Pesach/March–April).
    if (b.action === "book_no_deposit") {
      if (!b.booking) return json({ ok: false, error: "booking required" }, 400);
      const ALLOWED = ["id","customer_name","phone","email","address","city","state","market","base","size",
        "sink_count","island","island_count","addons","service_date","time_slot","flexibility","estimate",
        "notes","referral_source","lat","lng"];
      const rec: Record<string, unknown> = {};
      for (const k of ALLOWED) if (k in b.booking) rec[k] = b.booking[k];
      Object.assign(rec, { status: "new", deposit_paid: 0, deposit_status: "none" });
      const { error: insErr } = await sb.from("bookings").insert(rec);
      if (insErr) return json({ ok: false, error: "We couldn't save your booking. Please try again." });
      const SR = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
      const base = Deno.env.get("SUPABASE_URL");
      // Office heads-up (best-effort).
      try {
        await fetch(`${base}/functions/v1/send-email`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${SR}` },
          body: JSON.stringify({ action: "staff_alert", booking_id: rec.id }),
        });
      } catch (_) { /* booking already saved */ }
      // Customer confirmation: SMS + email (best-effort).
      try {
        if (rec.phone) await fetch(`${base}/functions/v1/send-sms`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${SR}` },
          body: JSON.stringify({ action: "confirmation", booking_id: rec.id }),
        });
      } catch (_) { /* ignore */ }
      try {
        if (rec.email) await fetch(`${base}/functions/v1/send-email`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${SR}` },
          body: JSON.stringify({ action: "confirmation", booking_id: rec.id }),
        });
      } catch (_) { /* ignore */ }
      return json({ ok: true, booking_id: rec.id, deposit: 0, error: null });
    }

    if (b.action === "deposit_link") {
      // b: { booking_id }. Create a hosted Stripe Checkout page that charges the
      // $100 deposit AND saves the card for later (setup_future_usage=off_session),
      // exactly like a self-booking. The card is attached to the booking by the
      // stripe-webhook function on checkout.session.completed. Returns the URL so
      // staff can also text/WhatsApp it; the link is emailed too.
      const { data: bk } = await sb.from("bookings")
        .select("id,customer_name,email,stripe_customer_id").eq("id", b.booking_id).maybeSingle();
      if (!bk) return json({ ok: false, error: "Job not found." }, 404);
      if (!bk.email) return json({ ok: false, error: "Add an email to this customer first — the deposit link is emailed to them." }, 400);

      // reuse or create the Stripe customer
      let customerId = bk.stripe_customer_id as string | null;
      if (!customerId) {
        const cust = await stripe("customers", { email: bk.email, name: bk.customer_name || "" });
        if (!cust.ok) return json({ ok: false, error: cust.data.error?.message || "could not create customer" }, 400);
        customerId = cust.data.id;
        await sb.from("bookings").update({ stripe_customer_id: customerId }).eq("id", bk.id);
      }

      // Optional full-price link (admin "charge full price now"): amount_cents sets
      // the charge; otherwise it's the $100 deposit.
      const linkCents = Number(b.amount_cents) > 0 ? Math.round(Number(b.amount_cents)) : DEPOSIT_CENTS;
      const linkLabel = Number(b.amount_cents) > 0 ? "Pristine Kosher — payment" : "Pristine Kosher — booking deposit";
      const site = Deno.env.get("SITE_URL") || "https://pristinekosher.com";
      const session = await stripe("checkout/sessions", {
        mode: "payment",
        customer: customerId!,
        success_url: `${site}/thank-you.html?paid=1`,
        cancel_url: `${site}/thank-you.html?paid=0`,
        "line_items[0][price_data][currency]": "usd",
        "line_items[0][price_data][product_data][name]": linkLabel,
        "line_items[0][price_data][unit_amount]": String(linkCents),
        "line_items[0][quantity]": "1",
        "payment_intent_data[setup_future_usage]": "off_session", // saves the card on file
        "metadata[booking_id]": bk.id,
      });
      if (!session.ok) return json({ ok: false, error: session.data.error?.message || "could not create payment link" }, 400);

      const url = session.data.url;
      await sb.from("bookings").update({ checkout_url: url, checkout_session_id: session.data.id }).eq("id", bk.id);

      // email the link (best-effort — the URL is returned regardless)
      try {
        await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}` },
          body: JSON.stringify({ action: "deposit_link", booking_id: bk.id, checkout_url: url }),
        });
      } catch (_) { /* ignore */ }

      return json({ ok: true, checkout_url: url });
    }

    if (b.action === "charge_balance") {
      // b: { booking_id, amount }  (staff-triggered, charges saved card)
      const { data: bk } = await sb.from("bookings")
        .select("stripe_customer_id,stripe_payment_method,customer_name,email,balance_charged")
        .eq("id", b.booking_id).single();
      if (!bk?.stripe_customer_id) return json({ error: "no saved card on this booking" }, 400);
      const cents = Math.round((+b.amount) * 100);
      const pi = await stripe("payment_intents", {
        amount: String(cents), currency: "usd", customer: bk.stripe_customer_id,
        payment_method: bk.stripe_payment_method, off_session: "true", confirm: "true",
        description: "Pristine Kosher — balance", "receipt_email": bk.email || "",
      });
      const ok = pi.ok && pi.data.status === "succeeded";
      if (ok) {
        await sb.from("bookings").update({ balance_charged: (bk.balance_charged||0) + cents/100 }).eq("id", b.booking_id);
        // Log this real Stripe charge as a payment event + send the receipt.
        await sb.from("payments").insert({
          booking_id: b.booking_id, kind: "payment", amount: cents / 100,
          method: "card", is_stripe: true, stripe_payment_intent: pi.data.id,
        });
        await sendReceipt(b.booking_id, cents / 100, "card");
      }
      return json({ ok, amount: cents/100, error: ok ? null : (pi.data.error?.message || "charge failed") });
    }

    return json({ error: "unknown action" }, 400);
  } catch (e) { return json({ error: String(e) }, 500); }
});
function json(x: unknown, s = 200) { return new Response(JSON.stringify(x), { status: s, headers: { ...cors, "Content-Type": "application/json" } }); }

// POST the send-email receipt action (best-effort; the payment is already logged).
async function sendReceipt(bookingId: string, amount: number, method: string, kind = "payment") {
  try {
    await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
      },
      body: JSON.stringify({ action: "payment_recorded", booking_id: bookingId, amount, method, kind }),
    });
  } catch (_) { /* receipt best-effort */ }
}

// Insert the deposit payment row ONCE (unique index is the backstop) and, only
// when the insert actually happened, send the deposit receipt.
async function logDepositAndReceipt(bookingId: string, paymentIntent: string, cents = DEPOSIT_CENTS, paidInFull = false) {
  const { error } = await sb.from("payments").insert({
    booking_id: bookingId, kind: "payment", amount: cents / 100,
    method: paidInFull ? "card" : "deposit", is_stripe: true, stripe_payment_intent: paymentIntent,
  });
  if (!error) await sendReceipt(bookingId, cents / 100, paidInFull ? "payment" : "deposit");
}

// Email sending for Pristine Kosher via Resend.
// Actions: "confirmation" | "receipt" | "reminder" | "blast" | "staff_alert"
// Card/customer data comes from the booking_id where relevant.
import { createClient } from "jsr:@supabase/supabase-js@2";

const RESEND_KEY = Deno.env.get("RESEND_API_KEY")!;
const FROM = Deno.env.get("EMAIL_FROM") || "Pristine Kosher <onboarding@resend.dev>";
// Where new-booking alerts go. Override with STAFF_ALERT_EMAIL if ever needed.
const STAFF_EMAIL = Deno.env.get("STAFF_ALERT_EMAIL") || "info@pristinekosher.com";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const BRAND_TEAL = "#20A59F";
function shell(title: string, body: string, footerNote = "") {
  return `<!doctype html><html><body style="margin:0;background:#f4f6f5;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#0a0a0a">
    <div style="max-width:560px;margin:0 auto;padding:24px">
      <div style="background:#0a0a0a;border-radius:14px 14px 0 0;padding:22px 26px;color:#fff">
        <div style="font-weight:800;letter-spacing:.14em;font-size:14px">PRISTINE <span style="color:${BRAND_TEAL}">KOSHER</span></div>
      </div>
      <div style="background:#fff;border-radius:0 0 14px 14px;padding:28px 26px">
        <h1 style="font-size:20px;margin:0 0 14px">${title}</h1>
        ${body}
      </div>
      <div style="text-align:center;color:#5c6663;font-size:12px;padding:18px 10px">
        ${footerNote}
        Pristine Kosher · Expanding Kosher Convenience<br>
        <a href="tel:8457567437" style="color:#5c6663">845·756·7437</a> · <a href="mailto:info@pristinekosher.com" style="color:#5c6663">info@pristinekosher.com</a><br>
        907 Plainview Ave, Far Rockaway, NY 11691
      </div>
    </div></body></html>`;
}
function row(k: string, v: string) {
  return `<tr><td style="padding:7px 0;color:#5c6663;font-size:14px">${k}</td><td style="padding:7px 0;text-align:right;font-weight:600;font-size:14px">${v}</td></tr>`;
}
async function send(to: string, subject: string, html: string) {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, to, subject, html }),
  });
  return { ok: res.ok, data: await res.json() };
}
function fmtDate(d: string) {
  if (!d) return "—";
  try { return new Date(d + "T00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }); }
  catch { return d; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json();

    if (b.action === "confirmation" || b.action === "reminder" || b.action === "receipt") {
      const { data: bk } = await sb.from("bookings").select("*").eq("id", b.booking_id).single();
      if (!bk?.email) return json({ error: "no email on booking" }, 400);
      const total = discounted(bk);
      const first = (bk.customer_name || "there").split(" ")[0];

      if (b.action === "confirmation") {
        const html = shell("Your booking is confirmed 🎉", `
          <p style="font-size:15px;color:#333">Hi ${first}, thank you for booking with Pristine Kosher. Here are your details:</p>
          <table style="width:100%;border-collapse:collapse;margin:16px 0;border-top:1px solid #eee;border-bottom:1px solid #eee">
            ${row("Date", fmtDate(bk.service_date))}
            ${row("Time", bk.time_slot || "—")}
            ${row("Address", bk.address || "—")}
            ${row("Estimate", "$" + total)}
            ${bk.deposit_paid ? row("Deposit paid", "$" + bk.deposit_paid) : ""}
          </table>
          <p style="font-size:15px;color:#333;font-weight:600;margin-bottom:6px">A few important things for your booking:</p>
          <ul style="font-size:14px;color:#333;line-height:1.6;padding-left:20px;margin:0 0 16px">
            <li>Kindly leave out 2 bath towels for us to keep your kitchen clean.</li>
            <li>If this is not a rental home, please do not use HOT on anything being kashered within 24 hours beforehand.</li>
            <li>Please make sure all areas being kashered are cleaned thoroughly.</li>
          </ul>
          <p style="font-size:14px;color:#5c6663">Tell your friends and family — we offer a <b>$20 referral</b> for each new customer who mentions your name!</p>
          <p style="font-size:14px;color:#5c6663">A team member will confirm your final time. Your card is on file — the balance is charged after your kitchen is kashered.</p>`);
        const r = await send(bk.email, "Your Pristine Kosher booking is confirmed", html);
        return json({ ok: r.ok, error: r.ok ? null : r.data });
      }
      if (b.action === "reminder") {
        const html = shell("Your kashering is coming up", `
          <p style="font-size:15px;color:#333">Hi ${first}, this is a reminder that your kitchen kashering is scheduled for:</p>
          <table style="width:100%;border-collapse:collapse;margin:16px 0;border-top:1px solid #eee;border-bottom:1px solid #eee">
            ${row("Date", fmtDate(bk.service_date))}
            ${row("Time", bk.time_slot || "—")}
          </table>
          <p style="font-size:14px;color:#5c6663">Please make sure surfaces are clean and clear where possible. Your technician will handle the rest.</p>`);
        const r = await send(bk.email, "Reminder: your Pristine Kosher appointment", html);
        return json({ ok: r.ok, error: r.ok ? null : r.data });
      }
      if (b.action === "receipt") {
        const paid = (+bk.deposit_paid || 0) + (+bk.balance_charged || 0) + (+bk.offline_paid || 0) + (+bk.cash_collected || 0);
        const html = shell("Payment receipt", `
          <p style="font-size:15px;color:#333">Thank you, ${first}. Here is your receipt:</p>
          <table style="width:100%;border-collapse:collapse;margin:16px 0;border-top:1px solid #eee;border-bottom:1px solid #eee">
            ${row("Service", "Kitchen kashering")}
            ${row("Total", "$" + total)}
            ${row("Paid", "$" + paid)}
            ${paid < total ? row("Balance", "$" + (total - paid)) : ""}
          </table>`);
        const r = await send(bk.email, "Your Pristine Kosher receipt", html);
        return json({ ok: r.ok, error: r.ok ? null : r.data });
      }
    }

    // payment_recorded — the ONE receipt sender, called from every write path
    // (Stripe setup, webhook, in-app balance charge, manual record, refund).
    // b: { booking_id, amount, method, kind: "payment" | "refund" }
    if (b.action === "payment_recorded") {
      const { data: bk } = await sb.from("bookings").select("*").eq("id", b.booking_id).single();
      if (!bk?.email) return json({ error: "no email on booking" }, 400);
      const total = discounted(bk);
      const first = (bk.customer_name || "there").split(" ")[0];
      const amount = Math.abs(Number(b.amount) || 0);
      const method = String(b.method || "");
      const kind = b.kind === "refund" ? "refund" : "payment";
      // Balance computed server-side from the booking's own totals — never trusted
      // from the caller. (The write path has already updated these columns.)
      const paidAfter = (+bk.deposit_paid || 0) + (+bk.balance_charged || 0) +
        (+bk.offline_paid || 0) + (+bk.cash_collected || 0);
      const balance = Math.max(0, total - paidAfter);
      const methodLabel: Record<string, string> = {
        deposit: "card (deposit)", card: "card", card_elsewhere: "card",
        zelle: "Zelle", cash: "cash", check: "check",
      };
      const ml = methodLabel[method] || method || "card";
      const heading = kind === "refund" ? "Refund issued" : "Payment received";
      const lineLabel = kind === "refund" ? "Refunded" : "Received";
      const subject = kind === "refund"
        ? "Your Pristine Kosher refund receipt"
        : "Your Pristine Kosher receipt";
      const html = shell(heading, `
        <p style="font-size:15px;color:#333">Hi ${first}, ${kind === "refund"
          ? `we've issued a refund of <b>$${amount}</b> by ${ml}.`
          : `thank you — we received your payment of <b>$${amount}</b> by ${ml}.`}</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;border-top:1px solid #eee;border-bottom:1px solid #eee">
          ${row("Service", "Kitchen kashering")}
          ${row(lineLabel + " now", "$" + amount + " (" + ml + ")")}
          ${row("Service total", "$" + total)}
          ${row("Balance", "$" + balance)}
        </table>
        <p style="font-size:13px;color:#5c6663">Questions? Reply to this email or call us.</p>`);
      const to = bk.secondary_email ? [bk.email, bk.secondary_email] : bk.email;
      const r = await send(to as any, subject, html);
      return json({ ok: r.ok, error: r.ok ? null : r.data });
    }

    // invoice — branded, itemized invoice emailed on request, with a pay link
    // back to the EXISTING deposit/checkout flow (no new Stripe invoice object).
    // b: { booking_id }
    if (b.action === "invoice") {
      const { data: bk } = await sb.from("bookings").select("*").eq("id", b.booking_id).single();
      if (!bk?.email) return json({ error: "no email on booking" }, 400);
      const total = discounted(bk);
      const first = (bk.customer_name || "there").split(" ")[0];
      const paid = (+bk.deposit_paid || 0) + (+bk.balance_charged || 0) +
        (+bk.offline_paid || 0) + (+bk.cash_collected || 0);
      const balance = Math.max(0, total - paid);

      // human-readable line items from the booking's own service fields
      const items: string[] = [];
      const base = bk.base === "sinks" ? "Sinks only" : "Counters + sinks";
      items.push(`${base}${bk.size ? " (" + bk.size + ")" : ""}`);
      if (bk.sink_count) items.push(`${bk.sink_count} sink${bk.sink_count > 1 ? "s" : ""}`);
      if (bk.island && bk.island !== "none") items.push(`Island (${bk.island})`);
      for (const a of (Array.isArray(bk.addons) ? bk.addons : [])) items.push(String(a));
      const itemRows = items.map((it) => row(it, "")).join("");

      // Pay link: reuse the booking's EXISTING deposit checkout_url — do NOT call
      // deposit_link here, because that action sends its own "$100 deposit" email
      // (a confusing duplicate) and only ever collects $100. The online button is
      // the $100 deposit, shown ONLY before a deposit is paid; once the deposit is
      // in, we don't show a button that would mis-charge an arbitrary balance —
      // the balance is settled with staff (card on file / Zelle).
      const payUrl = bk.checkout_url || "";
      const depositStage = (+bk.deposit_paid || 0) <= 0 && !!payUrl;
      const payBtn = depositStage
        ? `<p style="text-align:center;margin:26px 0">
             <a href="${payUrl}" style="background:${BRAND_TEAL};color:#fff;text-decoration:none;font-weight:700;font-size:16px;padding:14px 30px;border-radius:10px;display:inline-block">Pay $100 deposit</a></p>
           <p style="font-size:13px;color:#5c6663">Or paste this link:<br><a href="${payUrl}" style="color:${BRAND_TEAL};word-break:break-all">${payUrl}</a></p>`
        : (balance > 0
            ? `<p style="font-size:13px;color:#5c6663;text-align:center;margin:22px 0">Balance of $${balance} — we'll arrange payment with you (card on file or Zelle). Reply to this email with any questions.</p>`
            : "");
      const html = shell("Your invoice", `
        <p style="font-size:15px;color:#333">Hi ${first}, here is your invoice from Pristine Kosher.</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;border-top:1px solid #eee">
          ${itemRows}
        </table>
        <table style="width:100%;border-collapse:collapse;margin:0 0 8px;border-top:1px solid #eee;border-bottom:1px solid #eee">
          ${row("Total", "$" + total)}
          ${paid ? row("Paid", "$" + paid) : ""}
          ${row("Balance due", "$" + balance)}
        </table>
        ${payBtn}`);
      const to = bk.secondary_email ? [bk.email, bk.secondary_email] : bk.email;
      const r = await send(to as any, "Your Pristine Kosher invoice", html);
      return json({ ok: r.ok, error: r.ok ? null : r.data, pay_url: payUrl });
    }

    if (b.action === "deposit_link") {
      // b: { booking_id, checkout_url } — emails the customer a secure link to pay
      // their $100 deposit (and save their card). Used for phone bookings.
      let bk: any = null;
      if (b.booking_id) {
        const { data } = await sb.from("bookings").select("customer_name,email,service_date").eq("id", b.booking_id).maybeSingle();
        bk = data;
      }
      const to = bk?.email || b.email;
      const url = b.checkout_url;
      if (!to || !url) return json({ error: "email and checkout_url required" }, 400);
      const name = bk?.customer_name ? bk.customer_name.split(" ")[0] : "there";
      const html = shell("Reserve your kashering", `
        <p style="font-size:15px;color:#333">Hi ${name},</p>
        <p style="font-size:15px;color:#333">Thanks for booking with Pristine Kosher! To hold your spot, please pay your <b>$100 deposit</b> using the secure link below. Your card is kept on file for the balance after the job — you're never charged more without us telling you.</p>
        <p style="text-align:center;margin:26px 0">
          <a href="${url}" style="background:${BRAND_TEAL};color:#fff;text-decoration:none;font-weight:700;font-size:16px;padding:14px 30px;border-radius:10px;display:inline-block">Pay $100 deposit</a>
        </p>
        <p style="font-size:13px;color:#5c6663">Or paste this link into your browser:<br><a href="${url}" style="color:${BRAND_TEAL};word-break:break-all">${url}</a></p>`);
      const r = await send(to, "Pay your Pristine Kosher deposit", html);
      return json({ ok: r.ok, error: r.ok ? null : r.data });
    }

    if (b.action === "staff_alert") {
      // b: { booking_id }  OR  { booking: {...fields...} } — emails the office a
      // heads-up that a new booking came in. Looks the row up by id; falls back to
      // an inline booking object if given (also makes it testable without a card).
      let bk: any = null;
      if (b.booking_id) {
        const { data } = await sb.from("bookings").select("*").eq("id", b.booking_id).single();
        bk = data;
      }
      if (!bk && b.booking) bk = b.booking;
      if (!bk) return json({ error: "booking not found" }, 400);
      const total = discounted(bk);
      const addons = Array.isArray(bk.addons) && bk.addons.length ? bk.addons.join(", ") : "—";
      const kitchen = [bk.base, bk.size].filter(Boolean).join(" · ") || "—";
      const html = shell("🔔 New booking received", `
        <p style="font-size:15px;color:#333">A customer just booked and paid their deposit. Details:</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;border-top:1px solid #eee;border-bottom:1px solid #eee">
          ${row("Customer", bk.customer_name || "—")}
          ${row("Phone", bk.phone || "—")}
          ${row("Email", bk.email || "—")}
          ${row("Address", bk.address || "—")}
          ${bk.market && bk.market !== "None of these" ? row("Location", bk.market) : ""}
          ${row("Kitchen", kitchen)}
          ${bk.sink_count ? row("Sinks", String(bk.sink_count)) : ""}
          ${bk.island ? row("Island", bk.island) : ""}
          ${addons !== "—" ? row("Add-ons", addons) : ""}
          ${row("Requested day", fmtDate(bk.service_date))}
          ${row("Estimate", "$" + total)}
          ${bk.deposit_paid ? row("Deposit paid", "$" + bk.deposit_paid) : ""}
          ${bk.notes ? row("Notes", String(bk.notes)) : ""}
        </table>
        <p style="font-size:14px;color:#5c6663">Open the Operations page to confirm a time and assign a worker.</p>`);
      const r = await send(STAFF_EMAIL, `New booking — ${bk.customer_name || "customer"} (${fmtDate(bk.service_date)})`, html);
      return json({ ok: r.ok, error: r.ok ? null : r.data });
    }

    if (b.action === "worker_job_assigned") {
      // b: { worker_id, booking_id } — tell a worker they've been assigned a job.
      const { data: w } = await sb.from("workers").select("name,email").eq("id", b.worker_id).maybeSingle();
      if (!w?.email) return json({ error: "worker has no email on file" }, 400);
      const { data: j } = await sb.from("bookings")
        .select("customer_name,address,service_date,time_slot").eq("id", b.booking_id).maybeSingle();
      if (!j) return json({ error: "job not found" }, 404);
      const first = w.name ? String(w.name).split(" ")[0] : "there";
      const html = shell("You've been assigned a new job", `
        <p style="font-size:15px;color:#333">Hi ${first},</p>
        <p style="font-size:15px;color:#333">You've been assigned a new Pristine Kosher job.</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;border-top:1px solid #eee;border-bottom:1px solid #eee">
          ${row("Date", j.service_date ? fmtDate(j.service_date) : "—")}
          ${j.time_slot ? row("Time", j.time_slot) : ""}
          ${row("Customer", j.customer_name || "—")}
          ${row("Address", j.address || "—")}
        </table>
        <p style="text-align:center;margin:24px 0">
          <a href="https://pristinekosher.com/worker.html" style="background:${BRAND_TEAL};color:#fff;text-decoration:none;font-weight:700;font-size:16px;padding:13px 28px;border-radius:10px;display:inline-block">See your jobs</a></p>`);
      const r = await send(w.email, "New job assigned — Pristine Kosher", html);
      return json({ ok: r.ok, error: r.ok ? null : r.data });
    }

    if (b.action === "worker_alert") {
      // b: { app: {...application fields...} } — emails the office when someone
      // submits the worker application. Fields are passed in directly (the apply
      // page inserts with return=minimal, so there's no id to look up).
      const a = b.app || {};
      const avail = [
        a.full_days ? `${a.full_days} full days` : "",
        a.part_days ? `${a.part_days} part days` : "",
        a.est_hours ? `~${a.est_hours} hrs` : "",
      ].filter(Boolean).join(" · ") || "—";
      const html = shell("🧑‍🔧 New worker application", `
        <p style="font-size:15px;color:#333">Someone just applied to work. Details:</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;border-top:1px solid #eee;border-bottom:1px solid #eee">
          ${row("Name", a.full_name || "—")}
          ${row("Phone", a.phone || "—")}
          ${row("Email", a.email || "—")}
          ${row("Address", a.address || "—")}
          ${a.market ? row("Area", a.market) : ""}
          ${row("Has a car", a.has_car ? "Yes" : "No")}
          ${a.is_returning ? row("Returning worker", "Yes" + (a.prior_years ? ` (${a.prior_years})` : "")) : ""}
          ${row("Availability", avail)}
          ${a.yeshiva ? row("Yeshiva", String(a.yeshiva)) : ""}
        </table>
        <p style="font-size:14px;color:#5c6663">Open the Overview page to review and approve this application.</p>`);
      const r = await send(STAFF_EMAIL, `New worker application — ${a.full_name || "applicant"}`, html);
      return json({ ok: r.ok, error: r.ok ? null : r.data });
    }

    if (b.action === "blast") {
      // b: { subject, message_html, to: [emails] }  — sends individually (with unsubscribe note)
      const list: string[] = b.to || [];
      if (!list.length || !b.subject) return json({ error: "subject and to[] required" }, 400);
      let sent = 0;
      for (const email of list) {
        const html = shell(b.subject, b.message_html || "",
          `<a href="mailto:info@pristinekosher.com?subject=Unsubscribe" style="color:#5c6663">Unsubscribe</a> · `);
        const r = await send(email, b.subject, html);
        if (r.ok) sent++;
        await new Promise((res) => setTimeout(res, 60)); // gentle pacing
      }
      return json({ ok: true, sent, total: list.length });
    }

    return json({ error: "unknown action" }, 400);
  } catch (e) { return json({ error: String(e) }, 500); }
});

function discounted(bk: any) {
  let t = bk.estimate || 0;
  if (bk.discount_type === "percent") t = t * (1 - (bk.discount_value || 0) / 100);
  else if (bk.discount_type === "amount") t = t - (bk.discount_value || 0);
  t += Number(bk.adjustment || 0); // price changes the worker made on site, so a receipt shows the real total
  return Math.max(0, Math.round(t));
}
function json(x: unknown, s = 200) { return new Response(JSON.stringify(x), { status: s, headers: { ...cors, "Content-Type": "application/json" } }); }

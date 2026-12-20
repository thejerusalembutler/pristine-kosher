// SMS sending for Pristine Kosher via Twilio.
// Actions: "arrival" | "confirmation" | "dispatch" | "blast"
import { createClient } from "jsr:@supabase/supabase-js@2";
import { verifiedSendNumber } from "../_shared/verify-gate.ts";

const SID = Deno.env.get("TWILIO_ACCOUNT_SID")!;
const TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN")!;
const FROM = Deno.env.get("TWILIO_FROM_NUMBER")!;   // your Twilio number, e.g. +17325550100
// A2P 10DLC: when set, send via the approved Messaging Service (recommended by
// Twilio for registered traffic) instead of a bare From number. Falls back to
// FROM if unset, so the function still works without it.
const MESSAGING_SERVICE_SID = Deno.env.get("TWILIO_MESSAGING_SERVICE_SID") || "";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function e164(phone: string) {
  const d = (phone || "").replace(/[^0-9]/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d.startsWith("1")) return "+" + d;
  return d ? "+" + d : "";
}
async function sendSms(to: string, body: string, logCtx?: { name?: string; staff?: string }) {
  const dest = e164(to);
  if (!dest) return { ok: false, error: "no phone" };
  // Compliance backstop: never text a number that opted out (replied STOP).
  // The UI also guards this, but the server is the real gate.
  try {
    const { data: opt } = await sb.from("sms_opt_outs").select("phone").eq("phone", dest).maybeSingle();
    if (opt) return { ok: false, error: "opted_out", reason: "opted_out" };
  } catch (_) { /* if the lookup fails, fall through — Twilio still blocks STOP at carrier level */ }
  const auth = btoa(`${SID}:${TOKEN}`);
  // Prefer the approved Messaging Service (A2P 10DLC) for routing; fall back to
  // the From number only if no service SID is configured.
  const params: Record<string, string> = { To: dest, Body: body };
  if (MESSAGING_SERVICE_SID) params.MessagingServiceSid = MESSAGING_SERVICE_SID;
  else params.From = FROM;
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`, {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  const data = await res.json();
  // log the outgoing message to the inbox
  if (res.ok) {
    try { await sb.from("messages").insert({ phone: dest, direction: "out", body, customer_name: logCtx?.name || null, staff_email: logCtx?.staff || null, twilio_sid: data.sid }); } catch (_) {}
  }
  return { ok: res.ok, data };
}
function fmt12(t: string) { if (!t) return ""; const [h, m] = t.split(":").map(Number); const ap = h >= 12 ? "PM" : "AM"; const hh = h % 12 || 12; return `${hh}:${String(m).padStart(2, "0")} ${ap}`; }

// Human-readable list of the STRUCTURED items on a job (base/size/sinks/island/
// addons), mirroring the invoice email. addons is an array where repeats mean
// quantity, e.g. ["stovetop","stovetop"] = 2 stovetops.
//
// IMPORTANT: if `base` is missing/null we do NOT fabricate a base line. Imported
// Workiz jobs leave base/size/addons null, and guessing "Counters + sinks" would
// be wrong. Such jobs return an empty list here, and the caller makes the
// absence explicit instead of presenting a guessed list.
const ADDON_LABELS: Record<string, string> = { stovetop: "Stovetop", warming: "Warming drawer", microwave: "Microwave", oven: "Oven", lomi: "Lomi cooktop mat" };
function jobItems(j: any): string[] {
  const items: string[] = [];
  if (j.base === "sinks") items.push(`Sinks only${j.size ? " (" + j.size + ")" : ""}`);
  else if (j.base === "counters") items.push(`Counters + sinks${j.size ? " (" + j.size + ")" : ""}`);
  // base is anything else (null/unknown) -> add NO base line; don't invent one.
  if (j.sink_count) items.push(`${j.sink_count} sink${j.sink_count > 1 ? "s" : ""}`);
  if (j.island && j.island !== "none") items.push(`Island${j.island_count && j.island_count > 1 ? " x" + j.island_count : ""}`);
  const counts: Record<string, number> = {};
  for (const a of (Array.isArray(j.addons) ? j.addons : [])) counts[a] = (counts[a] || 0) + 1;
  for (const [k, n] of Object.entries(counts)) items.push(`${ADDON_LABELS[k] || k}${n > 1 ? " x" + n : ""}`);
  return items;
}

// Build the "To do" block for the worker SMS. Semantics:
//  - work_scope (free text staff typed) is the authoritative to-do when present.
//  - structured items are ALSO shown when they exist, so entering scope never
//    silently discards them.
//  - when there is neither scope nor a real structured item, say so plainly
//    rather than presenting a guessed list.
function toDoBlock(j: any): string {
  const scope = (j.work_scope || "").trim();
  const items = jobItems(j);
  const parts: string[] = [];
  if (scope) parts.push("To do:\n" + scope);
  if (items.length) parts.push((scope ? "Booked items:\n- " : "To do:\n- ") + items.join("\n- "));
  if (!parts.length) parts.push("To do: not itemized — please confirm the job details with the office.");
  return "\n" + parts.join("\n");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const b = await req.json();

    // Arrival status text to a customer (from worker's buttons)
    if (b.action === "arrival") {
      const { data: bk } = await sb.from("bookings").select("customer_name,phone").eq("id", b.booking_id).single();
      if (!bk?.phone) return json({ error: "no phone" }, 400);
      const first = (bk.customer_name || "there").split(" ")[0];
      const msgs: Record<string, string> = {
        omw: `Hi ${first}, this is your Pristine Kosher technician — I'm on my way to you now.`,
        ontime: `Hi ${first}, Pristine Kosher here — confirming I'll be there on time for your appointment.`,
        late15: `Hi ${first}, Pristine Kosher here — I'm running about 15 minutes late. Thank you for your patience.`,
      };
      const r = await sendSms(bk.phone, msgs[b.status] || "");
      return json({ ok: r.ok, error: r.ok ? null : r.data });
    }

    // Booking confirmation text
    if (b.action === "confirmation") {
      const { data: bk } = await sb.from("bookings").select("*").eq("id", b.booking_id).single();
      if (!bk?.phone) return json({ error: "no phone" }, 400);
      // Skip the confirmation for Sukkah Rentals jobs (matches the Workiz rule's
      // condition). Web bookings are kashering, so this rarely applies, but guard anyway.
      const jobType = String(bk.job_type || bk.base || "").toLowerCase();
      if (jobType.includes("sukkah")) return json({ ok: true, skipped: "sukkah" });
      const name = bk.customer_name || "";
      const first = (name.split(" ")[0]) || "";
      const last = (name.split(" ").slice(1).join(" ")) || "";
      const when = `${fmt12(bk.time_slot)} ${bk.service_date || ""}`.trim();
      // Workiz "Immediate Notice / Client Reminder" wording, verbatim.
      const body =
        `Hi ${first} ${last},\n` +
        `This is Pristine Kosher.\n` +
        `Just letting you know that your kashering job is confirmed for ${when}\n\n` +
        `Some important things you need to know for your booking.\n` +
        `-Kindly leave out 2 bath towels for us to keep your kitchen clean\n` +
        `-Please remember if this is not a rental home not to use HOT on anything being kashered within 24hrs\n` +
        `-Please make sure all areas being kashered are cleaned thoroughly.\n\n` +
        `If you would do us a favor and tell your chats, friends and family we would greatly appreciate that and are offering a $20 refferal for each new customer if they mention your name!\n\n` +
        `Thank you, and we look forward to kashering your kitchen!\n` +
        `Feel free to call us back with any questions.\n` +
        `The Pristine Kosher Team\n` +
        `under the strict supervision of cRc Chicago.\n` +
        `845-756-7437`;
      const r = await sendSms(bk.phone, body, { name });
      return json({ ok: r.ok, error: r.ok ? null : r.data });
    }

    // Job changed/updated — tell the customer their appointment's new date/time.
    if (b.action === "changed") {
      const { data: bk } = await sb.from("bookings").select("customer_name,phone,service_date,time_slot,address").eq("id", b.booking_id).single();
      if (!bk?.phone) return json({ error: "no phone" }, 400);
      const name = bk.customer_name || "";
      const first = name.split(" ")[0] || "";
      const when = `${bk.service_date || ""} ${fmt12(bk.time_slot)}`.trim();
      const body =
        `Hi ${first}, this is Pristine Kosher. Your kashering appointment has been updated.\n` +
        `New time: ${when}\n` +
        (bk.address ? `Where: ${bk.address}\n` : "") +
        `If this doesn't work for you, please call us at 845-756-7437. Thank you!`;
      const r = await sendSms(bk.phone, body, { name });
      return json({ ok: r.ok, error: r.ok ? null : r.data });
    }

    // Dispatch a worker their day's schedule
    if (b.action === "assigned") {
      // b: { worker_id, booking_id } — tell a worker they've been assigned ONE job.
      // This SMS contains CUSTOMER details (name, address), so it is gated on a
      // phone number the worker has PROVEN control of. A stored number is NOT proof.
      // verifiedSendNumber returns a safe E.164 only when phone_verified_at is set
      // AND the stored proof number still matches the worker's current phone; else null.
      // Until phone-control verification ships, this returns null and NO SMS is sent
      // (fail closed): the assignment itself still saves; only the text is withheld.
      const { data: w } = await sb.from("workers")
        .select("name,phone,phone_verified_at,phone_verified_e164")
        .eq("id", b.worker_id).single();
      if (!w) return json({ error: "worker not found" }, 404);
      // GO-LIVE: assignment SMS is enabled for all workers. The ONLY gate that
      // remains is phone-control verification below — an unverified worker is
      // silently skipped so we never text an unconfirmed number.
      const verifiedTo = verifiedSendNumber(w);
      if (!verifiedTo) {
        return json({
          ok: false,
          sent: false,
          reason: "worker_number_unverified",
          error: "No verified phone for this worker; assignment SMS withheld (customer details require a verified number).",
        });
      }
      const { data: j } = await sb.from("bookings")
        .select("customer_name,address,service_date,time_slot,base,size,sink_count,island,island_count,addons,work_scope").eq("id", b.booking_id).single();
      if (!j) return json({ error: "job not found" }, 404);
      const when = `${j.service_date || ""}${j.time_slot ? " " + fmt12(j.time_slot) : ""}`.trim();
      const body = `Pristine Kosher — new job assigned to you:\n${when ? when + "\n" : ""}${j.customer_name || ""}${j.address ? "\n" + j.address : ""}${toDoBlock(j)}\n\nSee your jobs: https://pristinekosher.com/worker.html`;
      const r = await sendSms(verifiedTo, body, { name: w.name });
      return json({ ok: r.ok, sent: r.ok, error: r.ok ? null : r.data });
    }

    if (b.action === "dispatch") {
      // b: { worker_id, date }
      const { data: w } = await sb.from("workers").select("name,phone").eq("id", b.worker_id).single();
      if (!w?.phone) return json({ error: "worker has no phone" }, 400);
      const { data: jobs } = await sb.from("bookings")
        .select("customer_name,address,time_slot,estimate")
        .eq("assigned_worker_id", b.worker_id).eq("service_date", b.date).order("time_slot");
      if (!jobs?.length) return json({ error: "no jobs that day" }, 400);
      let body = `Pristine Kosher — your schedule for ${b.date}:\n\n`;
      jobs.forEach((j, i) => { body += `${i + 1}. ${fmt12(j.time_slot)} — ${j.customer_name}\n   ${j.address}\n`; });
      body += `\n${jobs.length} jobs. Reply to the office with questions.`;
      const r = await sendSms(w.phone, body);
      return json({ ok: r.ok, error: r.ok ? null : r.data });
    }

    // Free-form: staff texts any message to any phone (the "text whatever I want" inbox)
    if (b.action === "send") {
      if (!b.phone || !b.message) return json({ error: "phone and message required" }, 400);
      const r = await sendSms(b.phone, b.message, { name: b.name, staff: b.staff });
      return json({ ok: r.ok, error: r.ok ? null : r.data });
    }

    // Blast (transactional guardrail: caller passes explicit list)
    if (b.action === "blast") {
      const list: string[] = b.to || [];
      if (!list.length || !b.message) return json({ error: "message and to[] required" }, 400);
      let sent = 0;
      for (const phone of list) {
        const r = await sendSms(phone, b.message + "\nReply STOP to opt out.");
        if (r.ok) sent++;
        await new Promise((res) => setTimeout(res, 120));
      }
      return json({ ok: true, sent, total: list.length });
    }

    return json({ error: "unknown action" }, 400);
  } catch (e) { return json({ error: String(e) }, 500); }
});
function json(x: unknown, s = 200) { return new Response(JSON.stringify(x), { status: s, headers: { ...cors, "Content-Type": "application/json" } }); }

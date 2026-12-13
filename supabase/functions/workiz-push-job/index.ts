// Stage 1 — Push a booking from the app INTO Workiz.
// Given a booking id, read the booking, map it to Workiz's job fields,
// create the job in Workiz (v2 API), store the returned JOB-id + sync status,
// then add an itemized breakdown as a job note.
// Safe to call repeatedly: if already synced, it no-ops.
//
// Workiz v2 create-job (from the official OpenAPI spec):
//   POST /crm/api/v2/jobs          Auth: Bearer <token>
//   required body: { jobTypeId, clientInfo:{...,addressDetails:{...}} }
//   date/endDate required when isScheduled; success -> { id:"JOB-...", ... }
//   Notes are a separate call: POST /crm/api/v2/jobs/{jobId}/notes  { note }

import { createClient } from "jsr:@supabase/supabase-js@2";
import { itemsForBooking } from "../_shared/catalog.ts";
import { syncDiscountToWorkiz } from "../_shared/discount.ts";

const TOKEN = Deno.env.get("WORKIZ_API_TOKEN")!;
const BASE = "https://api.workiz.com/crm/api/v2";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// Active "Kashering under cRc supervison" job type on the account.
// (The old "Kashering and Shaimos Pickup" JT-QjeBnz4eQw7o2DWv is disabled.)
const WORKIZ_JOB_TYPE_ID = "JT-EkLqNzQnbvJoGxel";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Split "First Last" into first + last (last word is last name; rest is first).
function splitName(full: string): { first: string; last: string } {
  const parts = (full || "").trim().split(/\s+/);
  if (parts.length === 0 || parts[0] === "") return { first: "Customer", last: "-" };
  if (parts.length === 1) return { first: parts[0], last: "-" };
  return { first: parts.slice(0, -1).join(" "), last: parts[parts.length - 1] };
}

// Parse a Google formatted address "123 Main St, Lakewood, NJ 08701, USA"
// into street / city / state / zip. Falls back gracefully if the shape differs.
function parseAddress(addr: string): { street: string; city: string; state: string; zip: string } {
  const raw = (addr || "").replace(/,\s*USA$/i, "").trim();
  const parts = raw.split(",").map((p) => p.trim()).filter(Boolean);
  const street = parts[0] || raw || "Unknown";
  const city = parts.length >= 2 ? parts[1] : "";
  let state = "", zip = "";
  const tail = parts[parts.length - 1] || "";
  const m = tail.match(/([A-Za-z]{2})\s*(\d{5})?/);
  if (m) { state = m[1] || ""; zip = m[2] || ""; }
  return { street, city, state, zip };
}

// Workiz wants a 10-digit phone. Keep digits; pad/trim to something valid-ish.
function tenDigits(p: string): string {
  const d = (p || "").replace(/[^0-9]/g, "");
  return d.length >= 10 ? d.slice(-10) : d.padStart(10, "0");
}

// "YYYY-MM-DD HH:MM:SS" start, and +1h end (Workiz needs both when scheduled).
function schedule(dateStr?: string, timeStr?: string): { date: string; endDate: string } | null {
  if (!dateStr) return null;
  const t = (timeStr && /^\d{1,2}:\d{2}/.test(timeStr)) ? timeStr.slice(0, 5) : "09:00";
  const start = `${dateStr} ${t}:00`;
  const [h, m] = t.split(":").map(Number);
  const endH = String((h + 1) % 24).padStart(2, "0");
  const end = `${dateStr} ${endH}:${String(m).padStart(2, "0")}:00`;
  return { date: start, endDate: end };
}

async function workizCreateJob(fields: Record<string, unknown>) {
  const res = await fetch(`${BASE}/jobs`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(fields),
  });
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch (_) { /* keep raw */ }
  return { ok: res.ok, status: res.status, data };
}

async function workizAddNote(jobId: string, note: string) {
  try {
    await fetch(`${BASE}/jobs/${jobId}/notes`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ note: note.slice(0, 1000) }),  // v2 caps notes at 1000 chars
    });
  } catch (_) { /* note is best-effort; don't fail the whole push over it */ }
}

// Build the Workiz line items for a booking, each priced at the catalog (form) price.
// Returns { items, unmapped } so unmapped options can fall back to the note.
function buildLineItems(b: Record<string, unknown>): {
  items: Array<{ itemId: string; name: string; quantity: number; price: number }>;
  unmapped: string[];
} {
  const { items, unknown } = itemsForBooking(b);
  return {
    // Per-unit price = lineTotal / quantity so quantity × price matches the real line
    // total (handles the stovetop tier, e.g. 2 stovetops = $75 → qty 2 × $37.50).
    items: items.map((i) => ({
      itemId: i.itemId,
      name: i.quantity > 1 ? `${i.label} ×${i.quantity}` : i.label,
      quantity: i.quantity,
      price: Math.round((i.lineTotal / i.quantity) * 100) / 100,
    })),
    unmapped: unknown,
  };
}

// POST the line items to the job (max 20 per call; we're well under that).
async function workizAddLineItems(
  jobId: string,
  items: Array<{ itemId: string; name: string; quantity: number; price: number }>,
) {
  if (items.length === 0) return { ok: true, status: 204, data: "no items" };
  const res = await fetch(`${BASE}/jobs/${jobId}/items`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({ items }),
  });
  const text = await res.text();
  let data: unknown = text;
  try { data = JSON.parse(text); } catch (_) { /* keep raw */ }
  return { ok: res.ok, status: res.status, data };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { booking_id } = await req.json();
    if (!booking_id) return json({ error: "booking_id required" }, 400);

    const { data: b, error } = await sb.from("bookings").select("*").eq("id", booking_id).single();
    if (error || !b) return json({ error: "booking not found" }, 404);

    // already synced? no-op (idempotent).
    if (b.workiz_job_id) {
      return json({ ok: true, alreadySynced: true, workiz_job_id: b.workiz_job_id });
    }

    const { first, last } = splitName(b.customer_name);
    const { street, city, state, zip } = parseAddress(b.address);
    const sched = schedule(b.service_date, b.time_slot);

    const fields: Record<string, unknown> = {
      jobTypeId: WORKIZ_JOB_TYPE_ID,
      description: buildComment(b),
      isScheduled: !!sched,
      clientInfo: {
        firstName: first,
        lastName: last,
        email: b.email || "",
        primaryPhone: tenDigits(b.phone),
        addressDetails: {
          country: "US",
          state: state || "NJ",
          city: city || "Lakewood",
          zipCode: zip || "08701",
          address: street,
        },
      },
    };
    if (sched) { fields.date = sched.date; fields.endDate = sched.endDate; }

    const r = await workizCreateJob(fields);

    // The new job id is at the top level: response.id = "JOB-..."
    const jobId = (r.ok && r.data && typeof r.data === "object")
      ? (r.data as Record<string, unknown>).id as string | undefined
      : undefined;

    if (r.ok && jobId) {
      await sb.from("bookings").update({
        workiz_job_id: jobId,
        workiz_sync_status: "synced",
        workiz_synced_at: new Date().toISOString(),
      }).eq("id", booking_id);

      // Attach real, priced line items to the job (the breakdown staff see in
      // Workiz's price section). Best-effort: a failure here must not undo the
      // job sync, so we catch and still return ok with a warning.
      const { items, unmapped } = buildLineItems(b);
      let lineItemsResult: unknown = null;
      try {
        const li = await workizAddLineItems(jobId, items);
        lineItemsResult = { ok: li.ok, status: li.status, count: items.length };
        if (!li.ok) lineItemsResult = { ...(lineItemsResult as object), error: li.data };
      } catch (e) {
        lineItemsResult = { ok: false, error: String(e) };
      }

      // Keep the itemized text note too, as a human-readable backup / summary
      // (and the only place unmapped options would appear).
      await workizAddNote(jobId, buildComment(b));

      // If this booking already has a discount, carry it onto the new job as a
      // negative line item (best-effort; never undoes the sync). The booking row
      // now has workiz_job_id set, so pass it explicitly.
      let discountResult: unknown = null;
      if (Number(b.discount_value ?? 0) > 0) {
        discountResult = await syncDiscountToWorkiz({
          workiz_job_id: jobId,
          discount_type: b.discount_type,
          discount_value: b.discount_value,
        }).catch((e) => ({ ok: false, error: String(e) }));
      }

      return json({ ok: true, workiz_job_id: jobId, lineItems: lineItemsResult, discount: discountResult, unmapped });
    } else {
      await sb.from("bookings").update({ workiz_sync_status: "error" }).eq("id", booking_id);
      return json({ ok: false, status: r.status, error: r.data }, 502);
    }
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});

function money(n: number) { return `$${n}`; }
function pad(label: string, price: number) {
  const left = label.length > 34 ? label.slice(0, 34) : label;
  const dots = ".".repeat(Math.max(2, 38 - left.length - money(price).length));
  return `${left} ${dots} ${money(price)}`;
}

// An itemized, invoice-like breakdown dropped into the Workiz job.
function buildComment(b: Record<string, unknown>): string {
  const found = itemsForBooking(b).items;
  const items = found.map((i) => pad(i.quantity > 1 ? `${i.label} ×${i.quantity}` : i.label, i.lineTotal));
  const total = found.reduce((t, i) => t + i.lineTotal, 0);

  const lines: string[] = ["— SERVICE —", ...items];
  const est = Number(b.estimate || total);
  lines.push(pad("TOTAL", est));
  if (b.market) lines.push(`\nLocation: ${b.market}`);
  if (b.resort) lines.push(`Resort area: ${b.resort}`);
  if (b.flexibility) lines.push(`Timing: ${b.flexibility}`);
  if (b.notes) lines.push(`Customer notes: ${b.notes}`);
  lines.push(`\n[Booked via app · booking ${b.id}]`);
  return lines.join("\n");
}

function json(x: unknown, s = 200) {
  return new Response(JSON.stringify(x), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
}

// On-site revisions by the assigned worker: remove an item, add one, or change a price — always with a note.
// Every revision is logged in job_revisions (flagged when a price differs from standard), bookings.adjustment
// is recomputed, and Workiz line items are kept in step so Workiz's amount due stays right.
// Auth: the worker's own login (JWT). Writes use the service role.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { authWorker } from "../_shared/auth.ts";
import { findItem } from "../_shared/catalog.ts";
import { currentItems } from "../_shared/revisions.ts";
import { owedAndRefund } from "../_shared/money.ts";
import { addLineItem, getJob, removeLineItem, setLineItemPrice } from "../_shared/workiz.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (x: unknown, s = 200) =>
  new Response(JSON.stringify(x), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const fail = (error: string, s = 400) => json({ ok: false, error }, s);

function parsePrice(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : NaN;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    // ---- who is calling? ----
    const auth = await authWorker(req);
    if (!auth.ok) return fail(auth.error, auth.status);
    const worker = { id: auth.workerId };

    const body = await req.json().catch(() => ({}));
    const { booking_id, kind, item_key } = body as Record<string, string>;
    if (!booking_id) return fail("booking_id required");
    const { data: b } = await sb.from("bookings").select("*").eq("id", booking_id).maybeSingle();
    if (!b) return fail("Job not found.", 404);
    if (b.assigned_worker_id !== worker.id) return fail("This job is not assigned to you.", 403);
    if (b.filed_at) return fail("This job is already filed. Undo the filing first, or ask the office.");

    // ---- validate the request ----
    if (!["removed", "added", "repriced"].includes(kind)) return fail("kind must be removed, added or repriced.");
    const note = String(body.note ?? "").trim();
    if (!note) return fail("A note is required: please say why.");
    const cat = findItem(String(item_key));
    if (!cat) return fail("Unknown item.");
    const priceIn = parsePrice(body.charged_price);
    if (priceIn !== null && (Number.isNaN(priceIn) || priceIn < 0 || priceIn > 5000)) {
      return fail("Price must be a number between 0 and 5000.");
    }

    const { data: revs } = await sb.from("job_revisions").select("kind,item_key,charged_price")
      .eq("booking_id", booking_id).order("created_at").order("id");
    const items = currentItems(b, revs || []);
    const cur = items.get(cat.key);

    let effect = 0, charged: number | null = null, flagged = false;
    if (kind === "removed") {
      if (!cur) return fail(`${cat.label} is not on this job (or was already removed).`);
      effect = -cur.price;
    } else if (kind === "added") {
      if (cur) return fail(`${cat.label} is already on this job. Use "Edit price" to change it.`);
      charged = priceIn ?? cat.price;
      effect = charged;
      flagged = charged !== cat.price;
    } else { // repriced
      if (!cur) return fail(`${cat.label} is not on this job.`);
      if (priceIn === null) return fail("A new price is required.");
      if (priceIn === cur.price) return fail("That is already the price.");
      charged = priceIn;
      effect = charged - cur.price;
      flagged = true;
    }

    // ---- save the revision, then the new adjustment ----
    const { data: rev, error: rErr } = await sb.from("job_revisions").insert({
      booking_id, worker_id: worker.id, kind, item_key: cat.key, item_label: cat.label,
      standard_price: cat.price, charged_price: charged, price_effect: effect, note, flagged, workiz_sync: "pending",
    }).select("id").single();
    if (rErr || !rev) return fail("Could not save the revision: " + (rErr?.message || ""), 500);

    const { data: sums } = await sb.from("job_revisions").select("price_effect").eq("booking_id", booking_id);
    const adjustment = Math.round((sums || []).reduce((t, r) => t + Number(r.price_effect || 0), 0) * 100) / 100;
    await sb.from("bookings").update({ adjustment }).eq("id", booking_id);

    // ---- keep Workiz in step (best effort: never undo the revision) ----
    let workizSync: "ok" | "error" = "ok";
    if (b.workiz_job_id) {
      try {
        let done = false;
        if (kind === "added") {
          done = await addLineItem(b.workiz_job_id, cat.itemId, cat.label, charged!);
        } else {
          const job = await getJob(b.workiz_job_id);
          const li = (job.lineItems || []).find((l: any) => l.name === cat.label && Number(l.price) === cur!.price) ||
            (job.lineItems || []).find((l: any) => l.name === cat.label);
          if (li) done = kind === "removed"
            ? await removeLineItem(b.workiz_job_id, li.id)
            : await setLineItemPrice(b.workiz_job_id, li.id, charged!);
        }
        if (!done) workizSync = "error";
      } catch (e) {
        console.error("job-revise workiz sync failed", String(e));
        workizSync = "error";
      }
    }
    await sb.from("job_revisions").update({ workiz_sync: workizSync }).eq("id", rev.id);

    const { owed, refundDue } = owedAndRefund({ ...b, adjustment });
    return json({ ok: true, adjustment, owed, refundDue, flagged, workiz_sync: workizSync });
  } catch (e) {
    return fail(String(e), 500);
  }
});

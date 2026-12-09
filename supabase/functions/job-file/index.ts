// A worker files a finished job (or undoes the filing). Filing is allowed only when the whole form is complete;
// pay is computed here, locked onto the booking, and never recomputed. "Didn't pay yet" still files and pays.
// "Filed" (the worker finished the form) is separate from "Done in Workiz" (customer paid in full).

import { createClient } from "jsr:@supabase/supabase-js@2";
import { authWorker } from "../_shared/auth.ts";
import { computePay } from "../_shared/pay.ts";
import { currentItems } from "../_shared/revisions.ts";
import { jobTotal, paidSoFar } from "../_shared/money.ts";
import { finalizeIfPaid } from "../_shared/finalize.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const sb = createClient(SUPABASE_URL, SERVICE_KEY);
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (x: unknown, s = 200) =>
  new Response(JSON.stringify(x), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

const METHODS = ["zelle", "cash", "check", "unpaid"];

// blank = 0; anything else must be a number >= 0
function amount(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return 0;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function earnedTotal(workerId: string): Promise<number> {
  const { data } = await sb.from("bookings").select("pay_total").eq("assigned_worker_id", workerId).not("filed_at", "is", null);
  return Math.round((data || []).reduce((t, r) => t + Number(r.pay_total || 0), 0) * 100) / 100;
}

// Run slow Workiz follow-ups without making the worker wait (waitUntil keeps the function alive).
function background(p: Promise<unknown>) {
  const rt = (globalThis as any).EdgeRuntime;
  const safe = p.catch((e) => console.error("job-file background task failed", String(e)));
  if (rt?.waitUntil) rt.waitUntil(safe);
  return safe;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = await authWorker(req);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);
    const workerId = auth.workerId;

    const body = await req.json().catch(() => ({}));
    const { booking_id, action, form } = body as { booking_id?: string; action?: string; form?: Record<string, unknown> };
    if (!booking_id) return json({ ok: false, error: "booking_id required" }, 400);
    if (action !== "file" && action !== "undo") return json({ ok: false, error: "action must be file or undo" }, 400);

    const { data: b } = await sb.from("bookings").select("*").eq("id", booking_id).maybeSingle();
    if (!b) return json({ ok: false, error: "Job not found." }, 404);
    if (b.assigned_worker_id !== workerId) return json({ ok: false, error: "This job is not assigned to you." }, 403);

    // ---------------- undo ----------------
    if (action === "undo") {
      await sb.from("bookings").update({
        filed_at: null, completed: false, completed_at: null,
        pay_kitchen: null, pay_drive: null, pay_total: null, rate_kitchen_used: null, rate_drive_used: null,
      }).eq("id", booking_id);
      return json({ ok: true, earnedTotal: await earnedTotal(workerId) });
    }

    // ---------------- file ----------------
    if (b.filed_at) {
      return json({
        ok: true, alreadyFiled: true,
        pay: { payKitchen: Number(b.pay_kitchen), payDrive: Number(b.pay_drive), payTotal: Number(b.pay_total) },
        earnedTotal: await earnedTotal(workerId),
      });
    }

    const f = form || {};
    const missing: string[] = [];
    const { data: revs } = await sb.from("job_revisions").select("kind,item_key,charged_price")
      .eq("booking_id", booking_id).order("created_at").order("id");
    const need = [...currentItems(b, revs || []).keys()];
    const done = Array.isArray(f.items_done) ? (f.items_done as unknown[]).map(String) : null;
    if (!done || need.some((k) => !done.includes(k))) missing.push("items_done");

    const kitchenMin = Number(f.kitchen_min);
    if (!Number.isFinite(kitchenMin) || kitchenMin <= 0) missing.push("kitchen_min");
    const driveMin = f.drive_min === undefined || f.drive_min === null || f.drive_min === "" ? NaN : Number(f.drive_min);
    if (!Number.isFinite(driveMin) || driveMin < 0) missing.push("drive_min");
    const method = String(f.pay_method ?? "");
    if (!METHODS.includes(method)) missing.push("pay_method");
    const cash = amount(f.cash_received); if (cash === null) missing.push("cash_received");

    // money: unless "Didn't pay yet", what was received plus what's already paid must cover the total
    // (cash_received is the job's total cash, replacing any earlier value, so earlier cash is not counted twice)
    const total = jobTotal(b), paidOther = paidSoFar({ ...b, cash_collected: 0 });
    if (METHODS.includes(method) && method !== "unpaid" && cash !== null) {
      if (cash + paidOther < total) missing.push("cash_received");
    }
    if (missing.length) return json({ ok: false, missing: [...new Set(missing)] }, 400);

    // pay, locked in now
    const { data: w } = await sb.from("workers").select("hourly_rate,drive_rate").eq("id", workerId).single();
    const kitchenRate = Number(w?.hourly_rate ?? 30), driveRate = Number(w?.drive_rate ?? 25);
    const pay = computePay({ kitchenMin, driveMin, kitchenRate, driveRate });   // pay = time only; any gas/tolls sent by an old page are ignored

    const nowIso = new Date().toISOString();
    const paidTotal = paidSoFar({ ...b, cash_collected: cash });
    // Only the request that flips filed_at from null wins; a double-click's second request matches no row.
    const { data: updated } = await sb.from("bookings").update({
      completed: true, completed_at: nowIso, filed_at: nowIso, payment_method: method,
      work_minutes: Math.round(kitchenMin), drive_minutes: Math.round(driveMin), gas: 0, tolls: 0,
      cash_collected: cash, items_done: done, worker_notes: f.worker_notes ? String(f.worker_notes).slice(0, 2000) : null,
      pay_kitchen: pay.payKitchen, pay_drive: pay.payDrive, pay_total: pay.payTotal,
      rate_kitchen_used: kitchenRate, rate_drive_used: driveRate,
      paid_in_full: total > 0 && paidTotal >= total,
    }).eq("id", booking_id).is("filed_at", null).select("id");

    if (!updated || updated.length === 0) {
      const { data: again } = await sb.from("bookings").select("pay_kitchen,pay_drive,pay_total").eq("id", booking_id).single();
      return json({
        ok: true, alreadyFiled: true,
        pay: { payKitchen: Number(again?.pay_kitchen), payDrive: Number(again?.pay_drive), payTotal: Number(again?.pay_total) },
        earnedTotal: await earnedTotal(workerId),
      });
    }

    // Workiz follow-ups (best effort, in the background): mirror cash received, and mark Done if paid in full.
    if (b.workiz_job_id) {
      background((async () => {
        if (cash! > 0) {
          await fetch(`${SUPABASE_URL}/functions/v1/workiz-push-payment`, {
            method: "POST",
            headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY },
            body: JSON.stringify({ booking_id, event: "offline", amount: cash, method }),
          });
        } else {
          await finalizeIfPaid(booking_id, b.workiz_job_id);
        }
      })());
    }

    return json({ ok: true, pay, earnedTotal: await earnedTotal(workerId) });
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});

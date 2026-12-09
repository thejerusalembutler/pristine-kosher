// Office (staff) un-files a job: sends it back to "open" and clears the locked pay.
// Mirrors the worker's own undo (job-file action "undo"), but for staff and for ANY job.
// Staff and worker undo are independent — both exist; neither replaces the other.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { authStaff } from "../_shared/auth.ts";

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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = await authStaff(req);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const body = await req.json().catch(() => ({}));
    const { booking_id } = body as { booking_id?: string };
    if (!booking_id) return json({ ok: false, error: "booking_id required" }, 400);

    const { data: b } = await sb.from("bookings").select("id,filed_at").eq("id", booking_id).maybeSingle();
    if (!b) return json({ ok: false, error: "Job not found." }, 404);
    if (!b.filed_at) return json({ ok: false, error: "This job is not filed." }, 400);

    // Same reset the worker undo performs (job-file action "undo").
    const { data: updated } = await sb.from("bookings").update({
      filed_at: null, completed: false, completed_at: null,
      pay_kitchen: null, pay_drive: null, pay_total: null,
      rate_kitchen_used: null, rate_drive_used: null,
    }).eq("id", booking_id).not("filed_at", "is", null).select("id");

    if (!updated || updated.length === 0) {
      // Someone else un-filed it between our read and write; treat as already done.
      return json({ ok: true, alreadyOpen: true });
    }
    return json({ ok: true });
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});

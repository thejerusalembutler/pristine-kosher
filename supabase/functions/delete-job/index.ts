// Delete a job: cancel it in Workiz (API has no hard-delete) and remove the booking
// row (plus its revisions) from the database. Staff-only. The browser confirms first.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { authStaff } from "../_shared/auth.ts";
import { cancelJob } from "../_shared/workiz.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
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

    const { booking_id } = await req.json().catch(() => ({}));
    if (!booking_id) return json({ ok: false, error: "booking_id required" }, 400);

    const { data: b } = await sb.from("bookings").select("id,workiz_job_id,customer_name").eq("id", booking_id).maybeSingle();
    if (!b) return json({ ok: false, error: "Job not found." }, 404);

    // 1) Cancel in Workiz (best effort — never block the DB delete on a Workiz hiccup).
    let workiz: "canceled" | "error" | "none" = "none";
    if (b.workiz_job_id) {
      try {
        const r = await cancelJob(b.workiz_job_id);
        workiz = r.ok ? "canceled" : "error";
      } catch (_) {
        workiz = "error";
      }
    }

    // 2) Delete the booking's revisions, then the booking row.
    await sb.from("job_revisions").delete().eq("booking_id", booking_id);
    const { error: delErr } = await sb.from("bookings").delete().eq("id", booking_id);
    if (delErr) return json({ ok: false, error: "Could not delete the job: " + delErr.message }, 500);

    return json({ ok: true, workiz, customer_name: b.customer_name });
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});

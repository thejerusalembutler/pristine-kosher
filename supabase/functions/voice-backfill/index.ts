// TEMPORARY one-off: fill in From/To/Direction/Status on old `calls` rows that
// were logged with only a recording (the pre-fix bug). Admin-gated. Looks each
// call up on Twilio by CallSid using server-side account auth. Returns a report;
// it does not delete anything. Delete this function after running it once.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { authStaff } from "../_shared/auth.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const SID = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
const TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function json(b: unknown, s = 200) {
  return new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const auth = await authStaff(req);
  if (!auth.ok) return json({ error: auth.error }, auth.status);
  const { data: sp } = await sb.from("staff_phones").select("is_admin").eq("user_id", auth.userId).maybeSingle();
  if (!sp?.is_admin) return json({ error: "Admins only." }, 403);
  if (!SID || !TOKEN) return json({ error: "Twilio not configured" }, 503);

  // Every row missing both numbers.
  const { data: rows } = await sb.from("calls")
    .select("id,call_sid")
    .or("from_number.is.null,to_number.is.null");
  const blanks = (rows || []).filter((r: any) => r.call_sid);

  const report: any[] = [];
  for (const r of blanks) {
    try {
      const res = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${SID}/Calls/${r.call_sid}.json`,
        { headers: { Authorization: "Basic " + btoa(`${SID}:${TOKEN}`) } },
      );
      if (!res.ok) { report.push({ id: r.id, call_sid: r.call_sid, result: `twilio ${res.status}` }); continue; }
      const c = await res.json();
      const dir = String(c.direction || "");
      const patch: Record<string, unknown> = {};
      if (c.from) patch.from_number = String(c.from);
      if (c.to) patch.to_number = String(c.to);
      if (dir) patch.direction = /inbound/i.test(dir) ? "in" : "out";
      if (c.status) patch.status = String(c.status);
      if (typeof c.duration !== "undefined" && c.duration !== null) {
        const d = parseInt(String(c.duration), 10); if (!isNaN(d)) patch.duration_sec = d;
      }
      if (Object.keys(patch).length) {
        await sb.from("calls").update(patch).eq("id", r.id);
        report.push({ id: r.id, call_sid: r.call_sid, result: "updated", patch });
      } else {
        report.push({ id: r.id, call_sid: r.call_sid, result: "twilio had no numbers" });
      }
    } catch (e) {
      report.push({ id: r.id, call_sid: r.call_sid, result: "error: " + String(e) });
    }
  }
  return json({ ok: true, checked: blanks.length, report });
});

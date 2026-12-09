// Office "Done" = paid in full. After a payment is recorded (or a job is filed), if everything owed
// (estimate minus any discount, plus on-site revisions) has been received, mark the Workiz job "Done"
// (clears it from the schedule) and mirror that in the app. Unrelated to the worker's own filing
// (bookings.filed_at), which this never touches.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { jobTotal, paidSoFar } from "./money.ts";

const TOKEN = Deno.env.get("WORKIZ_API_TOKEN")!;
const BASE = "https://api.workiz.com/crm/api/v2";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

export async function finalizeIfPaid(bookingId: string, jobId: string): Promise<Record<string, unknown>> {
  const { data: r } = await sb.from("bookings").select(
    "status,estimate,discount_type,discount_value,adjustment,deposit_paid,balance_charged,cash_collected,offline_paid",
  ).eq("id", bookingId).single();
  if (!r) return { checked: false };

  const total = jobTotal(r);
  const paid = paidSoFar(r);
  if (total <= 0 || paid < total) return { checked: true, paidInFull: false, total, paid };

  // fully paid
  await sb.from("bookings").update({ paid_in_full: true }).eq("id", bookingId);
  if (r.status === "done") return { checked: true, paidInFull: true, alreadyDone: true };

  // Workiz refuses "Done" while it still thinks money is owed ("client is not approved
  // for billing"). It recalculates the amount due a few seconds AFTER a payment lands,
  // so right after a payment we may be too early: wait and retry before giving up.
  let res: Response | null = null;
  let errText = "";
  for (let attempt = 1; attempt <= 5; attempt++) {
    res = await fetch(`${BASE}/jobs/${jobId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
      body: JSON.stringify({ status: "Done" }),
    });
    if (res.ok) break;
    errText = (await res.text()).slice(0, 200);
    const tooEarly = res.status === 400 && /not approved for billing/i.test(errText);
    if (!tooEarly) break;                                   // a different problem: don't retry
    if (attempt < 5) await new Promise((r) => setTimeout(r, 3000));
  }
  if (!res || !res.ok) {
    // keep app status as-is so the 10-minute Workiz sync doesn't flip it back
    return { checked: true, paidInFull: true, workizDone: false, workizStatus: res?.status, error: errText };
  }
  await sb.from("bookings").update({ status: "done" }).eq("id", bookingId);
  return { checked: true, paidInFull: true, workizDone: true };
}

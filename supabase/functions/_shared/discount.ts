// Sync a booking's discount onto its Workiz job as a single negative line item.
// Idempotent: finds the line we previously added (by name) and reconciles it —
// adds, updates, or removes — so Workiz always matches the app's current discount.
//
// A discount is NOT a payment: it lowers the job total, so it is a negative
// line item (Workiz v2: POST/PUT/DELETE /jobs/{id}/items). See _shared/workiz.ts.

import { getJob, addLineItemRaw, removeLineItem, setLineItemPrice } from "./workiz.ts";

// Fixed name so we can always find the line we own on a job. Do not change
// without a migration that renames existing lines, or old lines won't be found.
export const DISCOUNT_LINE_NAME = "Discount (Pristine app)";
// Workiz requires a real catalog itemId on every line. This is the "Discount"
// catalog item created in Workiz (price $0; we set the negative amount per job).
export const DISCOUNT_ITEM_ID = "ITM-loOdGY1jyW8GAraD";

type Booking = {
  workiz_job_id?: string | null;
  discount_type?: string | null;   // 'amount' | 'percent' | null
  discount_value?: number | null;
};

// Compute the dollar discount from the booking + the job's pre-discount total.
// For percent, we base it on the sum of the job's NON-discount line items, so
// re-running is stable (it never compounds off an already-discounted total).
export function discountDollars(b: Booking, job: any): number {
  const val = Number(b.discount_value ?? 0);
  if (!(val > 0)) return 0;
  if (b.discount_type === "percent") {
    const items = (job?.lineItems || []) as Array<{ name?: string; price?: number }>;
    const base = items
      .filter((l) => l.name !== DISCOUNT_LINE_NAME)
      .reduce((s, l) => s + Number(l.price ?? 0), 0);
    return Math.round(base * (val / 100));
  }
  // 'amount' (or anything else) -> treat as dollars
  return Math.round(val);
}

export type DiscountSyncResult =
  | { ok: true; action: "added" | "updated" | "removed" | "none"; dollars?: number }
  | { ok: false; error: unknown }
  | { ok: true; deferred: true };   // job not in Workiz yet

// Reconcile the Workiz discount line to match the booking.
export async function syncDiscountToWorkiz(b: Booking): Promise<DiscountSyncResult> {
  if (!b.workiz_job_id) return { ok: true, deferred: true };
  try {
    const job = await getJob(b.workiz_job_id);
    const existing = ((job?.lineItems || []) as Array<{ id: string; name?: string; price?: number }>)
      .find((l) => l.name === DISCOUNT_LINE_NAME);
    const dollars = discountDollars(b, job);
    const targetPrice = -Math.abs(dollars);   // negative line lowers the total

    // No discount wanted
    if (dollars <= 0) {
      if (existing) {
        const ok = await removeLineItem(b.workiz_job_id, existing.id);
        return ok ? { ok: true, action: "removed" } : { ok: false, error: "remove failed" };
      }
      return { ok: true, action: "none" };
    }

    // Discount wanted
    if (existing) {
      if (Number(existing.price) === targetPrice) return { ok: true, action: "none", dollars };
      // Try an in-place price update; if that fails (e.g. negative not allowed
      // on PUT), fall back to remove + add.
      const updated = await setLineItemPrice(b.workiz_job_id, existing.id, targetPrice);
      if (updated) return { ok: true, action: "updated", dollars };
      await removeLineItem(b.workiz_job_id, existing.id);
      const re = await addLineItemRaw(b.workiz_job_id, DISCOUNT_ITEM_ID, DISCOUNT_LINE_NAME, targetPrice);
      return re.ok ? { ok: true, action: "updated", dollars } : { ok: false, error: re.data };
    }

    const add = await addLineItemRaw(b.workiz_job_id, DISCOUNT_ITEM_ID, DISCOUNT_LINE_NAME, targetPrice);
    return add.ok ? { ok: true, action: "added", dollars } : { ok: false, error: add.data };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}

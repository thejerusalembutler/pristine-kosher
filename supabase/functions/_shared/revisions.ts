// The items currently on a job: the original booking items, with the worker's logged
// revisions (removed / added / repriced) applied in the order they happened.
import { findItem, itemsForBooking } from "./catalog.ts";

export type CurrentItem = { key: string; label: string; standardPrice: number; price: number; itemId: string; quantity: number; unitPrice: number };
export type RevisionRow = { kind: string; item_key: string; charged_price: number | null };

export function currentItems(booking: Record<string, unknown>, revisions: RevisionRow[]): Map<string, CurrentItem> {
  const map = new Map<string, CurrentItem>();
  for (const i of itemsForBooking(booking).items) {
    // price/standardPrice = the LINE total for the booked quantity; unitPrice = per-unit.
    map.set(i.key, { key: i.key, label: i.label, standardPrice: i.lineTotal, price: i.lineTotal, itemId: i.itemId, quantity: i.quantity, unitPrice: i.price });
  }
  for (const r of revisions) {
    if (r.kind === "removed") map.delete(r.item_key);
    else if (r.kind === "added") {
      const c = findItem(r.item_key);
      if (c) map.set(c.key, { key: c.key, label: c.label, standardPrice: c.price, price: Number(r.charged_price ?? c.price), itemId: c.itemId });
    } else if (r.kind === "repriced") {
      const cur = map.get(r.item_key);
      if (cur) cur.price = Number(r.charged_price);
    }
  }
  return map;
}

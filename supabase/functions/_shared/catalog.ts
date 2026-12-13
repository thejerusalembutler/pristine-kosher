// Standard prices, labels and Workiz price-book item ids — the single source of truth.
// The worker page embeds a copy of the prices (worker.html, search "CATALOG") that must equal this file.
// Workiz ids verified against the live price book on 2026-12-08. The booking price wins when pushing.

export type CatalogItem = { key: string; label: string; price: number; itemId: string };

export const CATALOG: CatalogItem[] = [
  { key: "counters:small", label: "Counters (small)", price: 230, itemId: "ITM-ZE2PnGjDyN9LKQXq" },        // Studio Counters And Sinks
  { key: "counters:standard", label: "Counters (standard)", price: 265, itemId: "ITM-RMD8d5x6ePMz6Pke" },  // Standard Counters Plus Sinks
  { key: "counters:large", label: "Counters (large)", price: 300, itemId: "ITM-Z1w6GEW3Z0aLrBM8" },        // Large Counter And Sinks
  { key: "sinks:1", label: "Sinks (1)", price: 100, itemId: "ITM-a04NL4aP2Zq59Qkq" },
  { key: "sinks:2", label: "Sinks (2)", price: 155, itemId: "ITM-rY9lBz0A4lnL8w6J" },
  { key: "sinks:3", label: "Sinks (3)", price: 185, itemId: "ITM-0nbeELQY1D6L8xqd" },
  { key: "island:small", label: "Island (small)", price: 30, itemId: "ITM-y1wAELVEOD4zpamJ" },          // Standard Island
  { key: "island:large", label: "Island (large)", price: 50, itemId: "ITM-Za04NL4O2mez9Qkq" },          // Large Island
  { key: "addon:stovetop", label: "Stovetop", price: 50, itemId: "ITM-1dD3BLNEwv8zw7Zp" },               // Gas Stovetop
  { key: "addon:warming", label: "Warming drawer", price: 40, itemId: "ITM-jdgRAGajlyxzZnrO" },
  { key: "addon:microwave", label: "Microwave", price: 25, itemId: "ITM-AV4aRzWE9K45E23M" },
  { key: "addon:oven", label: "Oven", price: 10, itemId: "ITM-lmAw5KlndbdG0Q6d" },
  { key: "addon:lomi", label: "Lomi cooktop mat", price: 65, itemId: "ITM-PWR9DGrOdWQz6ymw" },          // Lomi Electric Cooktop Mat
];

export function findItem(key: string): CatalogItem | undefined {
  return CATALOG.find((c) => c.key === key);
}

// The catalog items a booking contains, from its base/size/sink_count/island/addons fields.
// `unknown` lists options that have no catalog entry (so callers can fall back to a note).
// Price of N of an item. Stovetop is tiered: 1st $50, each extra $25. Everything
// else is full catalog price per unit. Keep in sync with index-onepage.html addonPrice().
export function lineTotalFor(key: string, unitPrice: number, quantity: number): number {
  if (quantity <= 0) return 0;
  if (key === "addon:stovetop") return 50 + 25 * (quantity - 1);
  return unitPrice * quantity;
}

// Each returned item carries a `quantity` (default 1) and `lineTotal` (the price for
// that quantity, tiering included). Islands use `island_count` (backward-compat: an
// island with no count = 1). Repeated add-ons in the list are collapsed into one
// entry with a quantity.
export type BookingItem = CatalogItem & { quantity: number; lineTotal: number };
export function itemsForBooking(b: Record<string, unknown>): { items: BookingItem[]; unknown: string[] } {
  const items: BookingItem[] = [];
  const unknown: string[] = [];
  const add = (key: string, what: string, quantity = 1) => {
    if (quantity <= 0) return;
    const it = findItem(key);
    if (it) items.push({ ...it, quantity, lineTotal: lineTotalFor(key, it.price, quantity) }); else unknown.push(what);
  };
  const base = String(b.base || "").toLowerCase();
  if (base === "counters") {
    add(`counters:${String(b.size || "").toLowerCase()}`, `Counters (${b.size})`);
    if (b.island) {
      const qty = Number(b.island_count ?? 1) || 1;
      add(`island:${String(b.island).toLowerCase()}`, `Island (${b.island})`, qty);
    }
  } else if (base === "sinks") {
    add(`sinks:${Number(b.sink_count || 0)}`, `Sinks (${b.sink_count})`);
  }
  if (Array.isArray(b.addons)) {
    // Collapse repeats (e.g. ['oven','oven']) into one item with a quantity.
    const counts: Record<string, number> = {};
    for (const a of b.addons as string[]) counts[a] = (counts[a] || 0) + 1;
    for (const a of Object.keys(counts)) add(`addon:${a}`, String(a), counts[a]);
  }
  return { items, unknown };
}

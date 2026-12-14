// Import customers from Workiz into the app. Staff-only, admin-triggered.
//  - Clients: GET /v2/clients, walked month-by-month by `created` to dodge the
//    page*pageSize<10000 deep-page cap, upserted into `customers` keyed on the
//    stable Workiz client id (so re-runs update, never duplicate).
//  - Last-year orders: GET /v2/jobs over a 12-month `created` window, each job's
//    line items stored in `customer_orders` keyed on workiz_job_id (unique).
// Honors 429 Retry-After. Returns a summary.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { authStaff } from "../_shared/auth.ts";

const TOKEN = Deno.env.get("WORKIZ_API_TOKEN")!;
const BASE = "https://api.workiz.com/crm/api/v2";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (x: unknown, s = 200) =>
  new Response(JSON.stringify(x), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// ---- pure helpers (mirrored & tested in scratchpad/helpers_ref.py) ----
function addMonth(y: number, m: number): [number, number] {
  m += 1; if (m > 12) { m = 1; y += 1; } return [y, m];
}
// Contiguous ~monthly [start,end] windows (YYYY-MM-DD), seams share a day.
export function monthWindows(fromISO: string, toISO: string): [string, string][] {
  const [fy, fm, fd] = fromISO.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  const out: [string, string][] = [];
  let cur = fromISO, cy = fy, cm = fm;
  const cd = fd;
  while (cur < toISO) {
    const [ny, nm] = addMonth(cy, cm);
    const nxt = `${String(ny).padStart(4, "0")}-${pad(nm)}-${pad(cd)}`;
    if (nxt >= toISO) { out.push([cur, toISO]); break; }
    out.push([cur, nxt]);
    cur = nxt; cy = ny; cm = nm;
  }
  if (out.length === 0) out.push([fromISO, toISO]);
  return out;
}
// Seconds to wait from a 429: Retry-After header wins, then body.retryAfterSeconds, else null.
export function retryAfter(headers: Headers | Record<string, string>, body: any): number | null {
  const get = (k: string) => headers instanceof Headers ? headers.get(k) : (headers as any)[k];
  const h = get("retry-after");
  if (h != null && String(h).trim() !== "") { const n = parseInt(String(h), 10); if (!isNaN(n)) return n; }
  const b = body?.retryAfterSeconds;
  if (typeof b === "number") return Math.trunc(b);
  return null;
}

const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));

// One Workiz GET with 429 backoff (up to a few retries). Returns parsed body.
async function wget(path: string): Promise<any> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    const text = await res.text();
    let data: any = text; try { data = JSON.parse(text); } catch (_) { /* raw */ }
    if (res.status === 429) {
      const wait = retryAfter(res.headers, data) ?? 10;
      await sleep(wait);
      continue;
    }
    if (!res.ok) throw new Error(`Workiz GET ${path} -> ${res.status}: ${String(text).slice(0, 200)}`);
    return data;
  }
  throw new Error(`Workiz GET ${path} -> rate-limited after retries`);
}

function todayISO(): string { return new Date().toISOString().slice(0, 10); }
function yearAgoISO(): string {
  const d = new Date(); d.setFullYear(d.getFullYear() - 1); return d.toISOString().slice(0, 10);
}

async function importClients(): Promise<{ imported: number; updated: number; pages: number }> {
  let imported = 0, updated = 0, pages = 0;
  // Walk from well before the business existed to today, monthly, so no window
  // trips the 10k deep-page cap. (Older-than-data windows simply return nothing.)
  const windows = monthWindows("2019-01-01", todayISO());
  for (const [from, to] of windows) {
    for (let page = 1; page <= 200; page++) {
      const resp = await wget(`/clients?dateProperty=created&dateOperator=between&date=${from}_${to}&page=${page}&pageSize=100`);
      const rows: any[] = resp?.data || [];
      pages++;
      for (const c of rows) {
        const rec = {
          workiz_client_id: c.id,
          first_name: c.firstName ?? null,
          last_name: c.lastName ?? null,
          full_name: c.fullName ?? [c.firstName, c.lastName].filter(Boolean).join(" ") ?? null,
          phone: c.primaryPhone ?? null,
          email: c.email ?? null,
          address: c.address ?? c.fullAddress ?? null,
          city: c.city ?? null,
          state: c.state ?? null,
          source: "workiz_import",
        };
        // upsert on workiz_client_id; onConflict returns the row so we can tell new vs updated
        const { data: existing } = await sb.from("customers").select("id").eq("workiz_client_id", c.id).maybeSingle();
        const { error } = await sb.from("customers").upsert(rec, { onConflict: "workiz_client_id" });
        if (error) continue;
        if (existing) updated++; else imported++;
      }
      if (!resp?.hasMore) break;
    }
  }
  return { imported, updated, pages };
}

async function importOrders(): Promise<{ imported: number; pages: number }> {
  let imported = 0, pages = 0;
  const from = yearAgoISO(), to = todayISO(); // <= 1 year, fits Workiz 'between'
  for (let page = 1; page <= 500; page++) {
    const resp = await wget(`/jobs?dateProperty=created&dateOperator=between&date=${from}_${to}&page=${page}&pageSize=100`);
    const rows: any[] = resp?.data || [];
    pages++;
    for (const jb of rows) {
      const ci = jb.clientInfo || {};
      // match the customer: prefer Workiz clientId, else phone
      let customerId: string | null = null;
      if (ci.clientId) {
        const { data } = await sb.from("customers").select("id").eq("workiz_client_id", ci.clientId).maybeSingle();
        customerId = data?.id ?? null;
      }
      if (!customerId && ci.primaryPhone) {
        const { data } = await sb.from("customers").select("id").eq("phone", ci.primaryPhone).maybeSingle();
        customerId = data?.id ?? null;
      }
      const lineItems = Array.isArray(jb.lineItems)
        ? jb.lineItems.map((li: any) => ({ name: li.name, quantity: li.quantity, price: li.price }))
        : [];
      const rec = {
        workiz_job_id: jb.id,
        customer_id: customerId,
        scheduled: jb.date ?? null,
        total: jb.totalPrice ?? null,
        line_items: lineItems,
        season: String((jb.date || "").slice(0, 4) || ""),
      };
      const { error } = await sb.from("customer_orders").upsert(rec, { onConflict: "workiz_job_id" });
      if (!error) imported++;
    }
    if (!resp?.hasMore) break;
  }
  return { imported, pages };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const auth = await authStaff(req);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const body = await req.json().catch(() => ({}));
    const what = body.what || "all"; // "clients" | "orders" | "all" | "probe"

    // Temporary diagnostic: one Workiz call, raw shape back, no DB writes.
    if (what === "probe") {
      const to = todayISO(), from = yearAgoISO();
      const clients = await wget(`/clients?dateProperty=created&dateOperator=between&date=${from}_${to}&page=1&pageSize=3`);
      const jobs = await wget(`/jobs?dateProperty=created&dateOperator=between&date=${from}_${to}&page=1&pageSize=1`);
      return json({
        ok: true,
        clients_count: Array.isArray(clients?.data) ? clients.data.length : "no-data-array",
        clients_hasMore: clients?.hasMore,
        clients_sample_keys: clients?.data?.[0] ? Object.keys(clients.data[0]) : [],
        clients_sample: clients?.data?.[0] ?? null,
        jobs_count: Array.isArray(jobs?.data) ? jobs.data.length : "no-data-array",
        jobs_sample_keys: jobs?.data?.[0] ? Object.keys(jobs.data[0]) : [],
        jobs_has_lineItems: Array.isArray(jobs?.data?.[0]?.lineItems),
      });
    }

    let clients = { imported: 0, updated: 0, pages: 0 };
    let orders = { imported: 0, pages: 0 };
    if (what === "all" || what === "clients") clients = await importClients();
    if (what === "all" || what === "orders") orders = await importOrders();

    return json({
      ok: true,
      clients_imported: clients.imported,
      clients_updated: clients.updated,
      orders_imported: orders.imported,
      pages: clients.pages + orders.pages,
    });
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});

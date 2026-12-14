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
// 12 months back but stepped in a day so the span is strictly UNDER a year
// (Workiz rejects a window that is exactly 1 year). Used only as the walk's start.
function twelveMonthsAgoISO(): string {
  const d = new Date(); d.setFullYear(d.getFullYear() - 1); d.setDate(d.getDate() + 1);
  return d.toISOString().slice(0, 10);
}

// Stop ~40s into THIS request so the function returns a result instead of timing
// out silently. Reset per request (a warm function is reused across requests).
// The import is idempotent, so re-running continues safely.
let START = Date.now();
const BUDGET_MS = 40000;
const outOfTime = () => Date.now() - START > BUDGET_MS;

async function importClients(startPage = 1): Promise<{ imported: number; pages: number; done: boolean; nextPage: number }> {
  let imported = 0, pages = 0;
  // No date filter — Workiz lists ALL clients newest-first, paged. (A created-date
  // filter missed thousands of clients that were bulk-loaded on recent dates.)
  // page*pageSize must stay under 10000, so pageSize=100 allows pages 1..99 (~9,900).
  for (let page = startPage; page <= 99; page++) {
    if (outOfTime()) return { imported, pages, done: false, nextPage: page };
    const resp = await wget(`/clients?page=${page}&pageSize=100`);
    const rows: any[] = resp?.data || [];
    pages++;
    if (rows.length) {
      const recs = rows.map((c) => ({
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
      }));
      const { error } = await sb.from("customers").upsert(recs, { onConflict: "workiz_client_id" });
      if (!error) imported += recs.length;
    }
    if (!resp?.hasMore) return { imported, pages, done: true, nextPage: page };
  }
  return { imported, pages, done: true, nextPage: 99 };
}

async function importOrders(): Promise<{ imported: number; pages: number; done: boolean }> {
  let imported = 0, pages = 0;
  const windows = monthWindows(twelveMonthsAgoISO(), todayISO());
  for (const [from, to] of windows) {
    for (let page = 1; page <= 200; page++) {
      if (outOfTime()) return { imported, pages, done: false };
      const resp = await wget(`/jobs?dateProperty=created&dateOperator=between&date=${from}_${to}&page=${page}&pageSize=100`);
      const rows: any[] = resp?.data || [];
      pages++;
      if (rows.length) {
        // Resolve customer ids in bulk: one query by the Workiz client ids on this page.
        const clientIds = [...new Set(rows.map((j) => j.clientInfo?.clientId).filter(Boolean))];
        const idMap = new Map<string, string>();
        if (clientIds.length) {
          const { data } = await sb.from("customers").select("id,workiz_client_id").in("workiz_client_id", clientIds);
          for (const r of data || []) idMap.set(r.workiz_client_id, r.id);
        }
        const recs = rows.map((jb) => {
          const ci = jb.clientInfo || {};
          const lineItems = Array.isArray(jb.lineItems)
            ? jb.lineItems.map((li: any) => ({ name: li.name, quantity: li.quantity, price: li.price }))
            : [];
          return {
            workiz_job_id: jb.id,
            customer_id: ci.clientId ? (idMap.get(ci.clientId) ?? null) : null,
            scheduled: jb.date ?? null,
            total: jb.totalPrice ?? null,
            line_items: lineItems,
            season: String((jb.date || "").slice(0, 4) || ""),
          };
        });
        const { error } = await sb.from("customer_orders").upsert(recs, { onConflict: "workiz_job_id" });
        if (!error) imported += recs.length;
      }
      if (!resp?.hasMore) break;
    }
  }
  return { imported, pages, done: true };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  START = Date.now(); // reset the time budget for this request
  try {
    const auth = await authStaff(req);
    if (!auth.ok) return json({ ok: false, error: auth.error }, auth.status);

    const body = await req.json().catch(() => ({}));
    const what = body.what || "all"; // "clients" | "orders" | "all" | "probe"

    // Diagnostic 2: how many clients total, how are they reachable?
    if (what === "probe2") {
      // (a) no date filter at all — does Workiz return everyone, paged?
      const noFilter = await wget(`/clients?page=1&pageSize=5`);
      // (b) walk pages with no filter to count how deep we can go / how many exist
      let total = 0, lastPageWithData = 0, hitCap = false;
      for (let page = 1; page <= 120; page++) {
        if (page * 100 >= 10000) { hitCap = true; break; }
        const r = await wget(`/clients?page=${page}&pageSize=100`);
        const n = Array.isArray(r?.data) ? r.data.length : 0;
        total += n;
        if (n > 0) lastPageWithData = page;
        if (!r?.hasMore) break;
      }
      return json({
        ok: true,
        nofilter_works: Array.isArray(noFilter?.data),
        nofilter_count: Array.isArray(noFilter?.data) ? noFilter.data.length : "none",
        nofilter_hasMore: noFilter?.hasMore,
        counted_without_filter: total,
        last_page_with_data: lastPageWithData,
        hit_10k_cap: hitCap,
        oldest_created_sample: noFilter?.data?.[noFilter.data.length - 1]?.created ?? null,
        newest_created_sample: noFilter?.data?.[0]?.created ?? null,
      });
    }

    // Temporary diagnostic: one Workiz call, raw shape back, no DB writes.
    if (what === "probe") {
      // Short, safe window (the most recent monthly chunk) so the probe never trips the 1-year limit.
      const wins = monthWindows(twelveMonthsAgoISO(), todayISO());
      const [from, to] = wins[wins.length - 1];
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

    // Resume support: if a prior run stopped partway through the client pages,
    // the browser sends back start_page to continue where it left off.
    const startPage = Number(body.start_page) || 1;

    let clients = { imported: 0, pages: 0, done: true, nextPage: 99 };
    let orders = { imported: 0, pages: 0, done: true };
    if (what === "all" || what === "clients") clients = await importClients(startPage);
    // Run orders only once clients are fully in AND there's time left; else leave for a re-run.
    if ((what === "all" && clients.done && !outOfTime()) || what === "orders") orders = await importOrders();

    const done = clients.done && orders.done;
    return json({
      ok: true,
      clients_imported: clients.imported,
      orders_imported: orders.imported,
      pages: clients.pages + orders.pages,
      done,
      next_page: clients.done ? null : clients.nextPage, // feed back to continue clients
      note: done ? "Import complete." : "Partial — more to go. Click Import again to continue (safe, no duplicates).",
    });
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});

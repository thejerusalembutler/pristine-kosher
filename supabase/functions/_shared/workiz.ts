// Workiz v2 helpers for job line items (Bearer WORKIZ_API_TOKEN). v2 only — no v1 calls.
// Reprice body field is `price` (checked against UpdateJobLineItemV2Dto in Workiz's OpenAPI spec).

const BASE = "https://api.workiz.com/crm/api/v2";
const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${Deno.env.get("WORKIZ_API_TOKEN")}` });

async function call(method: string, path: string, body?: unknown): Promise<{ ok: boolean; status: number; data: any }> {
  const res = await fetch(`${BASE}${path}`, { method, headers: headers(), body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data: any = text;
  try { data = JSON.parse(text); } catch (_) { /* keep raw text */ }
  if (!res.ok) console.error(`Workiz ${method} ${path} -> ${res.status}`, text.slice(0, 300));
  return { ok: res.ok, status: res.status, data };
}

// GET /jobs/{id}: has lineItems[] (id "JLI-…", name, price), payments[], amountDue, totalPrice, status.
export async function getJob(jobId: string): Promise<any> {
  const r = await call("GET", `/jobs/${jobId}`);
  if (!r.ok) throw new Error(`getJob ${jobId} failed: ${r.status}`);
  return r.data;
}

export async function addLineItem(jobId: string, itemId: string, name: string, price: number): Promise<boolean> {
  return (await call("POST", `/jobs/${jobId}/items`, { items: [{ itemId, name, quantity: 1, price }] })).ok;
}

// Like addLineItem but returns the raw Workiz response (status + data) so callers
// can see WHY an add failed. Omits itemId from the body when it is empty.
export async function addLineItemRaw(
  jobId: string,
  itemId: string,
  name: string,
  price: number,
): Promise<{ ok: boolean; status: number; data: any }> {
  const item: Record<string, unknown> = { name, quantity: 1, price };
  if (itemId) item.itemId = itemId;
  return await call("POST", `/jobs/${jobId}/items`, { items: [item] });
}

export async function removeLineItem(jobId: string, lineItemId: string): Promise<boolean> {
  return (await call("DELETE", `/jobs/${jobId}/items/${lineItemId}`)).ok;
}

export async function setLineItemPrice(jobId: string, lineItemId: string, price: number): Promise<boolean> {
  return (await call("PUT", `/jobs/${jobId}/items/${lineItemId}`, { price })).ok;
}

// Workiz has no hard-delete for jobs; cancelling (status "Canceled", one L) is the
// closest and keeps the job in Workiz history. Returns the call result.
export async function cancelJob(jobId: string): Promise<{ ok: boolean; status: number; data: any }> {
  return await call("PUT", `/jobs/${jobId}`, { status: "Canceled" });
}

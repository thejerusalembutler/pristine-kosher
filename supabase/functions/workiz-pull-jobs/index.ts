// Stage 2 — Pull jobs FROM Workiz into the app (read-only on the Workiz side).
// For each Workiz job:
//   • If it matches a booking (by workiz_job_id): check whether the assigned tech
//     or the schedule changed in Workiz. If so, apply the AI LOCK (per the design) —
//     the app updates its copy and marks ai_locked=true so the optimizer routes around it.
//   • If it has no matching booking (created directly in Workiz): create a booking,
//     using Workiz's own Latitude/Longitude (cost-saver — no Google geocode needed).
//
// Meant to be run on a schedule (pg_cron) and callable manually.
// Workiz read (v2, verified): GET /crm/api/v2/jobs?pageSize=100&page=N
//   Auth: header  Authorization: Bearer <WORKIZ_API_TOKEN>

import { createClient } from "jsr:@supabase/supabase-js@2";

const TOKEN = Deno.env.get("WORKIZ_API_TOKEN")!;
const BASE = "https://api.workiz.com/crm/api/v2";
const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// --- v2 job shape (only the fields we use) ---
type Addr = {
  country?: string; state?: string; city?: string; zipCode?: string;
  address?: string; unit?: string; latitude?: number | null; longitude?: number | null;
};
type WJob = {
  id?: string;                 // "JOB-xxxx" — stable job id (we use this as workiz_job_id)
  uuid?: string;               // short code like "3DRQHH"
  status?: string;
  date?: string;               // "2026-11-11 18:16:12"
  totalPrice?: number;
  amountDue?: number;          // what's still owed; drops as payments are taken in Workiz
  clientInfo?: {
    firstName?: string; lastName?: string;
    email?: string; primaryPhone?: string;
    addressDetails?: Addr;
    serviceArea?: { id?: string; name?: string };   // Workiz auto-assigns this from the address
  };
  team?: { id?: string; name?: string }[];
};

// Workiz v2 pages with pageSize + page. Page through until hasMore is false.
async function fetchWorkizJobs(maxPages = 30): Promise<WJob[]> {
  const PAGE = 100;
  const all: WJob[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const url = `${BASE}/jobs?pageSize=${PAGE}&page=${page}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}` } });
    if (!res.ok) {
      throw new Error(`Workiz ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const data = await res.json();
    const rows: WJob[] = Array.isArray(data?.data) ? data.data : [];
    if (rows.length === 0) break;
    all.push(...rows);
    if (data?.hasMore !== true) break;   // last page
  }
  return all;
}

// The stable id we tie bookings to. Prefer "id" (JOB-xxxx); fall back to uuid.
function jobKey(j: WJob): string | null {
  return j.id || j.uuid || null;
}

// Split "2026-11-11 18:16:12" -> { date:"2026-11-11", time:"18:16" }
function splitDateTime(dt?: string): { date: string | null; time: string | null } {
  if (!dt) return { date: null, time: null };
  const [d, t] = dt.split(" ");
  return { date: d || null, time: t ? t.slice(0, 5) : null };
}
function teamName(j: WJob): string | null {
  return j.team && j.team.length ? (j.team[0].name ?? null) : null;
}
function teamId(j: WJob): string | null {
  return j.team && j.team.length ? (j.team[0].id ?? null) : null;
}

// Find the app worker for a Workiz job. Reliable order:
//  1. match on workiz_tech_id (exact) — the robust way
//  2. fall back to matching by name, and if found, LINK the tech id so future
//     lookups use the reliable path. Returns the app worker id, or null.
async function matchWorker(j: WJob): Promise<string | null> {
  const tid = teamId(j);
  if (tid) {
    const { data: byId } = await sb.from("workers").select("id").eq("workiz_tech_id", tid).maybeSingle();
    if (byId) return byId.id;
  }
  const name = teamName(j);
  if (name) {
    const { data: byName } = await sb.from("workers").select("id,workiz_tech_id").ilike("name", name).maybeSingle();
    if (byName) {
      // self-heal: link the tech id so next time matches by id, not name
      if (tid && !byName.workiz_tech_id) {
        await sb.from("workers").update({ workiz_tech_id: tid }).eq("id", byName.id);
      }
      return byName.id;
    }
  }
  return null;
}

// Map a Workiz job status onto the app's booking status.
// Workiz statuses seen: "Submitted", "Done", "Cancelled", etc.
function mapStatus(workizStatus?: string): string | null {
  const s = (workizStatus || "").toLowerCase();
  if (!s) return null;
  if (s.includes("done") || s.includes("complete")) return "done";
  if (s.includes("cancel")) return "declined";
  if (s.includes("submitted") || s.includes("pending") || s.includes("new")) return "confirmed";
  return null; // unknown status -> leave the app's status alone
}

// Workiz sometimes sends "" (empty string) for a missing number like lat/lng.
// An empty string breaks a numeric DB column, so turn "" / undefined into null,
// and anything else into a real number.
function numOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Build a one-line address from v2's nested addressDetails.
function fullAddress(j: WJob): string {
  const a = j.clientInfo?.addressDetails;
  if (!a) return "";
  return [a.address, a.city, a.state, a.zipCode].filter(Boolean).join(", ");
}

// The Workiz service area (name + id), or nulls if Workiz hasn't assigned one.
function serviceArea(j: WJob): { name: string | null; id: string | null } {
  const sa = j.clientInfo?.serviceArea;
  return { name: sa?.name ?? null, id: sa?.id ?? null };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    const dryRun = body?.dry_run === true;   // report what WOULD happen, write nothing
    const jobs = await fetchWorkizJobs();
    let matched = 0, locked = 0, created = 0, unchanged = 0, skipped = 0;
    const errors: { job: string; error: string }[] = [];

    for (const j of jobs) {
      const key = jobKey(j);
      if (!key) { skipped++; continue; }
      const { date, time } = splitDateTime(j.date);
      const c = j.clientInfo ?? {};
      const a = c.addressDetails ?? {};

      // find a booking already tied to this Workiz job
      const { data: existing } = await sb
        .from("bookings")
        .select("id,service_date,time_slot,assigned_worker_id,ai_locked,status,workiz_collected,workiz_extra_paid,service_area,service_area_id")
        .eq("workiz_job_id", key)
        .maybeSingle();

      if (existing) {
        matched++;

        // --- Reverse payment sync: detect a payment taken IN Workiz ---
        // Workiz's "collected so far" = total price minus what's still due.
        // If that rises above what we last saw, someone recorded a payment in Workiz.
        const total = Number(j.totalPrice ?? 0);
        const due = Number(j.amountDue ?? 0);
        const workizCollectedNow = total - due;
        const lastSeen = Number(existing.workiz_collected ?? 0);
        if (!dryRun && workizCollectedNow > lastSeen + 0.005) {
          const delta = workizCollectedNow - lastSeen;        // the new payment amount
          await sb.from("bookings").update({
            workiz_collected: workizCollectedNow,
            workiz_extra_paid: Number(existing.workiz_extra_paid ?? 0) + delta,
          }).eq("id", existing.id);
        } else if (!dryRun && Math.abs(workizCollectedNow - lastSeen) > 0.005) {
          // collected went down (refund/adjustment) — just keep the baseline current
          await sb.from("bookings").update({ workiz_collected: workizCollectedNow }).eq("id", existing.id);
        }
        // Keep the service area in step with Workiz (Workiz assigns it from the
        // address). This runs every sync, even when nothing else changed, so the
        // area backfills onto older jobs on their next sweep.
        const sa = serviceArea(j);
        if (!dryRun && sa.name && (sa.name !== (existing.service_area ?? null) || sa.id !== (existing.service_area_id ?? null))) {
          await sb.from("bookings").update({ service_area: sa.name, service_area_id: sa.id }).eq("id", existing.id);
        }

        // did the schedule change in Workiz vs. what the app has?
        const scheduleChanged =
          (date && date !== (existing.service_date ?? null)) ||
          (time && time !== (existing.time_slot ?? null));

        // did the tech change? match Workiz tech (by id, then name) -> app worker
        let workerChanged = false, appWorkerId: string | null = existing.assigned_worker_id ?? null;
        const matchedId = await matchWorker(j);
        if (matchedId && matchedId !== existing.assigned_worker_id) { workerChanged = true; appWorkerId = matchedId; }

        // did the status change in Workiz? (e.g. marked "Done")
        const newStatus = mapStatus(j.status);
        const statusChanged = newStatus !== null && newStatus !== (existing.status ?? null);

        if (scheduleChanged || workerChanged || statusChanged) {
          const reason = [scheduleChanged ? "schedule" : null, workerChanged ? "worker" : null, statusChanged ? "status" : null]
            .filter(Boolean).join("+");
          if (!dryRun) {
            const patch: Record<string, unknown> = {
              service_date: date ?? existing.service_date,
              time_slot: time ?? existing.time_slot,
              assigned_worker_id: appWorkerId,
            };
            if (statusChanged) patch.status = newStatus;
            // schedule/worker edits lock the job; a pure status change (e.g. "Done") does NOT
            // need to lock it, but if it was already locked we leave it locked.
            if (scheduleChanged || workerChanged) {
              patch.ai_locked = true;
              patch.ai_locked_reason = `workiz-edit: ${reason}`;
            }
            await sb.from("bookings").update(patch).eq("id", existing.id);
          }
          locked++;
        } else {
          unchanged++;
        }
      } else {
        // job created directly in Workiz — bring it into the app.
        // Use Workiz's own lat/lng (cost-saver: skip Google geocoding).
        created++;
        if (dryRun) continue;

        const importWorkerId = await matchWorker(j);
        const importStatus = mapStatus(j.status) ?? "new";

        const { error: insErr } = await sb.from("bookings").insert({
          status: importStatus,
          assigned_worker_id: importWorkerId,
          customer_name: `${c.firstName ?? ""} ${c.lastName ?? ""}`.trim() || "Workiz customer",
          phone: c.primaryPhone ?? null,
          email: c.email ?? null,
          address: fullAddress(j),
          service_date: date,
          time_slot: time,
          estimate: numOrNull(j.totalPrice),
          lat: numOrNull(a.latitude),
          lng: numOrNull(a.longitude),
          service_area: serviceArea(j).name,
          service_area_id: serviceArea(j).id,
          workiz_job_id: key,
          workiz_sync_status: "synced",
          workiz_synced_at: new Date().toISOString(),
          ai_locked: true,                 // came from Workiz -> respect it
          ai_locked_reason: "created-in-workiz",
        });
        // Don't silently swallow a failed insert — count it and remember why.
        if (insErr) {
          created--;                        // it did NOT actually get created
          errors.push({ job: key, error: insErr.message });
        }
      }
    }

    return json({ ok: true, pulled: jobs.length, matched, locked, unchanged, created, skipped, errors });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});

function json(x: unknown, s = 200) {
  return new Response(JSON.stringify(x), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
}

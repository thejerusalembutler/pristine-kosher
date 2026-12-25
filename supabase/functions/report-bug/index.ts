// Receives a bug/question report from the admin "Report / Ask" button.
// ANY signed-in backend user (staff or worker) may file one. We:
//   1. Save it to bug_reports (server-side with service role, so it ALWAYS
//      saves even if the caller's RLS/role is odd), and
//   2. Fire a staff alert via push-notify (fire-and-forget; a failed ping must
//      never lose the report).
//
// Called from the browser with the anon key + the user's bearer token. We read
// the caller's identity from their token so "reporter" is trustworthy and can't
// be spoofed by the posted body.
//
// Deploy with --no-verify-jwt: we authenticate the user ourselves against the
// Auth API (a worker token is still a valid user; we just record it).

import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") || "";
const FN_BASE = Deno.env.get("PUBLIC_FN_BASE") || "";
const INTERNAL_SECRET = Deno.env.get("CRON_SECRET") || "";

const sb = createClient(SUPABASE_URL, SERVICE_KEY);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (x: unknown, s = 200) =>
  new Response(JSON.stringify(x), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (v: unknown, max = 4000) => {
  const s = (v == null ? "" : String(v)).trim();
  return s.length ? s.slice(0, max) : null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);

  try {
    const b = await req.json();
    const body = clean(b.body);
    if (!body) return json({ ok: false, error: "empty report" }, 400);

    // ---- Identify the caller from their bearer token (don't trust the body) ----
    let reporter: string | null = null;
    let isWorker = false;
    const authz = req.headers.get("Authorization") || "";
    const token = authz.toLowerCase().startsWith("bearer ") ? authz.slice(7) : "";
    if (token && token !== ANON_KEY) {
      try {
        const ures = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
          headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` },
        });
        if (ures.ok) {
          const u = await ures.json();
          reporter = u?.email || null;
          // Worker logins carry a flag in app_metadata (same signal is_worker() uses).
          const meta = u?.app_metadata || {};
          isWorker = !!(meta.is_worker || meta.worker || (u?.user_metadata?.is_worker));
        }
      } catch (_) { /* fall through: anonymous report still saves */ }
    }

    const kind = clean(b.kind) === "question" ? "question" : "bug";
    const screen = clean(b.screen, 60);
    const page_url = clean(b.page_url, 500);
    const user_agent = clean(b.user_agent, 400);

    // ---- 1. Save (must not fail silently) ----
    const { data: row, error } = await sb.from("bug_reports").insert({
      reporter, is_worker: isWorker, screen, kind, body, page_url, user_agent,
    }).select("id").single();
    if (error) return json({ ok: false, error: error.message }, 500);

    // ---- 2. Alert staff (fire-and-forget) ----
    try {
      if (FN_BASE && INTERNAL_SECRET) {
        const who = reporter || (isWorker ? "a worker" : "someone");
        const label = kind === "question" ? "Question" : "Bug report";
        fetch(`${FN_BASE}/push-notify`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-internal-secret": INTERNAL_SECRET },
          body: JSON.stringify({
            kind: "lead", // reuse the lead phrasing/style; it's a staff ping either way
            from: "",
            name: `${label} from ${who}`,
            preview: (screen ? `[${screen}] ` : "") + body,
          }),
        }).catch(() => {});
      }
    } catch (_) { /* never fail the report on alerting */ }

    return json({ ok: true, id: row?.id });
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});

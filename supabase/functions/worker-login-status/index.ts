// Staff-only: report each worker's real LOGIN status from Supabase Auth.
// A worker is "invited" the moment their account is created (user_id is set on
// the workers row immediately), but that does NOT mean they can log in yet.
// The one UNAMBIGUOUS proof that a login works is last_sign_in_at: if they have
// ever signed in, the login is real and set up. (email_confirmed_at timing is
// version-dependent for invited users, so we do not rely on it — it can be set
// at invite time, which would falsely read as "active".) This reads Auth
// server-side (service role) and returns, per worker, a trustworthy status.
//
// Returns: { ok: true, statuses: { [worker_id]: { state, last_sign_in } } }
//   state: "active" (has signed in at least once) | "invited" (not yet) | "none" (no login record)

import { createClient } from "jsr:@supabase/supabase-js@2";
import { authStaff } from "../_shared/auth.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const sb = createClient(SUPABASE_URL, SERVICE_KEY);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    // staff only — this exposes login data for the whole team
    const auth = await authStaff(req);
    if (!auth.ok) return json({ error: auth.error }, auth.status);

    // every worker that has a login record linked
    const { data: workers, error: wErr } = await sb
      .from("workers")
      .select("id,user_id")
      .not("user_id", "is", null);
    if (wErr) return json({ error: wErr.message }, 500);

    const statuses: Record<string, { state: string; last_sign_in: string | null }> = {};

    for (const w of workers || []) {
      try {
        const { data, error } = await sb.auth.admin.getUserById(w.user_id as string);
        const u = data?.user;
        if (error || !u) {
          statuses[w.id] = { state: "none", last_sign_in: null };
          continue;
        }
        // Unambiguous proof the login works: they have signed in at least once.
        const hasSignedIn = !!u.last_sign_in_at;
        statuses[w.id] = {
          state: hasSignedIn ? "active" : "invited",
          last_sign_in: u.last_sign_in_at ?? null,
        };
      } catch (_) {
        statuses[w.id] = { state: "none", last_sign_in: null };
      }
    }

    return json({ ok: true, statuses });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

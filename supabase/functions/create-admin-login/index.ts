// Securely create an ADMIN (office staff) login and email them an invite to set a
// password. Unlike create-worker-login, this:
//   (1) creates NO row in `workers` — so is_worker() stays false and the account
//       gets the ADMIN panel, not the worker app; and
//   (2) REQUIRES the caller to be a signed-in office admin (is_phone_admin()),
//       because an admin login is powerful. create-worker-login is intentionally
//       open; this one must not be.
//
// Called from admin.html when a staff member approves an ADMIN applicant.

import { createClient } from "jsr:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

// Service-role client: used only AFTER the caller is confirmed to be a staff admin.
const admin = createClient(SUPABASE_URL, SERVICE_KEY);

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    // --- Gate: the caller must be a signed-in office admin ---
    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ error: "sign in required" }, 401);

    // Resolve the caller from their token.
    const caller = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: userData, error: uErr } = await caller.auth.getUser();
    if (uErr || !userData?.user) return json({ error: "sign in required" }, 401);
    const callerId = userData.user.id;

    // Confirm the caller is an office admin (staff_phones.is_admin) AND not a worker.
    const { data: sp } = await admin
      .from("staff_phones").select("is_admin").eq("user_id", callerId).maybeSingle();
    const { data: wk } = await admin
      .from("workers").select("id").eq("user_id", callerId).maybeSingle();
    if (!sp?.is_admin || wk) return json({ error: "office admin only" }, 403);

    // --- Create the admin login (invite; NO worker row) ---
    const { email, name } = await req.json();
    if (!email) return json({ error: "email required" }, 400);

    const { data: invited, error: iErr } = await admin.auth.admin.inviteUserByEmail(email, {
      data: { role: "admin", full_name: name || null },
      redirectTo: "https://pristinekosher.com/set-password.html",
    });
    if (iErr) return json({ error: iErr.message }, 400);

    // Deliberately no workers insert, and no worker link of any kind.
    return json({ ok: true, email, invited: true, user_id: invited?.user?.id ?? null });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status, headers: { ...cors, "Content-Type": "application/json" },
  });
}

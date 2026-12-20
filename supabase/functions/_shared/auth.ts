// Who is calling an edge function with a worker login? Returns the workers row id, or an error + HTTP status.
import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

export async function authWorker(req: Request): Promise<
  { ok: true; workerId: string } | { ok: false; status: number; error: string }
> {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await sb.auth.getUser(token);
  if (!u?.user) return { ok: false, status: 401, error: "Please log in again." };
  const { data: worker } = await sb.from("workers").select("id").eq("user_id", u.user.id).maybeSingle();
  if (!worker) return { ok: false, status: 403, error: "Only workers can use this." };
  return { ok: true, workerId: worker.id };
}

// Who is calling with a STAFF login? Staff = an authenticated user who is NOT a worker.
// Mirrors the admin page's is_worker() gate, enforced server-side.
export async function authStaff(req: Request): Promise<
  { ok: true; userId: string; email: string | null } | { ok: false; status: number; error: string }
> {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u } = await sb.auth.getUser(token);
  if (!u?.user) return { ok: false, status: 401, error: "Please log in again." };
  const { data: worker } = await sb.from("workers").select("id").eq("user_id", u.user.id).maybeSingle();
  if (worker) return { ok: false, status: 403, error: "Workers cannot use the office undo." };
  return { ok: true, userId: u.user.id, email: u.user.email ?? null };
}

// Secure recording proxy. The dashboard calls this (staff-gated) with a
// RecordingSid; we look up the call row, fetch the audio FROM TWILIO using the
// server-side account credentials, and stream it back. The Twilio media URL and
// credentials are never exposed to the browser, and only a signed-in staff user
// can listen (authStaff). JWT verification stays ON for this function.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { authStaff } from "../_shared/auth.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const SID = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
const TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
function err(b: unknown, s: number) {
  return new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET") return err({ error: "GET only" }, 405);
  if (!SID || !TOKEN) return err({ error: "not configured" }, 503);

  const auth = await authStaff(req);
  if (!auth.ok) return err({ error: auth.error }, auth.status);

  const sid = new URL(req.url).searchParams.get("sid") || "";
  if (!sid) return err({ error: "sid required" }, 400);

  // Only allow recordings we actually logged (prevents arbitrary SID fetches).
  const { data: row } = await sb.from("calls").select("recording_sid").eq("recording_sid", sid).maybeSingle();
  if (!row) return err({ error: "unknown recording" }, 404);

  // Fetch the media from Twilio with account auth. .mp3 is broadly playable.
  const url = `https://api.twilio.com/2010-04-01/Accounts/${SID}/Recordings/${encodeURIComponent(sid)}.mp3`;
  const tw = await fetch(url, { headers: { Authorization: "Basic " + btoa(`${SID}:${TOKEN}`) } });
  if (!tw.ok) return err({ error: "recording fetch failed" }, 502);

  // Stream back to the authenticated staff client. Not cached publicly.
  return new Response(tw.body, {
    status: 200,
    headers: { ...cors, "Content-Type": "audio/mpeg", "Cache-Control": "private, no-store" },
  });
});

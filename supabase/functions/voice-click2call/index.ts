// "Ring my cell first, then connect" click-to-call. Staff-gated (JWT). Uses the
// Twilio REST API to originate a call TO the signed-in staff member's cell; when
// they answer, Twilio fetches voice-outbound TwiML which plays the notice and
// dials the customer (recording both legs). So the staff member talks on their
// real phone instead of the browser.
//
// Body: { to: "<customer number>" }. The staff cell is read from staff_phones
// for the authenticated user (never trusted from the client).
import { createClient } from "jsr:@supabase/supabase-js@2";
import { authStaff } from "../_shared/auth.ts";
import { e164 } from "../_shared/sms-util.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const SID = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
const TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const FROM = Deno.env.get("TWILIO_FROM_NUMBER") || "";
const FN_BASE = Deno.env.get("PUBLIC_FN_BASE") || "";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function json(b: unknown, s = 200) {
  return new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!SID || !TOKEN || !FROM || !FN_BASE) return json({ error: "Calling is not fully configured." }, 503);

  const auth = await authStaff(req);
  if (!auth.ok) return json({ error: auth.error }, auth.status);

  let body: any = {};
  try { body = await req.json(); } catch (_) { /* */ }
  const customer = e164(String(body.to || ""));
  if (!customer) return json({ error: "A customer number is required." }, 400);

  // The staff member's own cell (from their row — not client-supplied).
  const { data: sp } = await sb.from("staff_phones").select("cell").eq("user_id", auth.userId).maybeSingle();
  const cell = e164(sp?.cell || "");
  if (!cell) return json({ error: "Set your cell number first (Phone settings)." }, 400);

  // Originate a call to the staff cell. When answered, Twilio GETs voice-outbound
  // (same TwiML the browser uses) with To=<customer> so the customer leg gets the
  // notice and recording, and the two legs bridge.
  const url = `https://api.twilio.com/2010-04-01/Accounts/${SID}/Calls.json`;
  // Pass the customer as a CUSTOM query param, NOT "To". Twilio POSTs this URL when
  // the staff cell answers, and its POST body carries a standard "To" field equal to
  // the STAFF CELL (the leg being executed). If we named our param "To", that form
  // field would override it and voice-outbound would dial the cell again instead of
  // the customer. "Customer" cannot collide with Twilio's reserved params.
  const twimlUrl = `${FN_BASE}/voice-outbound?Customer=${encodeURIComponent(customer)}`;
  const form = new URLSearchParams({ To: cell, From: FROM, Url: twimlUrl, Method: "POST" });
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: "Basic " + btoa(`${SID}:${TOKEN}`), "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString(),
  });
  if (!res.ok) {
    let msg = "Could not start the call.";
    try { const d = await res.json(); msg = d.message || msg; } catch (_) { /* */ }
    return json({ error: msg }, 502);
  }

  // Record WHO placed this outbound call, keyed by the new call's SID. The
  // voice-status webhook later upserts the same row (status/duration/recording)
  // by call_sid, so we seed the placer's name now while we know who it is.
  try {
    const created = await res.json();
    const sid = created?.sid as string | undefined;
    if (sid) {
      const email = (auth.email as string) || null;
      let name: string | null = null;
      try {
        const { data: u } = await sb.auth.admin.getUserById(auth.userId);
        name = (u?.user?.user_metadata?.full_name as string) ||
               (u?.user?.user_metadata?.name as string) || null;
      } catch (_) { /* name optional */ }
      if (!name && email) name = email.split("@")[0];
      await sb.from("calls").upsert(
        { call_sid: sid, direction: "out", answered_by_email: email, answered_by_name: name, answered_how: "cell" },
        { onConflict: "call_sid" },
      );
    }
  } catch (_) { /* best effort — never fail the call for a log write */ }

  return json({ ok: true });
});

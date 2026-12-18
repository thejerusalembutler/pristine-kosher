// Worker phone-CONTROL verification. Two actions, both for the logged-in worker's
// OWN number (worker derived from the JWT, never client-supplied):
//   issue  -> generate a 6-digit code, store ONLY its keyed HMAC digest, Twilio-
//             text the code to that number, enforce abuse quota.
//   check  -> compare a submitted code to the stored digest (constant time),
//             enforce expiry + lockout + quota, and on success stamp
//             phone_verified_at + phone_verified_e164 = the current number.
//
// SAFETY:
//  * The raw code is NEVER stored; only HMAC_SHA256(secret, worker|e164|code).
//    A bare hash of 6 digits is brute-forceable from a DB leak; the keyed digest
//    is useless without PHONE_VERIFY_SECRET.
//  * All proof/challenge writes go through the service role (the DB guard trigger
//    rejects any other role touching those columns).
//  * Fail closed: no secret, over quota, expired, or locked out -> no verify, and
//    issue sends no SMS.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { authWorker } from "../_shared/auth.ts";
import { e164 } from "../_shared/sms-util.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const sb = createClient(SUPABASE_URL, SERVICE_KEY);

const VERIFY_SECRET = Deno.env.get("PHONE_VERIFY_SECRET") || "";
const TW_SID = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
const TW_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const TW_FROM = Deno.env.get("TWILIO_FROM_NUMBER") || "";
// A2P 10DLC: when set, route via the approved Messaging Service; else use TW_FROM.
const TW_MSG_SVC = Deno.env.get("TWILIO_MESSAGING_SERVICE_SID") || "";
// Base URL for Twilio's REST API. Defaults to the real endpoint in production;
// overridable (e.g. to a local mock) so the handler can be exercised without
// sending real texts. Not a secret.
const TW_BASE = Deno.env.get("TWILIO_BASE_URL") || "https://api.twilio.com";

// quota: a few issues/checks per hour, per worker AND per destination number.
const WINDOW = "1 hour";
const ISSUE_PER_WORKER = 5, ISSUE_PER_DEST = 5;
const CHECK_PER_WORKER = 10, CHECK_PER_DEST = 10;
const CODE_TTL_MIN = 10;
const MAX_TRIES = 5;

// CORS: the worker portal calls this from the browser (cross-origin), so we must
// answer the preflight OPTIONS and echo Access-Control headers on every response.
// Without this the browser blocks the POST and fetch() rejects (button hangs).
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

function sixDigits(): string {
  // crypto RNG, uniform over 000000..999999
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(buf[0] % 1_000_000).padStart(6, "0");
}

async function digest(workerId: string, dest: string, code: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(VERIFY_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const msg = new TextEncoder().encode(`${workerId}|${dest}|${code}`);
  const sig = await crypto.subtle.sign("HMAC", key, msg);
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function constTimeEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function reserveQuota(workerId: string, dest: string, kind: string,
  perWorker: number, perDest: number): Promise<boolean> {
  const { data, error } = await sb.rpc("quota_reserve_atomic", {
    p_worker: workerId, p_e164: dest, p_kind: kind,
    p_worker_limit: perWorker, p_dest_limit: perDest, p_window: WINDOW,
  });
  if (error) return false;            // fail closed
  return data === true;
}

async function twilioSend(to: string, body: string): Promise<boolean> {
  if (!TW_SID || !TW_TOKEN || (!TW_FROM && !TW_MSG_SVC)) return false;
  const params: Record<string, string> = { To: to, Body: body };
  if (TW_MSG_SVC) params.MessagingServiceSid = TW_MSG_SVC;   // prefer approved service
  else params.From = TW_FROM;
  const res = await fetch(`${TW_BASE}/2010-04-01/Accounts/${TW_SID}/Messages.json`, {
    method: "POST",
    headers: {
      "Authorization": "Basic " + btoa(`${TW_SID}:${TW_TOKEN}`),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(params).toString(),
  });
  return res.ok;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const auth = await authWorker(req);
  if (!auth.ok) return json({ error: auth.error }, auth.status);
  const workerId = auth.workerId;

  let body: any = {};
  try { body = await req.json(); } catch (_) { /* empty */ }
  const action = body.action;

  // The worker's number is read from the DB (their own row) — never trusted from
  // the client. We verify the exact stored number.
  const { data: w } = await sb.from("workers").select("phone").eq("id", workerId).maybeSingle();
  const dest = e164(w?.phone || "");
  if (!dest) return json({ error: "No valid phone number on file. Ask the office to set it." }, 400);

  if (!VERIFY_SECRET) {
    // Fail closed: nothing issued, nothing checked, no SMS.
    return json({ error: "Verification is not configured yet." }, 503);
  }

  if (action === "issue") {
    if (!(await reserveQuota(workerId, dest, "issue", ISSUE_PER_WORKER, ISSUE_PER_DEST))) {
      return json({ error: "Too many attempts. Try again later." }, 429);
    }
    const code = sixDigits();
    const dg = await digest(workerId, dest, code);
    const { error: upErr } = await sb.from("workers").update({
      phone_verify_hash: dg,
      phone_verify_expires: new Date(Date.now() + CODE_TTL_MIN * 60_000).toISOString(),
      phone_verify_tries: 0,
    }).eq("id", workerId);
    if (upErr) return json({ error: "Could not start verification." }, 500);

    const sent = await twilioSend(dest, `Pristine Kosher verification code: ${code}. Expires in ${CODE_TTL_MIN} minutes.`);
    if (!sent) return json({ error: "Could not send the code. Try again." }, 502);
    return json({ ok: true, sent_to_last4: dest.slice(-4) });
  }

  if (action === "check") {
    if (!(await reserveQuota(workerId, dest, "check", CHECK_PER_WORKER, CHECK_PER_DEST))) {
      return json({ error: "Too many attempts. Try again later." }, 429);
    }
    const code = String(body.code || "").replace(/\D/g, "");
    if (code.length !== 6) return json({ error: "Enter the 6-digit code." }, 400);

    const { data: row } = await sb.from("workers")
      .select("phone_verify_hash,phone_verify_expires,phone_verify_tries")
      .eq("id", workerId).maybeSingle();
    if (!row?.phone_verify_hash || !row.phone_verify_expires) {
      return json({ error: "No active code. Request a new one." }, 400);
    }
    if (new Date(row.phone_verify_expires).getTime() < Date.now()) {
      return json({ error: "Code expired. Request a new one." }, 400);
    }
    if ((row.phone_verify_tries || 0) >= MAX_TRIES) {
      return json({ error: "Too many wrong tries. Request a new code." }, 429);
    }

    const expect = await digest(workerId, dest, code);
    if (!constTimeEq(expect, row.phone_verify_hash)) {
      await sb.from("workers").update({ phone_verify_tries: (row.phone_verify_tries || 0) + 1 }).eq("id", workerId);
      return json({ error: "Incorrect or expired code." }, 400);
    }

    // Success: one-time consume the challenge and stamp proof for the CURRENT number.
    const { error: okErr } = await sb.from("workers").update({
      phone_verified_at: new Date().toISOString(),
      phone_verified_e164: dest,
      phone_verify_hash: null,
      phone_verify_expires: null,
      phone_verify_tries: 0,
    }).eq("id", workerId);
    if (okErr) return json({ error: "Could not save verification." }, 500);
    return json({ ok: true, verified: true });
  }

  return json({ error: "Unknown action." }, 400);
});

// Mint a short-lived Twilio Voice access token for a signed-in STAFF member, so
// the admin page's Twilio Voice JS SDK can place/receive browser calls.
//
// Requires (Supabase secrets):
//   TWILIO_ACCOUNT_SID        - AC... (already set)
//   TWILIO_API_KEY_SID        - SK... (NEW: create an API Key in Twilio console)
//   TWILIO_API_KEY_SECRET     - the API Key's secret (NEW; shown once at creation)
//   TWILIO_TWIML_APP_SID      - AP... (NEW: create a TwiML App; its Voice URL
//                               points at the voice-outbound function)
//
// Fail closed: if any secret is missing, returns 503 and no token.
import { authStaff } from "../_shared/auth.ts";

const ACCOUNT_SID = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
const API_KEY_SID = Deno.env.get("TWILIO_API_KEY_SID") || "";
const API_KEY_SECRET = Deno.env.get("TWILIO_API_KEY_SECRET") || "";
const TWIML_APP_SID = Deno.env.get("TWILIO_TWIML_APP_SID") || "";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function json(b: unknown, s = 200) {
  return new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
}

// --- minimal JWT (HS256) for a Twilio Voice Access Token with a VoiceGrant ---
function b64url(bytes: Uint8Array): string {
  let s = btoa(String.fromCharCode(...bytes));
  return s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function b64urlStr(str: string): string { return b64url(new TextEncoder().encode(str)); }

async function hs256(data: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return b64url(new Uint8Array(sig));
}

async function voiceAccessToken(identity: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const ttl = 3600; // 1 hour
  const header = { alg: "HS256", typ: "JWT", cty: "twilio-fpa;v=1" };
  const payload = {
    jti: `${API_KEY_SID}-${now}`,
    iss: API_KEY_SID,
    sub: ACCOUNT_SID,
    iat: now,
    exp: now + ttl,
    grants: {
      identity,
      voice: {
        incoming: { allow: true },
        outgoing: { application_sid: TWIML_APP_SID },
      },
    },
  };
  const signingInput = `${b64urlStr(JSON.stringify(header))}.${b64urlStr(JSON.stringify(payload))}`;
  const sig = await hs256(signingInput, API_KEY_SECRET);
  return `${signingInput}.${sig}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!ACCOUNT_SID || !API_KEY_SID || !API_KEY_SECRET || !TWIML_APP_SID) {
    return json({ error: "Voice calling is not configured yet." }, 503);
  }
  // Staff only. authStaff validates the JWT and that the user is NOT a worker.
  const auth = await authStaff(req);
  if (!auth.ok) return json({ error: auth.error }, auth.status);
  // Identity used by the Voice SDK; stable per staff user so inbound can ring them.
  const identity = `staff_${auth.userId}`;
  const token = await voiceAccessToken(identity);
  return json({ token, identity });
});

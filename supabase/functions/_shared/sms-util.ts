// Pure helpers shared by inbound SMS handling and pay notifications.
// No network, no Deno APIs except crypto (for the Twilio signature) — kept
// here so they can be unit-tested with a plain JS engine.

// ---- "today" in the business's local time (Far Rockaway, NY) ----
// service_date is stored as a plain YYYY-MM-DD with no timezone. A worker
// texting at 11pm ET on the 5th must get the 5th, not the 6th (which a naive
// UTC new Date() would give). We format "now" in America/New_York and read the
// y-m-d parts back. tz is a parameter so tests can pin a zone.
export function localDateYMD(now: Date, tz = "America/New_York"): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}`;
}

// ---- phone normalization to E.164 (US) ----
export function e164(phone: string): string {
  const d = (phone || "").replace(/[^0-9]/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d.startsWith("1")) return "+" + d;
  return d ? "+" + d : "";
}

// ---- recognize the inbound keyword; null if it isn't a schedule request ----
// Only an exact JOBS / TODAY (any case, surrounding whitespace ok). We do NOT
// match substrings so "no jobs today thanks" is a normal message, not a command.
export function scheduleKeyword(body: string): "today" | null {
  const t = (body || "").trim().toLowerCase();
  if (t === "jobs" || t === "today") return "today";
  return null;
}

// ---- XML escaping for TwiML <Message> bodies ----
// Twilio's TwiML is XML; an unescaped & or < from a customer name or address
// would break the response. Order matters: & first.
export function xmlEscape(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// ---- split a long body into SMS-sized chunks ----
// Carriers segment automatically, but very long bodies can be rejected or
// truncated. We split on line boundaries, never mid-line, at <= limit chars,
// and tag "(1/3)" so the worker knows order. Twilio sends one <Message> per
// chunk. limit default 1500 leaves room for the tag under the 1600 practical cap.
export function chunkMessage(body: string, limit = 1500): string[] {
  const lines = String(body ?? "").split("\n");
  const chunks: string[] = [];
  let cur = "";
  for (const line of lines) {
    const piece = cur ? cur + "\n" + line : line;
    if (piece.length <= limit) { cur = piece; continue; }
    if (cur) chunks.push(cur);
    // a single line longer than the limit is hard-split
    if (line.length > limit) {
      for (let i = 0; i < line.length; i += limit) chunks.push(line.slice(i, i + limit));
      cur = "";
    } else {
      cur = line;
    }
  }
  if (cur) chunks.push(cur);
  if (chunks.length <= 1) return chunks.length ? chunks : [""];
  const n = chunks.length;
  return chunks.map((c, i) => `(${i + 1}/${n}) ${c}`);
}

// ---- build the TwiML response for zero or more message bodies ----
export function twiml(messages: string[]): string {
  const body = messages.map((m) => `<Message>${xmlEscape(m)}</Message>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;
}

// ---- Twilio request signature (X-Twilio-Signature) ----
// Twilio signs: the full URL + every POSTed param sorted by key and concatenated
// key+value, HMAC-SHA1 with the account auth token, base64. We recompute and
// compare in constant time. Async because it uses WebCrypto (available in Deno
// and modern engines).
export async function twilioSignatureValid(
  authToken: string, url: string, params: Record<string, string>, given: string,
): Promise<boolean> {
  if (!authToken || !given) return false;
  const keys = Object.keys(params).sort();
  let data = url;
  for (const k of keys) data += k + params[k];
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(authToken), { name: "HMAC", hash: "SHA-1" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  const b64 = base64(new Uint8Array(sig));
  return timingSafeEqual(b64, given);
}

function base64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  // btoa exists in Deno and browsers; engines without it pass a shim via globalThis.
  return (globalThis as any).btoa(bin);
}

// constant-time string compare so a wrong signature can't be guessed by timing
export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Reconstruct the PUBLIC URL Twilio signed against. Behind the Supabase edge
// proxy, req.url can carry an internal host; Twilio signs the external URL, so
// signature validation must use the forwarded scheme/host. Used by every public
// Twilio webhook (sms-incoming, voice-*).
export function publicUrl(req: Request): string {
  const u = new URL(req.url);
  const proto = req.headers.get("x-forwarded-proto");
  const host = req.headers.get("x-forwarded-host") || req.headers.get("host");
  if (proto) u.protocol = proto + ":";
  if (host) u.host = host;
  return u.toString();
}

// Build the exact PUBLIC URL Twilio hashed, from the KNOWN function base instead
// of trusting the proxy. Behind the Supabase edge proxy, x-forwarded-host is null
// and the /functions/v1 path prefix is stripped, so publicUrl(req) rebuilds the
// wrong string and every signature fails. Twilio signs the URL it was configured
// with: `<fnBase>/<fnName>` plus the original query string (which DOES survive in
// req.url — only the host/path are rewritten). fnBase is PUBLIC_FN_BASE, e.g.
// https://<ref>.supabase.co/functions/v1 (no trailing slash).
export function twilioWebhookUrl(req: Request, fnName: string, fnBase: string): string {
  const qs = new URL(req.url).search; // "" or "?To=..."; preserved exactly
  return `${fnBase}/${fnName}${qs}`;
}

// Single gate for every public Twilio webhook. FAILS CLOSED: a missing auth token,
// a missing signature header, or a signature that does not match all reject. There
// is no "skip the check when unconfigured" path — an unconfigured webhook is a
// closed webhook, not an open one.
export async function requireTwilioSignature(
  opts: { authToken: string; url: string; params: Record<string, string>; signature: string },
): Promise<boolean> {
  if (!opts.authToken || !opts.signature) return false;
  return twilioSignatureValid(opts.authToken, opts.url, opts.params, opts.signature);
}

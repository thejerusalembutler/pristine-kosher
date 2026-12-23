// INTERNAL function: send a Web Push notification to every on-duty staff member
// when a customer texts Pristine. Called fire-and-forget by sms-incoming.
//
// NOT a public webhook and NOT called by browsers. Protected by an internal
// shared secret (CRON_SECRET, reused) in the x-internal-secret header. If the
// secret is missing/wrong, returns 401 and sends nothing.
//
// Web Push = VAPID (a signed JWT proving it's us) + an AES-GCM-encrypted payload
// (aes128gcm content-encoding, RFC 8291). Implemented here with WebCrypto so we
// pull in no npm dependency.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { buildPushRequest } from "../_shared/webpush.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC_KEY") || "";
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY") || "";
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") || "mailto:info@pristinekosher.com";
const INTERNAL_SECRET = Deno.env.get("CRON_SECRET") || "";
// Twilio, for the text-to-cell fallback alert (works on any phone, unlike iPhone
// web push). Same Messaging Service / from-number as all other outbound texts.
const TW_SID = Deno.env.get("TWILIO_ACCOUNT_SID") || "";
const TW_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN") || "";
const TW_FROM = Deno.env.get("TWILIO_FROM_NUMBER") || "";
const TW_MSG_SERVICE = Deno.env.get("TWILIO_MESSAGING_SERVICE_SID") || "";

function json(b: unknown, s = 200) {
  return new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
}
function e164(phone: string): string {
  const d = (phone || "").replace(/[^0-9]/g, "");
  if (d.length === 10) return "+1" + d;
  if (d.length === 11 && d.startsWith("1")) return "+" + d;
  return d ? "+" + d : "";
}
// Send one Twilio SMS to a staff cell. Self-contained (no customer-inbox logging —
// this is an internal alert, not a customer message).
async function sendStaffSms(to: string, body: string): Promise<{ ok: boolean; status: number }> {
  if (!TW_SID || !TW_TOKEN) return { ok: false, status: 0 };
  const params: Record<string, string> = { To: to, Body: body };
  if (TW_MSG_SERVICE) params.MessagingServiceSid = TW_MSG_SERVICE;
  else if (TW_FROM) params.From = TW_FROM;
  else return { ok: false, status: 0 };
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${TW_SID}/Messages.json`, {
    method: "POST",
    headers: { Authorization: `Basic ${btoa(`${TW_SID}:${TW_TOKEN}`)}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  return { ok: res.ok, status: res.status };
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  // Internal-only: require the shared secret.
  if (!INTERNAL_SECRET || req.headers.get("x-internal-secret") !== INTERNAL_SECRET) {
    return json({ error: "unauthorized" }, 401);
  }
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return json({ error: "push not configured" }, 503);

  let input: { from?: string; name?: string; preview?: string; kind?: string } = {};
  try { input = await req.json(); } catch (_) { /* empty */ }
  const isLead = input.kind === "lead";
  const who = (input.name && input.name.trim()) || input.from || (isLead ? "New lead" : "Unknown number");
  const preview = (input.preview || "").slice(0, 120);
  // Phrase the on-screen notification + its deep link per kind.
  const pushBody = isLead ? `${who} — ${preview}` : `${who}: ${preview}`;
  const payload = JSON.stringify({
    title: "Pristine Kosher",
    body: pushBody.slice(0, 180),
    url: isLead ? "/admin.html#leads" : "/admin.html#messages",
  });

  // On-duty staff only (with their cells, for the text-to-cell fallback).
  const { data: roster } = await sb.from("staff_phones").select("user_id,cell").eq("ring_on", true);
  const onDuty = roster || [];
  const userIds = onDuty.map((r: any) => r.user_id);
  if (!userIds.length) return json({ ok: true, sent: 0, note: "no one on duty" });

  // ---- Text-to-cell alert: SMS each on-duty staff member's cell ----
  // Works on any phone (the iPhone web-push path is unreliable). Skip a cell that
  // matches the customer's own number (never text the customer their own message).
  const fromE = e164(input.from || "");
  const smsBody = (isLead
    ? `New Pristine lead — ${who}: ${preview}`
    : `New Pristine text from ${who}: ${preview}`).slice(0, 300);
  let smsSent = 0;
  const seenCells = new Set<string>();
  await Promise.all(onDuty.map(async (r: any) => {
    const cell = e164(r.cell || "");
    if (!cell || cell === fromE || seenCells.has(cell)) return;  // no cell / is the customer / dupe
    seenCells.add(cell);
    try { const r2 = await sendStaffSms(cell, smsBody); if (r2.ok) smsSent++; } catch (_) { /* skip */ }
  }));

  const { data: subs } = await sb.from("push_subscriptions")
    .select("id,endpoint,p256dh,auth").in("user_id", userIds);
  if (!subs || !subs.length) {
    console.log("push-notify result:", JSON.stringify({ subs: 0, sent: 0, pruned: 0, smsSent }));
    return json({ ok: true, sent: 0, pruned: 0, smsSent, note: "no push subscriptions" });
  }

  let sent = 0, pruned = 0;
  const diag: any[] = [];
  await Promise.all(subs.map(async (s: any) => {
    const host = (() => { try { return new URL(s.endpoint).host; } catch { return "?"; } })();
    try {
      const { url, headers, body } = await buildPushRequest({
        endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth,
        payload, vapidPublic: VAPID_PUBLIC, vapidPrivate: VAPID_PRIVATE, vapidSubject: VAPID_SUBJECT,
      });
      const res = await fetch(url, { method: "POST", headers, body });
      let errText = "";
      if (!res.ok) { try { errText = (await res.text()).slice(0, 300); } catch (_) { /* ignore */ } }
      diag.push({ host, status: res.status, err: errText });
      if (res.status === 404 || res.status === 410) {
        // Subscription is dead — remove it so we stop trying.
        await sb.from("push_subscriptions").delete().eq("id", s.id); pruned++;
      } else if (res.ok) { sent++; }
    } catch (e) {
      diag.push({ host, error: String((e as any)?.message || e) });
    }
  }));

  // Log the outcome so we can see WHY a push did or didn't land (Apple/FCM status).
  console.log("push-notify result:", JSON.stringify({ subs: subs.length, sent, pruned, smsSent, diag }));
  return json({ ok: true, sent, pruned, smsSent, diag });
});

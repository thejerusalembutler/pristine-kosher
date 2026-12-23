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

function json(b: unknown, s = 200) {
  return new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  // Internal-only: require the shared secret.
  if (!INTERNAL_SECRET || req.headers.get("x-internal-secret") !== INTERNAL_SECRET) {
    return json({ error: "unauthorized" }, 401);
  }
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return json({ error: "push not configured" }, 503);

  let input: { from?: string; name?: string; preview?: string } = {};
  try { input = await req.json(); } catch (_) { /* empty */ }
  const who = (input.name && input.name.trim()) || input.from || "Unknown number";
  const preview = (input.preview || "").slice(0, 120);
  const payload = JSON.stringify({
    title: "Pristine Kosher",
    body: `${who}: ${preview}`.slice(0, 180),
    url: "/admin.html#messages",
  });

  // On-duty staff only.
  const { data: roster } = await sb.from("staff_phones").select("user_id").eq("ring_on", true);
  const userIds = (roster || []).map((r: any) => r.user_id);
  if (!userIds.length) return json({ ok: true, sent: 0, note: "no one on duty" });

  const { data: subs } = await sb.from("push_subscriptions")
    .select("id,endpoint,p256dh,auth").in("user_id", userIds);
  if (!subs || !subs.length) return json({ ok: true, sent: 0, note: "no subscriptions" });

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
  console.log("push-notify result:", JSON.stringify({ subs: subs.length, sent, pruned, diag }));
  return json({ ok: true, sent, pruned, diag });
});

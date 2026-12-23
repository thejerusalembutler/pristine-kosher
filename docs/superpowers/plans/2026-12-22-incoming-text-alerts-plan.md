# Incoming-text alerts (Web Push) — implementation plan

**Goal:** When a customer texts Pristine, every on-duty secretary's phone gets a
push notification; tapping it opens the admin app to Messages.

**Spec:** docs/superpowers/specs/2026-12-22-incoming-text-alerts-design.md

**Architecture:** PWA Web Push. VAPID keypair in Supabase secrets; per-device
subscriptions in a new `push_subscriptions` table; admin.html enable button;
sw.js push + click handlers; a `push-notify` edge function called fire-and-forget
from sms-incoming after the inbound message is logged.

**Tech:** Supabase (Postgres + edge functions, Deno), Twilio (inbound SMS already
wired), vanilla JS admin.html, existing sw.js.

## Global constraints
- Alerting is gated on `staff_phones.ring_on = true` (reuse the call roster).
- The alert must NEVER block or break inbound SMS logging (fire-and-forget).
- Pristine project only: Supabase ref `qkgdobpazyoxesyiznus`.
- No personal numbers exposed; replies happen in the shared admin inbox.

## Review focus (edge cases to verify)
- Expired/revoked subscription (push returns 404/410) → prune, don't crash.
- A secretary with ring_on=false → NOT alerted.
- Multiple devices per secretary → each gets one push.
- Inbound SMS still logs even if push-notify is down.
- iPhone without "add to home screen" → enable button explains, doesn't error.

## Task 1: `push_subscriptions` table + RLS
- Create table: `id uuid pk default gen_random_uuid()`, `user_id uuid not null`,
  `endpoint text not null unique`, `p256dh text not null`, `auth text not null`,
  `created_at timestamptz default now()`.
- RLS: staff can insert/select/delete only their own rows (user_id = auth.uid()).
- Verify: insert a row as a staff user; confirm another user can't read it.

## Task 2: VAPID keys as secrets
- Generate a VAPID (P-256 ECDSA) keypair once.
- Set Supabase secrets `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`
  (mailto: or https: owner contact).
- The public key is also needed client-side (ships in admin.html).

## Task 3: `push-notify` edge function (internal)
- Input: `{ from, name, preview }` (+ a shared-secret header so only our own
  functions can call it; verify_jwt stays on OR check an internal secret).
- Look up on-duty staff (staff_phones.ring_on=true) → their push_subscriptions.
- Send a Web Push to each (VAPID JWT + AES-GCM encrypted payload), payload =
  `{ title:"Pristine Kosher", body:"<name/number>: <preview>", url:"/admin.html#messages" }`.
- On 404/410 from a subscription endpoint, delete that subscription row.
- Unit-test the pure pieces (VAPID JWT building, payload shape) in plain JS.

## Task 4: Fire the alert from sms-incoming
- After the existing `messages.insert` (index.ts:52), fire-and-forget POST to
  push-notify with from, name, and a trimmed body preview. Wrapped in try/catch;
  never awaited in a way that can fail the handler.
- Verify: inbound logging still works if push-notify errors.

## Task 5: sw.js — receive + click
- Add `push` listener: showNotification(title, { body, data:{url} }).
- Add `notificationclick` listener: focus an open admin client or openWindow(url).
- Verify: the handlers are present and reference the payload fields.

## Task 6: admin.html — enable button + subscribe
- A "🔔 Alert me on this device" control near My phone / taking-calls.
- On click: request Notification permission, subscribe via
  registration.pushManager.subscribe({ applicationServerKey: <public VAPID> }),
  POST the subscription to push_subscriptions. Show state (on / off / iPhone
  "add to home screen first" hint).
- Verify: static wiring (button, subscribe call, POST, iPhone hint).

## Task 7: End-to-end sanity + docs
- Deploy functions, apply migration, set secrets.
- Owner test: enable on a device, turn ring_on on, text the number, see the
  notification, tap → opens Messages.

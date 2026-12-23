# Incoming-text alerts (push notifications) — design

**Date:** 2026-12-22
**Status:** Draft for owner approval

## What this is / the why

Today, when a customer texts Pristine (845-756-7437), the message lands in the
admin inbox but **nothing pokes anyone's phone**. A secretary has to be looking
at the admin page to notice. The owner wants: when a customer texts, **every
secretary who's on duty gets an alert on their phone**, and they **reply inside
the Pristine admin app** (so replies stay in the shared inbox and everyone sees
who answered).

## Decisions (from the owner)

- **Who's alerted:** everyone whose "taking calls" switch (`staff_phones.ring_on`)
  is on — the same roster that controls who rings for calls.
- **How they reply:** in the Pristine admin app. Tapping the alert opens the app
  to the shared Messages inbox (ideally to that conversation). Replies go out from
  Pristine and are visible to the whole team with the sender stamped.
- **Mechanism:** Web Push notifications from the existing PWA (admin.html +
  sw.js), NOT forwarding texts to personal cells. This keeps replies coordinated
  in one shared inbox instead of scattered across personal phone threads.

## Goals

- An on-duty secretary's phone shows a notification ("📩 New text from <name/
  number>: <preview>") when a customer texts, even if the admin app is closed.
- Tapping it opens the admin app to Messages.
- Works for multiple secretaries at once; no personal numbers exposed.

## Non-goals / anti-goals

- No replying from the phone's native texting app (explicitly declined — gets
  chaotic with a team).
- No per-person "alert me / don't alert me" toggle in v1 (reuse `ring_on`). Can
  add later if wanted.
- Not forwarding to cells as SMS (declined).
- Not alerting for outbound texts or for calls (calls already ring).

## The honest iPhone caveat

Web Push on iPhone/iPad works **only** if the admin app is **"Added to Home
Screen"** (saved as an app icon) and notifications are allowed — and even then
Apple's web push is less reliable than a native app. On Android and desktop it's
solid. Each secretary on iPhone must add the app to their home screen once. This
is a real limitation of web apps on iPhone, not something code can remove. If
rock-solid iPhone alerts become essential later, that's a native-app project.

## Approaches considered

1. **Web Push from the PWA (chosen).** Uses the service worker already present.
   Free, replies stay in the shared inbox, scales to a team. Cost: setup
   complexity (VAPID keys, storing subscriptions, a sender) and the iPhone
   caveat.
2. **Forward each incoming text to on-duty cells as SMS.** Simple and reliable
   to *receive*, but replying from personal phones is messy with multiple people
   and exposes personal numbers / splits the conversation. Declined by owner.
3. **Email alerts.** Simplest, but slow and easily missed. Declined.

## How it works (the pieces)

1. **VAPID keys** (one keypair for the project). Public key ships in admin.html;
   private key stored as a Supabase secret (`VAPID_PRIVATE_KEY`,
   `VAPID_PUBLIC_KEY`, `VAPID_SUBJECT`). Generated once.
2. **A table `push_subscriptions`** — one row per device a secretary enables:
   `user_id`, `endpoint` (unique), `p256dh`, `auth`, `created_at`. RLS: a staff
   member manages only their own rows.
3. **admin.html — enable UI.** A small "🔔 Alert me on this device" button
   (near the existing "taking calls" / My phone controls). Clicking it asks the
   browser for notification permission, subscribes via the service worker's push
   manager, and saves the subscription to `push_subscriptions`. Shows state
   (on / off / "add to home screen first" hint on iPhone).
4. **sw.js — receive + click.** Add a `push` listener that shows the
   notification (title "Pristine Kosher", body = sender + preview), and a
   `notificationclick` listener that focuses/opens the admin app at
   `/admin.html#messages`.
5. **A new edge function `push-notify`** (internal; called by sms-incoming).
   Given a message (from, name, preview), it looks up every on-duty secretary's
   push subscriptions and sends each a Web Push (signed with VAPID). Prunes
   subscriptions that return 404/410 (expired).
6. **sms-incoming — fire the alert.** Right after the existing
   `messages.insert` for an inbound text (index.ts:52), fire-and-forget a call to
   `push-notify` with the sender and a short preview. Must never block or break
   inbound logging.

## What's left to the builder

- Choosing a minimal Web Push (VAPID/ECDSA + AES-GCM payload) implementation
  that runs in Deno (no heavy npm dep), or a small vetted module.
- Exact placement/style of the enable button in admin.html.
- Preview length and how to format the sender (saved name if known, else number).

## How the owner will see it work

1. On each device: open the admin app, tap "🔔 Alert me on this device," allow
   notifications. (On iPhone: add the app to the Home Screen first.)
2. Turn "taking calls" on.
3. Have someone text 845-756-7437.
4. The phone shows a notification with the sender + message preview. Tapping it
   opens the admin app to Messages, where they reply in the shared inbox.

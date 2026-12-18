# Pristine Kosher — Customer Messaging & Calls — Design

**Date:** 2026-12-18
**Author:** Noam + Claude
**Status:** Draft for approval

## Intent / why

Move customer communication (texts and phone calls) into the Pristine Kosher
admin app so the office can talk to customers without Workiz — reply to incoming
texts, start new conversations, and (later) place/receive calls in the browser
with recording. This is a core part of the "leave Workiz" goal.

Texting is live at the plumbing level (the `send-sms` edge function + the
`sms-incoming` webhook that logs inbound). This project adds the UI and the
compliance pieces, then adds Voice.

## Scope — two phases

### Phase 1 — Two-way customer TEXTING (build now)
Shippable, testable, carrier-compliant customer-care texting in the admin
Message Center.

**Goals**
- Reply to a customer from inside a conversation thread.
- Start a new conversation with any customer/number.
- Inbound replies appear in the thread (already logged by `sms-incoming`).
- Respect opt-outs: a customer who texted STOP is not textable from the UI.
- Every message is logged (already true for both directions).

**Non-goals (phase 1)**
- No bulk/marketing blasts (NOT covered by the CUSTOMER_CARE A2P registration).
- No calls.
- No scheduled/automated campaigns.

**Anti-goals (would make it a failure even if it "works")**
- Sending to a number that opted out.
- Sending promotional content under the customer-care registration.
- A Send button that looks like it worked when Twilio rejected it.

### Phase 2 — CALLS (plan now, build after Phase 1; needs owner Twilio setup)
In-browser click-to-call and inbound calls, with recording.

## Constraints (global)
- **A2P use case = CUSTOMER_CARE.** Texts must be service-related
  (confirmations, "on my way", answering a customer who contacted us). No
  marketing blasts.
- **Opt-out is law.** Twilio auto-blocks STOP at the carrier level, but the app
  must also track it so the UI reflects it and never presents a dead Send.
- **House rules:** small working steps; explain in plain English; never deploy
  without Noam's OK; show how to see it working.
- Send path already routes via the approved Messaging Service `MG534c…`.

## Approaches considered
1. **Build the whole texting+calls system in one push.** Rejected: calls can't be
   finished without owner-only Twilio console setup, and one giant change is hard
   for a new coder to test/trust. It would stall on the Twilio step anyway.
2. **Trickle tiny steps (reply box only, then new-message, then opt-out…).**
   Workable but slow; the pieces are tightly related.
3. **Ship a complete, compliant texting slice now; plan calls in parallel.**
   CHOSEN. Texting is one coherent, testable unit; calls get a written setup plan
   so Noam can begin the console work, and we build Voice once that's ready.

## Phase 1 design (what gets built)

### UI (admin.html, Message Center)
- **Reply box:** flip `SMS_SENDING_LIVE` → true. Send calls `send-sms` with
  `action:"send"` (`phone`, `message`, `name`, `staff`=current staff email).
  On success the message appears in the thread (optimistic insert + the row is
  also logged server-side). On failure show a clear error (incl. opted-out).
- **New message:** a button that opens a small form — pick/enter a phone (+name),
  type a message, send. Starts a new conversation that then behaves like any
  thread.
- **Opted-out state:** if the selected conversation's number is opted out, the
  reply box is disabled with "This customer opted out of texts (replied STOP)."

### Opt-out tracking (DB + sms-incoming)
- New table `sms_opt_outs (phone text primary key, created_at timestamptz)`, or
  a boolean column on `customers`. Prefer a small table keyed by normalized phone
  so it works even for non-customers.
- `sms-incoming`: when inbound body is a STOP keyword (STOP, STOPALL, UNSUBSCRIBE,
  CANCEL, END, QUIT), upsert the opt-out; when START/UNSTOP/YES, remove it.
- `send-sms` `send`/`assigned`: refuse to send to an opted-out number
  (return `reason:"opted_out"`), so the server is the backstop, not just the UI.
- The Message Center reads opt-outs to disable the box.

### Compliance copy
- First message in a new conversation includes a one-time
  "Reply STOP to opt out" line (not on every reply — that's noisy and not
  required once they're in a conversation they started/consented to).

### What this triggers in production (be explicit)
- Real texts to real customer phones when staff send.
- Writes to `messages` (both directions) and `sms_opt_outs`.
- No customer gets an unsolicited/marketing message through this UI.

### Testing (live, controlled)
- Repeat the verification-style live test: send to Noam's own number first,
  confirm delivery + thread display + logging.
- Text STOP from that phone → confirm opt-out recorded + UI disables sending.
- Text START → confirm re-enabled.

## Phase 2 plan (calls) — Twilio setup Noam must do
In-browser calling needs Twilio **Voice**, which is separate from SMS:
1. A **TwiML App** (holds Voice URLs) in the Twilio console.
2. The sending **number must be Voice-enabled** (it already supports Voice if
   it's a standard Twilio number; confirm).
3. A new backend function to **mint Voice access tokens** (short-lived, per staff
   session) — needs a Twilio **API Key + Secret** (new credentials you create).
4. The **Twilio Voice JavaScript SDK** loaded in the admin page; mic permission.
5. **Inbound call routing:** point the number's Voice webhook at a function that
   returns TwiML to ring the browser client (and/or forward to a cell).
6. **Recording + consent:** call recording is a Twilio flag, but recording-consent
   rules vary by state (some require all-party consent). Plan an announced-recording
   greeting. Recordings are stored by Twilio; decide retention.
Build order for Phase 2: tokens function → outbound click-to-call → inbound
routing → recording. Each a testable step.

## Left to the builder
- Exact opt-out storage choice (table vs. column) — builder picks the small table.
- New-message UI placement within the Message Center.
- Optimistic-vs-reload after send.

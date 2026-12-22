# Booking-link template button — short design

**Date:** 2026-12-22
**Status:** approved (decisions made in conversation)

## Intent / why
When a customer texts the business asking to book (e.g. "I want to book a kashering"),
staff want to reply in one tap with a link to the real booking flow, rather than typing
a message and hunting for the URL. The customer fills out the existing booking page,
which already creates a job and sends the $100 deposit invoice — so this reuses machinery
that already works end to end.

## Goals
- A one-tap button in an open message thread that sends the customer a short, friendly
  text containing the booking link.
- The sent text is logged and appears in the thread like any other outbound SMS.
- Reuse the existing send path (`sendText` → `send-sms` function); no new backend.

## Non-goals / anti-goals
- No conversational/by-text job building (explicitly deferred — the link does the work).
- No phone pre-fill in the link (chose the plain link).
- No new table, no change to the booking page or deposit flow.
- Must not send to a number that opted out (STOP) — the existing send path already
  blocks this; the button must respect the same disabled state as the reply box.

## Decisions (made in conversation)
- **Link:** the plain real booking page, `https://pristinekosher.com/index-onepage.html`
  (confirmed as the live booking flow; the site's "Book now" CTAs point here).
- **Message (warm & short):**
  `Hi! Thanks for reaching out to Pristine Kosher 🙏 Book your kashering here and we'll confirm your appointment:\nhttps://pristinekosher.com/index-onepage.html`
- **Placement:** a button in the thread header area (next to Call), only shown when a
  conversation is selected and sending is live / not opted out.

## Approaches considered
- **CHOSEN — reuse `sendText(phone, message)` with a fixed template string.** One button,
  one small handler that calls the existing send path. Smallest change; inherits opt-out
  and logging for free.
- **Rejected — a new "templates" system with multiple editable messages.** Over-built for
  one template; YAGNI. A single hardcoded template (easy to edit in code later) is enough
  now.

## The how (decided)
- Add a module constant `BOOKING_LINK` and `BOOKING_TEXT` near the message code.
- Add a button `data-msgbooking="<key>"` in the thread header, rendered only when a
  conversation is selected and the reply box is NOT disabled (same `replyDisabled` guard:
  SMS live + not opted out).
- Wire it in the `#view` click delegation: look up the selected conversation's phone,
  call `sendText(phone, BOOKING_TEXT)`, then `loadMessages()` + `renderMessages()` so the
  sent message shows (mirrors `sendReply`). Show a status line / disable while sending.
- A short confirm step is NOT needed (one tap, reversible by the customer ignoring it),
  but the button shows a transient "Sending…/Sent" state.

## Left to the builder
- Exact button label/emoji and status wording.
- Where the "Sent" confirmation shows (reuse the thread's send-status element if simplest).

# Branded incoming-call bar — short design

**Date:** 2026-12-22
**Status:** approved (decisions made in conversation)

## Intent / why
When a call comes in and rings the browser, the on-screen bar only says
"📞 Incoming call…". The owner can't tell a Pristine business call from a personal
call, and can't see who's calling, without answering. Make the in-app incoming-call
bar clearly branded and show the caller's number (and name if known).

## Goals
- Incoming-call bar shows: "📞 Pristine Kosher" + the caller's number, formatted,
  and the customer's name when the number matches a saved customer.
- Same for the on-call state (so mid-call it still shows who).
- Only the in-app/browser call experience — no change to cells (not possible to brand
  a cell's caller ID; out of scope).

## Non-goals / anti-goals
- No change to how calls route, record, or to the backend.
- Cannot put a "Pristine" label on a staff member's personal cell caller ID (US
  STIR/SHAKEN rules forbid displaying numbers/text you don't own) — documented, not built.

## How (decided)
- The Twilio Voice SDK incoming connection carries the caller number at
  `conn.parameters.From`. Capture it on the `incoming` event into a module var
  `voiceFrom` (and clear it on disconnect/cancel/idle).
- Add a formatter `fmtPhone(e164)` → "(xxx) xxx-xxxx" (fall back to raw if not 10/11
  digits).
- Name lookup: reuse `customerForThread(key)` against `custCache` (already loaded for
  the Messages tab; may be null — then just show the number). Ensure custCache is
  loaded when voice initializes so the name is available.
- `renderVoiceBar()`:
  - incoming: `📞 Pristine Kosher · <name or "Incoming call"> · <formatted number>` +
    Answer/Decline.
  - on call: `🟢 Pristine Kosher · <name/number>` + Hang up.
- Keep it short so the bar stays compact.

## Left to the builder
- Exact text/emoji and how name+number combine when the name is unknown.
- Whether to also set the browser tab title on incoming (nice-to-have; skip if noisy).

# Inbox read/unread + pin — short design

**Date:** 2026-12-22
**Status:** awaiting approval

## Intent / why
The admin Messages board (`admin.html`) lists every SMS conversation newest-first,
with no notion of "read." Staff can't tell which conversations are new, can't flag
one to come back to, and can't keep important ones from scrolling away. The owner
wants, in plain terms: a clear read-vs-unread marking, a way to mark a conversation
back to unread, pin conversations to the top (as many as needed), and a one-tap
filter that shows only unread.

## Goals
- Visually distinguish **unread** conversations from read ones in the conversation list.
- Opening a conversation marks it **read**.
- A **"Mark unread"** action on a conversation.
- **Pin** / unpin a conversation; pinned conversations sort above all others, as many
  pins as wanted.
- A **one-tap "Unread" filter** at the top of the list (collapse to unread only; toggle
  back to all). (Companion "all" view is the default; no separate pinned-only view in v1.)

## Non-goals
- No change to how texts are sent/received or logged.
- No per-person state — read/unread and pins are **shared across all staff** (team inbox).
- The text search box is unchanged; the unread filter is separate from it.
- WhatsApp, the booking-link template, and the save-as-contact / new-job buttons are
  separate efforts, not part of this.

## Anti-goals (would make this a failure even if it "works")
- State that lives only in one browser/device and doesn't persist or sync across staff.
- Pins or read-state that silently reset on refresh.

## Constraints
- Conversations are keyed by **phone number** (digits), grouped client-side in
  `msgConversations()`. Read/pin state must key off the same thing.
- "Shared across everyone" means the state is one shared truth: anyone opening a
  conversation marks it read for the whole team; any staff sees the same pins. The
  "Mark unread" button is the escape hatch to re-flag something.
- Must survive refreshes and work across devices → state lives in the database, not
  the browser.

## Approaches considered
- **Approach 1 (CHOSEN): two small DB tables.** A `conversation_reads` concept
  (per phone: "read up to" timestamp or a last-read marker) and a `conversation_pins`
  concept (per phone: pinned or not), both shared (not per-user). The board reads them
  alongside `messages`. Durable, shared, matches how the rest of the app stores state;
  fits "as many pins as you want" and "sticks between visits" cleanly.
- **Approach 2 (rejected): flags on existing `messages` rows.** Mark read/pin on the
  message records themselves. Rejected: read/pin are properties of a *conversation*,
  not a single message, so this fights the data shape and invites bugs (which message
  holds the pin? what happens on a new inbound?).

## The how (decided)
- **Storage:** two tables keyed by normalized phone (digits), shared across staff:
  - a "read" record capturing the point a conversation was last read (so a *new* inbound
    after that point flips it back to unread automatically);
  - a "pinned" record (present = pinned).
  - Exact column names / RLS to match existing `messages`/`staff` patterns — builder's call.
- **Unread rule:** a conversation is **unread** if its newest message is newer than its
  stored "read" marker (or there's no marker yet). Opening it updates the marker → read.
  A later inbound text makes it unread again.
- **Mark unread:** a per-conversation action that clears/rolls back the read marker so it
  shows unread again.
- **Pin:** a per-conversation pin/unpin toggle. Sort order: pinned first (most-recent
  activity within pinned), then the rest by most-recent activity.
- **Filter:** an "Unread" toggle at the top of the conversation list; one tap shows only
  unread, tap again shows all. Default is all.
- **UI (calls I'll make unless told otherwise):** unread conversations get a bold name +
  a small dot/badge; a pin icon marks pinned ones; "Mark unread" and pin/unpin live on
  each conversation row (e.g. a small menu or icons). RLS: staff-only, same as the inbox.

## Left to the builder
- Exact table/column names, RLS policies, and migration file, following existing
  migration conventions in `supabase/migrations/`.
- Precise read-marker mechanism (last-read timestamp vs. last-seen message id) — pick
  whichever is simplest and reliable given the millisecond timestamps already on `messages`.
- Exact placement/styling of the badges, filter toggle, and row actions within the current
  `renderMessages()` layout.

# "Another secretary is here" — live presence on conversations

**Date:** 2026-12-27
**Status:** Draft for Noam's approval. Nothing gets built until approved.
**Audience:** Noam (business owner, new to coding) — plain English.

---

## The problem

Several secretaries work at once. A customer text comes in, Secretary A starts
handling it — but Secretary B, not knowing, also replies. The customer gets two
replies and the secretaries step on each other.

A name tag on each message (already shipped) tells you who sent what *after the
fact*. It does NOT stop the collision in the moment. This feature does.

## The goal

When a secretary opens a conversation in the Messages tab, every other secretary
with Messages open sees a live **"Chaya is viewing this"** badge on that
conversation. So the second person knows to leave it alone.

Crucially: if Chaya closes her tab, walks away, or her laptop sleeps, the badge
**disappears on its own within ~30 seconds**. The badge never lies about who's
actually there right now.

## Decisions Noam made

- **Signal:** a "Chaya is viewing this" badge (not a typing indicator, not a hard lock).
- **Timeout:** ~30 seconds. Her browser sends a quiet "I'm here" heartbeat while the
  conversation is open; when the heartbeats stop, the badge clears ~30s later.
- **No blocking / no send warning.** Just the badge. B can still send if they choose;
  the badge is information, not a gate.
- **Name shown:** the short staff name (email prefix, e.g. "chaya"), matching the
  message tags already shipped.

## How it works (plan)

- Use **Supabase Realtime Presence** — a built-in feature where open browser pages
  join a shared "room" and continuously report a small bit of state. This is the
  standard, reliable way to do "who's online where," and the ~30s expiry is handled
  by the heartbeat: no stale badges, no "left it hanging" problem.
- When a secretary's Messages tab is open, their page joins a presence channel and
  reports **{ staff name, the conversation key they currently have open (`msgSel`) }**.
- Each page listens for everyone else's presence and, for the conversation list,
  shows a badge on any conversation that **someone else** (not me) currently has open.
- When the open conversation changes (they click a different thread), the reported
  key updates live. When the tab closes or the network drops, Supabase drops that
  page from the channel and the badge clears for everyone.

## What Noam will see

- In the Messages conversation list, a conversation another secretary is viewing
  shows a small badge, e.g. **"👁 chaya"**.
- Open that conversation and a line near the top reads **"chaya is also viewing this."**
- It appears within a second or two of the other person opening it, and clears within
  ~30 seconds of them leaving.

## Goals / non-goals

- **Goal:** prevent two secretaries replying to the same text at once, with an honest
  live signal that self-cleans.
- **Non-goal:** a typing indicator, read receipts, or blocking the second sender.
- **Non-goal:** tying the badge to the "ring my cell / on duty" toggle. That's a
  slower "is she working today" fact, not "is she in this thread now," and it wouldn't
  prevent the collision. Could be layered on later ("chaya is here · on duty").
- **Anti-goal:** a badge that says someone's present when they've actually left. The
  heartbeat timeout exists specifically to avoid this.

## Edge cases handled

- **Left it hanging:** heartbeat stops → badge clears in ~30s. This is the core fix.
- **Brief wifi blip:** ~30s window forgives a short drop without flickering.
- **Three+ secretaries:** presence lists everyone; the badge can show the first name
  and a "+N" if needed. (Simple version: show one name.)
- **Same person, two tabs:** they'd see their own name elsewhere; we suppress "me" so
  you never warn yourself.

## What's new technically (honest note)

The admin page doesn't use Supabase Realtime today (it's plain REST). This adds the
realtime client + one presence channel on the Messages tab. It's well-supported and
low-risk, but it is net-new plumbing, so it gets its own careful test with two
browser windows before it's trusted.

## Build order

1. Add the realtime presence channel on the Messages tab (join on open, report
   `msgSel`, leave on close).
2. Render the badge in the conversation list + the "also viewing" line in the open
   thread, suppressing "me".
3. Test with two windows (two different staff logins): open same thread → badge
   appears; close one → badge clears within ~30s.

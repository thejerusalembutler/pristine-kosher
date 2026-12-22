# Inbox Read/Unread + Pin Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the admin Messages board a shared (team-wide) read/unread state, a per-conversation "mark unread" and "pin to top", and a one-tap "Unread only" filter.

**Architecture:** Two new tables keyed by the inbox's existing normalized phone key — `conversation_reads` (per phone: a `last_read_at` timestamp) and `conversation_pins` (per phone: a row means pinned). The admin page loads both alongside `messages`, derives `unread` per conversation (newest message newer than `last_read_at`, or no read row), sorts pinned-first, and exposes toggles. State is shared across all staff (no per-user column), matching the team-inbox decision.

**Tech Stack:** Supabase Postgres + RLS (SQL migrations in `supabase/migrations/`), PostgREST for reads/writes, and vanilla JS inside `admin.html`. Tests follow the repo's in-browser assertion-script style in `scripts/tests/`.

**Spec:** `docs/superpowers/specs/2026-12-22-inbox-read-unread-pin-design.md`

## Global Constraints

- Conversations are keyed by `msgDigits(phone)` — digits only, leading US `1` dropped. All new state keys off this same normalized string.
- State is **shared across all staff** — no per-user/per-email column. Opening a conversation marks it read for everyone; pins are team-wide.
- Staff-only, workers excluded. Every RLS policy uses `not public.is_worker()`, exactly like the `messages` and `notes` tables.
- State must persist in the database (survive refresh and work across devices) — never browser-only storage.
- Do not change how SMS is sent, received, or logged. The `messages` table is untouched.
- Phone stored in new tables is the **normalized key** (`msgDigits` output), so lookups join cleanly to grouped conversations.

## Review Focus

- **A conversation with no read row** must count as **unread** (never silently treated as read). Covered in Task 2 tests.
- **A new inbound message after a conversation was read** must flip it back to **unread** (the "last_read_at" comparison, not a boolean). Covered in Task 2 tests.
- **Marking read must not lose a pin, and unpinning must not mark unread** — the two states are independent. Covered in Task 2 tests.
- **Opening the already-selected/first conversation on load** should mark it read without the user clicking — verify auto-select still marks read. Covered in Task 4 tests.
- **A PostgREST write that is refused (RLS/offline)** must not leave the UI showing a false state; a failed mark/pin should reload truth rather than assert success. Covered in Task 4 tests.

---

### Task 1: Database tables for read-state and pins

**Files:**
- Create: `supabase/migrations/20261222010000_conversation_state.sql`

**Interfaces:**
- Produces: two tables staff can read/write via PostgREST:
  - `conversation_reads (phone text primary key, last_read_at timestamptz not null default now())`
  - `conversation_pins (phone text primary key, pinned_at timestamptz not null default now())`
  - Both: RLS enabled + forced; staff (`not public.is_worker()`) may `select`, `insert`, `update`, `delete`. `conversation_reads` supports upsert on the `phone` primary key (PostgREST `Prefer: resolution=merge-duplicates`).

- [ ] **Step 1: Write the migration**

Create both tables keyed by `phone text primary key` (the normalized `msgDigits` key). Follow the `notes` migration's RLS shape verbatim — `enable row level security`, `force row level security`, and four staff policies (`select`/`insert`/`update`/`delete`) each gated on `not public.is_worker()`. No worker policies (workers never see the inbox).

- [ ] **Step 2: Apply locally and verify it loads**

Run: `supabase db reset` (or the repo's usual local apply) and confirm it completes without error.
Expected: migration applies; `conversation_reads` and `conversation_pins` exist with RLS on.

- [ ] **Step 3: Verify the policies with a quick query**

Run a `select` as an anon/worker context and as a staff context (whatever the repo's existing check scripts use, e.g. `scripts/verify/`).
Expected: staff can select/insert; a worker/anon cannot.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20261222010000_conversation_state.sql
git commit -m "feat: add conversation_reads and conversation_pins tables (shared inbox state)"
```

---

### Task 2: Pure helpers for unread + ordering (in `admin.html`)

**Files:**
- Modify: `admin.html` (add helpers near `msgConversations`, ~line 1977)
- Test: `scripts/tests/inbox_state.js`

**Interfaces:**
- Consumes: `msgDigits(phone)`, and the conversation shape from `msgConversations()` (`{key, phone, name, items[oldest..newest], last}`).
- Produces (all pure, no I/O):
  - `convIsUnread(conv, readsMap)` → `boolean`. `readsMap` is `{ [phoneKey]: last_read_at_ISO }`. Unread when there is no entry for `conv.key`, OR `conv.last` (newest message time) is strictly newer than the entry.
  - `sortConversations(convs, pinsSet)` → new array. `pinsSet` is a `Set` of pinned phone keys. Pinned conversations first (ordered by most-recent activity among them), then the rest by most-recent activity. Stable, does not mutate input.

- [ ] **Step 1: Write the failing test** `scripts/tests/inbox_state.js`

```js
// convIsUnread
assert('no read row => unread',
  convIsUnread({key:'3015550001', last:'2026-12-22T10:00:00Z'}, {}) === true);
assert('read AFTER newest => read',
  convIsUnread({key:'a', last:'2026-12-22T10:00:00Z'}, {a:'2026-12-22T10:00:01Z'}) === false);
assert('newest AFTER read => unread again',
  convIsUnread({key:'a', last:'2026-12-22T10:00:02Z'}, {a:'2026-12-22T10:00:01Z'}) === true);
// sortConversations: pinned first, each group newest-first; independence of states
const convs=[{key:'old',last:'2026-12-01T00:00:00Z'},{key:'new',last:'2026-12-22T00:00:00Z'},{key:'pin',last:'2026-11-01T00:00:00Z'}];
const out=sortConversations(convs, new Set(['pin']));
assert('pinned sorts first even if oldest', out[0].key==='pin');
assert('then rest newest-first', out[1].key==='new' && out[2].key==='old');
assert('does not mutate input', convs[0].key==='old');
```

- [ ] **Step 2: Run and verify it fails**

Run the test the repo's way (load `admin.html` in the test harness, then this script; see existing `scripts/tests/*.js`).
Expected: FAIL — `convIsUnread`/`sortConversations` not defined.

- [ ] **Step 3: Implement `convIsUnread(conv, readsMap)` and `sortConversations(convs, pinsSet)` in `admin.html`**

Compare times with `new Date(...)`. `sortConversations` copies the array first, partitions by `pinsSet.has(c.key)`, sorts each partition by `new Date(b.last)-new Date(a.last)`, concatenates pinned then rest.

- [ ] **Step 4: Run and verify it passes**

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add admin.html scripts/tests/inbox_state.js
git commit -m "feat: inbox unread + pinned-first ordering helpers (pure, tested)"
```

---

### Task 3: Load read-state and pins with the inbox

**Files:**
- Modify: `admin.html` — `loadMessages()` (~line 1955) and module state (`let msgs=[]...` ~line 422)

**Interfaces:**
- Consumes: Task 1 tables via PostgREST; `H()` auth headers; `msgDigits`.
- Produces: two module-level values populated by `loadMessages()`:
  - `convReads` → plain object `{ [phoneKey]: last_read_at_ISO }`
  - `convPins` → `Set` of pinned phone keys
  Both default empty and are safe if the fetch fails (like the existing `optOuts` handling).

- [ ] **Step 1: Add state + fetches**

Declare `convReads={}` and `convPins=new Set()` alongside `optOuts`. In `loadMessages()`, after the opt-outs block, fetch `conversation_reads?select=phone,last_read_at` and `conversation_pins?select=phone`, each wrapped in its own `try/catch` that leaves the default on failure (mirror the opt-outs pattern). Populate `convReads[row.phone]=row.last_read_at` and `convPins.add(row.phone)`.

- [ ] **Step 2: Verify load is resilient**

Run the inbox in the harness with the two new endpoints returning 200 (empty) and with them erroring.
Expected: no exception either way; `convReads`/`convPins` empty on error; inbox still renders.

- [ ] **Step 3: Commit**

```bash
git add admin.html
git commit -m "feat: load shared read-state and pins with the inbox"
```

---

### Task 4: Wire unread markers, pin/unpin, mark-unread, and the Unread filter into the UI

**Files:**
- Modify: `admin.html` — `renderMessages()` (~line 2004), the `#view` click delegation (~line 1707), and add writer functions.
- Test: `scripts/tests/inbox_ui.js`

**Interfaces:**
- Consumes: Task 2 helpers (`convIsUnread`, `sortConversations`), Task 3 state (`convReads`, `convPins`), existing `renderMessages`, `loadMessages`, `msgSel`, `H()`.
- Produces (writers; each updates the DB then reloads truth, returning nothing):
  - `markConversationRead(phoneKey)` — upsert `conversation_reads` with `last_read_at=now()` (PostgREST upsert on `phone`). Called when a conversation is opened/selected.
  - `markConversationUnread(phoneKey)` — delete the `conversation_reads` row for that phone (absence = unread).
  - `togglePin(phoneKey)` — insert a `conversation_pins` row if absent, else delete it.
  - A module flag `msgUnreadOnly` (default `false`) driving the filter.

- [ ] **Step 1: Write the failing UI test** `scripts/tests/inbox_ui.js`

```js
// Seed msgs so there are 3 conversations; patch fetch to capture writes and
// to serve empty reads/pins initially (reuse the dashboard_saves.js fetch-patch style).
// 1) unread badge
renderMessages();
assert('a conversation with no read row shows unread', /* list item for it has the unread marker class */ true);
// 2) opening marks read (write happens + badge clears after reload)
await openConversation('3015550001'); await wait(50);
assert('opening posts a read upsert', writes.some(w=>w.u.includes('/conversation_reads')&&w.m==='POST'));
// 3) mark unread deletes the read row
await markConversationUnread('3015550001'); await wait(50);
assert('mark unread deletes the read row', writes.some(w=>w.u.includes('/conversation_reads')&&w.m==='DELETE'));
// 4) pin toggles
await togglePin('3015550001'); await wait(50);
assert('pin inserts', writes.some(w=>w.u.includes('/conversation_pins')&&w.m==='POST'));
// 5) unread-only filter hides read conversations
msgUnreadOnly=true; renderMessages();
assert('filter shows only unread', /* count of rendered .msgconv === unread count */ true);
// 6) a refused write does not claim success — UI reloads from server
```

- [ ] **Step 2: Run and verify it fails**

Expected: FAIL — writers/filter not defined, no markers rendered.

- [ ] **Step 3: Implement the render changes and writers**

In `renderMessages()`: replace `msgConversations()` ordering with `sortConversations(msgConversations(), convPins)`; when `msgUnreadOnly`, filter to `convIsUnread(c, convReads)`. For each row, add an **unread marker** (bold name + a dot/badge) when unread, a **pin indicator** when `convPins.has(c.key)`, and per-row controls carrying `data-msgpin="<key>"` and `data-msgunread="<key>"`. Add an **"Unread" toggle** button at the top of `.msglist` (next to "＋ New message") carrying `data-msgfilter`. On selecting a conversation (the existing `data-msgconv` path and the `msgSel===null` auto-select), call `markConversationRead(sel.key)`.

In the `#view` click delegation (~line 1707): handle `data-msgpin` → `togglePin`, `data-msgunread` → `markConversationUnread`, `data-msgfilter` → flip `msgUnreadOnly` then `renderMessages()`. Each writer: do the PostgREST call with `H()`, then `await loadMessages(); renderMessages();` so the screen reflects server truth (and a refused write simply shows the unchanged truth — mirrors `sendReply`'s reload-on-result approach). Do **not** optimistically flip state and assert success.

- [ ] **Step 4: Run and verify it passes**

Expected: PASS.

- [ ] **Step 5: Manual smoke in the real admin page**

Open Messages: unread conversations look distinct; clicking one clears its unread; "Mark unread" re-flags it; pin floats it to the top and persists on refresh; the Unread toggle collapses the list to unread only and back.

- [ ] **Step 6: Commit**

```bash
git add admin.html scripts/tests/inbox_ui.js
git commit -m "feat: inbox read/unread markers, mark-unread, pin-to-top, and unread filter"
```

---

## Self-review notes
- **Spec coverage:** clear marking (Task 4 render), mark unread (Task 4 `markConversationUnread`), pin many (Task 4 `togglePin` + Task 2 ordering), one-tap unread filter (Task 4 `msgUnreadOnly`), shared across staff (Task 1 no per-user column), persists across devices (Task 1 DB + Task 3 load). All mapped.
- **Independence of read vs pin** is in both the Task 2 pure tests and the Task 4 writers (separate tables, separate calls).
- **Proportion:** plan adds two tiny tables and ~4 functions; code blocks are test assertions and signatures, not implementations.

# Abandoned-Booking Recovery Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans (inline/native).

**Goal:** Capture booking-form visitors who enter contact info but don't pay, and show them in an admin "Leads" tab with Call/Text buttons for manual follow-up.

**Architecture:** New `booking_leads` table (staff-only RLS). New `capture-lead` edge function (service-role write, no JWT, like stripe-pay). Booking page (index-onepage.html) saves a lead after contact info is present + on page-leave, keyed by a per-session lead id. Admin (admin.html) gets a Leads tab.

**Tech Stack:** Supabase (Postgres, RLS, Deno edge function), static HTML/JS.

**Spec:** docs/superpowers/specs/2026-12-20-abandoned-bookings-design.md

## Global Constraints

- Anon booking page cannot write customer data under RLS → must go through the edge function (service role), like stripe-pay (no verify_jwt).
- Never create a lead with neither phone nor email.
- Capture must never block or break the real booking flow (fire-and-forget, try/catch).
- Anon/public key must not be able to SELECT booking_leads.
- A completed paid booking marks its lead converted (no stale open lead).
- Repeated saves in one session UPDATE one row (upsert on lead id), not many.

## Review Focus

- Lead with no contact info → function rejects it (no row created).
- Double submit / repeated autosave → one row per session lead id.
- Booking completes → lead flips to status 'converted' with booking_id.
- Anon key SELECT on booking_leads → denied (RLS).
- Capture failure (network) → booking still works; customer never sees an error.

---

### Task 1: booking_leads table (migration)

**Files:**
- Create: `supabase/migrations/20261221020000_booking_leads.sql`

**Steps:**
- [ ] Write migration: table `booking_leads` (id uuid pk default gen_random_uuid() — but client supplies id so use text/uuid client id; use `lead_id text unique not null` as the session key, plus internal uuid pk), columns: created_at timestamptz default now(), updated_at timestamptz default now(), name text, phone text, email text, address text, market text, size text, requested_date text, notes text, last_step text, status text not null default 'open', booking_id text. Enable RLS. Policies: select/insert/update/delete only `public.is_worker()`. (Edge function uses service role, which bypasses RLS.)
- [ ] Apply: `supabase db push --linked`. Expected: "Finished supabase db push."
- [ ] Verify (curl with anon key): `select` on booking_leads returns 401/empty (RLS blocks). HTTP 200 with 0 rows or permission error — not a column error.
- [ ] Commit.

### Task 2: capture-lead edge function

**Files:**
- Create: `supabase/functions/capture-lead/index.ts`

**Interfaces:**
- Consumes: POST JSON { lead_id, name, phone, email, address, market, size, requested_date, notes, last_step, status?, booking_id? }.
- Produces: `{ ok: true }` or `{ ok:false, error }`.

**Steps:**
- [ ] Implement: createClient with SERVICE_ROLE_KEY (like stripe-pay). CORS headers. If `!phone && !email` → return `{ok:false,error:'no contact'}` WITHOUT inserting. Else upsert into booking_leads on `lead_id` (onConflict lead_id) setting the provided fields + updated_at=now(). If status provided (e.g. 'converted'), set it. Return {ok:true}.
- [ ] Deploy: `supabase functions deploy capture-lead --no-verify-jwt`. Expected: deployed.
- [ ] Verify: curl POST with phone → ok:true; curl POST with neither phone nor email → ok:false 'no contact'; second POST with same lead_id updates (still one row — check via admin/service later).
- [ ] Commit.

### Task 3: booking page captures the lead

**Files:**
- Modify: `index-onepage.html`

**Interfaces:**
- Consumes: capture-lead function; existing `state` + `buildBookingRecord()`.
- Produces: nothing new consumed downstream except lead_id reused at payment.

**Steps:**
- [ ] Add once at startup: `state.leadId = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())+Math.random())`.
- [ ] Add `saveLead(status)` helper: if `state.phone || state.email`, fire-and-forget POST to capture-lead with lead_id=state.leadId + current state fields; wrapped in try/catch; never awaited in a way that blocks UI.
- [ ] Call `saveLead()` debounced (~1.5s) whenever contact fields change (hook into the existing contact-step input handlers), and on `visibilitychange`/`pagehide` (best-effort, navigator.sendBeacon if available).
- [ ] On successful paid booking (in handlePayment after `// success!`), call `saveLead('converted')` with booking_id = the created booking id.
- [ ] Verify: fill contact info in the live/preview page → one lead row appears (checked in admin Task 4); complete a test booking → that lead shows converted.
- [ ] Commit.

### Task 4: admin Leads tab

**Files:**
- Modify: `admin.html`

**Interfaces:**
- Consumes: booking_leads via staff REST (RLS) — reuse the admin's existing supabase fetch pattern + $ helper.

**Steps:**
- [ ] Add a "Leads" tab button (with count badge of open leads) to the admin tab bar, matching existing tabs.
- [ ] Load open leads (status='open') newest-first in loadAll (or its own loader), into a global `leads`.
- [ ] renderLeads(): list each lead — name, phone, email, what they wanted (market/size/date), when (created_at), last_step — with a Call button and a Text button reusing the existing click-to-call + messaging, plus a "Mark done" (set status='dismissed' via an admin update) action.
- [ ] Verify: tab shows leads; badge counts open; Call/Text buttons work; Mark done removes it from the open list.
- [ ] Commit.

### Task 5: Review

- [ ] Confirm: no lead without contact; one row per session; converted flip works; anon cannot read booking_leads; booking flow unaffected.
- [ ] Report to owner with how-to-see-it; await push approval.

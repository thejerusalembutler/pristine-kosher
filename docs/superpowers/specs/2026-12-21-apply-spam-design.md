# Stop bot worker-applications — short design

**Date:** 2026-12-21
**For:** Pristine Kosher apply form (apply.html + Supabase)

## Intent / why
Bots keep submitting fake worker applications (2 in 2 days). The apply form posts
straight to the `applications` table with the public key and NO human check
(apply.html ~412; anon has a direct `grant insert on applications`,
migration 20260802155340). Goal: stop the spam at the source without adding
friction for real applicants. Chosen approach: invisible honeypot + a small
backend that validates and rate-limits, then writes.

## Goals
- A hidden **honeypot** field on the form that humans never see/fill; if it's
  filled, the submission is silently rejected (bot).
- The form no longer writes to the DB directly. It POSTs to a new
  **`submit-application`** edge function, which:
  - rejects if the honeypot is filled,
  - rejects obvious junk (missing name AND (phone or email)),
  - **rate-limits** repeats (e.g. same IP/fingerprint too many times in a short
    window) — best-effort, never blocks a first real submission,
  - writes the row with the service role (same pattern as capture-lead).
- **Revoke the direct anon INSERT** on `applications` so the guarded function is
  the only path in.
- Real applicants see no change (honeypot invisible, no captcha).

## Non-goals (for now)
- Captcha / Turnstile (Noam chose not to add it yet; can layer on later).
- Blocking by country/VPN, email-verification, or phone-verification of applicants.
- Touching the booking form's anon insert (separate; bookings aren't the problem).

## Decisions (made with Noam)
- Honeypot + backend check (not captcha, not honeypot-only).

## Data / permissions changes
- Migration: `revoke insert on applications from anon;` (the function uses the
  service role, so public forms still work — just through the function).
- Optional tiny table `apply_attempts` (ip_hash text, created_at timestamptz) for
  rate-limiting, OR do a lightweight in-memory/though-time check in the function
  keyed on a header. Prefer a table so limits survive cold starts; staff-only RLS,
  function writes via service role. Keep it minimal.

## The honeypot (apply.html)
- Add an off-screen input, e.g. `<input name="website" tabindex="-1"
  autocomplete="off" aria-hidden="true">` wrapped in a visually-hidden container
  (position:absolute; left:-9999px). Real users never focus/fill it.
- On submit, include its value as `hp` in the POST body.

## The function (supabase/functions/submit-application/index.ts)
- Model on capture-lead: CORS, `--no-verify-jwt`, service-role client.
- Steps: (1) if `hp` non-empty → return {ok:true} silently (pretend success, save
  nothing — don't teach the bot). (2) validate name + (phone|email). (3)
  rate-limit by a hash of the client IP (from x-forwarded-for) — if over the
  limit in the window, return {ok:true} without saving (again, silent). (4) insert
  the application row (status 'pending') + fire the existing worker_alert email.
- Returns {ok:true}/{ok:false,error}. apply.html treats non-ok as a soft failure
  (same UX as today).

## Risks / review focus
- **Don't lock out real applicants:** every rejection path must be SILENT to the
  user (pretend success) so a human who somehow trips a check isn't told how, and
  a false-positive still *feels* successful — but we must size the rate-limit
  generously (a family applying from one home IP, a yeshiva lab, etc.). Err toward
  allowing.
- **IP from x-forwarded-for** can be spoofed/absent; treat rate-limit as
  best-effort defense-in-depth, never the only gate. The honeypot is the primary.
- **Revoking anon insert** must ship WITH the function + the form change, or the
  live form breaks. Order: deploy function → switch form to call it → verify a
  real submit works → THEN revoke anon insert.
- **CORS / --no-verify-jwt**: must match capture-lead so the anonymous page can call it.
- Escape nothing extra needed server-side (parameterized insert), but validate types.

## How Noam sees it working
A real person fills the apply form → submits → it works exactly as before. A bot
that fills the hidden trap, or hammers the form, gets a "success" response but
nothing is saved — so no more pending bot applications in the admin.

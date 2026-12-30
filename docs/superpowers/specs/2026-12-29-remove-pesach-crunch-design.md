# Remove Pesach-Crunch Feature — Design

**Date:** 2026-12-29
**Decision by:** Noam (owner). Instruction: "delete" the whole Pesach-crunch feature, everywhere.

## Intent / why

The owner wants the Pesach-crunch feature removed entirely. It currently spans
four HTML files and adds: a crunch commitment question on the job application, a
"Pesach & crunch window" settings panel in admin, and crunch-week booking
guardrails that block/limit online bookings close to Pesach.

## Goals

- Remove all crunch UI and logic from the customer booking form
  (index-onepage.html), the unused wizard (index-stepbystep.html), the job
  application (apply.html), and the admin page (admin.html).
- Each page must still work after removal: booking flow completes, the time step
  shows all-times normally, the application submits, admin loads.

## Non-goals / anti-goals

- **Do NOT drop database columns or settings keys.** `applications.crunch_hours_per_day`
  and the `app_settings` crunch keys (`pesach_start`, `crunch_days_before`) stay in
  the DB, unused. Dropping columns is destructive and risks other code; leaving
  them is harmless. (Owner not asked to drop data.)
- No new feature replaces it. "Delete" means delete.

## Approach (chosen)

Straight surgical removal, page by page, smallest edits that leave each page
valid. The one braided spot is the booking time step's `noOverride` flag (it
hides "see all times" during crunch). Removing crunch means that flag is gone and
the "None of these work for me →" button always shows — the normal, pre-crunch
behavior. Verified after each page with `node --check` on inline scripts +
editor diagnostics.

Alternative considered and rejected: a feature flag to hide crunch but keep the
code. Rejected — owner said delete, and dead code behind a flag is the clutter
we're removing.

## What gets removed, by file

- **index-onepage.html:** `.crunch-block` CSS; the "Crunch-week booking
  guardrails" block (PESACH_2027, LAST_WEEK_START, NO_BOOK_HOURS,
  NO_OVERRIDE_HOURS, hoursUntilAppointment, inLastWeek, crunchGuard); the
  `noOverride` logic in the time step (replace its uses with always-false → show
  all-times normally); both `#crunchBlock` divs; the "too-soon" block in the Next
  handler.
- **index-stepbystep.html:** same removals (this file is not used by customers but
  is kept in sync).
- **apply.html:** the "Pesach crunch commitment" section (heading, message,
  hours field); its validation; `crunchHours` in the profile object; and
  `crunch_hours_per_day` in the submit payload (send nothing for it).
- **admin.html:** the `crunchInfo()` function; the "Pesach & crunch window"
  settings panel; the crunch save logic (`crunchDays` / `crunch_days_before`);
  and the "Crunch commitment" line in the applicant drawer.

## Verification

Per page: extract inline `<script>` blocks, `node --check` each; run editor
getDiagnostics (errors only). Manual smoke per page described in the plan.

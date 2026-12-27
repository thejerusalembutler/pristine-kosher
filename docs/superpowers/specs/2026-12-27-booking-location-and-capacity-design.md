# Booking: easy location picker + area worker-capacity → smarter suggested times

**Date:** 2026-12-27
**Status:** Draft for Noam's approval. Nothing gets built until approved.
**Audience:** Noam (business owner, new to coding) — written in plain English.

---

## What this is, and why

Today's customer booking page (`index-stepbystep.html`) asks the customer to pick a
location from a short, **hardcoded** list that doesn't match the real service areas,
then later suggests appointment times. Noam wants three things:

1. **A location step that's easy even with many areas.** The customer finds *their*
   area fast and is never overwhelmed by a huge list. If their area isn't served,
   they can still proceed ("Other"), and no lead is lost.
2. **Suggested times that reflect real openings** in that area — so the customer is
   nudged into slots the crew can actually serve. If none of the suggested times work,
   all times open up.
3. **A way for Noam to tell the system how many workers each area has on given dates**
   (e.g. Monsey 5 before Pesach, 3 otherwise), because that's what decides how many
   jobs can run in each time slot.

**Why now:** the busy pre-Pesach season is when this matters most, and the current
location list is both wrong and clumsy.

---

## What ALREADY exists (so we build on it, not from scratch)

- The booking wizard already has a **Location step** first, then base → date → timing →
  **time**, then contact. (`buildSteps()` in `index-stepbystep.html`.)
- The time step already has **"best times" mode with a "None of these work for me →"
  fallback to the full grid.** This is the "suggest first, show all as fallback" idea —
  already built.
- A server function **`best-times`** already returns routing-aware suggestions: it looks
  at that day's assigned jobs near the customer and recommends slots where a worker is
  already nearby, plus a sensible spread when there's no data yet. It also returns
  `allSlots` for the fallback.
- The admin already manages **service areas** (7 today: Baltimore, Brooklyn, Cleveland,
  Lakewood, Manhattan, Monsey, Teaneck) and **city→area rules** (`area_city_rules`).

**The gaps:**
- The booking page's location list is a hardcoded `MARKETS` array (Lakewood, Monsey,
  Brooklyn, Miami, LA, Toronto, Other) that **doesn't match the real service areas**.
- The location step is a **button list**, not a type-to-search — clumsy as areas grow.
- `best-times` suggests by **proximity only**; it has **no idea of per-area worker
  capacity**, so it can't tell a slot is full because the area's few workers are booked.

---

## Goals

- Customer finds their area in ~2 seconds by typing a city or zip; never sees a giant list.
- Any area Noam adds in admin shows up in booking automatically (one source of truth).
- An unserved location still lets the customer proceed via **"Other"** (reviewed, never auto-declined).
- Suggested times reflect **real area capacity minus what's already booked**, with
  "show all times" as the fallback.
- Noam can set **workers per area, per date**, in admin.

## Non-goals (for this project)

- Not rebuilding the whole booking wizard — only the location step and the capacity
  feed into the existing time suggestions.
- Not changing pricing, the base/add-ons steps, or payment.
- Not per-worker scheduling inside an area (capacity is a simple count, not a named roster).

## Anti-goals (would make this a failure even if it "works")

- A location picker that still overwhelms the customer, or that hides a servable area.
- Suggesting a time the area has no capacity for (over-promising).
- Any change that could break the live booking page for customers.

---

## The decisions Noam has made

- **Find-my-area method:** *Type-to-search city or zip* — one box, narrows as they type,
  "Can't find it? → Other" fallback. (Chosen over region-drill-down and zip-only.)
- **Capacity source:** *A number Noam sets per area* (not auto-counting worker records).
  *(My call to confirm: start here; it's the simplest and you control it.)*
- **Capacity varies by date** (not one steady number), so pre-Pesach surges are handled.

---

## How it will work (the plan)

### Part A — Type-to-search location step
- Replace the hardcoded `MARKETS` buttons with **one search box**: the customer types a
  city or zip; matches from the **real service areas** (and their city rules) appear
  beneath; they tap one.
- The area list is **loaded from the database** (the same `service_areas` + `area_city_rules`
  the admin already manages), so it's always in sync and new areas appear automatically.
- If nothing matches, an **"Other / not sure"** choice lets them type their location in
  free text and proceed. Those bookings are flagged for manual handling (no capacity math).
- Everything downstream still receives a `market`/area value, exactly as today, so the
  rest of the wizard is unchanged.

### Part B — Area worker-capacity, by date AND time slot (admin, on the Locations page)
- **Home it on the existing Locations page** (reuse what's there, not a new screen). From
  there Noam can **add/edit/remove areas** and set capacity.
- Capacity is set **per area, per date, per time slot (per hour)** — e.g. "Monsey, Apr 12,
  10:00 → 5 workers; 11:00 → 3 workers." This is finer than one number per day, which lets
  Noam say how many jobs can start in each hour. A simple default (e.g. a whole-day number)
  can fill hours Noam doesn't set individually, so he isn't forced to fill every hour.
- Stored in a small new table (e.g. `area_capacity`: area, date, time_slot, worker_count).
- A **full list of active areas** is visible here to maintain.

### Part C — Feed capacity into the time suggestions
- Extend the existing `best-times` function: for the chosen area + date, it already
  counts that day's booked jobs; now it also knows the **area's worker capacity** for
  that date. A slot is "open" only if booked jobs at that time < capacity.
- Suggestions stay routing-aware (nearby-worker logic) **and** respect capacity; full
  slots drop out.
- **The "show all times" fallback ALWAYS works.** Even if only a few suggested slots are
  offered (say 4), if the customer taps "None of these work for me," the **full** list of
  bookable times opens for them to pick from. This is already built in the wizard
  ("None of these work for me →" → full grid) and must stay, no matter how few suggestions
  there are.

---

## Approaches considered (for Part A, the location picker)

1. **Type-to-search city/zip (CHOSEN).** One box, scales to any number of areas, shows
   only matches. Trade-off: needs a clean city/zip→area lookup; "Other" catches misses.
2. **Region drill-down (NY/NJ/MD/…→area).** Two easy taps. Trade-off: needs areas grouped
   by region; still a list at the second step. Rejected: less future-proof as areas grow.
3. **Zip-only.** Least customer thinking. Trade-off: depends on complete zip→area mapping;
   feels opaque if a zip isn't recognized. Rejected as the sole method, but zip is
   folded into the search box as an input option.

---

## Zip codes (Noam wants this; data doesn't exist yet)

`area_city_rules` has city + state only, no zips, and only 3 rules today. So zip
search can't work yet. Part A ships as **city/area-name search** now, built so zips
can be added later with no rework. Options for linking zips to areas, to pick later:

1. **Noam lists zips per area** (most reliable; a small field next to the capacity
    editor). Customer typing a zip lands on that area.
2. **Public zip→city dataset** maps any US zip to a place, then to the nearest area —
    automatic "nearby zips" behavior, US-only, needs a sanity check.
3. **Distance-based**: match a zip's lat-long to the closest area center (areas/workers
    already carry lat-long). The fullest "nearby" experience; most work.

Recommendation: start with option 1 when ready; layer 2/3 on later.

## What's left to the builder (my calls, flagged for Noam)

- Exact shape of the `area_capacity` table and whether a blank date means "use a default."
- Whether "Other" bookings should still offer generic suggested times or jump straight
  to the full grid. *(My lean: straight to full grid, since there's no capacity to reason about.)*
- Whether to also fix the Orlando mismatch (current page mentions Orlando; it's not a
  service area). *(My lean: add Orlando as a real area if you serve it, or drop the mention.)*

---

## Build order (each piece shippable and testable on its own)

1. **Part A** — type-to-search location step wired to real areas + "Other". (Customer-visible;
   test on the live-ish flow carefully.)
2. **Part B** — admin area-capacity-by-date editor. (Admin-only; safe.)
3. **Part C** — teach `best-times` to respect capacity. (Server function; test with real dates.)

Parts B and C can also come before A if you'd rather set capacity first.

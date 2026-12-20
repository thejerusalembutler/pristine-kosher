# Service Areas (self-learning, Workiz-independent) — Design

**Date:** 2026-12-19 · **For:** Noam (owner, Pristine Kosher) · **Status:** shipped (PR #82)

## Why
Leaving Workiz. Today each job's region is a label Workiz auto-assigns and
`workiz-pull-jobs` copies onto the booking. When Workiz is gone, nothing fills
it. We want our OWN system that sorts each job into an area automatically, only
asks when a city is new, and remembers the answer forever.

## Goals
- Every job gets an area with no manual work once its city is known.
- A new/unknown city surfaces in a queue; assigning it once teaches the system
  (city→area rule) and back-fills all waiting jobs for that city.
- Filter/sort by area in admin; calendar dropdown stays granular — all our data.

## Non-goals / anti-goals
- Not matching by zip or map radius (chose city-name matching).
- Not auto-creating areas or guessing — a human assigns each new city once.
- Not touching worker pay, filing, or the review flow.
- FAIL if a job ends with no area AND not in the queue; if the queue nags about
  an already-assigned city; or if the existing search box breaks.

## Approach (city-name matching)
Two tables: `service_areas` (id, name unique, active) and `area_city_rules`
(city, state, area_id; unique on lower(city),lower(state)). `bookings.area_id`
(nullable). New bookings capture city/state (public form from Google
addressComponents; phone form via City/State inputs). On load the app resolves
any null `area_id` from the learned rules. `jobArea()` precedence:
resolved area name → city → market → old service_area.

## The queue & management (admin "Areas" tab)
- **Cities to assign**: distinct cities of bookings with area_id null + known
  city not yet in rules, counted. Assign → create/link area, save rule,
  back-fill every waiting booking for that (city,state).
- **Unknown location**: bookings with no city at all, assignable individually
  (so none are lost).
- **My areas**: add areas; see cities mapped to each.

## Rollout / safety
Additive only (2 tables + 1 nullable column, staff-only RLS). No Workiz calls.
Independent after cancellation.

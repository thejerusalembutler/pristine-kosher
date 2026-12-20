# Service Areas (self-learning) Implementation Plan — shipped (PR #82)

**Goal:** Pristine Kosher's own service-area system: auto-sort jobs by city,
queue unknown cities for one-time assignment, no Workiz.

**Spec:** docs/superpowers/specs/2026-12-19-service-areas-design.md

Built in 7 tasks (all merged in PR #82):

1. **Tables + column** — `20261221000000_service_areas.sql`: `service_areas`,
   `area_city_rules` (unique lower(city),lower(state)), `bookings.area_id`,
   staff-only RLS.
2. **Public form city capture** — `index-onepage.html` `pick()` requests
   `addressComponents`, parses `locality`→city, `administrative_area_level_1`→
   state; `buildBookingRecord()` includes city/state; `stripe-pay` ALLOWED adds
   them.
3. **Phone-booking city capture** — `admin.html` `pbBlank()` + City/State inputs
   + `rec` includes city/state.
4. **jobArea resolution** — globals `serviceAreas`, `cityRules`, helpers
   `areaName()`, `cityKey()`; `jobArea()` = area→city→market→service_area;
   loadAll() loads both tables.
5. **Auto-resolve on load** — pure `areaMatches(jobs,rules)` + `resolveAreas()`
   PATCHes any null area_id whose city is mapped; called at end of loadAll.
6. **Areas tab** — pure `unassignedCities()`/`noCityJobs()`; `renderAreas()`
   (Cities to assign queue + Unknown location group + My areas);
   `assignCityToArea()` creates/links area, saves rule, back-fills all waiting
   jobs; badge `#bAreas`.
7. **Calendar/search verify** — dropdown + location search already use
   `jobArea()`; no change needed.

Each task TDD'd (scratch tests RED→GREEN) + syntax-checked. Final self-review
verified Review Focus: unknown-city→queued, same-name-diff-state no false match,
no-city→Unknown group. Rebased onto main pre-merge to avoid reverting PR #81.

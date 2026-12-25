# Dispatch board — multi-route map with click-to-assign

**Date:** 2026-12-25
**Status:** approved (verbally), building

## Intent / why
When a job is hard to place, Noam wants to *see* several workers' routes on one
map at once, each in its own color, and drop the stray job onto whichever
worker's route runs nearest it — then have that assignment show up on the board.
Today the map shows only ONE worker's route at a time and has no way to assign
from it.

## Goals
- Show multiple workers' routes on one map at once, each a distinct color.
- A legend / toggle row: tap a worker to show/hide their route + stops.
- Unassigned (unplaced) jobs shown as clearly-distinct neutral pins.
- Click an unplaced pin → small popup listing the shown workers → "Give to X"
  assigns the job to that worker immediately.
- Assignment updates the SAME working state the board uses, so flipping to the
  Board tab shows the job already in that worker's column (and vice-versa).
  Stays tentative — nothing saves/texts until Confirm/Dispatch, same as drag.

## Non-goals
- No change to how assignments save, to Confirm/Dispatch, or to the text buttons.
- Not touching the nudge/clash text panels in this change (revisit later).

## Constraints / honest limitation
- **Google billing is OFF** on the account (the "development purposes only"
  watermark). Real road-following route lines + drive times need the Directions
  service, which returns REQUEST_DENIED until billing is on.
- So routes draw as **straight polylines** connecting each worker's stops in
  order (using the existing route order when known, else time order). Pins and
  click-to-assign work WITHOUT Google billing (coords are already on jobs).
- When billing is later enabled, straight lines auto-upgrade to road routes:
  keep the existing Directions path and fall back to straight lines on failure.

## Approach (chosen)
Rebuild the map view's right side to draw everything myself with
`google.maps.Marker` + `google.maps.Polyline` (these render even in dev mode),
instead of the single `DirectionsRenderer`. One function `redrawMap()` clears
and redraws all shown routes + the unassigned pins.

Alternatives considered & dropped:
- *Keep DirectionsRenderer, one per worker:* it owns the whole map styling and
  fights multiple instances; and it needs billing to draw anything at all.
- *A separate "placement" mini-map:* more code, splits the mental model; the
  existing map tab is the natural home.

### Pieces
1. **State:** `shownWorkers` = Set of worker ids whose routes are drawn.
   `mapMarkers`, `mapLines` = arrays of drawn objects to clear on redraw.
   A fixed color palette; worker i gets `COLORS[i % COLORS.length]` by their
   order in `colWorkers` (stable within a session).
2. **Chip row** (replaces the single `<select id="mapWorker">`): one chip per
   worker in `colWorkers`, colored, with job count; `.on` when shown. Tap
   toggles membership in `shownWorkers` and calls `redrawMap()`. Plus "All" /
   "None" convenience.
3. **redrawMap():** clear old markers/lines. For each shown worker: get their
   assigned jobs with coords, order them (routeInfo order if present, else by
   time_slot), draw numbered colored markers + a colored polyline through them
   (+ home). For every UNASSIGNED job with coords: draw a neutral hollow pin.
   Fit bounds to everything shown.
4. **Click an unassigned pin:** open an InfoWindow listing shown workers as
   "Give to <name>" buttons (if none shown, a hint to tap a worker first). Click
   → `giveJobTo(jobId, workerId)` (existing fn; updates assign + board) → close
   window → `redrawMap()` so the pin jumps onto that worker's colored route.
5. **Default on open:** all workers shown (Noam didn't pick; "all at once" is
   what he described doing — looking at Muncie 1, 2, 3 together). A "None" chip
   lets him start fresh.
6. **Road-route upgrade:** when drawing a shown worker, still try the Directions
   service; on OK use its polyline + per-leg times, on failure (dev mode) draw
   the straight polyline. Same `routeInfo` cache feeds the board.

## Left to builder
- Exact chip styling (match existing teal UI).
- Marker label glyphs (numbers for stops, a dot/ring for unassigned).
- InfoWindow HTML.

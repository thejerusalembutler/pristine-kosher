# SEO Service Pages — Design

**Date:** 2026-12-20
**Status:** Approved by owner (Noam)

## Intent and why

Rank for high-intent kashering searches and convert them into bookings. From
the SEO brief (Section 04): dedicated service pages are the core of the search
strategy. Build the 3 strongest first.

## Goals

- 3 new standalone pages:
  - `/passover-kashering.html` — Pesach / Passover kitchen kashering
  - `/airbnb-kashering.html` — vacation rental / Airbnb / villa kitchen kashering
  - `/year-round-kashering.html` — year-round residential kashering
- Each page: unique `<title>`, meta description, exactly one `<h1>`, canonical
  tag, honest content, internal links to the other pages + homepage, a booking
  CTA, and valid `Service` JSON-LD.
- New pages added to `sitemap.xml`.
- Pages visually match the existing site (desktop + mobile) via a NEW shared
  `site.css`.

## Non-goals / anti-goals

- Do NOT touch any existing page or its inline styling. Extend, not redesign.
- No halachic assertions published without owner + rabbinic review. Draft copy
  is marked where review is needed.
- No fabricated reviews, staff, addresses, or commercial-kitchen claims.
  Residential scope only (cert valid through Dec 31 2027).
- No fake "preselect market/service in booking" — pages link to the normal
  `index-onepage.html` booking page for now.

## Constraints (from brief + owner)

- Scope: **kashering only** — cleaning and covering are the customer's
  responsibility (owner confirmed). State clearly on each page.
- Pricing: repeat homepage prices — full kitchen from **$230**, sinks-only from
  **$100**, with "final quote confirmed" wording.
- "cRc" capitalization. 5,000+ kitchens figure. Residential cert through
  Dec 31 2027.
- Target wording naturally (no stuffing): kashering, koshering, kasher a
  kitchen, Pesach, Passover, Airbnb, vacation rental, year-round, cRc-supervised.

## Approaches considered

- **A — Shared `site.css` for the 3 new pages only (CHOSEN).** Extract the
  homepage's inline styles into one `site.css`; the 3 new pages link to it;
  existing pages stay inline and untouched. Lean new pages, one place to
  restyle them, existing site preserved. Owner explicitly chose this.
- **B — Self-contained pages (rejected).** Each page copies the full ~207-line
  stylesheet inline. 3× duplication; restyle = edit 3 files.
- **C — Minimal custom CSS per page (rejected).** Won't match the homepage's
  polish; visual-mismatch risk.

## Page structure (each page, reusing existing CSS classes)

NAV (copied markup; links back to homepage sections) → HERO (service-specific
eyebrow + single H1 + lead + Book CTA + Call button) → "What's included"
(`.svc`/`.card` grid) → "What's not included" (kashering only; cleaning/covering
is customer's) → "How it works" (`.steps`) → cRc trust strip + cert link →
service-specific FAQ (`.faq`) → final CTA (`.cta-final`) → FOOTER (copied).

Each page cross-links to the other two service pages and the homepage for
internal-link SEO.

## What's left to the builder

- Exact drafted sentences (I write them; owner/rabbi approve halachic claims
  before considering copy final — pages ship with honest, non-halachic copy and
  a note where rabbinic review is pending).
- Icon/emoji choices for cards, matching the homepage's style.

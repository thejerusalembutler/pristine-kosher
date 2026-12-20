# SEO Service Pages Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans (inline/native).

**Goal:** Add 3 SEO service pages (Pesach, Airbnb, year-round) that visually match the existing site, via a new shared site.css, without touching any existing page.

**Architecture:** Static HTML. Extract the homepage's inline `<style>` (index.html lines 68–275) into a new `site.css`. Each new page is a standalone HTML file linking `site.css`, reusing the existing CSS classes (.block, .shead, .svc, .card, .steps, .faq, .cta-final, nav, footer).

**Tech Stack:** Plain HTML/CSS, deployed via Vercel from GitHub main.

**Spec:** docs/superpowers/specs/2026-12-20-service-pages-design.md

## Global Constraints

- Do NOT modify any existing page or its inline styles.
- "cRc" capitalization; 5,000+ figure; residential-only (cert through Dec 31 2027); no commercial-kitchen claims.
- Kashering only: cleaning/covering is the customer's responsibility — state clearly.
- Prices: full kitchen from $230, sinks-only from $100, "final quote confirmed".
- No fabricated reviews/staff/addresses. No halachic assertion presented as ruling.
- Each page: exactly one `<h1>`; unique title + meta description; canonical tag; valid JSON-LD.

## Review Focus

- Mobile layout: hero grid must collapse to one column ≤820px (reuse existing media queries). Each page tested at mobile width.
- JSON-LD validity: each page's `Service` schema must parse as JSON.
- Internal links must point to real files (the other 2 pages + index.html + index-onepage.html).
- No duplicate `<h1>` on any page.
- robots.txt must not block the new pages; sitemap must include them.

---

### Task 1: Extract shared site.css

**Files:**
- Create: `site.css`

**Steps:**
- [ ] Copy the CSS rules from index.html lines 69–274 (everything between `<style>` and `</style>`, exclusive) into `site.css`. Verbatim — no changes.
- [ ] Verify: `site.css` is valid CSS (no stray `<style>` tags), file is non-empty.
- [ ] Commit: "Add shared site.css (extracted from homepage styles) for new service pages".

### Task 2: Passover kashering page

**Files:**
- Create: `passover-kashering.html`

**Interfaces:**
- Consumes: `site.css` (Task 1), existing nav/footer markup from index.html.
- Links to: `year-round-kashering.html`, `airbnb-kashering.html`, `index.html`, `index-onepage.html`.

**Steps:**
- [ ] Build the page: `<head>` with title "Pesach Kitchen Kashering | Pristine Kosher", meta description, canonical `https://pristinekosher.com/passover-kashering.html`, link to site.css + Google Fonts (same as homepage), `Service` JSON-LD (serviceType "Pesach kitchen kashering", provider Pristine Kosher, areaServed USA/Canada/Israel).
- [ ] Body: NAV (copied) → HERO (eyebrow, single H1 "Pesach Kitchen Kashering", lead, Book + Call CTAs) → What's included → What's NOT included (kashering only) → How it works → cRc trust + cert link → Pesach FAQ → final CTA → FOOTER.
- [ ] Verify: exactly one `<h1>`; JSON-LD parses; no broken internal links.

### Task 3: Airbnb / vacation-rental kashering page

**Files:**
- Create: `airbnb-kashering.html`

**Same structure as Task 2**, tuned for vacation rentals / Airbnb / villas.
- Title "Airbnb & Vacation Rental Kashering | Pristine Kosher"; H1 "Kosher Kitchen Kashering for Airbnb & Vacation Rentals"; canonical set; JSON-LD serviceType "Vacation rental kitchen kashering".
- [ ] Verify: one `<h1>`; JSON-LD parses; links valid.

### Task 4: Year-round kashering page

**Files:**
- Create: `year-round-kashering.html`

**Same structure as Task 2**, tuned for year-round / new-home / renovated kitchens.
- Title "Year-Round Kitchen Kashering | Pristine Kosher"; H1 "Year-Round Kosher Kitchen Kashering"; canonical set; JSON-LD serviceType "Residential kitchen kashering".
- [ ] Verify: one `<h1>`; JSON-LD parses; links valid.

### Task 5: Register pages in sitemap

**Files:**
- Modify: `sitemap.xml`

**Steps:**
- [ ] Add the 3 new URLs with priority 0.8.
- [ ] Verify: sitemap.xml is valid XML.
- [ ] Commit all pages + sitemap: "Add 3 SEO service pages (Pesach, Airbnb, year-round) + sitemap".

### Task 6: Visual + validity review

- [ ] Confirm each page references site.css and the same font link as homepage.
- [ ] Confirm all 3 pages: one h1 each, JSON-LD valid, sitemap valid, robots.txt does not block them.
- [ ] Report to owner with how-to-see-it instructions; await approval before/after push per house rules.

# Admin vs. worker onboarding (separate logins by role)

**Date:** 2026-12-27
**Status:** Draft for Noam's approval. Nothing gets built until approved.
**Audience:** Noam (business owner, new to coding) — plain English.

## The problem / goal

Noam's original ask: on the apply page, let a person apply as **"Secretary / Admin"**
or **"Worker in the field"**, with **different questions**, and give admins a
**separate login to the admin panel** rather than the worker panel.

## What already exists (important — most of the split is built)

- **One login system** (Supabase email+password) for everyone.
- **Role is already decided** by `is_worker()`: a login is a *worker* if it's linked
  to a row in the `workers` table; otherwise it's *staff/admin*.
- **Pages already split:** worker.html for workers; admin.html for staff, and admin.html
  already **blocks workers** with a "this page is for office staff" message.
- **Worker onboarding exists:** the apply form → Noam approves → creates a `workers` row
  → `create-worker-login` makes an auth account **linked to that worker** (so it's a
  worker login).

**So the only real gap is onboarding an ADMIN.** Today every approval creates a worker.
There's no way to apply as / create an admin, and admin accounts are currently made by
hand in Supabase.

## Decisions Noam made

- **Apply form gets a role choice:** "Worker in the field" vs. "Secretary / Admin",
  with different questions per role.
- **Approving an admin applicant creates a STAFF login (NOT linked to workers)** — so
  they can use the admin panel (because `is_worker()` will be false for them).
- **Design doc first** (this), because login/roles are the riskiest area.

## How it will work (plan)

### 1. Apply form: pick a role first
- A first question: **"Are you applying as a field worker or office secretary/admin?"**
- **Worker path:** the existing questions (transportation, availability calendar, yeshiva,
  the Israel/smartphone questions, etc.) — unchanged.
- **Admin path:** a shorter, different set:
  - name, phone, email, short "relevant experience" note;
  - **THE KEY ONE — crunch commitment.** The busy stretch is roughly the **2 weeks before
    Pesach**; that's when Noam truly needs them. The admin application must make this explicit
    and capture a commitment of **hours per day during the crunch** (e.g. "I can do 6 hrs/day").
    The form states plainly: this is crunch time, earlier is welcome but the crunch is what
    matters, and **there is NO work on Erev Pesach** (the day before Pesach).
  - The worker-only questions (car, crew availability calendar, W-9 as a contractor, etc.)
    are hidden for admins.
- The application is saved with its **role** and the admin's **crunch hours/day** so Noam
  sees both when reviewing.

### 1a. Pesach date drives the crunch window (admin setting)
- A single admin setting: **this year's Pesach start date.** From it the system derives:
  - the **crunch window** = ~2 weeks before that date (exact length Noam can tweak; default
    ~14 days before, ending the day BEFORE Erev Pesach),
  - **Erev Pesach** = the day before Pesach = **no work** (excluded and labeled as such).
- Stored once (a small settings row), reusable every year by changing the one date. The apply
  form reads it to show the real crunch dates to admin applicants.
- Crunch commitment applies to **admins only** for now; field workers keep their calendar.

### 2. Admin review shows the role, and approval branches
- The applicant drawer shows **"Applying as: Admin"** or **"Worker"**.
- **Approve a worker:** unchanged (creates a worker + worker login).
- **Approve an admin:** creates a **staff login that is NOT linked to workers**, via a new
  server function `create-admin-login` (mirrors `create-worker-login`, but does **not**
  write a `workers` row, so `is_worker()` stays false → they get the admin panel). It sends
  the same kind of email invite so they set their own password.

### 3. (Safety) who can approve an admin
- Only an already-signed-in staff member can approve — same as today (the admin page is
  staff-gated). Approving an admin is a deliberate click in the drawer, never automatic.

## What Noam will see

- Apply page starts by asking worker vs. admin, then shows the right questions.
- In admin, a new application shows its role; approving an admin sends them an invite to
  set a password and gives them the **admin** panel (not the worker app).

## Goals / non-goals

- **Goal:** a clean way to bring on a secretary/admin with their own admin login, plus the
  role choice on the apply form.
- **Non-goal:** rebuilding login, or changing how existing workers/admins sign in.
- **Non-goal:** fine-grained admin permissions (all admins are equal for now).
- **Anti-goal (critical):** accidentally giving a field worker the admin panel, or locking
  an existing person out. The design changes ONLY the onboarding path; existing accounts and
  the `is_worker()` rule are untouched.

## Risks & how we avoid them

- **Lockout risk:** we don't touch any existing account or the login flow — only add a new
  "create admin login" path. Existing staff/workers keep working exactly as now.
- **Over-grant risk:** an admin login is just "an auth user with no worker link." The new
  function must **never** create a worker link, and must only be callable by a signed-in
  staff member (gated like the worker one). We test that a freshly-made admin can open
  admin.html and that a worker still cannot.

## Resolved: admin applicant questions
name · phone · email · short experience note · **crunch commitment (hours/day)** — the
latter being the point of the whole admin application. Plus the plain statement that the
~2 weeks before Pesach is the real need and there's no work on Erev Pesach.

## Build order

1. **Pesach date + crunch setting** (admin): one date field; derive the crunch window and
   Erev-Pesach exclusion. (Admin-only; safe.)
2. **Apply form:** add the role choice + show/hide question sets by role; for admins, show
   the crunch message + capture hours/day; save the role + commitment.
3. **Admin drawer:** show the role + the crunch commitment; add an "Approve as admin" path.
4. **New `create-admin-login` function** (no worker link) + wire admin approval to it.
5. **Test:** apply as admin (with crunch hours) → approve as admin → invite received → new
   login opens admin.html; confirm a worker login still can't; confirm existing accounts
   unaffected; confirm the crunch dates compute right and Erev Pesach is excluded.

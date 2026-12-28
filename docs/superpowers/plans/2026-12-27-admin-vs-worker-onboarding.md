# Admin vs. Worker Onboarding Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a person apply as "Field worker" or "Secretary / Admin" with the right questions each, and let the owner approve an admin applicant into a *staff* login (admin panel), separate from the worker path.

**Architecture:** Static HTML (`apply.html`, `admin.html`) + Supabase (PostgREST, Auth admin via edge function). Role lives on the `applications` row. Worker approval is unchanged. Admin approval calls a NEW edge function `create-admin-login` that creates an auth user with NO `workers` row (so `is_worker()` stays false → admin panel), gated to signed-in office staff.

**Tech Stack:** HTML + vanilla JS; Supabase Auth admin API (Deno edge function, service role); PostgREST.

**Spec:** `docs/superpowers/specs/2026-12-27-admin-vs-worker-onboarding-design.md`

## Global Constraints

- Supabase ref `qkgdobpazyoxesyiznus`; URL `https://pristinekosher.com` is the live site; set-password redirect `https://pristinekosher.com/set-password.html` (same as worker invite).
- `is_worker()` = linked `workers` row. An admin login must have NO workers row. `is_phone_admin()` = `staff_phones.is_admin` for the caller.
- Step 1 (Pesach date + crunch window in Areas tab) is ALREADY BUILT and live (`app_settings.pesach_date` / `crunch_days_before`; `crunchInfo()` in admin.html). This plan covers steps 2–5 only.
- `applications` table today has NO `role`, `experience`, or `crunch_hours_per_day` columns — Task 1 adds them.
- Admin applicant sees ONLY: name, phone, email, experience note, crunch hours/day + the crunch message. Worker-only fields (car, calendar, yeshiva, W-9, Israel/smartphone) are hidden for admins.
- Admin login creation is **email-invite** (mirrors `create-worker-login`'s invite branch); it must NOT create a `workers` row, and must require a signed-in office-staff caller (unlike `create-worker-login`, which is open). This is the security-critical anti-goal.
- Do not touch existing accounts, the login flow, or the worker approval path. `esc()`/`usd()` helpers and the existing drawer pattern are reused.
- Syntax-check rule for `admin.html`: extract inline scripts, `node --check` the MAIN and MODULE blocks separately, then `getDiagnostics` (Error). `apply.html` is a single non-module script: `node --check` its extracted script.

## Review Focus

- **Worker never gets admin panel:** approving a WORKER still creates a `workers` row (so `is_worker()` true → worker app). Approving an ADMIN must create NO `workers` row. A regression here is the critical anti-goal. (Task 3/4 tests.)
- **create-admin-login auth:** the function must reject a caller who is not signed-in office staff (no token, a worker token, or anon). Otherwise anyone with the URL could mint an admin login. (Task 4 test.)
- **Role round-trips:** an application saved as `admin` must read back as `admin` in the drawer and branch approval correctly; a legacy row with NULL role must default to `worker` (every existing application predates this column). (Task 1 default + Task 3 test.)
- **Admin form validation:** the admin path must not fail validation on hidden worker-only required fields (car, signature acks meant for workers), and must require the admin fields it does show. (Task 2 test.)
- **Double/again approval:** approving an already-approved applicant must not create a second login or second account. (Task 3 guard.)

---

## Task 1: Schema — role + admin fields on `applications`

**Files:** Migration `applications_role_and_admin_fields` (apply_migration).

**Interfaces:**
- Produces: `applications.role text not null default 'worker'` (CHECK in ('worker','admin')); `applications.experience text`; `applications.crunch_hours_per_day numeric`.

- [ ] **Step 1: Apply migration**
```sql
alter table public.applications add column if not exists role text not null default 'worker';
alter table public.applications add column if not exists experience text;
alter table public.applications add column if not exists crunch_hours_per_day numeric;
do $$ begin
  if not exists (select 1 from pg_constraint where conname='applications_role_chk') then
    alter table public.applications add constraint applications_role_chk check (role in ('worker','admin'));
  end if;
end $$;
```

- [ ] **Step 2: Verify**
```sql
select column_name,column_default,is_nullable from information_schema.columns
where table_name='applications' and column_name in ('role','experience','crunch_hours_per_day') order by column_name;
select count(*) as legacy_non_worker from public.applications where role<>'worker';
```
Expected: three columns present; `role` default `'worker'`, not null; `legacy_non_worker = 0` (every existing row defaulted to worker).

- [ ] **Step 3: Commit**
```bash
git add docs/superpowers/plans/2026-12-27-admin-vs-worker-onboarding.md
git commit -m "Onboarding: applications.role + experience + crunch_hours_per_day"
```

---

## Task 2: Apply form — role choice + admin question set

**Files:** Modify `apply.html` (markup: a role toggle at the top + an admin-only section; JS: show/hide by role, validation that ignores hidden fields, `saveApplication` maps role/experience/crunch_hours).

**Interfaces:**
- Consumes: existing form, `saveApplication(profile)` (apply.html ~402), `app_settings` (read Pesach/crunch to show real dates — optional, see step).
- Produces: a saved `applications` row carrying `role`, and for admins `experience` + `crunch_hours_per_day`; worker rows unchanged.

- [ ] **Step 1: Add the role toggle + admin section (markup)**

At the top of the form (before the worker "Details"), add a required radio: **"I'm applying as…"** → `Field worker` / `Secretary / Admin` (name `applyRole`). Add an admin-only `<section id="adminFields" style="display:none">` with: experience `<textarea id="experience">` (optional), a crunch message paragraph (plain text: the ~2 weeks before Pesach is the real need; earlier is welcome; **no work on Erev Pesach**), and a required `<input id="crunchHours" type="number" min="1" max="24">` "Hours per day you can commit during the crunch". Wrap the existing worker-only blocks (transport/car, availability calendar, yeshiva, W-9 acks, Israel/smartphone) in a container `id="workerFields"` (or tag each) so they can hide for admins.

- [ ] **Step 2: Show/hide by role + validation (JS)**

On `applyRole` change: admin → show `#adminFields`, hide `#workerFields`; worker → the reverse (default). Validation must skip hidden required fields — the form already uses an `offsetParent===null` hidden check (summary notes this pattern); extend it so worker-only required fields are skipped in admin mode and vice-versa, and so `#crunchHours` is required in admin mode. The email/phone/name stay required in both.

- [ ] **Step 3: Map role into `saveApplication`**

In `saveApplication(profile)` (apply.html ~402) add to the inserted row: `role: profile.role` (`'admin'`|`'worker'`), and when admin, `experience: profile.experience||null`, `crunch_hours_per_day: profile.crunchHours||null`. Worker path sends `role:'worker'` and leaves the admin fields null. Populate `profile.role/experience/crunchHours` where the form is read.

- [ ] **Step 4: Syntax-check**
```bash
node -e 'const fs=require("fs");const h=fs.readFileSync("apply.html","utf8");const m=h.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i);fs.writeFileSync("/private/tmp/claude-501/s/076291293571/scratchpad/apply.js",m?m[1]:"");' && node --check /private/tmp/claude-501/s/076291293571/scratchpad/apply.js && echo APPLY OK
```
(If apply.html has multiple inline scripts, extract all non-src ones like the admin.html snippet.) Expected: `APPLY OK`.

- [ ] **Step 5: Commit**
```bash
git add apply.html docs/superpowers/plans/2026-12-27-admin-vs-worker-onboarding.md
git commit -m "Apply form: role choice + admin crunch-commitment question set"
```

---

## Task 3: Admin drawer — show role, branch approval

**Files:** Modify `admin.html` (`openApp` render ~2435 to show role + admin fields; `setApp` ~2459 to branch worker vs admin approval; button label).

**Interfaces:**
- Consumes: `applications` rows (now with `role`), `setApp(id,status)`, `create-admin-login` (Task 4), existing `create-worker-login` call.
- Produces: admin-approval branch that calls `create-admin-login` and creates NO worker row.

- [ ] **Step 1: Show role + admin fields in the drawer**

In `openApp` (admin.html ~2441): compute `const role=(a.role||'worker')`. Add a row `Applying as: Worker|Admin`. When admin, show `experience` and `crunch_hours_per_day` rows and HIDE the worker-only rows (car/returning/yeshiva/Israel). The approve button label: `Approve worker` vs `Approve admin`.

- [ ] **Step 2: Branch approval in `setApp`**

In `setApp` when `status==='approved'`: if `role==='admin'`, do NOT insert into `workers`; instead call `create-admin-login` with the caller's token (`H()` already attaches it) and `{email:a.email, name:a.full_name}`; show success "Approved — admin login invited". If worker (default), the existing path is unchanged. Guard against re-approval: if `a.status` is already `approved`, skip account creation.

- [ ] **Step 3: Syntax-check + diagnostics** (extract MAIN+MODULE, `node --check` both; `getDiagnostics` Error). Expected: MAIN OK, MODULE OK, 0 errors.

- [ ] **Step 4: Commit**
```bash
git add admin.html docs/superpowers/plans/2026-12-27-admin-vs-worker-onboarding.md
git commit -m "Admin drawer: show applicant role + branch admin vs worker approval"
```

---

## Task 4: `create-admin-login` edge function (no worker link, staff-gated)

**Files:** New `supabase/functions/create-admin-login/index.ts` (repo copy) + deploy via `deploy_edge_function` (verify_jwt:false; we verify the caller ourselves to allow CORS + custom check).

**Interfaces:**
- Consumes: Supabase Auth admin API (service role), the caller's `Authorization` bearer token.
- Produces: `POST /functions/v1/create-admin-login {email, name}` → invites an auth user with `user_metadata.role='admin'`, redirect to set-password; creates NO `workers` row. Returns `{ok:true, invited:true}` or an error. Rejects callers who are not signed-in office staff.

- [ ] **Step 1: Write the function (mirror create-worker-login invite branch, add auth gate + no worker link)**

Behavior: read bearer token from `Authorization`; with an anon client + that token, call `auth.getUser()`; reject (401) if no user. Then check the caller is office staff and not a worker: query `staff_phones` for `is_admin` OR confirm no `workers` row for the caller (reuse the DB truth: call `rpc/is_phone_admin` or select). Require `email`. Invite via service-role `auth.admin.inviteUserByEmail(email,{data:{role:'admin'}, redirectTo:'https://pristinekosher.com/set-password.html'})`. **Never** write a `workers` row. Return JSON. CORS headers like the worker function.

- [ ] **Step 2: Deploy + verify auth gate**

Deploy. Then probe the gate: `curl` the function with NO Authorization → expect 401/err; with the anon key only (not a user token) → expect rejection. (A full happy-path create needs a real staff token + a disposable email; do it in Task 5 end-to-end, or with a throwaway address you then delete from Auth.)
Expected: unauthenticated call is rejected; no auth user created for it (`select count(*) from auth.users where email='<probe>'` → 0).

- [ ] **Step 3: Commit**
```bash
git add supabase/functions/create-admin-login/index.ts docs/superpowers/plans/2026-12-27-admin-vs-worker-onboarding.md
git commit -m "create-admin-login: staff-gated admin invite, no worker link"
```

---

## Task 5: End-to-end test + cleanup

**Files:** none (manual/DB verification), then a final ledger note.

- [ ] **Step 1: Apply as admin**

On the live apply form, submit an admin application (role=admin, a crunch-hours value, a throwaway email you control). Verify the row: `select role, crunch_hours_per_day, email from applications order by created_at desc limit 1;` → `role='admin'`, hours set.

- [ ] **Step 2: Approve as admin**

In admin → the applicant drawer shows "Applying as: Admin" + crunch hours; click **Approve admin**. Verify: an invite email arrives; `select count(*) from workers where email='<throwaway>'` → **0** (no worker row); `select raw_user_meta_data->>'role' from auth.users where email='<throwaway>'` → `admin`.

- [ ] **Step 3: Confirm the role split holds**

Confirm (by reasoning/probe) a worker login still cannot open admin.html (the existing `is_worker()` gate) and the new admin (no worker row) would pass it. Confirm existing applications still read `role='worker'` and approve as workers.

- [ ] **Step 4: Clean up the test account**

Delete the throwaway: remove the `auth.users` row (Auth admin) and the test `applications` row. Verify `select count(*) from applications where email='<throwaway>'` → 0 and the auth user is gone.

- [ ] **Step 5: Final ledger note + commit** (docs only if anything changed).

---

## Notes for the executor

- Security-critical: Task 4's auth gate and Task 3's "admin → no workers row" are the anti-goal. Do not weaken them for convenience.
- Commit-and-push is the owner's chosen flow (each step goes live). Steps that touch the public apply form (Task 2) are customer-facing — the role toggle defaults to Worker so the existing experience is unchanged for workers.
- `create-worker-login` is intentionally left open (verify_jwt:false, no caller check) — do NOT copy that openness into `create-admin-login`; admin creation must be gated.

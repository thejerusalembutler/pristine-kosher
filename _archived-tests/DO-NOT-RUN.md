# ⚠️ Archived test scripts — DO NOT RUN against the live site

These scripts (`verify/task*.sh`, `tests/*.js`, `seed-data.sh`) were written
while building features. They create **fake bookings and customers directly in
the LIVE Supabase database and the LIVE Workiz account** — names like
"TEST CatalogCheck", "TEST FinalizeRegression", "noam sonnenberg test", and the
seed-data fake names (Sarah Cohen, Rivka Green, …).

Running any of them pollutes the real Jobs board and customer list with test
data that then has to be deleted by hand.

They were moved here on 2026-12-24 so they can't be run by accident. The admin
also now auto-hides any job whose name contains "TEST", as a safety net.

**If you ever need to run these tests again, point them at a separate test
Supabase project first — never the live one.**

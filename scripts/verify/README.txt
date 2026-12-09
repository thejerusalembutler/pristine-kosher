Verification scripts for the Worker Filing & Pay project.
They talk to the live Supabase project using TEST data only (customer names start with "TEST").

Setup: source a file that exports SB_URL, SB_ANON, SB_SECRET (Supabase secret key),
TW1_EMAIL/TW1_PW (test worker "TEST Worker") and TW2_EMAIL/TW2_PW (test worker "TEST Other").
No secrets are stored in this repo.

Test workers (rows in `workers`): "TEST Worker" -> login moshe.test@pristinekosher.com
                                  "TEST Other"  -> login test.other@pristinekosher.com
Delete both (and their auth users) at cleanup (plan Task 10).

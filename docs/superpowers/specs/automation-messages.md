# Customer automation messages (from Workiz)

Pasted by Noam from Workiz Automations, to match wording. Workiz placeholders in
`{...}` map to our data. Our placeholder mapping:
- first_name / last_name → customer full_name (split)
- account_business_name → "Pristine Kosher"
- jobStartTime → booking time_slot (formatted)
- jobDate → booking service_date (formatted)

One of 4 collected so far. Still need: changed/updated, 48h reminder, after-close.
Each may have an email version AND an SMS version — Noam to paste.

---

## 1. Job booked — confirmation

> Hi {first_name} {last_name},
>
> This is {account_business_name}.
>
> Just letting you know that your kashering job is confirmed for {jobStartTime} {jobDate}
>
> Some important things you need to know for your booking.
> - Kindly leave out 2 bath towels for us to keep your kitchen clean
> - Please remember if this is not a rental home not to use HOT on anything being kashered within 24hrs
> - Please make sure all areas being kashered are cleaned thoroughly.
>
> If you would do us a favor and tell your chats, friends and family we would
> greatly appreciate that and are offering a $20 referral for each new customer
> if they mention your name!
>
> Thank you, and we look forward to kashering your kitchen!
> Feel free to call us back with any questions.
>
> The Pristine Kosher Team
> under the strict supervision of cRc Chicago.
> 845-756-7437

(Note: this reads as the single message used for both email and SMS in Workiz.
It's long for an SMS — will send as one message; carriers segment automatically.)

---

(Workiz rule: "Immediate Notice / Client Reminder" — on job created, send
immediately, SMS, skip if job type = "Sukkah Rentals". So: do NOT send the
booking confirmation for Sukkah Rentals jobs.)

---

## 2. 48h reminder  (Workiz: "24 Hours Notice / Client Reminder")
Trigger: job created → send **2 days before** the job's schedule date. SMS. No conditions.

> Greetings {first_name} {last_name}
> This is a automated reminder for your upcoming service appointment with {account_business_name}
> When: {jobDate} {jobStartTime}
> Where: {location_key}

(location_key = the job's service address.)

---

## 3. Review request  (Workiz: "Review Request")
Trigger: job status = **Done** → send **30 minutes after** the job end time. SMS. No conditions.

> Hi {first_name} {last_name}
>
> Thank you for using {account_business_name} to help you kasher your home this
> year. We would greatly appreciate if you can leave us a nice review on google.
> https://g.page/r/CaCVMvpbkRSCEAI/review

(Workiz appends {account_business_name} after the link; keep the link as-is.)

---

## 4. Missed-call auto-text  (Workiz: "Missed Call / Immediate Text Client")
Trigger: a call is **missed** → send immediately. SMS. Workiz condition: only
when call flow = "Forward to Noam". (In our system: when an inbound call isn't
answered by any staff and goes to voicemail / no-answer.)

> Hi there, sorry we missed your call. We will call you back as soon as possible.
> You can book our services online using this link: pristinekosher.com

---

## NOT in Workiz (would be NEW if we build it)
- **Job changed/updated** automation — no such active Workiz rule. Build only if
  Noam still wants it; it's an addition, not a match.

## Inactive Workiz rules — DO NOT build/enable (listed for reference only)
1 Day Notice (client email 1 day before); 2 Hours Notice / Tech Reminder (tech
text 2h before); Voicemail / Immediate Email (admin); Done job review (email to
Noam, pending approval); Remarketing / 1 Day After (client email after Done);
a 2nd Missed Call text; Email Follow-Up / 7 Days After (after invoice due);
"Rule title" (client email 3 days before a submitted job). Templates/conditions
not copied. Treat as inactive — not instructions.

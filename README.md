# Infection Control

A hospital infection-control app for phones and desktops. It is a web app that staff can install on a phone home screen. It runs on **Netlify** (the app) and **Supabase** (database, photos, sign-in and alerts); the free plans of both are enough to start.

**To set it up, follow [SETUP.md](SETUP.md)**: about 20 minutes, no programming.

## What it does

| Need | How the app handles it |
|---|---|
| **Instant notifications** | Every alert appears straight away in every open app window, and as a push notification on phones and desktops where notifications are turned on, even when the app is closed. Alerts are stored, so staff can see them later under **Alerts**. |
| **Sample collected – when and from where** | A nurse records the sample type, the site (e.g. *left knee wound*), where it was collected (ward / OT / ICU) and the collection time. The lab and the team get an alert at once. If the lab has not marked the sample received within 4 hours, an alert goes out. |
| **Pre-op, intra-op and wound-healing photos** | Take photos with the phone camera or upload them. Each photo is tagged with its category, the post-op day (POD) and the wound status. **Compare healing** shows the photos side by side in date order. Photos are shrunk on the phone before upload. They are kept in a private Supabase storage bucket and only signed-in staff can open them. If a photo records discharge, dehiscence or suspected SSI, the surgeons and infection control get an alert. |
| **Culture reports ready** | The lab enters the result, organism, colony count, MDRO flag and S/I/R sensitivity (one-tap Gram-negative, Gram-positive and urine panels). Publishing a report sends: **Culture report ready**; an **MDRO alert** that also sets the patient's isolation flag; **Resistant to current antibiotic** when the patient is on a drug the organism is resistant to; and **Culture negative – review antibiotics** when the result is no growth. |
| **Antibiotic use** | Each course records the drug, dose, route, frequency and indication (prophylaxis, empirical or definitive) and counts the day of therapy. Reviews fall due automatically: prophylaxis after 24 h, empirical after 48 h, definitive after 72 h. A review is recorded as continue, de-escalate, escalate, IV→oral or stop. There are also alerts when surgical prophylaxis runs past 24 h and when the planned course is finished. |
| **Follow-up** | Entering a surgery date schedules wound checks on POD 3, 7 and 14 and SSI surveillance at 30 days, or 90 days when an implant was placed. Each check is recorded as SSI yes or no. Due and overdue follow-ups trigger reminders. |
| **Reports** | SSI rate, antibiotic days of therapy by drug and by indication, how many prophylaxis courses ran past 24 h, organisms isolated, MDRO counts and the average culture turnaround time. Samples, antibiotics and follow-ups can be exported as CSV. |
| **Accountability** | Each staff member has their own login and a role; new sign-ups wait for an admin to approve them. An audit log records every change. Admins can download a full backup (records as JSON, photos as ZIP). |

### Roles
- **Microbiology lab**: receives samples and enters culture reports.
- **Doctor** and **Infection control (ICN)**: start, review and stop antibiotics; see the reports.
- **Nurse**: records patients, samples, photos and follow-ups (all roles can do this).
- **Admin**: everything above, plus approving staff, settings, backups and the audit log.

The first account created becomes the admin.

## How it works

| Part | Where | What it does |
|---|---|---|
| `public/` | Netlify (static files) | The app: plain JavaScript, no framework. Talks to Supabase directly with the publishable key; every table is protected by row-level security. `sw.js` shows push notifications. |
| `scripts/build.mjs` | Netlify build | Copies `public/` to `dist/`, adds the Supabase and ZIP libraries, writes `config.js` from `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`, and writes security headers (CSP) to `_headers`. |
| `supabase/setup.sql` | Supabase SQL Editor | Tables, roles and row-level security, the private `photos` bucket, and the rules that create alerts (sample collected, culture ready, MDRO, resistance, wound concern, SSI). A `pg_cron` job runs every 5 minutes for reminders (antibiotic reviews, prophylaxis > 24 h, follow-ups due, samples not received). Safe to run again. |
| `netlify/functions/push.mjs` | Netlify Function `/api/push` | Called by the database (`pg_net`) for each new alert. Sends Web Push to the devices of the staff the alert is for. |
| `netlify/functions/admin-users.mjs` | Netlify Function `/api/admin-users` | Admin-only: add a staff account, reset a password. |
| `netlify/functions/push-key.mjs` | Netlify Function `/api/push-key` | Public Web Push key. Keys are generated on first use and stored in the database. |

In-app alerts arrive instantly through Supabase Realtime. Phone notifications and the two admin actions need `SUPABASE_SECRET_KEY` in Netlify (SETUP.md, step 6); the secret key is only ever used by the Netlify Functions, never sent to browsers.

### Environment variables (Netlify)

| Variable | Needed | Purpose |
|---|---|---|
| `SUPABASE_URL` | yes | Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` | yes | Publishable (or legacy anon) key. The build refuses a secret key here. |
| `SUPABASE_SECRET_KEY` | for phone notifications and Add staff | Secret (or legacy service_role) key. Functions only. |
| `VAPID_SUBJECT` | optional | `mailto:` contact address for push services |

### Changing hospital rules

The review intervals (prophylaxis 24 h, empirical 48 h, definitive 72 h), the SSI follow-up days (POD 3, 7, 14, 30 and 90 with an implant) and the alert texts are in `supabase/setup.sql`. The antibiotic, organism, MDRO and sensitivity-panel lists are at the top of `public/app.js`. After changing `setup.sql`, run it again in the Supabase SQL Editor.

## Development

Run everything locally with the [Supabase CLI](https://supabase.com/docs/guides/local-development) and Docker:

```bash
npm install
npx supabase init && npx supabase start          # prints the local URL and keys
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f supabase/setup.sql

SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_PUBLISHABLE_KEY=<local publishable key> npm run build
SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SECRET_KEY=<local secret key> npm run dev   # http://localhost:8888
```

`npm run dev` serves `dist/` with the same security headers as Netlify and runs the functions under `/api/*`.

```bash
SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_PUBLISHABLE_KEY=<local publishable key> SUPABASE_SECRET_KEY=<local secret key> npm test
```

The tests check roles and row-level security, the alert rules, realtime delivery, SSI scheduling, photo storage, reminders, antibiotic reviews and the reports. They **delete all data** in the database they run against, so they only run against a local Supabase (`127.0.0.1` or `localhost`) and are skipped otherwise.

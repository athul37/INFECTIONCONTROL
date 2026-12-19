# Infection Control

A hospital infection-control app for phones and desktops. It is a web app that staff can install on a phone home screen.

## What it does

| Need | How the app handles it |
|---|---|
| **Instant notifications** | Every alert appears straight away in every open app window, and as a push notification on phones and desktops where notifications are turned on, even when the app is closed. Alerts are stored, so staff can see them later under **Alerts**. |
| **Sample collected – when and from where** | A nurse records the sample type, the site (e.g. *left knee wound*), where it was collected (ward / OT / ICU) and the collection time. The lab and the team get an alert at once. If the lab has not marked the sample received within 4 hours, an alert goes out. |
| **Pre-op, intra-op and wound-healing photos** | Take photos with the phone camera or upload them. Each photo is tagged with its category, the post-op day (POD) and the wound status. **Compare healing** shows the photos side by side in date order. Photos are shrunk on the phone before upload. They are kept on the server and only signed-in staff can open them. If a photo records discharge, dehiscence or suspected SSI, the surgeons and infection control get an alert. |
| **Culture reports ready** | The lab enters the result, organism, colony count, MDRO flag and S/I/R sensitivity (one-tap Gram-negative, Gram-positive and urine panels). Publishing a report sends: **Culture report ready**; an **MDRO alert** that also sets the patient's isolation flag; **Resistant to current antibiotic** when the patient is on a drug the organism is resistant to; and **Culture negative – review antibiotics** when the result is no growth. |
| **Antibiotic use** | Each course records the drug, dose, route, frequency and indication (prophylaxis, empirical or definitive) and counts the day of therapy. Reviews fall due automatically: prophylaxis after 24 h, empirical after 48 h, definitive after 72 h. A review is recorded as continue, de-escalate, escalate, IV→oral or stop. There are also alerts when surgical prophylaxis runs past 24 h and when the planned course is finished. |
| **Follow-up** | Entering a surgery date schedules wound checks on POD 3, 7 and 14 and SSI surveillance at 30 days, or 90 days when an implant was placed. Each check is recorded as SSI yes or no. Due and overdue follow-ups trigger reminders. |
| **Reports** | SSI rate, antibiotic days of therapy by drug and by indication, how many prophylaxis courses ran past 24 h, organisms isolated, MDRO counts and the average culture turnaround time. Samples, antibiotics and follow-ups can be exported as CSV. |
| **Accountability** | Each staff member has their own login and a role. An audit log records every change. |

### Roles
- **Microbiology lab**: receives samples and enters culture reports.
- **Doctor** and **Infection control (ICN)**: start, review and stop antibiotics; see the reports.
- **Nurse**: records patients, samples, photos and follow-ups (all roles can do this).
- **Admin**: everything above, plus managing users and reading the audit log.

## Running it

Needs **Node.js 22.13 or newer**. No separate database server is needed: the app uses the SQLite database built into Node.

```bash
npm install
TZ=Asia/Kolkata ADMIN_PASSWORD='choose-a-strong-one' npm start
# open http://localhost:3000 and sign in as "admin"
```

If `ADMIN_PASSWORD` is not set on the first run, a random password is printed in the console. After signing in, add staff under **Admin → Users**.

To try it with fictional patients first, run `npm run seed:demo` on an empty database. All the demo users have the password `demo-pass-1`: `icn`, `drrao`, `nurse` and `lab`. Delete the `data/` folder before you start real use.

| Setting | Default | Purpose |
|---|---|---|
| `PORT` | 3000 | HTTP port |
| `DATA_DIR` | `./data` | Database and photos. **Back this folder up daily.** |
| `TZ` | server zone | Set this to the hospital's time zone, so POD and due dates are counted correctly |
| `ADMIN_PASSWORD` | random | Password for the first admin account |
| `SECURE_COOKIES` | off | Set to `1` when the app is served over HTTPS |
| `VAPID_SUBJECT` | `mailto:infection-control@localhost` | Contact address for push services (e.g. the IT team's email) |

## Before using it with real patients

- **Use HTTPS.** Phone push notifications and the camera only work over HTTPS, apart from `localhost`. Put the app behind the hospital's reverse proxy (nginx, IIS) with a certificate, and set `SECURE_COOKIES=1`.
- **On iPhones**, staff must open the site in Safari, choose **Share → Add to Home Screen**, open the app from the home screen, then tap **Turn on notifications**.
- **Keep it on the hospital network or VPN**, and follow your local rules for patient data. Push messages go through Google, Apple or Mozilla push services and include the patient name and MRN. If that is not allowed, remove those details from the `body` text in `server/app.js` and `server/scheduler.js`.
- **Back up `DATA_DIR`**, which holds the database and all photos.
- The review intervals, SSI follow-up days and antibiotic and organism lists are starting points. Change them to match your hospital's antibiotic policy: they are in `server/app.js` and at the top of `public/app.js`.

## Development

```bash
npm test     # API tests: auth, roles, notifications, culture alerts, photos, scheduler, reports
```

Code layout: `server/` holds the Express API, the SQLite schema, the notifier (live in-app alerts and Web Push) and the reminder scheduler. `public/` holds the frontend: plain JavaScript with no build step, plus the service worker for push notifications.

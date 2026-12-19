# Setting up the app (Netlify + Supabase, free plans)

This takes about 20 minutes and needs no programming. You copy and paste a few things between two websites.

- **Supabase** keeps the data: patients, samples, photos and alerts. It also sends the instant alerts.
- **Netlify** shows the app to staff at a web address such as `https://your-hospital-ic.netlify.app`.

You need an email address for each service. Both free plans are enough to start.

> **Never paste the Supabase _secret_ key into chat, email or a document.** It only goes into Netlify (step 6). The _publishable_ key (step 3) is not secret.

---

## Step 1: Create the Supabase project

1. Go to **supabase.com** and sign up (signing in with GitHub is easiest).
2. Click **New project**.
   - **Name:** for example `infection-control`
   - **Database password:** click **Generate a password**, then save it in a safe place. The app does not need it, but you may need it later for support.
   - **Region:** the one closest to the hospital (in India: **Mumbai**).
   - **Plan:** Free
3. Click **Create new project** and wait 1–2 minutes until it is ready.

## Step 2: Create the database tables

1. In the left menu, open **SQL Editor**.
2. Open the file **`supabase/setup.sql`** from this project. On GitHub, open the file and click the **Copy raw file** button.
3. Paste everything into the SQL Editor and click **Run**.
4. You should see **Success. No rows returned**. If Supabase warns that the query contains "destructive operations", click **Run this query**. The script only removes and rebuilds its own rules and functions; it never deletes patient data.

Running the script again later is safe. Do that whenever `setup.sql` is updated.

## Step 3: Change one sign-in setting and copy two values

1. Left menu: **Authentication** → **Sign In / Providers** (on some screens: **Providers → Email**).
2. Turn **off** **Confirm email**, then click **Save**.
   *Why:* the free plan only sends confirmation emails to your own Supabase team, so other staff could not finish signing up. An admin approves every new account in the app instead.
3. Left menu: **Project Settings** (gear icon) → **API Keys**. Copy and keep these two values for step 4:
   - **Project URL**, which looks like `https://abcdefghijkl.supabase.co`. It is also shown under **Project Settings → Data API**, or when you click **Connect** at the top of the project. Use only the address ending in `.supabase.co`, not the "RESTful endpoint" ending in `/rest/v1/`.
   - **Publishable key**, which starts with `sb_publishable_…`. On older projects you will see an **anon public** key instead (a long text starting with `eyJ`). That works too.

## Step 4: Put the app on Netlify

1. Sign in to **netlify.com**.
2. Click **Add new project** (or **Add new site**) → **Import an existing project** → **GitHub**, and allow access to the **infectioncontrol** repository.
3. Settings:
   - **Branch to deploy:** `main`, or `claude/practical-albattani-jyljio` if that branch has not been merged yet
   - **Build command** and **Publish directory** fill in automatically (`npm run build` and `dist`). Leave them as they are.
4. Under **Environment variables** (or after creating: **Project configuration → Environment variables → Add a variable**), add:

   | Key | Value |
   |---|---|
   | `SUPABASE_URL` | the Project URL from step 3 |
   | `SUPABASE_PUBLISHABLE_KEY` | the publishable (or anon) key from step 3 |

5. Click **Deploy**. After a minute or two, Netlify shows the web address of the app.
   - You can change the address under **Project configuration → Change project name**, for example to `cityhospital-ic.netlify.app`.
   - If the deploy fails with "SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are not set", add the variables, then go to **Deploys → Trigger deploy**.

## Step 5: Create the admin account

1. Open the app's web address on a computer.
2. Click **Create an account**. **The first account created becomes the Admin.** Do this yourself before telling anyone else about the app.
3. Open **⚙️ Admin → Settings** and check:
   - **Hospital name**
   - **Time zone**: this is set automatically from your computer the first time. Post-op days and due dates are counted in this time zone.
   - **App web address**: this is filled in automatically and is needed for phone notifications.

### Adding staff

- Staff open the web address and click **Create an account**. They will see **Waiting for approval**.
- You will get an alert. Open **⚙️ Admin**, choose each person's role, and click **Approve**. Click **Reject** for anyone you do not know.

| Role | Can do |
|---|---|
| Nurse | Add patients, record samples, photos and follow-ups |
| Microbiology lab | The above, plus receive samples and enter culture reports |
| Doctor | The above (not lab), plus start, review and stop antibiotics, and see reports |
| Infection control | Everything a doctor or the lab can do |
| Admin | Everything, plus staff, settings, backups and the audit log |

To stop strangers from signing up once all staff are in: in Supabase, open **Authentication → Sign In / Providers** and turn off **Allow new users to sign up**. From then on, add staff yourself with **Admin → + Add staff**. This needs step 6.

## Step 6 (recommended): Phone notifications and "Add staff"

Alerts already appear instantly in every open app window. This step adds **notifications on phones and computers when the app is closed**. It also enables **+ Add staff** and **password reset** on the Admin page.

1. In Supabase: **Project Settings → API Keys** → **Secret keys**. Copy the secret key (`sb_secret_…`). On older projects, use the **service_role** key.
2. In Netlify: **Project configuration → Environment variables → Add a variable**:

   | Key | Value |
   |---|---|
   | `SUPABASE_SECRET_KEY` | the secret key. Tick **Contains secret values** if Netlify offers it. |
   | `VAPID_SUBJECT` *(optional)* | `mailto:` followed by the IT or infection-control email address, e.g. `mailto:ic@hospital.org` |

3. Go to **Deploys → Trigger deploy → Deploy project**.
4. In the app, open **⚙️ Admin → Settings** and make sure **App web address** shows the Netlify address (starting with `https://`).
5. Each staff member then taps **Turn on notifications** on the dashboard (or 👤 → **Notifications on this device**).

**iPhone/iPad:** open the app in **Safari** → **Share** → **Add to Home Screen**. Then open it **from the Home Screen icon**, sign in, and tap **Turn on notifications**. iPhones only allow notifications for apps added to the Home Screen.

**Android / computers:** Chrome or Edge, tap **Turn on notifications** and allow. On Android you can also use **⋮ → Add to Home screen**.

---

## Weekly backup (important on the free plan)

The free Supabase plan **does not keep backups**. Once a week, an admin should:

1. Open **⚙️ Admin → Backup**.
2. Click **Download all records (JSON)**. This saves every patient, sample, report, antibiotic, follow-up and alert.
3. Choose the date of the last backup next to **Photos since**, and click **Download photos (ZIP)**.
4. Save both files on a hospital computer or drive, not only on a phone.

The CSV files from **📊 Reports → Export** open in Excel. They are useful for audits, but they are not a full backup.

## Free plan limits and when to upgrade

| | Supabase Free | What it means here |
|---|---|---|
| Database | 500 MB | Hundreds of thousands of samples and alerts. Text takes little space. |
| Photo storage | 1 GB | Photos are shrunk on the phone to about 200–400 KB each, so roughly **3,000–4,000 photos** fit. |
| Download traffic | 5 GB a month | Enough for normal use. Thumbnails are small. |
| Pausing | After 7 days with no use | If nobody opens the app for a week, Supabase pauses the project. Open the Supabase dashboard and click **Restore**. No data is lost. |
| Backups | None | Use the weekly backup above. |

Check usage under **Supabase → Organization → Usage**. When photo storage passes about 80% (800 MB), or once the app is used every day for patient care, move to **Supabase Pro** (about US$25 a month). Pro gives 8 GB of database, 100 GB of storage, daily backups and no pausing. Netlify's free plan stays enough.

## Patient data and privacy

- Only signed-in, approved staff can see data. Every database table has row-level security, so a pending or disabled account sees nothing.
- Photos are in a **private** storage bucket and are opened through short-lived links (1 hour).
- Every change is written to the **audit log** (Admin page).
- Phone notifications travel through Google, Apple or Mozilla push services and contain the **patient name and MRN**. If your hospital policy does not allow this, ask your developer to remove those details from the alert texts in `supabase/setup.sql`, or skip step 6.
- Choose a Supabase region in your country where possible (step 1). Follow your hospital's and your country's rules for patient data (in India: the DPDP Act 2023 and your hospital's IT policy), and get approval from your hospital before using the app for real patients.
- Remove staff who leave: **Admin → Edit → untick Active**.

## Troubleshooting

| Problem | Fix |
|---|---|
| The app says **Almost ready** | `SUPABASE_URL` / `SUPABASE_PUBLISHABLE_KEY` are missing in Netlify (step 4). Add them and redeploy. |
| "Invalid path specified in request URL" or "not connected to Supabase correctly" | `SUPABASE_URL` in Netlify has extra text after `.supabase.co` (such as `/rest/v1/`). Change it to just the Project URL and redeploy. |
| Sign-up says **Check your email** | **Confirm email** is still on in Supabase (step 3). Turn it off; the person can then sign in. |
| Staff stuck on **Waiting for approval** | An admin must approve them on the Admin page, then they tap **Check again**. |
| **Turn on notifications** says it is not switched on yet | Do step 6. |
| Notifications do not arrive on iPhone | Add the app to the Home Screen and open it from there (step 6). Also check iPhone **Settings → Notifications**. |
| A photo says "not a photo format this browser can read" | On iPhone: **Settings → Camera → Formats → Most Compatible**, or take the photo from inside the app. |
| "Your role is not allowed to do this" | The action needs another role, for example only the lab enters culture reports. Ask the admin. |
| Alerts for due follow-ups/antibiotic reviews stopped | Supabase **Integrations → Cron** (or **Database → Cron Jobs**) should list `infection-control-reminders` every 5 minutes. If it is missing, run `setup.sql` again. |

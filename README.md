# Roll Call — Attendance Register

A subject-based attendance tracker: mark students present, absent, or late per class date, and get an automatic (simulated) guardian SMS log the moment a student hits 5 absences.

Stack: plain HTML/CSS/JS frontend + **Supabase** (Postgres database + auth), deployable as a static site on **Vercel**.

---

## 1. Create your Supabase project

1. Go to [supabase.com](https://supabase.com) and create a new project (free tier is fine).
2. Once it's ready, open **SQL Editor** → **New query**, paste the contents of [`schema.sql`](./schema.sql), and run it. This creates the `subjects`, `students`, `class_dates`, `attendance`, and `notifications` tables, with Row Level Security so your data is only ever visible to you.
3. Go to **Project Settings → API**. Copy:
   - **Project URL**
   - **anon public** key
4. Open `config.js` in this repo and paste them in:

   ```js
   export const SUPABASE_URL = "https://xxxxx.supabase.co";
   export const SUPABASE_ANON_KEY = "eyJ...";
   ```

   The anon key is safe to commit — it's meant to be public, and access is enforced by the RLS policies in `schema.sql`, not by keeping this key secret.

5. (Optional, recommended for single-user use) Go to **Authentication → Providers → Email** and turn **off** "Confirm email" so you can sign up and start using the app immediately without clicking a confirmation link. You can leave it on if you'd rather confirm via email once.

## 2. Create your account in the app

The app has its own sign-up form (email + password) backed by Supabase Auth — you only need to do this once. There's no separate admin setup; the first account you create is yours.

## 3. Run it locally (optional)

Any static file server works, for example:

```bash
npx serve .
# or
python3 -m http.server 8080
```

Then open the printed local URL in your browser.

## 4. Push to GitHub

This folder is already a git repository with an initial commit. From inside it:

```bash
git remote add origin https://github.com/<your-username>/<your-repo-name>.git
git branch -M main
git push -u origin main
```

(Create the empty repo on GitHub first via github.com/new — don't initialize it with a README, since this folder already has one.)

## 5. Deploy to Vercel

1. Go to [vercel.com/new](https://vercel.com/new) and import the GitHub repo you just pushed.
2. Framework preset: choose **Other** (this is a plain static site — no build step needed).
3. Leave build/output settings blank and deploy.
4. Once deployed, log in with the account you created in step 2 from any device — your subjects, students, attendance, and SMS log will all be there, pulled live from Supabase.

---

## Notes

- **SMS is simulated.** Sending a real text message requires a paid provider (e.g. Twilio) called from a server that holds a secret API key — that can't happen securely in a browser-only app. This app logs exactly what would be sent to the notifications table the moment a student crosses 5 absences in a subject. Wiring up real delivery is a small follow-on project (e.g. a Supabase Edge Function that calls Twilio) if you want it later.
- **Single user.** RLS policies scope all data to `auth.uid()`, so if you ever create more than one account, each will have a completely separate set of subjects/students — nothing is shared between accounts.
- **Data model**: `subjects` → `students` → `class_dates` (date columns) → `attendance` (status per student per date) → `notifications` (SMS log).

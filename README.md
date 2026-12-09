# Inventar Media

A web app where teachers borrow and return media-lab equipment, with a signed,
timestamped record of every handover. Interface in Romanian.

The full specification is the doc **Inventar Media — Spec aplicație**.

## What's in this repo

| Path | What it is |
| --- | --- |
| `supabase/migrations/` | The database: tables, security rules, and the borrow/return functions. Applied to the Supabase project in filename order. |
| `supabase/seed.sql` | Sample equipment for local testing only. Never sent to the live project. |
| `supabase/tests/` | Checks that run the migrations on a throwaway database and try every rule (`run.sh`). |
| `supabase/functions/admin-users/` | Server function the admin uses to invite, deactivate and reactivate teachers. |
| `supabase/templates/` | The Romanian invitation and password-reset emails. |
| `supabase/config.jsonc` | Supabase CLI settings (local development and function deploys). |
| `src/` | The website. |
| `tests/ui/` | Browser test of the website (`smoke.mjs`). |

## Setting up the Supabase project (one time)

1. Create a free project at supabase.com. Pick the region closest to Bucharest
   (Frankfurt, `eu-central-1`).
2. **Turn off public sign-ups:** Authentication → Sign In / Providers →
   uncheck **Allow new users to sign up**. Only the admin creates accounts.
   This matters: with sign-ups on, anyone who finds the site could make an account.
3. Apply the database, either way:
   - **Dashboard:** open SQL Editor, paste each file from `supabase/migrations/`
     in filename order, and run it.
   - **Command line:** `npx supabase login`, `npx supabase init` (once),
     `npx supabase link --project-ref <your project ref>`, then `npx supabase db push`.
4. Create your own login: Authentication → Users → Add user → Create new user,
   with your email and a password. In **User Metadata** you can put
   `{"full_name": "Andrei ..."}`.
5. Make yourself admin, in the SQL Editor:
   ```sql
   update public.profiles set role = 'admin' where email = 'your@email';
   ```
6. Copy **Project URL** and the **anon public** key (Project Settings → API).
   They go in the site code later. The **service_role** key never goes in the
   code: only into GitHub Actions secrets, for the backup job.

## Setting up logins and emails (one time, after the database)

1. **Site URL:** Authentication → URL Configuration → Site URL =
   `https://profudemedia.github.io/inventar-media` (no slash at the end).
   The links in the emails are built from it.
2. **Email sending:** Supabase's built-in email only reaches members of your
   Supabase team and sends about 2 emails an hour, so invitations to teachers
   would not arrive. Under Authentication → Emails → SMTP Settings, connect a
   real sender, e.g. a Gmail/Google Workspace account with an app password
   (`smtp.gmail.com`, port 587) or a free Brevo account.
3. **Romanian emails:** Authentication → Emails → Templates:
   - *Invite user*: subject `Invitație în Inventar Media`, body = `supabase/templates/invite.html`.
   - *Reset password*: subject `Parolă nouă pentru Inventar Media`, body = `supabase/templates/recovery.html`.

   These links open the app's `#/confirmare` screen; the default templates won't work.
4. **Minimum password length:** Authentication → Sign In / Providers → Email → 8.
5. **The admin-users function** (inviting and deactivating teachers), either way:
   - **Dashboard:** Edge Functions → Deploy a new function → Via editor, name it
     `admin-users`, paste `supabase/functions/admin-users/index.ts`, deploy. Then in
     its settings turn **Verify JWT** off (the function checks the login itself).
   - **Command line:** `npx supabase functions deploy admin-users --project-ref <ref>`
     (`supabase/config.jsonc` already sets Verify JWT off).

## The website

- `src/` — the app (plain JavaScript, built with Vite). Screens are addressed after
  the `#`, e.g. `#/autentificare`, `#/profesori`, so GitHub Pages needs no setup.
- `src/config.js` — the project URL and anon key. Both are public by design.
- Run it on your computer: `npm install`, then `npm run dev`.

## How the data works

- Equipment: **category → model → unit**. Each unit is one physical piece with its
  own inventory code (model prefix + number, e.g. `SONCAM1`).
- Unit status: `disponibil`, `imprumutat`, `in_service`, `retras`
  (shown in the app as disponibil / împrumutat / în service / retras).
- Teachers never write tables directly. The app calls two database functions:
  - `borrow_items(items, signature_path, notes)` — one signed borrowing for one or
    more units. Locks the units, so two teachers can never take the same piece.
  - `return_items(items)` — a teacher returns their own items; the admin can return
    anyone's. A damaged item sends its unit to `in_service`.
- The signature PNG is uploaded to the private `signatures` bucket first, under a
  folder named with the teacher's user id; damage photos go to `damage-photos` the
  same way. Only the admin can open either.
- Nothing with history is ever deleted: retire models, set units to `retras`,
  deactivate teachers.

## Running the database tests

Needs a Postgres 15+ server you can reach as a superuser (no Docker needed):

```bash
PGHOST=localhost PGPORT=5432 PGUSER=postgres supabase/tests/run.sh
```

It creates (and overwrites) a database named `inventar_test`.

## Running the website tests

Login, home and Profesori screens, in a real browser against a fake Supabase
(needs Playwright with Chromium installed globally):

```bash
npx vite build --mode test && NODE_PATH=$(npm root -g) node tests/ui/smoke.mjs
```

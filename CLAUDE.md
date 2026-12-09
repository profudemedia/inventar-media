# CLAUDE.md

Inventar Media: equipment borrowing app for the media lab at Colegiul Tehnic
"Gheorghe Asachi". The spec is the doc "Inventar Media — Spec aplicație";
read it before starting a step. UI text is Romanian; code, comments and commits in English.

## Stack

- Static frontend (Vite, mobile-first) on GitHub Pages, from this public repo.
- Supabase free plan: Postgres + Auth + Storage. Schema lives in `supabase/migrations/`.
- GitHub Actions: keep-alive every 3 days, weekly CSV backup to the private
  `inventar-media-backup` repo.

## Rules

- Never commit the service-role key or any `.env` file. The frontend gets only the
  project URL and the anon key.
- Teachers write only through `borrow_items` / `return_items` (security definer,
  `search_path = ''`). Don't add direct write policies for teachers.
- Never delete rows that have history; retire or deactivate instead.
- Schema changes go in a new migration file; never edit one that has been applied
  to the live project.
- Run `supabase/tests/run.sh` after any database change and extend the tests with it.
  It runs on plain Postgres via `supabase/tests/supabase_stub.sql`.
- Run `tests/ui/smoke.mjs` after UI changes and add checks for new screens. It fakes
  Supabase's HTTP API; the test build reads `.env.test`.
- Build DOM with `h()` from `src/dom.js`, never `innerHTML` with user data.
- Routes are hash-based (`#/...`); `detectSessionInUrl` stays off.
- The app sends NO emails (Andrei's decision, 2026-12-09): no invitations, no
  password-reset links, no SMTP. The admin creates accounts with a password
  (`createUser` with `email_confirm: true`) and sets new ones on request.

## Build order and progress

1. [x] Supabase schema, row-level security, borrow/return functions, sample seed — 2026-12-09.
       Waiting on Andrei: create the Supabase project and apply the migrations (README),
       and the real equipment list for the seed/import.
2. [x] Login, role-based home, Schimbă parola, Profesori screen + admin-users Edge
       Function — 2026-12-09. Waiting on Andrei: anon key in src/config.js, password
       length 8, deploy the function (README).
3. [ ] Luare în inventar: cascading dropdowns, quantity, multiple lines, signature.
4. [ ] Returnare.
5. [ ] Istoric and Excel export.
6. [ ] Echipamente, CSV import, QR labels.
7. [ ] GitHub Pages deployment, keep-alive job, weekly backup job.
8. [ ] Test on a phone with two teacher accounts at once.

## Decisions made while building (not in the spec)

- Status values are stored without diacritics (`imprumutat`, `in_service`);
  the UI shows the Romanian labels.
- `borrowing_items.damaged` (boolean) records "defect" on return; it drives
  `in_service` and the "damaged on return" filter in Istoric.
- `model_availability` view gives per-model available counts for the dropdowns.
- Teachers cannot view signature images, including their own; only the admin can.
- Admin screen "Profesori" (#/profesori): create account with a suggested starting
  password (shown once, for handing over), rename, set a new password,
  deactivate/reactivate. Deactivating also bans the auth user.
- Teachers can't sign themselves up: sign-ups are off; only the admin creates accounts.
- Project: ref `cpxtdhddaimzvjrzxbqd`, region `eu-west-1`.

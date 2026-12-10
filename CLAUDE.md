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
  to the live project. When applying through the Supabase connector, rename the
  file to the version the connector assigned, so the repo matches `list_migrations`.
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
       Applied to the live project via the Supabase connector (migration versions in
       the filenames match the live project's history). Real equipment list still pending.
2. [x] Login, role-based home, Schimbă parola, Profesori screen + admin-users Edge
       Function (deployed, verify_jwt off) — 2026-12-09. Publishable key is in
       src/config.js. Waiting on Andrei: sign-ups off + password length 8 in the
       dashboard, his own admin account.
3. [x] Luare în inventar: cascading dropdowns, quantity, multiple lines, per-piece
       condition, review, signature canvas, upload + borrow_items — 2026-12-09.
       Live DB holds TEST data: categories "... (TEST)", units TESTCAM1-3,
       TESTTRE1-3, TESTMIC1-3. Remove before loading the real list (their borrowing
       history and signatures must be deleted first: FKs are ON DELETE RESTRICT).
4. [x] Returnare: items out grouped by borrowing, tick one or all, condition,
       "defect" checkbox (requires a note; unit -> in_service), notes, optional photo
       compressed to JPEG <=1600px and uploaded to damage-photos — 2026-12-09.
       Home screen "Echipamente la mine" has a Returnează button.
5. [x] Istoric (admin): by item / by teacher, search (diacritic-insensitive), date
       range, category, still-out and defect filters; records open to show details,
       signature and damage photo (signed URLs, 1 h); Export Excel of the filtered
       rows as a real .xlsx built with fflate (src/xlsx.js) — 2026-12-09.
       History loads in pages of 1000 (PostgREST max rows), filtering is client-side.
6. [x] Echipamente (admin) — 2026-12-09: items out now (mark returned on a teacher's
       behalf), units in service (make available again), catalog with add/edit for
       categories, models (optional code prefix, retire) and units (add several with
       automatic numbering, edit code/serial/condition/status, delete only without
       history). Import CSV at #/echipamente/import: preview with per-row problems,
       then import_units saves the good rows in one transaction. Handles ";" or ","
       separators, quoted fields, Windows-1250 files, and turns ş/ţ into ș/ț.
       QR labels were dropped by Andrei (2026-12-09): do not add them.
       Import matches category/model names ignoring capitals, diacritics and extra
       spaces: app_private.fold_name in the database and foldName in
       src/views/import.js share one character table (a UI test checks they agree).
7. [~] GitHub Pages deployment and keep-alive job added 2026-12-09 (.github/workflows);
       weekly backup job still to do.
8. [ ] Test on a phone with two teacher accounts at once.

## Decisions made while building (not in the spec)

- Status values are stored without diacritics (`imprumutat`, `in_service`);
  the UI shows the Romanian labels.
- `borrowing_items.damaged` (boolean) records "defect" on return; it drives
  `in_service` and the "damaged on return" filter in Istoric.
- `model_availability` view gives per-model available counts for the dropdowns.
- Teachers cannot view signature images, including their own; only the admin can.
- One condition field per piece (not per line), pre-filled with the unit's
  current_condition; suggestions offered via a datalist.
- Optional "Observații" on the review screen go to borrowings.notes.
- Andrei's equipment list (imported 2026-12-09) keeps the brand in `model` and the
  product version in units.serial_number ("serie", e.g. Canon + "24-70 mm f/2.8").
  The borrowing screen therefore shows the serie next to each code
  ("C247-01 · 24-70 mm f/2.8") and after the model name in the review/done lists.
  "+ Unități" numbering was deliberately left as is (no zero padding).
- Excel export is written by src/xlsx.js (no SheetJS: its npm package is
  outdated and has known vulnerabilities).
- The signature pad stores strokes as points relative to the box and redraws
  them on every resize (rotation, scrollbar, redrawn form); tests check the
  signature survives with its shape intact.
- Returns are signed too (2026-12-09, Andrei's request): one signature per
  return, saved to borrowing_items.return_signature_path for every item returned
  together. return_items(p_items, p_signature_path) requires it for teachers;
  the admin's "Marchează returnat" on a teacher's behalf stays unsigned.
  Istoric shows both signatures.
- Admin screen "Profesori" (#/profesori): create account with a suggested starting
  password (shown once, for handing over), rename, set a new password,
  deactivate/reactivate. Deactivating also bans the auth user.
- Teachers can't sign themselves up: sign-ups are off; only the admin creates accounts.
- Third role "observator" (2026-12-10, Andrei's request): sees Istoric and
  Echipamente read-only (all borrowings, names, signatures, photos) and borrows /
  returns like a teacher; cannot change anything. DB: can_view_all() in the read
  policies; every write still checks is_admin(). App: route access 'view',
  Echipamente hides edit actions for non-admins, Profesori has
  "Acces vizualizare" / "Fă-l profesor" to assign it.
- This repo is public: never write real people's emails or names into it
  (who has which role lives only in the database).
- Project: ref `cpxtdhddaimzvjrzxbqd`, region `eu-west-1`.
